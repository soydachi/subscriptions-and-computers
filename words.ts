import type {
  AccountFact,
  BudgetFact,
  ComputerFact,
  ComputerState,
  DialFact,
  DialKind,
  Level,
  LimitFact,
} from "./facts";
import { levelOf } from "./facts.ts";

const MINUTE = 60_000;
const GB = 1_000_000_000;
const GIB = 1024 ** 3;

export const WORDS = {
  subscriptions: "Subscriptions",
  budgets: "Budgets",
  left: "left",
  resets: "resets",
  computer: "Computer",
  computers: "Computers",
  inUse: "in use",
  memory: "Memory",
  disk: "Disk",
  signInAgain: "Sign in again",
  noAccountsRead: "Infinitary has not read your accounts yet.",
  noAccounts: "Connect an account to see its limits and resets here.",
  openSettings: "Open Settings",
  noComputersRead: "Infinitary has not read your computers yet.",
  unknown: "Unknown",
  memoryShort: "Memory is short",
  memoryAtLimit: "Memory at limit",
  memoryHigh: "Memory almost full",
  heavyLoad: "Heavy load",
  busy: "Busy",
  lightLoad: "Light load",
  noAnswer: "No answer",
  outOfReach: "Out of reach",
  needsUpdate: "Needs an update",
  notReadYet: "Not read yet",
} as const;

/** "12m", "4h 40m", "2d 22h": the second unit goes once the first has two digits. */
export function span(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / MINUTE));
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return `${hours}h${rest ? ` ${rest}m` : ""}`;
  }
  const hours = Math.floor(minutes / 1440);
  const restHours = Math.floor((minutes % 1440) / 60);
  return `${hours}d${restHours ? ` ${restHours}h` : ""}`;
}

