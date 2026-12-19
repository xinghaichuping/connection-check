export const families = ["ipv4", "ipv6"];
export const historyLimit = 20;
export const historyKey = "connection-check.history.v1";

const statuses = new Set(["verified", "timeout", "network_error", "service_error", "invalid_response"]);

export function isCheck(value) {
  return Boolean(value &&
    typeof value.checkedAt === "string" &&
    Number.isFinite(Date.parse(value.checkedAt)) &&
    families.every((family) => {
      const entry = value.addresses?.[family];
      return entry &&
        statuses.has(entry.status) &&
        Number.isSafeInteger(entry.lookupMs) && entry.lookupMs >= 0 &&
        (entry.status !== "verified" ||
          (typeof entry.address === "string" && /^[0-9a-f.:]{2,45}$/i.test(entry.address)));
    }));
}

export function decodeHistory(saved) {
  try {
    const value = JSON.parse(saved ?? "[]");
    return Array.isArray(value) ? value.filter(isCheck).slice(0, historyLimit) : [];
  } catch {
    return [];
  }
}

export function addCheck(history, check) {
  return [check, ...history.filter((item) => item.checkedAt !== check.checkedAt)].slice(0, historyLimit);
}

export function getChange(history, index, family) {
  const current = history[index]?.addresses[family];
  if (current?.status !== "verified") return null;

  for (let older = index + 1; older < history.length; older++) {
    const previous = history[older].addresses[family];
    if (previous.status === "verified") {
      return previous.address === current.address ? "unchanged" : "changed";
    }
  }
  return "first";
}
