import { DateTime } from "luxon";
import type { TradingScheduleConfig } from "./types.js";

export interface Clock {
  now(): number;
}

export const systemClock: Clock = {
  now: () => Date.now(),
};

export interface ScheduleEvaluation {
  isOpen: boolean;
  reason: "OPEN" | "OUTSIDE_HOURS" | "NON_TRADING_DAY";
  sessionStatus: "SESSION OPEN" | "SESSION CLOSED";
  localTimeFormatted: string;
  localDateFormatted: string;
  timezone: string;
  weekday: number;
}

function parseHmToMinutes(hm: string): number {
  const [hStr, mStr] = hm.split(":");
  const h = Number.parseInt(hStr ?? "0", 10);
  const m = Number.parseInt(mStr ?? "0", 10);
  return h * 60 + m;
}

/**
 * Evaluates whether `timestampMs` is inside the configured trading schedule.
 * Uses `startTime` INCLUSIVE and `endTime` EXCLUSIVE in the configured IANA timezone
 * (default: Asia/Kolkata, Mon-Fri 08:00–19:00). Never relies on server local timezone.
 */
export function evaluateTradingSchedule(
  timestampMs: number,
  config: TradingScheduleConfig
): ScheduleEvaluation {
  const tz = config.timezone || "Asia/Kolkata";
  const dt = DateTime.fromMillis(timestampMs, { zone: tz });

  if (!dt.isValid) {
    throw new Error(`Invalid timezone or timestamp: tz=${tz}, ts=${timestampMs}`);
  }

  const weekday = dt.weekday; // 1 = Monday .. 7 = Sunday
  const isTradingDay = config.tradingDays.includes(weekday);

  const currentMinutes = dt.hour * 60 + dt.minute;
  const startMinutes = parseHmToMinutes(config.startTime);
  const endMinutes = parseHmToMinutes(config.endTime);

  const inWindow = currentMinutes >= startMinutes && currentMinutes < endMinutes;
  const isOpen = isTradingDay && inWindow;

  let reason: ScheduleEvaluation["reason"] = "OPEN";
  if (!isTradingDay) {
    reason = "NON_TRADING_DAY";
  } else if (!inWindow) {
    reason = "OUTSIDE_HOURS";
  }

  return {
    isOpen,
    reason,
    sessionStatus: isOpen ? "SESSION OPEN" : "SESSION CLOSED",
    localTimeFormatted: dt.toFormat("hh:mm:ss a 'IST'"),
    localDateFormatted: dt.toFormat("ccc, dd LLL yyyy"),
    timezone: tz,
    weekday,
  };
}

export function formatTimestampInZone(
  timestampMs: number,
  timezone = "Asia/Kolkata",
  format = "dd LLL yyyy, hh:mm:ss a"
): string {
  const dt = DateTime.fromMillis(timestampMs, { zone: timezone });
  if (!dt.isValid) return new Date(timestampMs).toISOString();
  const label = timezone === "Asia/Kolkata" ? " IST" : ` ${dt.zoneName ?? ""}`;
  return `${dt.toFormat(format)}${label}`;
}
