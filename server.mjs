import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { get as httpsGet } from "node:https";
import { isIP } from "node:net";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createAutoCheck, createScheduleFile } from "./auto-check.mjs";
import { isScheduleSettings } from "./public/schedule-settings.mjs";

const host = "127.0.0.1";
const defaultPort = 4876;
const lookupUrl = "https://icanhazip.com/";
const shutdownGraceMs = 8000;
const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/dashboard.css", ["dashboard.css", "text/css; charset=utf-8"]],
  ["/dashboard.mjs", ["dashboard.mjs", "text/javascript; charset=utf-8"]],
  ["/history.mjs", ["history.mjs", "text/javascript; charset=utf-8"]],
  ["/schedule-settings.mjs", ["schedule-settings.mjs", "text/javascript; charset=utf-8"]],
  ["/icon.svg", ["icon.svg", "image/svg+xml"]],
]);

export function platformName(platform = process.platform) {
  return new Map([
    ["win32", "Windows"],
    ["linux", "Linux"],
    ["darwin", "macOS"],
  ]).get(platform) ?? platform;
}

async function readSettings(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 1024) return undefined;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return undefined;
  }
}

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

export function createDashboardServer({ check = checkConnection, schedule = {} } = {}) {
  let inProgress;
  let shutdownRequested = false;
  function runCheck() {
    // Share a lookup between scheduled and manual checks that start together.
    inProgress ??= Promise.resolve().then(check).finally(() => {
      inProgress = undefined;
    });
    return inProgress;
  }
  const autoCheck = createAutoCheck({ ...schedule, check: runCheck });
  const platform = platformName();

  const server = createServer(async (request, response) => {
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
      if (shutdownRequested) response.setHeader("Connection", "close");
      response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify(data));
    }

    const port = request.socket.localPort;
    const authority = port === 80 ? host : `${host}:${port}`;
    if (request.headers.host !== authority) {
      json(403, { error: "Use the local dashboard address." });
      return;
    }

    function isLocalAction(action) {
      return request.socket.remoteAddress === host &&
        request.headers.origin === `http://${authority}` &&
        request.headers["x-connection-check"] === action;
    }
    function scheduleStatus() {
      return { platform, ...autoCheck.snapshot() };
    }

    const path = request.url.split("?", 1)[0];
    if (path === "/api/shutdown") {
      if (request.method !== "POST") {
        response.setHeader("Allow", "POST");
        json(405, { error: "Use POST to close the service." });
        return;
      }

      if (!isLocalAction("close")) {
        json(403, { error: "Open the local dashboard to close the service." });
        return;
      }
      if (!shutdownRequested) {
        shutdownRequested = true;
        autoCheck.stop();
        response.once("close", () => {
          // Give active requests time to finish after sending the acknowledgment.
          const deadline = setTimeout(() => server.closeAllConnections(), shutdownGraceMs);
          deadline.unref();
          server.close(() => clearTimeout(deadline));
        });
      }
      json(202, { status: "shutting_down" });
      return;
    }

    if (path === "/api/schedule" || path === "/api/schedule/history") {
      const isHistory = path === "/api/schedule/history";
      if (!isHistory && request.method === "GET") {
        json(200, scheduleStatus());
        return;
      }
      if (request.method !== (isHistory ? "DELETE" : "POST")) {
        response.setHeader("Allow", isHistory ? "DELETE" : "GET, POST");
        json(405, { error: "Method is unavailable for this resource." });
        return;
      }
      if (!isLocalAction("schedule")) {
        json(403, { error: "Open the local dashboard to change the schedule or clear its history." });
        return;
      }

      try {
        if (isHistory) {
          await autoCheck.clearHistory();
        } else {
          const settings = await readSettings(request);
          if (!isScheduleSettings(settings)) {
            json(400, { error: "Choose an interval from 1 to 1440 whole minutes and specify whether auto-check is on." });
            return;
          }
          await autoCheck.configure(settings);
        }
        json(200, scheduleStatus());
      } catch {
        json(500, { error: "The local service could not save your changes." });
      }
      return;
    }

    if (shutdownRequested) {
      json(503, { error: "Connection Check is closing." });
      return;
    }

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
        json(200, await runCheck());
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
      if (shutdownRequested) response.setHeader("Connection", "close");
      response.writeHead(200, { "Content-Type": contentType, "Content-Length": file.length });
      response.end(request.method === "HEAD" ? undefined : file);
    } catch {
      json(500, { error: "The dashboard could not load this file." });
    }
  });

  server.on("listening", autoCheck.start);
  server.on("close", autoCheck.stop);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.CONNECTION_CHECK_PORT ?? defaultPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error("Set CONNECTION_CHECK_PORT to a number from 1 to 65535.");
    process.exitCode = 1;
  } else {
    const configuredDirectory = process.env.CONNECTION_CHECK_DATA_DIR?.trim();
    const directory = configuredDirectory
      ? resolve(configuredDirectory)
      : fileURLToPath(new URL("./.connection-check/", import.meta.url));
    const file = createScheduleFile(directory, port);
    let initial;
    try {
      initial = await file.load();
    } catch (error) {
      console.warn(`Could not read the saved automatic checks in ${directory}. Automatic checks will start off.`);
      console.warn(error.message);
    }
    const server = createDashboardServer({ schedule: { initial, save: file.save } });
    server.on("error", (error) => {
      const message = error.code === "EADDRINUSE"
        ? `Port ${port} is in use. Set CONNECTION_CHECK_PORT to use another port.`
        : `Connection Check could not start. ${error.message}`;
      console.error(message);
      process.exitCode = 1;
    });
    server.listen(port, host, () => {
      console.log(`Connection Check is ready at http://${host}:${port}/ (${platformName()})`);
    });
  }
}
