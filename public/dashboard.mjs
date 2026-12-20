import { addCheck, decodeHistory, families, getChange, historyKey, historyLimit, isCheck, mergeHistory } from "./history.mjs";
import { isScheduleSettings, scheduleDefaults } from "./schedule-settings.mjs";

const runButton = document.querySelector("#run-check");
const runLabel = runButton.querySelector("span");
const closeButton = document.querySelector("#close-service");
const clearButton = document.querySelector("#clear-history");
const dialog = document.querySelector("#clear-dialog");
const shutdownDialog = document.querySelector("#shutdown-dialog");
const shutdownNotice = document.querySelector("#shutdown-notice");
const historyList = document.querySelector("#history-list");
const historyDescription = document.querySelector("#history-description");
const notice = document.querySelector("#notice");
const announcer = document.querySelector("#announcer");
const lastCheck = document.querySelector("#last-check");
const scheduleToggle = document.querySelector("#schedule-enabled");
const intervalField = document.querySelector("#schedule-interval");
const saveInterval = document.querySelector("#save-interval");
const scheduleStatus = document.querySelector("#schedule-status");
const scheduleError = document.querySelector("#schedule-error");
const serverPlatform = document.querySelector("#server-platform");
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
const names = { ipv4: "IPv4", ipv6: "IPv6" };
const changes = { first: "First result", unchanged: "Unchanged", changed: "Address changed" };
const failures = {
  timeout: "The lookup timed out.",
  network_error: "Could not reach the lookup service.",
  service_error: "The lookup service returned an error.",
  invalid_response: "The lookup service did not return a valid address.",
};

let storage;
let manualHistory = [];
let history = [];
let busy = false;
let closing = false;
let schedule = null;
let scheduleUnavailable = false;
let readingSchedule = false;
let writingSchedule = false;
let scheduleRevision = 0;
let editingInterval = false;
try {
  storage = window.localStorage;
  manualHistory = decodeHistory(storage.getItem(historyKey));
} catch {
  storage = null;
}

const cards = Object.fromEntries(families.map((family) => {
  const card = document.querySelector(`[data-family="${family}"]`);
  return [family, {
    status: card.querySelector("[data-status]"),
    address: card.querySelector("[data-address]"),
    detail: card.querySelector("[data-detail]"),
    change: card.querySelector("[data-change]"),
    copy: card.querySelector(".copy"),
  }];
}));

function setNotice(message = "") {
  notice.textContent = message;
  notice.hidden = !message;
}

function makeTime(date) {
  const time = document.createElement("time");
  time.dateTime = date;
  time.textContent = dateFormat.format(new Date(date));
  return time;
}

function render() {
  history = mergeHistory(manualHistory, schedule?.history ?? []);
  const latest = history[0];
  lastCheck.replaceChildren(...(latest ? ["Last checked ", makeTime(latest.checkedAt)] : ["No checks yet"]));
  for (const family of families) {
    const card = cards[family];
    const value = latest?.addresses[family];
    const verified = value?.status === "verified";
    card.status.parentElement.dataset.state = verified ? "verified" : value ? "failed" : "ready";
    card.status.textContent = verified ? "Verified" : value ? "Check failed" : "Ready";
    card.address.textContent = verified ? value.address : "—";
    card.detail.textContent = verified ? `${value.lookupMs} ms lookup time`
      : value ? failures[value.status]
        : `Run a check to see your ${names[family]} address.`;
    const change = getChange(history, 0, family);
    card.change.hidden = !change;
    card.change.textContent = change ? changes[change] : "";
    card.change.dataset.kind = change ?? "";
    card.copy.hidden = !verified;
    card.copy.querySelector("span").textContent = "Copy";
  }

  historyDescription.textContent = storage
    ? `Showing up to ${historyLimit} checks. Manual checks are saved in this browser and automatic checks on this device.`
    : `Showing up to ${historyLimit} checks. Manual checks are kept in this tab and automatic checks on this device.`;
  updateControls();
  document.querySelector("#history-empty").hidden = history.length > 0;
  historyList.hidden = history.length === 0;
  historyList.replaceChildren(...history.map(renderHistoryRow));
}

function renderHistoryRow(check, index) {
  const row = document.createElement("li");
  const timestamp = document.createElement("div");
  timestamp.className = "history-cell";
  const timeLabel = document.createElement("span");
  timeLabel.className = "eyebrow";
  timeLabel.textContent = "Checked at";
  const source = document.createElement("span");
  source.className = "history-source";
  source.textContent = check.source === "automatic" ? "Automatic" : "Manual";
  timestamp.append(timeLabel, makeTime(check.checkedAt), source);
  row.append(timestamp);

  for (const family of families) {
    const cell = document.createElement("div");
    cell.className = "history-cell";
    const label = document.createElement("span");
    label.className = "eyebrow";
    label.textContent = names[family];
    cell.append(label);

    const value = check.addresses[family];
    const verified = value.status === "verified";
    const result = document.createElement(verified ? "code" : "span");
    result.className = verified ? "history-address" : "history-failure";
    result.textContent = verified ? value.address : failures[value.status];
    cell.append(result);
    if (getChange(history, index, family) === "changed") {
      const marker = document.createElement("span");
      marker.className = "change pill";
      marker.dataset.kind = "changed";
      marker.textContent = changes.changed;
      cell.append(marker);
    }
    row.append(cell);
  }
  return row;
}

