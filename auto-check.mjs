import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { addCheck, historyLimit, isCheck } from "./public/history.mjs";
import { isScheduleSettings, scheduleDefaults } from "./public/schedule-settings.mjs";

const minuteMs = 60_000;

function scheduleSettings({ enabled, intervalMinutes }) {
  return { enabled, intervalMinutes };
}

export function createScheduleFile(directory, port) {
  const path = join(directory, `auto-check-${port}.json`);
  const temporaryPath = `${path}.${process.pid}.tmp`;

  return {
    async load() {
      let contents;
      try {
        contents = await readFile(path, "utf8");
      } catch (error) {
        if (error.code === "ENOENT") return undefined;
        throw error;
      }

      const saved = JSON.parse(contents);
      if (!isScheduleSettings(saved?.settings) || !Array.isArray(saved.history)) {
        throw new Error("Invalid auto-check data.");
      }
      return {
        settings: scheduleSettings(saved.settings),
        history: saved.history.filter(isCheck).slice(0, historyLimit),
      };
    },

    async save(state) {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      try {
        await writeFile(temporaryPath, JSON.stringify(state) + "\n", { mode: 0o600 });
        await rename(temporaryPath, path);
      } catch (error) {
        await unlink(temporaryPath).catch(() => {});
        throw error;
      }
    },
  };
}

export function createAutoCheck({
  check,
  initial,
  save = async () => {},
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  let state = initial ?? { settings: scheduleDefaults, history: [] };
  let writes = Promise.resolve();
  let started = false;
  let inProgress = false;
  let nextCheckAt = null;
  let lastError = null;
  let timer;

  function commit(update) {
    // Serialize updates so a completed check cannot overwrite newer settings.
    const change = writes.then(async () => {
      const next = update(state);
      if (next === state) return false;
      await save(next);
      state = next;
      return true;
    });
    writes = change.catch(() => {});
    return change;
  }

  function disarm() {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    nextCheckAt = null;
  }

  function arm() {
    disarm();
    if (!started || !state.settings.enabled || inProgress) return;
    const delay = state.settings.intervalMinutes * minuteMs;
    nextCheckAt = new Date(now() + delay).toISOString();
    timer = setTimer(run, delay);
    timer.unref?.();
  }

  async function run() {
    disarm();
    if (!started || !state.settings.enabled) return;
    inProgress = true;
    lastError = null;
    try {
      const result = await check();
      try {
        await commit((current) => ({ ...current, history: addCheck(current.history, result) }));
      } catch {
        lastError = "The automatic check result could not be saved.";
      }
    } catch {
      lastError = "The automatic check could not be completed.";
    } finally {
      inProgress = false;
      arm();
    }
  }

  function snapshot() {
    return {
      settings: state.settings,
      history: state.history,
      inProgress,
      nextCheckAt,
      lastError,
    };
  }

  return {
    start() {
      started = true;
      arm();
    },

    stop() {
      started = false;
      disarm();
    },

    snapshot,

    async configure(settings) {
      if (!isScheduleSettings(settings)) throw new TypeError("Invalid schedule settings.");
      const selected = scheduleSettings(settings);
      const changed = await commit((current) => (
        current.settings.enabled === selected.enabled &&
        current.settings.intervalMinutes === selected.intervalMinutes
          ? current
          : { ...current, settings: selected }
      ));
      if (changed) {
        lastError = null;
        arm();
      }
    },

    async clearHistory() {
      await commit((current) => current.history.length ? { ...current, history: [] } : current);
    },
  };
}
