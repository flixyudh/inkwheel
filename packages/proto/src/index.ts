export * from './errors.js';
export * from './api.js';
export * from './messages.js';

/** Channel id helpers (chat). */
export function dmChannel(a: string, b: string): string {
  return a < b ? `dm:${a}:${b}` : `dm:${b}:${a}`;
}
export const CLIENT_VERSION = '1.0.0';

/** Age band from birth month and year at a date (the band moves up on the first day of the birth month). */
export function ageBandFor(year: number, month: number, now: Date): 'under13' | '13to15' | '16to17' | 'adult' {
  let age = now.getUTCFullYear() - year;
  if (now.getUTCMonth() + 1 < month) age--;
  if (age < 13) return 'under13';
  if (age < 16) return '13to15';
  if (age < 18) return '16to17';
  return 'adult';
}
