import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { get as httpGet } from "node:http";
import { Readable } from "node:stream";
import test from "node:test";
import { createDashboardServer, lookupAddress, platformName } from "../server.mjs";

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

async function start(t, check = async () => report, schedule = {}) {
  const server = createDashboardServer({ check, schedule });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => {
    server.close((err) => err && err.code !== "ERR_SERVER_NOT_RUNNING" ? reject(err) : resolve());
    server.closeAllConnections();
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
  const html = await page.text();
  assert.match(html, /Public IP addresses/);
  assert.match(html, /id="close-service"/);
  for (const path of ["/dashboard.css", "/dashboard.mjs", "/history.mjs", "/schedule-settings.mjs", "/icon.svg"]) {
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

test("shutdown requires a same-origin POST with the close header", async (t) => {
  const { origin } = await start(t);
  const header = { "X-Connection-Check": "close" };
  const attempts = [
    [{ method: "GET" }, 405],
    [{ method: "OPTIONS", headers: { Origin: "https://example.invalid" } }, 405],
    [{ method: "POST", headers: header }, 403],
    [{ method: "POST", headers: { Origin: origin } }, 403],
    [{ method: "POST", headers: { Origin: origin, "X-Connection-Check": "1" } }, 403],
    [{ method: "POST", headers: { ...header, Origin: "https://example.invalid" } }, 403],
  ];

  for (const [options, status] of attempts) {
    const response = await fetch(`${origin}/api/shutdown`, {
      ...options,
      signal: AbortSignal.timeout(3000),
    });
    assert.equal(response.status, status);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
    await response.json();
  }
  assert.deepEqual(await (await runCheck(origin)).json(), report);
});

test("reports the server OS and an off schedule by default", async (t) => {
  const { origin } = await start(t);
  assert.equal(platformName("win32"), "Windows");
  assert.equal(platformName("linux"), "Linux");
  assert.equal(platformName("darwin"), "macOS");
  const response = await fetch(`${origin}/api/schedule`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    platform: platformName(),
    settings: { enabled: false, intervalMinutes: 15 },
    history: [],
    inProgress: false,
    lastError: null,
    nextCheckAt: null,
  });
});

test("protects schedule changes and validates the interval and request size", async (t) => {
  const { origin } = await start(t);
  const url = `${origin}/api/schedule`;
  const settings = { enabled: true, intervalMinutes: 5 };
  const headers = { Origin: origin, "X-Connection-Check": "schedule", "Content-Type": "application/json" };
  const attempts = [
    [{ ...headers, Origin: "https://example.invalid" }, JSON.stringify(settings), 403],
    [{ Origin: origin }, JSON.stringify(settings), 403],
    [headers, JSON.stringify({ ...settings, intervalMinutes: 0 }), 400],
    [headers, "invalid JSON", 400],
    [headers, " ".repeat(1100) + JSON.stringify(settings), 400],
  ];
  for (const [caseHeaders, body, status] of attempts) {
    const response = await fetch(url, { method: "POST", headers: caseHeaders, body });
    assert.equal(response.status, status);
    await response.json();
  }
  const foreignClear = await fetch(`${url}/history`, { method: "DELETE", headers: { ...headers, Origin: "https://example.invalid" } });
  assert.equal(foreignClear.status, 403);
  await foreignClear.json();
  assert.equal((await (await fetch(url)).json()).settings.enabled, false);

  const enabled = await fetch(url, { method: "POST", headers, body: JSON.stringify(settings) });
  assert.equal(enabled.status, 200);
  const enabledState = await enabled.json();
  assert.deepEqual(enabledState.settings, settings);
  assert.ok(Date.parse(enabledState.nextCheckAt) > Date.now());
  const disabled = await fetch(url, { method: "POST", headers, body: JSON.stringify({ ...settings, enabled: false }) });
  assert.equal(disabled.status, 200);
  assert.equal((await disabled.json()).nextCheckAt, null);
});

test("shares a lookup between automatic and manual checks and returns automatic history", async (t) => {
  let timer;
  let release;
  let calls = 0;
  const check = new Promise((resolve) => { release = resolve; });
  t.after(() => release(report));
  const { server, origin } = await start(t, () => {
    calls++;
    return check;
  }, {
    initial: { settings: { enabled: true, intervalMinutes: 5 }, history: [] },
    setTimer: (callback) => { timer = callback; return callback; },
    clearTimer: () => { timer = undefined; },
  });
  const clientReceived = new Promise((resolve) => server.once("request", resolve));
  const automatic = timer();
  const manual = runCheck(origin);
  await clientReceived;
  release(report);
  await automatic;
  assert.deepEqual(await (await manual).json(), report);
  assert.equal(calls, 1);
  const url = `${origin}/api/schedule`;
  assert.deepEqual((await (await fetch(url)).json()).history, [report]);

  const cleared = await fetch(`${url}/history`, {
    method: "DELETE",
    headers: { Origin: origin, "X-Connection-Check": "schedule" },
  });
  const state = await cleared.json();
  assert.equal(cleared.status, 200);
  assert.deepEqual(state.history, []);
  assert.equal(state.settings.enabled, true);
});

test("acknowledges shutdown and lets a running check finish before closing", { timeout: 6000 }, async (t) => {
  let completeCheck;
  const result = new Promise((resolve) => { completeCheck = resolve; });
  t.after(() => completeCheck(report));
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const { server, origin } = await start(t, () => {
    markStarted();
    return result;
  });
  const stopped = once(server, "close");
  const active = runCheck(origin);
  await Promise.race([started, active]);
  const response = await fetch(`${origin}/api/shutdown`, {
    method: "POST",
    headers: { Origin: origin, "X-Connection-Check": "close" },
    signal: AbortSignal.timeout(3000),
  });
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { status: "shutting_down" });

  completeCheck(report);
  assert.deepEqual(await (await active).json(), report);
  await stopped;
  assert.equal(server.listening, false);
  await assert.rejects(fetch(origin, { signal: AbortSignal.timeout(3000) }));
});
