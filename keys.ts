import type { AccountFact, BudgetFact, ComputerFact } from "./facts";

/** The panel is one Tab stop: arrows, Home and End move between these rows, in reading order. */
export const accountStopKey = (account: { key: string }): string => `a:${account.key}`;
export const budgetStopKey = (fact: { key: string }): string => `b:${fact.key}`;
export const computerStopKey = (fact: { key: string }): string => `c:${fact.key}`;

/** The button an account list with nothing in it shows. */
export const CONNECT_STOP = "connect";

export function panelStops(
  accounts: readonly AccountFact[],
  computers: readonly ComputerFact[],
  budgets: readonly BudgetFact[],
  connect: boolean,
): string[] {
  const keys: string[] = connect ? [CONNECT_STOP] : [];
  for (const account of accounts) {
    if (account.limits.length > 0 || account.state === "sign-in") keys.push(accountStopKey(account));
  }
  for (const fact of budgets) keys.push(budgetStopKey(fact));
  for (const fact of computers) keys.push(computerStopKey(fact));
  return keys;
}

export function moveStop(stops: readonly string[], current: string | null, key: string): string | null {
  if (stops.length === 0) return null;
  const index = current === null ? -1 : stops.indexOf(current);
  if (index === -1) {
    if (key === "ArrowDown" || key === "Home") return stops[0];
    if (key === "ArrowUp" || key === "End") return stops[stops.length - 1];
    return null;
  }
  switch (key) {
    case "ArrowDown":
      return stops[Math.min(stops.length - 1, index + 1)];
    case "ArrowUp":
      return stops[Math.max(0, index - 1)];
    case "Home":
      return stops[0];
    case "End":
      return stops[stops.length - 1];
    default:
      return null;
  }
}
