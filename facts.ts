import type {
  PanelComputerResourceReading,
  PanelQuotaProvider,
  PanelQuotaSnapshot,
  PanelQuotaWindow,
} from "@infinitary/contracts";

/**
 * What the readings say, without words or drawing. One set of facts feeds the
 * rows, the spoken sentences and the folded header line.
 */

const MINUTE = 60_000;
export const ACCOUNT_OLD_AFTER = 30 * MINUTE;
export const COMPUTER_OLD_AFTER = 2 * MINUTE;
export const CPU_WINDOW = MINUTE;
const GB = 1_000_000_000;
export const DISK_LOW_BYTES = 10 * GB;
export const DISK_MID_BYTES = 20 * GB;
/** A share of memory in use that is worth a warning where the computer reports no pressure level. */
export const MEMORY_HIGH_PERCENT = 90;

/** The window id the app gives a spending budget's one reading (SPEND_WINDOW_ID). */
export const BUDGET_WINDOW_ID = "budget";
/** The app's provider namespace for custom API connections, whatever a connection is called. */
const CUSTOM_API_PREFIX = "fm-custom-";

export type Level = "ok" | "mid" | "low" | "old" | "none";

export type BudgetPeriod = "day" | "week" | "month";

export function levelOf(left: number): "ok" | "mid" | "low" {
  return left < 20 ? "low" : left < 50 ? "mid" : "ok";
}

// --- subscriptions ---------------------------------------------------------

export type AccountState = "read" | "old" | "sign-in" | "not-measured" | "no-limit" | "not-read";

export type LimitFact = {
  id: string;
  provider: string;
  windowId: string;
  rawLabel: string;
  windowSeconds?: number;
  left: number;
  level: Level;
  resetsInMs?: number;
};

export type AccountFact = {
  key: string;
  /** The whole name, for speech and titles. */
  name: string;
  service: string;
  /** Which of several accounts with one provider this is; absent when there is only one. */
  holder?: string;
  state: AccountState;
  ageMs?: number;
  detail?: string;
  limits: LimitFact[];
  lowest: LimitFact | null;
};

const GROUP_WEEKLY = /^weekly \((.+)\)$/i;
const TRAILING_WEEKLY = /^(.+) weekly$/i;

const isScopedWindow = (window: PanelQuotaWindow): boolean => {
  const label = window.label.trim();
  return GROUP_WEEKLY.test(label) || TRAILING_WEEKLY.test(label);
};

const windowLength = (window: PanelQuotaWindow): number => window.windowSeconds ?? Number.MAX_SAFE_INTEGER;

/** Shortest window first, and a window for one model after the general one of its length. */
export function orderedWindows(windows: PanelQuotaWindow[]): PanelQuotaWindow[] {
  return windows
    .map((window, index) => ({ window, index }))
    .sort(
      (one, other) =>
        Number(isScopedWindow(one.window)) - Number(isScopedWindow(other.window)) ||
        windowLength(one.window) - windowLength(other.window) ||
        one.index - other.index,
    )
    .map(({ window }) => window);
}

export function lowestLimit(limits: readonly LimitFact[]): LimitFact | null {
  let low: LimitFact | null = null;
  for (const limit of limits) if (low === null || limit.left < low.left) low = limit;
  return low;
}

type AccountName = { name: string; service: string; holder?: string };

function accountName(row: PanelQuotaProvider, providers: readonly PanelQuotaProvider[]): AccountName {
  const several = providers.filter((other) => other.provider === row.provider).length > 1;
  if (!several || !row.accountLabel || row.accountLabel === row.label) return { name: row.label, service: row.label };
  return { name: `${row.label} · ${row.accountLabel}`, service: row.label, holder: row.accountLabel };
}

/**
 * A row's key: its provider and its place among that provider's accounts, so
 * connecting another provider never moves the rows a person folded.
 */
function rowKeys(rows: readonly PanelQuotaProvider[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const place = seen.get(row.provider) ?? 0;
    seen.set(row.provider, place + 1);
    return `${row.provider}:${place}`;
  });
}

export function budgetWindowOf(row: PanelQuotaProvider): PanelQuotaWindow | undefined {
  return (row.windows ?? []).find((window) => window.id === BUDGET_WINDOW_ID);
}

