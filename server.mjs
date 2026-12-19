import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { get as httpsGet } from "node:https";
import { isIP } from "node:net";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

const host = "127.0.0.1";
const defaultPort = 4876;
const lookupUrl = "https://icanhazip.com/";
const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/dashboard.css", ["dashboard.css", "text/css; charset=utf-8"]],
  ["/dashboard.mjs", ["dashboard.mjs", "text/javascript; charset=utf-8"]],
  ["/history.mjs", ["history.mjs", "text/javascript; charset=utf-8"]],
  ["/icon.svg", ["icon.svg", "image/svg+xml"]],
]);

export function lookupAddress(family, { get = httpsGet, timeoutMs = 6500 } = {}) {
  const started = performance.now();
  const signal = AbortSignal.timeout(timeoutMs);

  return new Promise((resolve) => {
    function finish(status, address) {
      const result = { status, lookupMs: Math.round(performance.now() - started) };
      if (address !== undefined) result.address = address;
      resolve(result);
    }

    function handleNetworkError() {
      finish(signal.aborted ? "timeout" : "network_error");
    }

    const request = get(lookupUrl, {
      family,
      autoSelectFamily: false,
      signal,
      headers: { accept: "text/plain" },
    }, (response) => {
      response.once("error", handleNetworkError);
      response.once("aborted", handleNetworkError);

      if (response.statusCode !== 200) {
        finish("service_error");
        response.destroy();
        return;
      }

      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
        if (body.length > 128) {
          finish("invalid_response");
          response.destroy();
        }
      });

      response.once("end", () => {
        const address = body.trim();
        if (isIP(address) !== family || address.includes("%")) {
          finish("invalid_response");
          return;
        }
        const normalized = family === 6
          ? new URL(`http://[${address}]/`).hostname.slice(1, -1)
          : address;
        finish("verified", normalized);
      });
    });
    request.once("error", handleNetworkError);
  });
}

export async function checkConnection() {
  const [ipv4, ipv6] = await Promise.all([lookupAddress(4), lookupAddress(6)]);
  return { checkedAt: new Date().toISOString(), addresses: { ipv4, ipv6 } };
}

export function createDashboardServer({ check = checkConnection } = {}) {
  let inProgress;

  return createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Security-Policy", [
      "default-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "form-action 'none'",
    ].join("; "));
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");

    function json(status, data) {
      response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify(data));
    }

    const port = request.socket.localPort;
    const authority = port === 80 ? host : `${host}:${port}`;
    if (request.headers.host !== authority) {
      json(403, { error: "Use the local dashboard address." });
      return;
    }

    const path = request.url.split("?", 1)[0];
    if (path === "/api/check") {
      if (request.method !== "POST") {
        response.setHeader("Allow", "POST");
        json(405, { error: "Use POST to run a check." });
        return;
      }

      const origin = request.headers.origin;
      if (request.headers["x-connection-check"] !== "1" ||
          (origin && origin !== `http://${authority}`)) {
        json(403, { error: "Open the local dashboard to run a check." });
        return;
      }

      try {
        // Tabs that check at the same time can share the two outbound requests.
        inProgress ??= Promise.resolve().then(check).finally(() => {
          inProgress = undefined;
        });
        json(200, await inProgress);
      } catch {
        json(502, { error: "The dashboard could not complete the check." });
      }
      return;
    }

    const asset = assets.get(path);
    if (!asset) {
      json(404, { error: "Page not found." });
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.setHeader("Allow", "GET, HEAD");
      json(405, { error: "Use GET or HEAD to open this page." });
      return;
    }

    try {
      const [name, contentType] = asset;
      const file = await readFile(new URL(`./public/${name}`, import.meta.url));
      response.writeHead(200, { "Content-Type": contentType, "Content-Length": file.length });
      response.end(request.method === "HEAD" ? undefined : file);
    } catch {
      json(500, { error: "The dashboard could not load this file." });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.CONNECTION_CHECK_PORT ?? defaultPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error("Set CONNECTION_CHECK_PORT to a number from 1 to 65535.");
    process.exitCode = 1;
  } else {
    const server = createDashboardServer();
    server.on("error", (error) => {
      const message = error.code === "EADDRINUSE"
        ? `Port ${port} is in use. Set CONNECTION_CHECK_PORT to use another port.`
        : `Connection Check could not start. ${error.message}`;
      console.error(message);
      process.exitCode = 1;
    });
    server.listen(port, host, () => {
      console.log(`Connection Check is ready at http://${host}:${port}/`);
    });
  }
}
