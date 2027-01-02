import type { Gameday, Match } from "./plan-types";

/** UTC calendar date key used by schedule grouping and orphan match kickoffs. */
export function scheduleDateKey(value: Date | string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime()))
    return "";
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

/** Date keys for every match, using its gameday date or the kickoff date when orphaned. */
export function collectMatchDateKeys(gamedays: Gameday[], matches: Record<string, Match>) {
  const keys: string[] = [];
  const assigned = new Set<string>();
  for (const gameday of gamedays) {
    for (const matchId of gameday.matchIds) {
      if (!matches[matchId] || assigned.has(matchId))
        continue;
      assigned.add(matchId);
      keys.push(gameday.date);
    }
  }
  for (const match of Object.values(matches)) {
    if (assigned.has(match.id))
      continue;
    const key = scheduleDateKey(match.time);
    if (key)
      keys.push(key);
  }
  return keys;
}

/** Target date only when past matches precede today or the earliest future match. */
export function selectCurrentMatchDate(matchDates: Iterable<string>, now: Date = new Date()) {
  const today = scheduleDateKey(now);
  if (!today)
    return null;
  const dates = [...matchDates].filter(Boolean);
  if (!dates.some(date => date < today))
    return null;
  if (dates.includes(today))
    return today;
  let next: string | null = null;
  for (const date of dates) {
    if (date > today && (!next || date < next))
      next = date;
  }
  return next;
}