export function isBudgetRow(row: PanelQuotaProvider): boolean {
  return budgetWindowOf(row) !== undefined;
}

/** A custom API connection without a budget has no reading the panel draws. */
function isUnbudgetedApiRow(row: PanelQuotaProvider): boolean {
  return (
    row.provider.startsWith(CUSTOM_API_PREFIX) &&
    budgetWindowOf(row) === undefined &&
    (row.windows?.length ?? 0) === 0
  );
}

export function accountFacts(snapshot: PanelQuotaSnapshot, now: number): AccountFact[] {
  if (!snapshot) return [];
  const providers = snapshot.providers ?? [];
  const subscriptions = providers.filter((row) => !isBudgetRow(row) && !isUnbudgetedApiRow(row));
  const keys = rowKeys(subscriptions);
  return subscriptions.map((row, index) => {
    const key = keys[index];
    const windows = (row.windows ?? []).filter((window) => window.percentRemaining !== undefined);
    const limits: LimitFact[] = orderedWindows(windows).map((window, windowIndex) => ({
      id: `${key}:${window.id}:${windowIndex}`,
      provider: row.provider,
      windowId: window.id,
      rawLabel: window.label ?? "",
      ...(window.windowSeconds !== undefined ? { windowSeconds: window.windowSeconds } : {}),
      left: window.percentRemaining as number,
      level: levelOf(window.percentRemaining as number),
      ...(window.resetsAtMs !== undefined && window.resetsAtMs > now ? { resetsInMs: window.resetsAtMs - now } : {}),
    }));

    let state: AccountState;
    let ageMs: number | undefined;
    if (row.status === "auth_required") state = "sign-in";
    else if (row.status === "not_measured") state = "not-measured";
    else if (row.status === "ok" && limits.length === 0) state = "no-limit";
    else if (limits.length === 0) state = "not-read";
    else {
      ageMs = row.measuredAt !== undefined ? Math.max(0, now - row.measuredAt) : undefined;
      state = row.stale || (ageMs !== undefined && ageMs > ACCOUNT_OLD_AFTER) ? "old" : "read";
    }
    const shown = state === "read" || state === "old" ? limits : [];
    return {
      key,
      ...accountName(row, providers),
      state,
      ...(ageMs !== undefined ? { ageMs } : {}),
      ...(row.detail !== undefined ? { detail: row.detail } : {}),
      limits: shown,
      lowest: lowestLimit(shown),
    };
  });
}

// --- spending budgets ------------------------------------------------------

/**
 * An account given a spending budget has one window with id `budget`, whose
 * share is what is left of it. The reading carries no dollar amount, so the
 * panel shows the share and the renewal alone.
 */
export type BudgetFact = {
  key: string;
  name: string;
  state: "read" | "old" | "unknown";
  period?: BudgetPeriod;
  left?: number;
  level: Level;
  ageMs?: number;
  resetsInMs?: number;
  detail?: string;
};

function periodFromSeconds(windowSeconds: number | undefined): BudgetPeriod | undefined {
  if (windowSeconds === undefined || !Number.isFinite(windowSeconds) || windowSeconds <= 0) return undefined;
  const days = windowSeconds / 86_400;
  if (days <= 2) return "day";
  if (days <= 9) return "week";
  if (days <= 32) return "month";
  return undefined;
}

export function budgetFacts(snapshot: PanelQuotaSnapshot, now: number): BudgetFact[] {
  if (!snapshot) return [];
  const providers = snapshot.providers ?? [];
  const keys = rowKeys(providers);
  const facts: BudgetFact[] = [];
  providers.forEach((row, index) => {
    const window = budgetWindowOf(row);
    if (!window) return;
    const period = periodFromSeconds(window.windowSeconds);
    const base = {
      key: keys[index],
      name: accountName(row, providers).name,
      ...(period !== undefined ? { period } : {}),
    };
    const unknown = (): void => {
      facts.push({
        ...base,
        state: "unknown",
        level: "none",
        ...(row.detail !== undefined ? { detail: row.detail } : {}),
      });
    };
    if (row.status !== "ok") {
      unknown();
      return;
    }
    const left = window.percentRemaining;
    if (left === undefined || !Number.isFinite(left)) {
      unknown();
      return;
    }
    const ageMs = row.measuredAt !== undefined ? Math.max(0, now - row.measuredAt) : undefined;
    const old = row.stale || (ageMs !== undefined && ageMs > ACCOUNT_OLD_AFTER);
    const resetsInMs =
      window.resetsAtMs !== undefined && window.resetsAtMs > now
        ? window.resetsAtMs - now
        : undefined;
    facts.push({
      ...base,
      state: old ? "old" : "read",
      left,
      level: old ? "old" : levelOf(left),
      ...(ageMs !== undefined ? { ageMs } : {}),
      ...(resetsInMs !== undefined ? { resetsInMs } : {}),
    });
  });
  return facts;
}