/** "46m ago", "3h ago", "2d ago". */
export function ago(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / MINUTE));
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / 1440)}d ago`;
}

/** "26%", "<1%", "0%". */
export function pct(value: number): string {
  return value > 0 && value < 1 ? "<1%" : `${Math.round(value)}%`;
}

// --- subscriptions ---------------------------------------------------------

/**
 * A limit's name. Grok reports one shared allowance and a share of it for each
 * product, all over the same period, so the shared one is named by its length
 * and the API share by who uses it.
 */
export function limitLabel(limit: LimitFact): string {
  const raw = limit.rawLabel.trim();
  const key = raw.toLowerCase();
  const days = (limit.windowSeconds ?? 0) / 86_400;
  if (limit.provider === "grok" && limit.windowId === "credits" && days >= 6) {
    return days >= 27 ? "Whole month" : "Whole week";
  }
  if (limit.provider === "grok" && limit.windowId === "product:api") return "Apps only";
  if (key === "session" && days >= 27) return "Monthly";
  if (key === "session" && days >= 6) return "Weekly";
  const group = /^weekly \((.+)\)$/i.exec(raw) ?? /^(.+) weekly$/i.exec(raw);
  if (group) {
    const models = group[1].split(/,\s*/);
    return models.length > 1
      ? `${models.slice(0, -1).join(", ")} and ${models[models.length - 1]}`
      : `${models[0]} weekly`;
  }
  if (raw === "") return limit.windowId;
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/**
 * The short words on a limit line, kept to one line in the panel's label
 * column. The full limitLabel stays in the row's accessible name and title.
 */
export function limitShortLabel(limit: LimitFact): string {
  const full = limitLabel(limit);
  const key = full.toLowerCase();
  if (key === "premium requests") return "Premium";
  if (key === "claude and gpt") return "Claude, GPT";
  if (key === "gemini and orchestrator" || key === "gemini weekly" || key === "gemini") return "Gemini";
  return full;
}

/** The words on the right of an account row that has no limit to show. */
export function accountStateLabel(account: AccountFact): string {
  switch (account.state) {
    case "sign-in":
      return WORDS.signInAgain;
    case "not-measured":
      return "Limits not read";
    case "no-limit":
      return "No limit reported";
    default:
      return "Not read this time";
  }
}

/** An account's title: its whole name, and the age of figures drawn gray because they are old. */
export function accountTitle(account: AccountFact): string {
  if (account.state !== "old" || account.ageMs === undefined) return account.name;
  return `${account.name}, read ${ago(account.ageMs)}`;
}

export function signInLabel(account: AccountFact): string {
  return `${account.name}: sign in again`;
}

/** The time column of a folded account row. */
export function accountClosedTime(account: AccountFact): string {
  if (account.state === "old") return account.ageMs !== undefined ? ago(account.ageMs) : "";
  return account.lowest?.resetsInMs !== undefined ? span(account.lowest.resetsInMs) : "";
}

/** The time column of one open limit: its reset, or blank when it has none. */
export function limitTime(limit: LimitFact): string {
  return limit.resetsInMs !== undefined ? span(limit.resetsInMs) : "";
}

/** One spoken sentence for an account row. */
export function accountSentence(account: AccountFact): string {
  if (account.lowest === null) return `${account.name}: ${accountStateLabel(account)}.`;
  const low = account.lowest;
  const when =
    account.state === "old"
      ? account.ageMs !== undefined
        ? `, read ${ago(account.ageMs)}`
        : ", read earlier"
      : low.resetsInMs !== undefined
        ? `, resets in ${span(low.resetsInMs)}`
        : "";
  return `${account.name}: ${limitLabel(low)} ${pct(low.left)} left${when}.`;
}

// --- spending budgets ------------------------------------------------------

/** What a budget measures, in words that fit any account: the period the app set. */
export function budgetMeasure(fact: BudgetFact): string {
  switch (fact.period) {
    case "day":
      return "Daily budget";
    case "week":
      return "Weekly budget";
    case "month":
      return "Monthly budget";
    default:
      return "Budget";
  }
}

/** A budget's period alone, for its line under the Budgets heading. */
export function budgetShortMeasure(fact: BudgetFact): string {
  return budgetMeasure(fact).replace(" budget", "");
}

/** What the share of a budget means, shown in the row a person opens. */
export const BUDGET_DETAIL = "Infinitary counts this against the budget you set. It is not the provider's balance.";

export function budgetTime(fact: BudgetFact): string {
  if (fact.state === "unknown") return "";
  if (fact.state === "old") return fact.ageMs !== undefined ? ago(fact.ageMs) : "";
  return fact.resetsInMs !== undefined ? span(fact.resetsInMs) : "";
}

/** One spoken sentence for a budget row. */
export function budgetSentence(fact: BudgetFact): string {
  const measure = budgetMeasure(fact);
  if (fact.state === "unknown") {
    const detail = fact.detail !== undefined ? ` ${fact.detail}` : "";
    return `${fact.name}: ${measure} unknown.${detail}`;
  }
  const when =
    fact.state === "old"
      ? fact.ageMs !== undefined
        ? `, read ${ago(fact.ageMs)}`
        : ", read earlier"
      : fact.resetsInMs !== undefined
        ? `, resets in ${span(fact.resetsInMs)}`
        : "";
  return `${fact.name}: ${measure} ${pct(fact.left ?? 0)} left${when}.`;
}

// --- computers -------------------------------------------------------------

export function dialLabel(kind: DialKind): string {
  return kind === "disk" ? WORDS.disk : kind.toUpperCase();
}

export function dialText(dial: DialFact): string {
  if (dial.word === "limit") return "Limit";
  if (dial.word === "short") return "Short";
  if (dial.value === null) return "\u2013";
  return pct(dial.value);
}

function dialSaid(dial: DialFact): string {
  if (dial.word === "limit") return "at its limit";
  if (dial.word === "short") return "short";
  if (dial.value === null) return "unknown";
  return `${pct(dial.value)} in use`;
}

function reasonWord(reason: NonNullable<ComputerFact["reason"]>): string {
  switch (reason) {
    case "missing":
      return WORDS.notReadYet;
    case "out-of-reach":
      return WORDS.outOfReach;
    case "unsupported":
      return WORDS.needsUpdate;
    default:
      return WORDS.noAnswer;
  }
}

function stateWord(state: ComputerState, fact: ComputerFact): string {
  switch (state) {
    case "memory-limit":
      return WORDS.memoryAtLimit;
    case "disk-low":
    case "disk-mid":
      return fact.disk ? `${Math.round(fact.disk.freeBytes / GB)} GB of disk left` : WORDS.noAnswer;
    case "memory-short":
      return WORDS.memoryShort;
    case "memory-high":
      return WORDS.memoryHigh;
    case "heavy":
      return WORDS.heavyLoad;
    case "busy":
      return WORDS.busy;
    case "light":
      return WORDS.lightLoad;
  }
}

/** The computer's word, worst fact first. */
export function computerWord(fact: ComputerFact): string {
  if (fact.condition === "old") return `Read ${ago(fact.ageMs ?? 0)}`;
  if (fact.condition === "unread" || fact.state === undefined) {
    return reasonWord(fact.reason ?? "missing");
  }
  return stateWord(fact.state, fact);
}

/** One spoken sentence for a computer row: its word and every gauge. */
export function computerSentence(fact: ComputerFact): string {
  const dials = fact.dials.map((dial) => `${dialLabel(dial.kind)} ${dialSaid(dial)}`).join(", ");
  return `${fact.name}: ${computerWord(fact)}. ${dials}.`;
}

export function memoryDetail(fact: ComputerFact): string {
  if (!fact.memory || fact.memory.totalBytes <= 0) return WORDS.unknown;
  const total = Math.round(fact.memory.totalBytes / GIB);
  if (fact.memory.short) return `${total} GB, no figure while it is short`;
  if (fact.memory.usedBytes === undefined) return WORDS.unknown;
  return `${(fact.memory.usedBytes / GIB).toFixed(1)} of ${total} GB in use`;
}

export function diskDetail(fact: ComputerFact): string {
  if (!fact.disk) return WORDS.unknown;
  return `${Math.round(fact.disk.freeBytes / GB)} of ${Math.round(fact.disk.totalBytes / GB)} GB left`;
}

// --- folded header ---------------------------------------------------------

export type SummaryTone = "ok" | "warn" | "danger";
export type FoldedSummary = { text: string; tone: SummaryTone };

type SummaryLimit = {
  name: string;
  left: number;
  old: boolean;
  ageMs?: number;
};

function summaryLimits(accounts: readonly AccountFact[], budgets: readonly BudgetFact[]): SummaryLimit[] {
  const limits: SummaryLimit[] = [];
  for (const { name, lowest, state, ageMs } of accounts) {
    if (lowest !== null) limits.push({ name, left: lowest.left, old: state === "old", ageMs });
  }
  for (const { name, left, state, ageMs } of budgets) {
    if (left !== undefined) limits.push({ name, left, old: state === "old", ageMs });
  }
  return limits.sort((one, other) => one.left - other.left);
}

const STRAIN: Partial<Record<Level, number>> = { low: 2, mid: 1 };

/** The computer in the most trouble, the first one listed on a tie; one with old figures has no say. */
function worstComputer(computers: readonly ComputerFact[]): ComputerFact | undefined {
  let worst: ComputerFact | undefined;
  for (const computer of computers) {
    if (computer.condition !== "reading") continue;
    const more = (STRAIN[computer.tone] ?? 0) - (worst ? (STRAIN[worst.tone] ?? 0) : -1);
    if (more > 0 || (more === 0 && computer.state === "busy" && worst?.state === "light")) worst = computer;
  }
  return worst;
}

/** What the folded panel says in its title's place, starting with the worst fact. */
export function summaryLine(
  accounts: readonly AccountFact[],
  computers: readonly ComputerFact[],
  budgets: readonly BudgetFact[],
): FoldedSummary | null {
  const limits = summaryLimits(accounts, budgets);
  const lowest = limits[0];
  const signIn = accounts.find((account) => account.state === "sign-in");
  const usedUp = limits.filter((limit) => limit.left < 1).length;

  let limitText = "";
  if (signIn) limitText = `${signIn.name} needs a sign-in`;
  else if (usedUp > 1) limitText = `${usedUp} accounts used up`;
  else if (lowest) limitText = `${lowest.name} ${pct(lowest.left)} left`;
  else if (accounts.length > 0) limitText = "No limits read";
  if (!signIn && lowest?.old && lowest.ageMs !== undefined) limitText += `, ${ago(lowest.ageMs)}`;

  const computer = worstComputer(computers);
  const strained = computer !== undefined && STRAIN[computer.tone] !== undefined;
  let computerText = "";
  if (computer && (strained || computer.state === "busy")) {
    const word = computerWord(computer);
    if (computers.length > 1) computerText = `${computer.name}: ${word.charAt(0).toLowerCase()}${word.slice(1)}`;
    else computerText = strained ? word : "Computer busy";
  }

  const parts = strained ? [computerText, limitText] : [limitText, signIn ? "" : computerText];
  const text = parts.filter((part) => part !== "").join(", ");
  if (text === "") return null;

  const level = lowest ? levelOf(lowest.left) : "ok";
  const danger = signIn !== undefined || computer?.tone === "low" || level === "low";
  return { text, tone: danger ? "danger" : strained || level === "mid" ? "warn" : "ok" };
}
