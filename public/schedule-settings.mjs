export const scheduleDefaults = Object.freeze({ enabled: false, intervalMinutes: 15 });
export const scheduleRange = Object.freeze({ min: 1, max: 1440 });

export function isScheduleSettings(value) {
  return typeof value?.enabled === "boolean" &&
    Number.isInteger(value.intervalMinutes) &&
    value.intervalMinutes >= scheduleRange.min &&
    value.intervalMinutes <= scheduleRange.max;
}