// --- computers -------------------------------------------------------------

export type DialKind = "cpu" | "gpu" | "ram" | "disk";
export type DialWord = "short" | "limit";

export type DialFact = {
  kind: DialKind;
  value: number | null;
  level: Level;
  word?: DialWord;
};

export type ComputerState =
  | "memory-limit"
  | "disk-low"
  | "memory-short"
  | "memory-high"
  | "disk-mid"
  | "heavy"
  | "busy"
  | "light";

export type UnknownReason = Extract<PanelComputerResourceReading, { status: "unknown" }>["reason"];
export type ComputerCondition = "reading" | "old" | "unread";

export type ComputerFact = {
  key: string;
  name: string;
  condition: ComputerCondition;
  state?: ComputerState;
  tone: Level;
  ageMs?: number;
  reason?: UnknownReason;
  dials: DialFact[];
  memory?: { totalBytes: number; usedBytes?: number; short: boolean };
  disk?: { freeBytes: number; totalBytes: number };
};

export type ComputerEntry = {
  computerId: string | null;
  label: string;
  reading: PanelComputerResourceReading;
};

export type CpuSample = { at: number; busy: number; epoch?: string; sequence?: number };

export type FreshMemo = { at: number; reading: PanelComputerResourceReading };

const DIAL_ORDER: readonly DialKind[] = ["cpu", "gpu", "ram", "disk"];

/** Adds one sample, replaces a repeated one, and keeps only the last minute. */
export function pushCpuSample(history: readonly CpuSample[], sample: CpuSample): CpuSample[] {
  const last = history[history.length - 1];
  const repeated =
    last !== undefined &&
    sample.sequence !== undefined &&
    last.sequence === sample.sequence &&
    (last.epoch === undefined || sample.epoch === undefined || last.epoch === sample.epoch);
  const kept = repeated ? [...history.slice(0, -1), sample] : [...history, sample];
  return kept.filter((entry) => entry.at <= sample.at && sample.at - entry.at < CPU_WINDOW);
}

/** The busy share averaged over the samples of the last minute, or null with none. */
export function averageCpu(history: readonly CpuSample[]): number | null {
  if (history.length === 0) return null;
  const at = history.reduce((latest, entry) => Math.max(latest, entry.at), Number.NEGATIVE_INFINITY);
  const recent = history.filter((entry) => at - entry.at < CPU_WINDOW);
  if (recent.length === 0) return null;
  return recent.reduce((sum, entry) => sum + entry.busy, 0) / recent.length;
}

function emptyDials(): DialFact[] {
  return DIAL_ORDER.map((kind) => ({ kind, value: null, level: "none" as Level }));
}

function unreadFact(name: string, key: string, reason: UnknownReason): ComputerFact {
  return { key, name, condition: "unread", tone: "none", reason, dials: emptyDials() };
}