function updateControls() {
  runButton.disabled = busy || closing;
  closeButton.disabled = busy || closing || writingSchedule;
  clearButton.disabled = busy || closing || writingSchedule || history.length === 0;
}

function showScheduleError(message = "") {
  scheduleError.textContent = message;
  scheduleError.hidden = !message;
}

function renderSchedule() {
  const settings = schedule?.settings ?? scheduleDefaults;
  const disabled = !schedule || scheduleUnavailable || closing || writingSchedule;
  scheduleToggle.checked = settings.enabled;
  scheduleToggle.disabled = disabled;
  intervalField.disabled = disabled;
  if (!editingInterval) intervalField.value = String(settings.intervalMinutes);
  saveInterval.disabled = disabled || !editingInterval || intervalField.valueAsNumber === settings.intervalMinutes;
  serverPlatform.hidden = !schedule;
  if (schedule) serverPlatform.textContent = `Server OS · ${schedule.platform}`;

  if (closing) scheduleStatus.textContent = "Service is shutting down.";
  else if (writingSchedule) scheduleStatus.textContent = "Saving changes…";
  else if (scheduleUnavailable) scheduleStatus.textContent = "Schedule unavailable. Check that the local service is running.";
  else if (!schedule) scheduleStatus.textContent = "Loading the schedule…";
  else if (schedule.inProgress) {
    scheduleStatus.textContent = settings.enabled
      ? "An automatic check is running."
      : "Automatic checks are off. The current check is finishing.";
  } else if (!settings.enabled) scheduleStatus.textContent = "Automatic checks are off.";
  else if (schedule.nextCheckAt) {
    scheduleStatus.replaceChildren(
      ...(schedule.lastError ? [`${schedule.lastError} `] : []),
      "Next check ", makeTime(schedule.nextCheckAt),
    );
  } else scheduleStatus.textContent = "Automatic checks are on.";
}

function applySchedule(next) {
  const previous = schedule?.history ?? [];
  schedule = next;
  scheduleUnavailable = false;
  if (previous.length !== next.history.length ||
      previous.some((check, index) => check.checkedAt !== next.history[index].checkedAt)) render();
  renderSchedule();
}

async function requestSchedule(method = "GET", path = "/api/schedule", settings) {
  const options = { method, signal: AbortSignal.timeout(6000) };
  if (method !== "GET") {
    options.mode = "same-origin";
    options.referrerPolicy = "same-origin";
    options.headers = { "X-Connection-Check": "schedule" };
    if (settings) {
      options.headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(settings);
    }
  }
  const response = await fetch(path, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "The local service could not complete this request.");
  if (!isScheduleSettings(result.settings) || !Array.isArray(result.history) ||
      typeof result.platform !== "string" ||
      (result.nextCheckAt !== null && !Number.isFinite(Date.parse(result.nextCheckAt)))) {
    throw new Error("The local service returned an invalid schedule.");
  }
  return { ...result, history: result.history.filter(isCheck) };
}

async function refreshSchedule() {
  if (closing || readingSchedule || writingSchedule) return;
  readingSchedule = true;
  const revision = scheduleRevision;
  try {
    const next = await requestSchedule();
    if (revision === scheduleRevision && !closing) applySchedule(next);
  } catch {
    if (revision === scheduleRevision && !closing) {
      scheduleUnavailable = true;
      renderSchedule();
    }
  } finally {
    readingSchedule = false;
  }
}

async function changeSchedule(method, path, settings) {
  writingSchedule = true;
  scheduleRevision++;
  renderSchedule();
  updateControls();
  try {
    return await requestSchedule(method, path, settings);
  } finally {
    writingSchedule = false;
    renderSchedule();
    updateControls();
  }
}

scheduleToggle.addEventListener("change", async () => {
  if (!schedule || closing || writingSchedule) return;
  const enabled = scheduleToggle.checked;
  showScheduleError();
  try {
    applySchedule(await changeSchedule("POST", "/api/schedule", {
      ...schedule.settings, enabled,
    }));
    announcer.textContent = enabled ? "Automatic checks are on." : "Automatic checks are off.";
  } catch (error) {
    showScheduleError(`Could not update automatic checks. ${error.message}`);
  }
  if (document.activeElement === document.body) scheduleToggle.focus();
});

intervalField.addEventListener("input", () => {
  editingInterval = true;
  showScheduleError();
  renderSchedule();
});

