// Celeste was born in May 2005; the age goes up on May 1st (the whole of May
// is birthday month). Shared by the build (initial HTML) and src/scripts/age.ts.

export const BIRTH_YEAR = 2005;
export const BIRTH_MONTH = 5; // May, 1-based

export function ageOn(date: Date = new Date()): number {
  return date.getFullYear() - BIRTH_YEAR - (date.getMonth() + 1 < BIRTH_MONTH ? 1 : 0);
}

export function isBirthdayMonth(date: Date = new Date()): boolean {
  return date.getMonth() + 1 === BIRTH_MONTH;
}