function measuredFact(
  name: string,
  key: string,
  reading: Extract<PanelComputerResourceReading, { status: "fresh" }>,
  cpuAverage: number | null,
  condition: "reading" | "old",
  ageMs?: number,
): ComputerFact {
  const observation = reading.observation;
  const pressure = observation.memory.memoryPressure;
  const totalBytes = observation.memory.totalBytes;
  const usedBytes = reading.memoryUsedBytes;
  const graphics = observation.graphics?.busyFraction;
  const gpu = graphics !== undefined ? Math.max(0, Math.min(100, graphics * 100)) : undefined;
  const cpu = cpuAverage !== null ? Math.max(0, Math.min(100, cpuAverage)) : 100 * (1 - observation.cpu.idleFraction);

  const disks = reading.disks ?? [];
  const disk = disks.length > 0 ? [...disks].sort((one, other) => one.freeBytes - other.freeBytes)[0] : undefined;
  const diskUsed = disk && disk.totalBytes > 0 ? Math.max(0, Math.min(100, (1 - disk.freeBytes / disk.totalBytes) * 100)) : null;
  const diskLevel: Level =
    disk === undefined ? "none" : disk.freeBytes < DISK_LOW_BYTES ? "low" : disk.freeBytes < DISK_MID_BYTES ? "mid" : "ok";

  let ram: DialFact;
  // Only a Mac reports a pressure level; elsewhere the share in use has to say it.
  let memoryHigh = false;
  let memory: ComputerFact["memory"];
  if (pressure === "critical") {
    ram = { kind: "ram", value: 100, level: "low", word: "limit" };
    memory = { totalBytes, short: true, ...(usedBytes !== undefined ? { usedBytes } : {}) };
  } else if (pressure === "warning") {
    ram = { kind: "ram", value: 100, level: "mid", word: "short" };
    memory = { totalBytes, short: true, ...(usedBytes !== undefined ? { usedBytes } : {}) };
  } else {
    const value =
      usedBytes !== undefined && totalBytes > 0 ? Math.max(0, Math.min(100, (usedBytes / totalBytes) * 100)) : null;
    memoryHigh = pressure === undefined && value !== null && value >= MEMORY_HIGH_PERCENT;
    ram = { kind: "ram", value, level: value === null ? "none" : memoryHigh ? "mid" : "ok" };
    memory = { totalBytes, short: false, ...(usedBytes !== undefined ? { usedBytes } : {}) };
  }

  const top = Math.max(cpu, gpu ?? 0);
  let state: ComputerState = top >= 50 ? "busy" : "light";
  if (top >= 90) state = "heavy";
  if (diskLevel === "mid") state = "disk-mid";
  if (memoryHigh) state = "memory-high";
  if (pressure === "warning") state = "memory-short";
  if (diskLevel === "low") state = "disk-low";
  if (pressure === "critical") state = "memory-limit";
  const worst: Level =
    state === "memory-limit" || state === "disk-low"
      ? "low"
      : state === "memory-short" || state === "memory-high" || state === "disk-mid" || state === "heavy"
        ? "mid"
        : "ok";

  const dials: DialFact[] = [
    { kind: "cpu", value: cpu, level: cpu >= 90 ? "mid" : "ok" },
    ...(gpu !== undefined ? [{ kind: "gpu" as const, value: gpu, level: (gpu >= 90 ? "mid" : "ok") as Level }] : []),
    ram,
    { kind: "disk", value: diskUsed, level: diskLevel },
  ];
  if (condition === "old") for (const dial of dials) dial.level = "old";

  return {
    key,
    name,
    condition,
    state,
    tone: condition === "old" ? "old" : worst,
    ...(ageMs !== undefined ? { ageMs } : {}),
    dials,
    memory,
    ...(disk ? { disk: { freeBytes: disk.freeBytes, totalBytes: disk.totalBytes } } : {}),
  };
}

/**
 * One computer's figures. A fresh reading counts while younger than two
 * minutes; after that, or when the reading stops arriving, its last figures
 * stay as old; with no last figures the computer says why it is unread.
 */
export function computerFact(
  computer: ComputerEntry,
  now: number,
  history: readonly CpuSample[],
  memo?: FreshMemo,
): ComputerFact {
  const key = computer.computerId ?? "home";
  const reading = computer.reading;
  if (reading.status === "fresh") {
    const at = memo && memo.reading === reading ? memo.at : now - Math.max(0, reading.ageMs ?? 0);
    const age = Math.max(0, now - at);
    const average = averageCpu(history);
    if (age > COMPUTER_OLD_AFTER) return measuredFact(computer.label, key, reading, average, "old", age);
    return measuredFact(computer.label, key, reading, average, "reading");
  }
  if (memo && memo.reading.status === "fresh") {
    return measuredFact(computer.label, key, memo.reading, averageCpu(history), "old", Math.max(0, now - memo.at));
  }
  return unreadFact(computer.label, key, reading.reason);
}
