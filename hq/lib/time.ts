/** Midnight in Auckland (NZST or NZDT) for a YYYY-MM-DD date, as a UTC Date. */
export function nzMidnight(day: string): Date {
  const guess = new Date(`${day}T00:00:00Z`);
  const local = new Date(guess.toLocaleString("en-US", { timeZone: "Pacific/Auckland" }));
  const utc = new Date(guess.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(guess.getTime() - (local.getTime() - utc.getTime()));
}
