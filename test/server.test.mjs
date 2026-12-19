import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { get as httpGet } from "node:http";
import { Readable } from "node:stream";
import test from "node:test";
import { createDashboardServer, lookupAddress } from "../server.mjs";

const report = {
  checkedAt: "2026-12-18T02:00:00.000Z",
  addresses: {
    ipv4: { status: "verified", address: "203.0.113.16", lookupMs: 77 },
    ipv6: { status: "timeout", lookupMs: 6500 },
  },
};

function upstream(body, statusCode = 200) {
  return (url, options, callback) => {
    assert.equal(url, "https://icanhazip.com/");
    assert.equal(options.autoSelectFamily, false);
    const request = new EventEmitter();
    queueMicrotask(() => {
      const response = Readable.from([Buffer.from(body)], { objectMode: false });
      response.statusCode = statusCode;
      callback(response);
    });
    return request;
  };
}

test("validates an IPv4 result and records the lookup duration", async () => {
  const get = (...args) => {
    assert.equal(args[1].family, 4);
    return upstream("203.0.113.16\n")(...args);
  };
  const result = await lookupAddress(4, { get });
  assert.equal(result.status, "verified");
  assert.equal(result.address, "203.0.113.16");
  assert.ok(Number.isInteger(result.lookupMs) && result.lookupMs >= 0);
});

test("normalizes equivalent IPv6 address spellings", async () => {
  const get = upstream("2001:0DB8:0000:0000:0000:0000:0000:0001\n");
  assert.equal((await lookupAddress(6, { get })).address, "2001:db8::1");
});

test("rejects malformed, oversize, wrong-family, and scoped addresses", async () => {
  for (const text of ["<html>", "x".repeat(129), "203.0.113.16", "fe80::1%eth0"]) {
    assert.equal((await lookupAddress(6, { get: upstream(text) })).status, "invalid_response");
  }
});

test("distinguishes an upstream HTTP error from a network failure", async () => {
  assert.equal((await lookupAddress(4, { get: upstream("", 503) })).status, "service_error");
  const get = () => {
    const request = new EventEmitter();
    queueMicrotask(() => request.emit("error", new Error("DNS lookup failed")));
    return request;
  };
  assert.equal((await lookupAddress(4, { get })).status, "network_error");
});

test("distinguishes a timed-out request", async () => {
  const get = (_url, { signal }) => {
    const request = new EventEmitter();
    const fallback = setTimeout(() => request.emit("error", new Error("Test timeout")), 500);
    signal.addEventListener("abort", () => {
      clearTimeout(fallback);
      request.emit("error", new Error("Request aborted"));
    }, { once: true });
    return request;
  };
  assert.equal((await lookupAddress(6, { get, timeoutMs: 10 })).status, "timeout");
});

async function start(t, check = async () => report) {
  const server = createDashboardServer({ check });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => {
    server.close((err) => err ? reject(err) : resolve());
  }));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

function runCheck(origin, headers = {}) {
  return fetch(`${origin}/api/check`, {
    method: "POST",
    headers: { "X-Connection-Check": "1", ...headers },
    signal: AbortSignal.timeout(3000),
  });
}

test("serves the dashboard and its assets without exposing project files", async (t) => {
  const { origin } = await start(t);
  const page = await fetch(origin);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(await page.text(), /Public IP addresses/);
  for (const path of ["/dashboard.css", "/dashboard.mjs", "/history.mjs", "/icon.svg"]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200);
    assert.ok((await response.text()).length > 0);
  }
  const privateFile = await fetch(`${origin}/server.mjs`);
  assert.equal(privateFile.status, 404);
  await privateFile.text();
});

test("returns independent IPv4 and IPv6 results", async (t) => {
  const { origin } = await start(t);
  const response = await runCheck(origin, { Origin: origin });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), report);
});

test("rejects unintended methods, missing headers, and foreign origins", async (t) => {
  let calls = 0;
  const { origin } = await start(t, async () => {
    calls++;
    return report;
  });
  const read = await fetch(`${origin}/api/check`);
  assert.equal(read.status, 405);
  await read.text();
  const missingHeader = await fetch(`${origin}/api/check`, { method: "POST" });
  assert.equal(missingHeader.status, 403);
  await missingHeader.text();
  const foreign = await runCheck(origin, { Origin: "https://example.invalid" });
  assert.equal(foreign.status, 403);
  await foreign.text();
  assert.equal(calls, 0);
});

test("only accepts the dashboard's loopback host", async (t) => {
  const { origin } = await start(t);
  const status = await new Promise((resolve, reject) => {
    const request = httpGet(origin, { headers: { Host: "example.invalid" } }, (response) => {
      response.resume();
      response.once("end", () => resolve(response.statusCode));
    });
    request.once("error", reject);
  });
  assert.equal(status, 403);
});

test("shares work when two tabs start a lookup together", async (t) => {
  let finish;
  const gate = new Promise((resolve) => { finish = resolve; });
  let calls = 0;
  const { server, origin } = await start(t, async () => {
    calls++;
    return gate;
  });
  let received = 0;
  server.on("request", () => {
    if (++received === 2) finish(report);
  });

  const responses = await Promise.all([runCheck(origin), runCheck(origin)]);
  for (const response of responses) assert.deepEqual(await response.json(), report);
  assert.equal(calls, 1);
});

test("a server-side check failure leaves the next check available", async (t) => {
  let calls = 0;
  const { origin } = await start(t, async () => {
    if (++calls === 1) throw new Error("Unexpected check failure");
    return report;
  });
  const failed = await runCheck(origin);
  assert.equal(failed.status, 502);
  await failed.json();
  assert.deepEqual(await (await runCheck(origin)).json(), report);
});
