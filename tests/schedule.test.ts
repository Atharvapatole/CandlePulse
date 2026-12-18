import { describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import {
  DEFAULT_AGENT_SETTINGS,
  evaluateTradingSchedule,
} from "@candlepulse/core";

function istMillis(year: number, month: number, day: number, hour: number, minute: number): number {
  return DateTime.fromObject(
    { year, month, day, hour, minute, second: 0 },
    { zone: "Asia/Kolkata" }
  ).toMillis();
}

describe("IST Trading Schedule (Tests 11–16)", () => {
  // Dec 14, 2026 = Monday; Dec 18, 2026 = Friday; Dec 19 = Saturday; Dec 20 = Sunday
  it("11. Monday 07:59 IST: reject", () => {
    const res = evaluateTradingSchedule(istMillis(2026, 12, 14, 7, 59), DEFAULT_AGENT_SETTINGS);
    expect(res.isOpen).toBe(false);
    expect(res.sessionStatus).toBe("SESSION CLOSED");
  });

  it("12. Monday 08:00 IST: accept (inclusive start)", () => {
    const res = evaluateTradingSchedule(istMillis(2026, 12, 14, 8, 0), DEFAULT_AGENT_SETTINGS);
    expect(res.isOpen).toBe(true);
    expect(res.sessionStatus).toBe("SESSION OPEN");
  });

  it("13. Friday 18:59 IST: accept", () => {
    const res = evaluateTradingSchedule(istMillis(2026, 12, 18, 18, 59), DEFAULT_AGENT_SETTINGS);
    expect(res.isOpen).toBe(true);
    expect(res.sessionStatus).toBe("SESSION OPEN");
  });

  it("14. Friday 19:00 IST: reject (exclusive end)", () => {
    const res = evaluateTradingSchedule(istMillis(2026, 12, 18, 19, 0), DEFAULT_AGENT_SETTINGS);
    expect(res.isOpen).toBe(false);
    expect(res.sessionStatus).toBe("SESSION CLOSED");
  });

  it("15. Saturday: reject", () => {
    const res = evaluateTradingSchedule(istMillis(2026, 12, 19, 12, 0), DEFAULT_AGENT_SETTINGS);
    expect(res.isOpen).toBe(false);
    expect(res.reason).toBe("NON_TRADING_DAY");
  });

  it("16. Sunday: reject", () => {
    const res = evaluateTradingSchedule(istMillis(2026, 12, 20, 12, 0), DEFAULT_AGENT_SETTINGS);
    expect(res.isOpen).toBe(false);
    expect(res.reason).toBe("NON_TRADING_DAY");
  });
});