document.querySelector("#schedule-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!schedule || closing || writingSchedule) return;
  const settings = { ...schedule.settings, intervalMinutes: intervalField.valueAsNumber };
  if (!isScheduleSettings(settings)) return;
  showScheduleError();
  try {
    const next = await changeSchedule("POST", "/api/schedule", settings);
    editingInterval = false;
    applySchedule(next);
    announcer.textContent = "Check interval saved.";
  } catch (error) {
    showScheduleError(`Could not save the interval. ${error.message}`);
  }
  if (document.activeElement === document.body) intervalField.focus();
});

function setBusy(value) {
  busy = value;
  runButton.classList.toggle("is-checking", value);
  runLabel.textContent = value ? "Checking…" : "Check connection";
  document.querySelector("#addresses").setAttribute("aria-busy", String(value));
  updateControls();
}

runButton.addEventListener("click", async () => {
  if (busy || closing) return;
  setBusy(true);
  setNotice();
  announcer.textContent = "Checking IPv4 and IPv6.";
  try {
    const response = await fetch("/api/check", {
      method: "POST",
      headers: { "X-Connection-Check": "1" },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error("Check failed");
    const result = await response.json();
    if (!isCheck(result)) throw new Error("Invalid check result");

    manualHistory = addCheck(manualHistory, result);
    try {
      storage?.setItem(historyKey, JSON.stringify(manualHistory));
    } catch {
      storage = null;
    }
    render();
    const verified = families.filter((family) => result.addresses[family].status === "verified");
    announcer.textContent = verified.length === 2 ? "Both addresses verified."
      : verified.length === 1 ? `${names[verified[0]]} address verified.`
        : "Neither address could be verified.";
  } catch {
    announcer.textContent = "";
    setNotice("The dashboard could not complete the check. Make sure the local server is running and try again.");
  } finally {
    setBusy(false);
  }
});

for (const family of families) {
  const { address, copy } = cards[family];
  let resetCopy;
  copy.addEventListener("click", async () => {
    const label = copy.querySelector("span");
    clearTimeout(resetCopy);
    try {
      await navigator.clipboard.writeText(address.textContent);
      label.textContent = "Copied";
      announcer.textContent = `${names[family]} address copied.`;
    } catch {
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(address);
        selection.removeAllRanges();
        selection.addRange(range);
        label.textContent = "Selected";
        announcer.textContent = `${names[family]} address selected. Use your device’s copy command.`;
      }
    }
    resetCopy = setTimeout(() => { label.textContent = "Copy"; }, 1800);
  });
}

closeButton.addEventListener("click", () => shutdownDialog.showModal());
document.querySelector("#cancel-shutdown").addEventListener("click", () => shutdownDialog.close());
document.querySelector("#confirm-shutdown").addEventListener("click", async () => {
  if (busy || closing) return;
  shutdownDialog.close();
  closing = true;
  renderSchedule();
  updateControls();
  setNotice();
  announcer.textContent = "Closing Connection Check.";

  try {
    const response = await fetch("/api/shutdown", {
      method: "POST",
      mode: "same-origin",
      // Keep the browser's Origin header on this local POST.
      referrerPolicy: "same-origin",
      headers: { "X-Connection-Check": "close" },
      signal: AbortSignal.timeout(5000),
    });
    if (response.status !== 202 || (await response.json()).status !== "shutting_down") {
      throw new Error("Shutdown not acknowledged");
    }
    shutdownNotice.hidden = false;
    shutdownNotice.focus();
  } catch {
    closing = false;
    renderSchedule();
    updateControls();
    setNotice("The dashboard could not confirm shutdown. Check whether the service is still running before trying again.");
    closeButton.focus();
  } finally {
    announcer.textContent = "";
  }
});

clearButton.addEventListener("click", () => dialog.showModal());
document.querySelector("#cancel-clear").addEventListener("click", () => dialog.close());
document.querySelector("#confirm-clear").addEventListener("click", async () => {
  dialog.close();
  setNotice();
  try {
    applySchedule(await changeSchedule("DELETE", "/api/schedule/history"));
  } catch {
    setNotice("The automatic checks could not be cleared. Make sure the local service is running and try again.");
    clearButton.focus();
    return;
  }
  try {
    storage?.removeItem(historyKey);
  } catch {
    storage = null;
    setNotice("History was cleared in this tab. The browser could not remove its saved copy.");
  }
  manualHistory = [];
  render();
  announcer.textContent = "Check history cleared.";
  runButton.focus();
});

window.addEventListener("storage", (event) => {
  if (event.storageArea !== storage || (event.key !== historyKey && event.key !== null)) return;
  manualHistory = decodeHistory(event.newValue);
  render();
});

render();
setBusy(false);
void refreshSchedule();
setInterval(() => {
  if (document.visibilityState === "visible") void refreshSchedule();
}, 10000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void refreshSchedule();
});
