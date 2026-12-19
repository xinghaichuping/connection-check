import { addCheck, decodeHistory, families, getChange, historyKey, historyLimit, isCheck } from "./history.mjs";

const runButton = document.querySelector("#run-check");
const runLabel = runButton.querySelector("span");
const clearButton = document.querySelector("#clear-history");
const dialog = document.querySelector("#clear-dialog");
const historyList = document.querySelector("#history-list");
const historyDescription = document.querySelector("#history-description");
const notice = document.querySelector("#notice");
const announcer = document.querySelector("#announcer");
const lastCheck = document.querySelector("#last-check");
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
let history = [];
let busy = false;
try {
  storage = window.localStorage;
  history = decodeHistory(storage.getItem(historyKey));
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
    ? `The last ${historyLimit} checks are saved in this browser.`
    : `Up to ${historyLimit} checks are kept while this tab is open.`;
  clearButton.disabled = busy || history.length === 0;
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
  timestamp.append(timeLabel, makeTime(check.checkedAt));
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

function setBusy(value) {
  busy = value;
  runButton.disabled = value;
  runButton.classList.toggle("is-checking", value);
  runLabel.textContent = value ? "Checking…" : "Check connection";
  document.querySelector("#addresses").setAttribute("aria-busy", String(value));
  clearButton.disabled = value || history.length === 0;
}

runButton.addEventListener("click", async () => {
  if (busy) return;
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

    history = addCheck(history, result);
    try {
      storage?.setItem(historyKey, JSON.stringify(history));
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

clearButton.addEventListener("click", () => dialog.showModal());
document.querySelector("#cancel-clear").addEventListener("click", () => dialog.close());
document.querySelector("#confirm-clear").addEventListener("click", () => {
  dialog.close();
  setNotice();
  try {
    storage?.removeItem(historyKey);
  } catch {
    storage = null;
    setNotice("History was cleared in this tab. The browser could not remove its saved copy.");
  }
  history = [];
  render();
  announcer.textContent = "Check history cleared.";
  runButton.focus();
});

window.addEventListener("storage", (event) => {
  if (event.storageArea !== storage || (event.key !== historyKey && event.key !== null)) return;
  history = decodeHistory(event.newValue);
  render();
});

render();
setBusy(false);
