// UTC-safe calendar arithmetic. mfg_date/best_before are date-only strings
// (YYYY-MM-DD) that parse as UTC midnight, but Date.prototype.setDate()
// operates in local time — mixing the two can land on the wrong calendar
// date across a daylight-saving transition. Always do this arithmetic in UTC.

/** Oasis Trace operations calendar (factory / reports default). */
export const TRACE_OPERATIONS_TIME_ZONE = "Asia/Kolkata";

/** Calendar date (YYYY-MM-DD) for an instant in the given IANA time zone. */
export function calendarDateInTimeZone(timeZone: string, instant: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

export function addCalendarDays(dateYmd: string, days: number): string {
  const cursor = new Date(`${dateYmd}T00:00:00.000Z`);
  cursor.setUTCDate(cursor.getUTCDate() + days);
  return cursor.toISOString().slice(0, 10);
}

export function computeBestBefore(mfgDate: string, shelfLifeDays: number): string {
  return addCalendarDays(mfgDate, shelfLifeDays);
}
