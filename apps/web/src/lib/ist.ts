// India Standard Time has no daylight saving, so a fixed offset is exact.
const IST_OFFSET_MS = 5.5 * 60 * 60_000;

/** UTC timestamp -> value for <input type="datetime-local">, shown in IST whatever the device time zone. */
export function utcToIstInput(utcIso: string): string {
  return new Date(Date.parse(utcIso) + IST_OFFSET_MS).toISOString().slice(0, 16);
}

/** <input type="datetime-local"> value entered as IST -> UTC timestamp. */
export function istInputToUtc(value: string): string {
  return new Date(`${value.slice(0, 16)}:00+05:30`).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Opens immediately so a walkthrough using sample documents can demonstrate collection. */
export function demoPickupWindow(hours: number) {
  const now = Date.now();
  return {
    start: utcToIstInput(new Date(now).toISOString()),
    end: utcToIstInput(new Date(now + hours * 60 * 60_000).toISOString()),
  };
}

/** November to February, when fog and cold waves hit the northern plains. */
export function isWinter(utcIso: string): boolean {
  return ['11', '12', '01', '02'].includes(utcToIstInput(utcIso).slice(5, 7));
}

export function formatIst(utcIso: string): string {
  const formatted = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(new Date(utcIso));
  return `${formatted} IST`;
}

/** ISO calendar date (no time zone) -> readable date, e.g. "Mon, 19 January 2026". */
export function formatCalendarDate(isoDate: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${isoDate}T00:00:00Z`));
}
