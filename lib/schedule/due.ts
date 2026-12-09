/**
 * Scheduling (PRD §7.5 due-projects): a project is due when its daily
 * check_time, in its own time zone, falls in the current window.
 *
 * n8n calls every 15 minutes. With window=15, local minute-of-day is floored to
 * the window, so 03:00–03:14 local → window [03:00, 03:15) and a project with
 * check_time 03:00 (or 03:10) is due exactly once per day.
 */

/** Local minute-of-day (0–1439) for `now` in `timeZone`. */
export function localMinuteOfDay(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const hour = Number(parts.find((p) => p.type === "hour")?.value);
  const minute = Number(parts.find((p) => p.type === "minute")?.value);
  return hour * 60 + minute;
}

/** "03:00" or "03:00:00" → 180. Returns null if malformed. */
export function parseCheckTime(checkTime: string): number | null {
  const m = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(checkTime);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

export function isDue(
  checkTime: string,
  timeZone: string,
  now: Date,
  windowMinutes: number,
): boolean {
  const target = parseCheckTime(checkTime);
  if (target === null) return false;
  let local: number;
  try {
    local = localMinuteOfDay(now, timeZone);
  } catch {
    return false; // invalid time zone in the row
  }
  const start = Math.floor(local / windowMinutes) * windowMinutes;
  return target >= start && target < start + windowMinutes;
}
