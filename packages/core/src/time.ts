/** Date helpers in a player's time zone (missions refresh at 00:00 local). */
export function localDate(tz: string, at = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

/** The Monday (local) of the week containing `at`, as YYYY-MM-DD. */
export function localWeekStart(tz: string, at = new Date()): string {
  const d = new Date(`${localDate(tz, at)}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

/** Next local midnight as an absolute time (approximate across DST, exact for Asia zones). */
export function nextLocalMidnight(tz: string, at = new Date()): Date {
  const today = localDate(tz, at);
  for (let h = 1; h <= 48; h++) {
    const t = new Date(at.getTime() + h * 3600000);
    if (localDate(tz, t) !== today) {
      // Walk back to the exact minute.
      let lo = at.getTime() + (h - 1) * 3600000;
      let hi = t.getTime();
      while (hi - lo > 60000) {
        const mid = Math.floor((lo + hi) / 2);
        if (localDate(tz, new Date(mid)) === today) lo = mid;
        else hi = mid;
      }
      return new Date(hi);
    }
  }
  return new Date(at.getTime() + 86400000);
}

export function monthKey(at = new Date()): string {
  return at.toISOString().slice(0, 7);
}

export function isoWeek(at = new Date()): string {
  const d = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((d.getTime() - firstThursday.getTime()) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${d.getUTCFullYear()}W${String(week).padStart(2, '0')}`;
}
