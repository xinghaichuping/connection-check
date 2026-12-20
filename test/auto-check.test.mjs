import assert from "node:assert/strict";
import { mkdtemp, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createAutoCheck, createScheduleFile } from "../auto-check.mjs";
import { isScheduleSettings, scheduleDefaults } from "../public/schedule-settings.mjs";

const minute = 60_000;
const startedAt = Date.UTC(2026, 11, 19, 12);
const verified = { status: "verified", address: "203.0.113.3", lookupMs: 15 };

function report(time) {
  return {
    checkedAt: new Date(time).toISOString(),
    addresses: { ipv4: verified, ipv6: { status: "network_error", lookupMs: 5 } },
  };
}

function harness(options = {}) {
  let time = startedAt;
  let checks = 0;
  const alarms = new Map();
  const scheduler = createAutoCheck({
    check: async () => {
      checks++;
      return report(time);
    },
    now: () => time,
    setTimer: (callback, delay) => {
      const id = Symbol();
      alarms.set(id, { callback, due: time + delay });
      return id;
    },
    clearTimer: (id) => alarms.delete(id),
    ...options,
  });
  scheduler.start();
  return {
    scheduler,
    get checks() { return checks; },
    get alarmCount() { return alarms.size; },
    advance(ms) {
      time += ms;
      const due = [...alarms.entries()].filter(([, alarm]) => alarm.due <= time);
      return Promise.all(due.map(([id, alarm]) => {
        alarms.delete(id);
        return alarm.callback();
      }));
    },
  };
}

test("accepts only booleans and whole-minute intervals from 1 to 1440", () => {
  assert.equal(isScheduleSettings(scheduleDefaults), true);
  assert.equal(isScheduleSettings({ enabled: true, intervalMinutes: 1 }), true);
  assert.equal(isScheduleSettings({ enabled: false, intervalMinutes: 1440 }), true);
  for (const intervalMinutes of [0, 1441, 1.5, "1", Infinity, undefined]) {
    assert.equal(isScheduleSettings({ enabled: true, intervalMinutes }), false);
  }
  assert.equal(isScheduleSettings({ enabled: "true", intervalMinutes: 5 }), false);
});

test("starts off, repeats when enabled, and cancels future checks when turned off", async () => {
  const clock = harness();
  const { scheduler } = clock;
  await clock.advance(5 * minute);
  assert.equal(clock.checks, 0);
  assert.equal(scheduler.snapshot().nextCheckAt, null);

  await scheduler.configure({ enabled: true, intervalMinutes: 2 });
  await clock.advance(minute);
  assert.equal(clock.checks, 0);
  await clock.advance(minute);
  assert.equal(clock.checks, 1);
  assert.equal(scheduler.snapshot().history.length, 1);
  assert.equal(scheduler.snapshot().nextCheckAt, new Date(startedAt + 9 * minute).toISOString());
  await clock.advance(2 * minute);
  assert.equal(clock.checks, 2);

  await scheduler.configure({ enabled: false, intervalMinutes: 2 });
  await clock.advance(10 * minute);
  assert.equal(clock.checks, 2);
  assert.equal(clock.alarmCount, 0);
});

test("an interval change reschedules one timer and does not overlap a running check", async () => {
  let finish;
  const gate = new Promise((resolve) => { finish = resolve; });
  const clock = harness({ check: () => gate });
  const { scheduler } = clock;
  await scheduler.configure({ enabled: true, intervalMinutes: 1 });
  await scheduler.configure({ enabled: true, intervalMinutes: 3 });
  assert.equal(clock.alarmCount, 1);
  await clock.advance(minute);
  assert.equal(scheduler.snapshot().inProgress, false);

  const pending = clock.advance(2 * minute);
  assert.equal(scheduler.snapshot().inProgress, true);
  assert.equal(clock.alarmCount, 0);
  await scheduler.configure({ enabled: true, intervalMinutes: 5 });
  assert.equal(clock.alarmCount, 0);
  finish(report(startedAt + 3 * minute));
  await pending;

  assert.equal(scheduler.snapshot().nextCheckAt, new Date(startedAt + 8 * minute).toISOString());
  scheduler.stop();
  assert.equal(clock.alarmCount, 0);
});

test("turning off an active schedule allows that check to finish without scheduling another", async () => {
  let finish;
  const gate = new Promise((resolve) => { finish = resolve; });
  const clock = harness({ check: () => gate });
  await clock.scheduler.configure({ enabled: true, intervalMinutes: 1 });
  const pending = clock.advance(minute);
  await clock.scheduler.configure({ enabled: false, intervalMinutes: 1 });
  finish(report(startedAt + minute));
  await pending;
  assert.equal(clock.scheduler.snapshot().history.length, 1);
  assert.equal(clock.alarmCount, 0);
});

test("retains settings across a failed save and retries after a failed automatic check", async () => {
  let rejectSave = true;
  let rejectCheck = true;
  const clock = harness({
    save: async () => {
      if (rejectSave) throw new Error("Disk unavailable");
    },
    check: async () => {
      if (rejectCheck) throw new Error("Unexpected lookup failure");
      return report(startedAt + minute);
    },
  });
  const settings = { enabled: true, intervalMinutes: 1 };
  await assert.rejects(clock.scheduler.configure(settings), /Disk unavailable/);
  assert.deepEqual(clock.scheduler.snapshot().settings, scheduleDefaults);
  assert.equal(clock.alarmCount, 0);
  rejectSave = false;

  await clock.scheduler.configure(settings);
  await clock.advance(minute);
  assert.match(clock.scheduler.snapshot().lastError, /could not be completed/);
  assert.equal(clock.alarmCount, 1);
  rejectCheck = false;
  await clock.advance(minute);
  assert.equal(clock.scheduler.snapshot().lastError, null);
  assert.equal(clock.scheduler.snapshot().history.length, 1);
});

test("restores the interval and automatic history from disk, and clears only the history", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "connection-check-schedule-"));
  t.after(async () => {
    await unlink(join(directory, "auto-check-4876.json")).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    await rmdir(directory);
  });
  const file = createScheduleFile(directory, 4876);
  assert.equal(await file.load(), undefined);
  const first = harness({ save: file.save });
  const settings = { enabled: true, intervalMinutes: 1 };
  await first.scheduler.configure(settings);
  for (let count = 0; count < 21; count++) await first.advance(minute);
  first.scheduler.stop();

  const saved = await file.load();
  assert.deepEqual(saved.settings, settings);
  assert.equal(saved.history.length, 20);
  const second = harness({ initial: saved, save: file.save });
  assert.equal(second.alarmCount, 1);
  assert.deepEqual(second.scheduler.snapshot().history, saved.history);
  await second.scheduler.clearHistory();
  assert.deepEqual(await file.load(), { settings, history: [] });
  assert.equal(await createScheduleFile(directory, 4877).load(), undefined);
  second.scheduler.stop();
});
