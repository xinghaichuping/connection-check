import assert from "node:assert/strict";
import test from "node:test";
import { addCheck, decodeHistory, getChange, historyLimit, mergeHistory } from "../public/history.mjs";

test("merges manual and automatic results in time order without duplicate checks", () => {
  const first = check(1, "203.0.113.6");
  const second = check(2, "203.0.113.7");
  const third = check(3, "203.0.113.7");
  const history = mergeHistory([second, first], [third, second]);
  assert.deepEqual(history.map(({ checkedAt, source }) => [checkedAt, source]), [
    [third.checkedAt, "automatic"], [second.checkedAt, "automatic"], [first.checkedAt, "manual"],
  ]);
  assert.equal(getChange(history, 0, "ipv4"), "unchanged");
  assert.equal(getChange(history, 1, "ipv4"), "changed");
});

function check(minute, ipv4 = "203.0.113.16", ipv6 = "2001:db8::1") {
  function result(address) {
    return address ? { status: "verified", address, lookupMs: 72 } : { status: "timeout", lookupMs: 6500 };
  }
  return {
    checkedAt: new Date(Date.UTC(2026, 11, 18, 0, minute)).toISOString(),
    addresses: { ipv4: result(ipv4), ipv6: result(ipv6) },
  };
}

test("retains the newest 20 checks in order", () => {
  let saved = [];
  for (let minute = 0; minute <= historyLimit; minute++) saved = addCheck(saved, check(minute));
  assert.equal(saved.length, historyLimit);
  assert.deepEqual(saved[0], check(historyLimit));
  assert.deepEqual(saved.at(-1), check(1));
});

test("drops a duplicate timestamp when two tabs share a result", () => {
  const saved = check(1);
  assert.deepEqual(addCheck([saved], saved), [saved]);
});

test("handles absent, corrupt, and invalid saved data", () => {
  assert.deepEqual(decodeHistory(null), []);
  assert.deepEqual(decodeHistory("{"), []);
  const good = check(1);
  const bad = { ...check(2), checkedAt: "no timestamp" };
  assert.deepEqual(decodeHistory(JSON.stringify([bad, null, good])), [good]);
});

test("compares each family to its last verified result", () => {
  const saved = [check(3, "203.0.113.20"), check(2, null, null), check(1)];
  assert.equal(getChange(saved, 0, "ipv4"), "changed");
  assert.equal(getChange(saved, 0, "ipv6"), "unchanged");
  assert.equal(getChange(saved, 1, "ipv4"), null);
  assert.equal(getChange(saved, 2, "ipv6"), "first");
});
