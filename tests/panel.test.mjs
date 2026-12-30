/**
 * These tests hold the panel to what README.md says it shows, for any person's
 * accounts and computers. Every name and figure here is made up.
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  ACCOUNT_OLD_AFTER,
  BUDGET_WINDOW_ID,
  COMPUTER_OLD_AFTER,
  CPU_WINDOW,
  DISK_LOW_BYTES,
  DISK_MID_BYTES,
  accountFacts,
  averageCpu,
  budgetFacts,
  budgetWindowOf,
  computerFact,
  isBudgetRow,
  levelOf,
  lowestLimit,
  orderedWindows,
  pushCpuSample,
} from "../facts.ts";
import { GAUGE_BLOCKS, gaugeParts } from "../gauge.ts";
import { CONNECT_STOP, accountStopKey, budgetStopKey, computerStopKey, moveStop, panelStops } from "../keys.ts";
import {
  WORDS,
  accountClosedTime,
  accountSentence,
  accountStateLabel,
  accountTitle,
  ago,
  budgetMeasure,
  budgetSentence,
  budgetShortMeasure,
  budgetTime,
  computerSentence,
  computerWord,
  dialLabel,
  dialText,
  diskDetail,
  limitLabel,
  limitShortLabel,
  limitTime,
  memoryDetail,
  pct,
  signInLabel,
  span,
  summaryLine,
} from "../words.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const GB = 1_000_000_000;
const GIB = 1024 ** 3;
const NOW = Date.parse("2030-03-14T09:00:00Z");

// --- fixtures --------------------------------------------------------------

const window = (over = {}) => ({
  id: "session",
  label: "Session",
  windowSeconds: 5 * 3600,
  percentRemaining: 60,
  ...over,
});

const provider = (over = {}) => ({
  provider: "claude",
  label: "Claude",
  status: "ok",
  stale: false,
  measuredAt: NOW - 2 * MINUTE,
  windows: [],
  ...over,
});

const snapshot = (...providers) => ({ fetchedAt: NOW, providers });

const budgetWindow = (over = {}) => ({
  id: "budget",
  label: "Budget",
  windowSeconds: 2_678_400,
  percentRemaining: 72,
  resetsAtMs: NOW + 2 * DAY,
  ...over,
});

const budgetProvider = (over = {}) => ({
  provider: "fm-custom-aa11bb22cc33dd44",
  label: "Work gateway",
  accountLabel: "Work gateway",
  status: "ok",
  stale: false,
  measuredAt: NOW - 2 * MINUTE,
  windows: [budgetWindow()],
  ...over,
});

const accountFixture = (name, left, state = "read", ageMs) => {
  const limits =
    left === null
      ? []
      : [
          {
            id: `${name}:w`,
            provider: name.toLowerCase(),
            windowId: "weekly",
            rawLabel: "Weekly",
            left,
            level: levelOf(left),
          },
        ];
  return {
    key: `${name.toLowerCase()}:0`,
    name,
    state,
    ...(ageMs !== undefined ? { ageMs } : {}),
    limits,
    lowest: left === null ? null : limits[0],
  };
};

const fresh = ({
  cpu = 82,
  gpu = 43,
  usedPercent = 70,
  totalGiB = 16,
  pressure = "normal",
  disks = [{ name: "Macintosh HD", freeBytes: 39.4 * GB, totalBytes: 494.4 * GB }],
  ageMs = 1000,
  sequence = 1,
  epoch = "e1",
  memoryUsed = true,
} = {}) => {
  const totalBytes = totalGiB * GIB;
  return {
    status: "fresh",
    ageMs,
    ...(memoryUsed ? { memoryUsedBytes: (usedPercent / 100) * totalBytes } : {}),
    ...(disks === null ? {} : { disks }),
    observation: {
      status: "sampled",
      epoch,
      sequence,
      sampleMs: 500,
      cpu: { logicalCpus: 10, idleFraction: 1 - cpu / 100 },
      memory: { totalBytes, ...(pressure === null ? {} : { memoryPressure: pressure }) },
      ...(gpu === undefined || gpu === null ? {} : { graphics: { busyFraction: gpu / 100 } }),
    },
  };
};

const unknownReading = (reason) => ({ status: "unknown", reason });

const computerEntry = (reading, label = "Laptop", computerId = null) => ({
  computerId,
  label,
  reading,
});

// --- subscriptions: facts --------------------------------------------------

test("levels change under 20 and under 50", () => {
  assert.equal(levelOf(100), "ok");
  assert.equal(levelOf(50), "ok");
  assert.equal(levelOf(49.9), "mid");
  assert.equal(levelOf(20), "mid");
  assert.equal(levelOf(19.9), "low");
  assert.equal(levelOf(0), "low");
});

test("windows are ordered general first, shortest first, ties stable", () => {
  const scoped = window({ id: "fable", label: "weekly (Fable)", windowSeconds: 7 * 86400 });
  const daily = window({ id: "daily", label: "Daily", windowSeconds: 86400 });
  const weekly = window({ id: "weekly", label: "Weekly", windowSeconds: 7 * 86400 });
  const session = window({ id: "session", label: "Session", windowSeconds: 5 * 3600 });
  const ordered = orderedWindows([scoped, daily, weekly, session]);
  assert.deepEqual(
    ordered.map((entry) => entry.id),
    ["session", "daily", "weekly", "fable"],
  );
});

test("lowestLimit picks the limit with least left, first on a tie", () => {
  const limits = [
    { id: "a", left: 60 },
    { id: "b", left: 26 },
    { id: "c", left: 26 },
  ];
  assert.equal(lowestLimit(limits).id, "b");
  assert.equal(lowestLimit([]), null);
});

test("account facts read a real snapshot: names, states and limits", () => {
  const row = provider({
    windows: [
      window({ id: "session", label: "Session", windowSeconds: 5 * 3600, percentRemaining: 93, resetsAtMs: NOW + 5 * HOUR }),
      window({ id: "weekly", label: "Weekly", windowSeconds: 7 * 86400, percentRemaining: 26, resetsAtMs: NOW + 70 * HOUR }),
    ],
  });
  const [fact] = accountFacts(snapshot(row), NOW);
  assert.equal(fact.name, "Claude");
  assert.equal(fact.state, "read");
  assert.equal(fact.limits.length, 2);
  assert.equal(fact.limits[0].windowId, "session");
  assert.equal(fact.limits[1].windowId, "weekly");
  assert.equal(fact.limits[0].level, "ok");
  assert.equal(fact.limits[1].level, "mid");
  assert.equal(fact.lowest.windowId, "weekly");
  assert.equal(fact.lowest.left, 26);
  assert.equal(fact.lowest.resetsInMs, 70 * HOUR);
});

test("every account shows under its own name, and accounts with one provider say which is which", () => {
  const read = (rows) => accountFacts(snapshot(...rows), NOW).map(({ name, service, holder }) => [name, service, holder]);
  const claude = (accountLabel) => provider({ accountLabel, windows: [window()] });

  assert.deepEqual(read([]), []);
  assert.deepEqual(read([claude("Account 1")]), [["Claude", "Claude", undefined]]);
  assert.deepEqual(read([claude("Account 1"), claude("Account 2"), provider({ provider: "kimi", label: "Kimi Code" })]), [
    ["Claude · Account 1", "Claude", "Account 1"],
    ["Claude · Account 2", "Claude", "Account 2"],
    ["Kimi Code", "Kimi Code", undefined],
  ]);
});

test("connecting another provider keeps the rows a person folded", () => {
  const claude = provider({ windows: [window()] });
  const codex = provider({ provider: "codex", label: "Codex", windows: [window()] });
  const keys = (...rows) => accountFacts(snapshot(...rows), NOW).map((account) => account.key);
  assert.deepEqual(keys(claude, claude), ["claude:0", "claude:1"]);
  assert.deepEqual(keys(codex, claude, claude), ["codex:0", "claude:0", "claude:1"]);
});

test("account states follow the reading's statuses", () => {
  const rows = [
    provider({ provider: "a", label: "Read", windows: [window({ percentRemaining: 80 })] }),
    provider({ provider: "b", label: "Old stale", stale: true, windows: [window({ percentRemaining: 80 })] }),
    provider({ provider: "c", label: "Old age", measuredAt: NOW - (ACCOUNT_OLD_AFTER + 1), windows: [window({ percentRemaining: 80 })] }),
    provider({ provider: "d", label: "At edge", measuredAt: NOW - ACCOUNT_OLD_AFTER, windows: [window({ percentRemaining: 80 })] }),
    provider({ provider: "e", label: "Needs sign in", status: "auth_required", windows: [window({ percentRemaining: 80 })] }),
    provider({ provider: "f", label: "Skipped", status: "skipped", windows: [] }),
    provider({ provider: "g", label: "Not measured", status: "not_measured", windows: [] }),
    provider({ provider: "h", label: "No limits", status: "ok", windows: [] }),
    provider({ provider: "i", label: "Rate limited", status: "rate_limited", windows: [] }),
    provider({ provider: "j", label: "Unavailable", status: "unavailable", windows: [] }),
    provider({ provider: "k", label: "Error", status: "error", windows: [] }),
  ];
  const facts = accountFacts(snapshot(...rows), NOW);
  const byName = Object.fromEntries(facts.map((fact) => [fact.name, fact]));
  assert.equal(byName.Read.state, "read");
  assert.equal(byName["Old stale"].state, "old");
  assert.equal(byName["Old age"].state, "old");
  assert.equal(byName["Old age"].ageMs, ACCOUNT_OLD_AFTER + 1);
  assert.equal(byName["At edge"].state, "read");
  assert.equal(byName["Needs sign in"].state, "sign-in");
  assert.deepEqual(byName["Needs sign in"].limits, []);
  assert.equal(byName.Skipped.state, "not-read");
  assert.equal(byName["Not measured"].state, "not-measured");
  assert.equal(byName["No limits"].state, "no-limit");
  assert.equal(byName["Rate limited"].state, "not-read");
  assert.equal(byName["Unavailable"].state, "not-read");
  assert.equal(byName["Error"].state, "not-read");
  assert.deepEqual(byName.Skipped.limits, []);
  assert.deepEqual(byName["Rate limited"].limits, []);
});

test("a missing snapshot reads as no accounts; unread windows are dropped", () => {
  assert.deepEqual(accountFacts(null, NOW), []);
  const [fact] = accountFacts(
    snapshot(
      provider({
        windows: [
          window({ id: "read", label: "Session", percentRemaining: 40 }),
          { id: "unread", label: "Weekly", windowSeconds: 7 * 86400 },
        ],
      }),
    ),
    NOW,
  );
  assert.equal(fact.limits.length, 1);
  assert.equal(fact.limits[0].windowId, "read");
});

test("limit names cover Grok, long sessions, scoped weeks and the rest", () => {
  const label = (row, win) =>
    limitLabel({
      id: "x",
      provider: row,
      windowId: win.id ?? "w",
      rawLabel: win.label,
      windowSeconds: win.windowSeconds,
      left: 50,
      level: "ok",
    });
  assert.equal(label("grok", { id: "credits", label: "credits", windowSeconds: 7 * 86400 }), "Whole week");
  assert.equal(label("grok", { id: "credits", label: "credits", windowSeconds: 30 * 86400 }), "Whole month");
  assert.equal(label("grok", { id: "credits", label: "credits" }), "Credits");
  assert.equal(label("grok", { id: "product:api", label: "API" }), "Apps only");
  assert.equal(label("claude", { label: "Session", windowSeconds: 30 * 86400 }), "Monthly");
  assert.equal(label("claude", { label: "Session", windowSeconds: 7 * 86400 }), "Weekly");
  assert.equal(label("claude", { label: "Session", windowSeconds: 5 * 3600 }), "Session");
  assert.equal(label("claude", { label: "weekly (Fable, Opus)", windowSeconds: 7 * 86400 }), "Fable and Opus");
  assert.equal(label("claude", { label: "weekly (Opus)", windowSeconds: 7 * 86400 }), "Opus weekly");
  assert.equal(label("claude", { label: "Claude weekly", windowSeconds: 7 * 86400 }), "Claude weekly");
  assert.equal(label("copilot", { label: "premium requests" }), "Premium requests");
  assert.equal(label("antigravity", { label: "Claude and GPT" }), "Claude and GPT");
  assert.equal(label("x", { id: "mystery", label: "" }), "mystery");
});

test("short limit labels fit one line while full names stay for titles and spoken rows", () => {
  const short = (row, win) =>
    limitShortLabel({
      id: "x",
      provider: row,
      windowId: win.id ?? "w",
      rawLabel: win.label,
      windowSeconds: win.windowSeconds,
      left: 50,
      level: "ok",
    });
  assert.equal(short("grok", { id: "credits", label: "credits", windowSeconds: 7 * 86400 }), "Whole week");
  assert.equal(short("grok", { id: "product:api", label: "API" }), "Apps only");
  assert.equal(short("copilot", { label: "premium requests" }), "Premium");
  assert.equal(short("antigravity", { label: "Claude and GPT" }), "Claude, GPT");
  assert.equal(short("antigravity", { label: "Gemini and Orchestrator" }), "Gemini");
  assert.equal(short("antigravity", { label: "weekly (Claude, GPT)", windowSeconds: 7 * 86400 }), "Claude, GPT");
  assert.equal(short("antigravity", { label: "weekly (Gemini)", windowSeconds: 7 * 86400 }), "Gemini");
  assert.equal(
    short("antigravity", { label: "weekly (Gemini, Orchestrator)", windowSeconds: 7 * 86400 }),
    "Gemini",
  );
  assert.equal(short("claude", { label: "Session", windowSeconds: 30 * 86400 }), "Monthly");

  const [grok] = accountFacts(
    snapshot(
      provider({
        provider: "grok",
        label: "Grok",
        windows: [
          window({ id: "credits", label: "credits", windowSeconds: 7 * 86400, percentRemaining: 38, resetsAtMs: NOW + 3 * DAY }),
          window({ id: "product:api", label: "API", windowSeconds: 7 * 86400, percentRemaining: 38, resetsAtMs: NOW + 3 * DAY }),
        ],
      }),
    ),
    NOW,
  );
  assert.equal(accountSentence(grok), "Grok: Whole week 38% left, resets in 3d.");
  assert.deepEqual(grok.limits.map(limitShortLabel), ["Whole week", "Apps only"]);
  assert.deepEqual(grok.limits.map(limitLabel), ["Whole week", "Apps only"]);
  for (const words of [accountSentence(grok), ...grok.limits.map(limitLabel), ...grok.limits.map(limitShortLabel)]) {
    assert.doesNotMatch(words, /credit|api/i);
  }

  const [copilot] = accountFacts(
    snapshot(
      provider({
        provider: "copilot",
        label: "Copilot",
        windows: [window({ id: "premium", label: "premium requests", percentRemaining: 0, resetsAtMs: NOW + 2 * DAY })],
      }),
    ),
    NOW,
  );
  assert.equal(accountSentence(copilot), "Copilot: Premium requests 0% left, resets in 2d.");
  assert.equal(limitShortLabel(copilot.limits[0]), "Premium");

  const [antigravity] = accountFacts(
    snapshot(
      provider({
        provider: "antigravity",
        label: "Antigravity",
        windows: [
          window({ id: "claude-gpt", label: "Claude and GPT", percentRemaining: 100 }),
          window({ id: "gemini-orch", label: "Gemini and Orchestrator", percentRemaining: 0, resetsAtMs: NOW + 5 * DAY }),
        ],
      }),
    ),
    NOW,
  );
  assert.equal(accountSentence(antigravity), "Antigravity: Gemini and Orchestrator 0% left, resets in 5d.");
  assert.deepEqual(antigravity.limits.map(limitShortLabel), ["Claude, GPT", "Gemini"]);
  assert.deepEqual(antigravity.limits.map(limitLabel), ["Claude and GPT", "Gemini and Orchestrator"]);
});

// --- subscriptions: words --------------------------------------------------

test("span, ago and pct use the panel's short units", () => {
  assert.equal(span(20 * 1000), "1m");
  assert.equal(span(12 * MINUTE), "12m");
  assert.equal(span(4 * HOUR + 40 * MINUTE), "4h 40m");
  assert.equal(span(4 * HOUR), "4h");
  assert.equal(span(70 * HOUR), "2d 22h");
  assert.equal(span(3 * DAY), "3d");
  assert.equal(ago(30 * 1000), "1m ago");
  assert.equal(ago(46 * MINUTE), "46m ago");
  assert.equal(ago(3 * HOUR), "3h ago");
  assert.equal(ago(2 * DAY), "2d ago");
  assert.equal(pct(0), "0%");
  assert.equal(pct(0.4), "<1%");
  assert.equal(pct(0.99), "<1%");
  assert.equal(pct(1), "1%");
  assert.equal(pct(26.4), "26%");
  assert.equal(pct(100), "100%");
});

test("an account without a limit says what is known about it", () => {
  const signIn = accountFixture("Claude", null, "sign-in");
  assert.equal(accountStateLabel(signIn), "Sign in again");
  assert.equal(signInLabel(signIn), "Claude: sign in again");
  assert.equal(accountStateLabel(accountFixture("Grok", null, "not-measured")), "Limits not read");
  assert.equal(accountStateLabel(accountFixture("Copilot", null, "no-limit")), "No limit reported");
  assert.equal(accountStateLabel(accountFixture("Codex", null, "not-read")), "Not read this time");
});

test("an opened account sentence names its lowest limit and reset", () => {
  const [fact] = accountFacts(
    snapshot(
      provider({
        windows: [
          window({ id: "session", label: "Session", percentRemaining: 93, resetsAtMs: NOW + 5 * HOUR }),
          window({ id: "weekly", label: "Weekly", windowSeconds: 7 * 86400, percentRemaining: 26, resetsAtMs: NOW + 70 * HOUR }),
        ],
      }),
    ),
    NOW,
  );
  assert.equal(accountSentence(fact), "Claude: Weekly 26% left, resets in 2d 22h.");
  assert.equal(accountClosedTime(fact), "2d 22h");
  assert.equal(limitTime(fact.limits[0]), "5h");
  assert.equal(limitTime(fact.limits[1]), "2d 22h");
});

test("an old account keeps its age in its spoken name and gray figures, while a line still shows its reset", () => {
  const [fact] = accountFacts(
    snapshot(
      provider({
        measuredAt: NOW - 46 * MINUTE,
        windows: [
          window({ id: "weekly", label: "Weekly", percentRemaining: 26, resetsAtMs: NOW + 70 * HOUR }),
          window({ id: "other", label: "Other", percentRemaining: 40 }),
        ],
      }),
    ),
    NOW,
  );
  assert.equal(fact.state, "old");
  assert.equal(accountClosedTime(fact), "46m ago");
  assert.equal(limitTime(fact.limits[0]), "2d 22h");
  assert.equal(limitTime(fact.limits[1]), "");
  assert.equal(accountSentence(fact), "Claude: Weekly 26% left, read 46m ago.");
  assert.equal(accountTitle(fact), "Claude, read 46m ago");
  const noAge = { ...fact, ageMs: undefined };
  assert.equal(accountClosedTime(noAge), "");
  assert.equal(accountSentence(noAge), "Claude: Weekly 26% left, read earlier.");
});

// --- spending budgets ------------------------------------------------------

test("a budget account is drawn apart from the subscriptions and keeps their keys", () => {
  const subscriptions = [
    provider({ provider: "claude", label: "Claude", windows: [window({ percentRemaining: 21, resetsAtMs: NOW + DAY })] }),
    provider({ provider: "codex", label: "Codex", windows: [window({ percentRemaining: 0, resetsAtMs: NOW + DAY })] }),
  ];
  const snap = snapshot(...subscriptions, budgetProvider());
  const accounts = accountFacts(snap, NOW);
  assert.deepEqual(accounts.map((account) => account.name), ["Claude", "Codex"]);
  assert.deepEqual(accounts.map((account) => account.key), ["claude:0", "codex:0"]);

  assert.equal(BUDGET_WINDOW_ID, "budget");
  assert.equal(isBudgetRow(budgetProvider()), true);
  assert.equal(isBudgetRow(provider({ label: "Claude" })), false);
  assert.equal(budgetWindowOf(budgetProvider()).id, "budget");

  const budgets = budgetFacts(snap, NOW);
  assert.equal(budgets.length, 1);
  const budget = budgets[0];
  assert.equal(budget.name, "Work gateway");
  assert.equal(budget.state, "read");
  assert.equal(budget.left, 72);
  assert.equal(budget.level, "ok");
  assert.equal(budget.resetsInMs, 2 * DAY);
  assert.equal(budget.period, "month");
  assert.equal(budgetMeasure(budget), "Monthly budget");

  // The same row with any other name is read the same way: no name is fixed in code.
  const other = budgetFacts(
    snapshot(budgetProvider({ label: "Design API", accountLabel: "Design API" })),
    NOW,
  )[0];
  assert.equal(other.name, "Design API");
  assert.equal(budgetMeasure(other), "Monthly budget");

  // Any account with a budget window is drawn by that window, not by its provider.
  const openRouter = budgetFacts(
    snapshot(
      budgetProvider({
        provider: "openrouter",
        label: "OpenRouter",
        accountLabel: "Team router",
        windows: [budgetWindow({ windowSeconds: 604_800 })],
      }),
    ),
    NOW,
  )[0];
  assert.equal(openRouter.name, "OpenRouter");
  assert.equal(openRouter.period, "week");
  assert.equal(budgetMeasure(openRouter), "Weekly budget");
});

test("a budget covers unused, partly used, low, spent and old readings", () => {
  const unused = budgetFacts(snapshot(budgetProvider({ windows: [budgetWindow({ percentRemaining: 100 })] })), NOW)[0];
  assert.equal(unused.state, "read");
  assert.equal(unused.left, 100);
  assert.equal(unused.level, "ok");
  assert.equal(budgetTime(unused), "2d");

  const partly = budgetFacts(snapshot(budgetProvider({ windows: [budgetWindow({ percentRemaining: 72 })] })), NOW)[0];
  assert.equal(partly.level, "ok");
  const mid = budgetFacts(snapshot(budgetProvider({ windows: [budgetWindow({ percentRemaining: 38 })] })), NOW)[0];
  assert.equal(mid.level, "mid");
  const low = budgetFacts(snapshot(budgetProvider({ windows: [budgetWindow({ percentRemaining: 12 })] })), NOW)[0];
  assert.equal(low.level, "low");
  const spent = budgetFacts(snapshot(budgetProvider({ windows: [budgetWindow({ percentRemaining: 0 })] })), NOW)[0];
  assert.equal(spent.state, "read");
  assert.equal(spent.left, 0);
  assert.equal(spent.level, "low");
  assert.equal(pct(spent.left), "0%");

  const stale = budgetFacts(
    snapshot(budgetProvider({ stale: true, measuredAt: NOW - 46 * MINUTE, windows: [budgetWindow({ percentRemaining: 72 })] })),
    NOW,
  )[0];
  assert.equal(stale.state, "old");
  assert.equal(stale.level, "old");
  assert.equal(stale.ageMs, 46 * MINUTE);
  assert.equal(budgetTime(stale), "46m ago");
  assert.equal(
    budgetSentence(stale),
    "Work gateway: Monthly budget 72% left, read 46m ago.",
  );

  const aged = budgetFacts(
    snapshot(budgetProvider({ measuredAt: NOW - (ACCOUNT_OLD_AFTER + 1), windows: [budgetWindow({ percentRemaining: 50 })] })),
    NOW,
  )[0];
  assert.equal(aged.state, "old");
  const atEdge = budgetFacts(
    snapshot(budgetProvider({ measuredAt: NOW - ACCOUNT_OLD_AFTER, windows: [budgetWindow({ percentRemaining: 50 })] })),
    NOW,
  )[0];
  assert.equal(atEdge.state, "read");

  const day = budgetFacts(
    snapshot(budgetProvider({ windows: [budgetWindow({ windowSeconds: 86_400 })] })),
    NOW,
  )[0];
  assert.equal(day.period, "day");
  assert.equal(budgetMeasure(day), "Daily budget");
  const noPeriod = budgetFacts(
    snapshot(budgetProvider({ windows: [{ id: "budget", label: "Budget", percentRemaining: 40 }] })),
    NOW,
  )[0];
  assert.equal(noPeriod.period, undefined);
  assert.equal(budgetMeasure(noPeriod), "Budget");
  assert.equal(budgetShortMeasure(day), "Daily");
  assert.equal(budgetShortMeasure(noPeriod), "Budget");
});

test("a budget says unknown when it has no figure and keeps the sensor's sentence", () => {
  const failed = budgetFacts(
    snapshot(
      budgetProvider({
        status: "unavailable",
        detail: "Couldn't read this allowance just now.",
        windows: [budgetWindow({ percentRemaining: 72 })],
      }),
    ),
    NOW,
  )[0];
  assert.deepEqual(failed, {
    key: "fm-custom-aa11bb22cc33dd44:0",
    name: "Work gateway",
    state: "unknown",
    period: "month",
    level: "none",
    detail: "Couldn't read this allowance just now.",
  });
  assert.equal(budgetTime(failed), "");
  assert.equal(
    budgetSentence(failed),
    "Work gateway: Monthly budget unknown. Couldn't read this allowance just now.",
  );

  const noPct = budgetFacts(
    snapshot(budgetProvider({ windows: [budgetWindow({ percentRemaining: undefined })] })),
    NOW,
  )[0];
  assert.equal(noPct.state, "unknown");
  assert.equal(noPct.level, "none");
  assert.equal(budgetMeasure(noPct), "Monthly budget");

  const noReset = budgetFacts(
    snapshot(budgetProvider({ windows: [{ id: "budget", label: "Budget", percentRemaining: 40 }] })),
    NOW,
  )[0];
  assert.equal(noReset.state, "read");
  assert.equal(noReset.resetsInMs, undefined);
  assert.equal(budgetTime(noReset), "");
  assert.equal(
    budgetSentence(noReset),
    "Work gateway: Budget 40% left.",
  );
  const pastReset = budgetFacts(
    snapshot(budgetProvider({ windows: [budgetWindow({ percentRemaining: 40, resetsAtMs: NOW - 1 })] })),
    NOW,
  )[0];
  assert.equal(pastReset.resetsInMs, undefined);
  assert.equal(budgetTime(pastReset), "");
});

test("a budget row needs a budget window: an API-key account without one is not a budget row", () => {
  const withUnbudgeted = snapshot(
    provider({ provider: "claude", label: "Claude", windows: [window({ percentRemaining: 72 })] }),
    budgetProvider({ windows: [] }),
  );
  assert.deepEqual(accountFacts(withUnbudgeted, NOW).map((account) => account.name), ["Claude"]);
  assert.deepEqual(budgetFacts(withUnbudgeted, NOW), []);
  assert.deepEqual(budgetFacts(null, NOW), []);

  // An API-key account with an allowance reader's own window stays a normal account row.
  const withReader = snapshot(
    budgetProvider({
      windows: [window({ id: "allowance", label: "Monthly", windowSeconds: 2_592_000, percentRemaining: 55 })],
    }),
  );
  assert.deepEqual(accountFacts(withReader, NOW).map((account) => account.name), ["Work gateway"]);
  assert.deepEqual(budgetFacts(withReader, NOW), []);
});

test("the folded line speaks for a measured budget and ignores an unread one", () => {
  const macLight = computerFact(computerEntry(fresh({ cpu: 10, gpu: 0 })), NOW, []);
  const healthy = [accountFixture("Claude", 70), accountFixture("Codex", 80)];
  assert.deepEqual(summaryLine(healthy, [macLight], []), { text: "Claude 70% left", tone: "ok" });
  const unknown = budgetFacts(snapshot(budgetProvider({ status: "unavailable", windows: [budgetWindow()] })), NOW);
  assert.deepEqual(summaryLine(healthy, [macLight], unknown), { text: "Claude 70% left", tone: "ok" });

  const unused = budgetFacts(snapshot(budgetProvider({ windows: [budgetWindow({ percentRemaining: 100 })] })), NOW);
  assert.deepEqual(summaryLine(healthy, [macLight], unused), { text: "Claude 70% left", tone: "ok" });

  const spent = budgetFacts(snapshot(budgetProvider({ windows: [budgetWindow({ percentRemaining: 0 })] })), NOW);
  assert.deepEqual(summaryLine([accountFixture("Claude", 60)], [macLight], spent), {
    text: "Work gateway 0% left",
    tone: "danger",
  });

  const low = budgetFacts(snapshot(budgetProvider({ windows: [budgetWindow({ percentRemaining: 12 })] })), NOW);
  assert.deepEqual(summaryLine([accountFixture("Claude", 60)], [macLight], low), {
    text: "Work gateway 12% left",
    tone: "danger",
  });

  const oldBudget = budgetFacts(
    snapshot(budgetProvider({ stale: true, measuredAt: NOW - 46 * MINUTE, windows: [budgetWindow({ percentRemaining: 72 })] })),
    NOW,
  );
  assert.deepEqual(summaryLine([accountFixture("Claude", 60), accountFixture("Codex", 80)], [macLight], oldBudget), {
    text: "Claude 60% left",
    tone: "ok",
  });
  const oldWorst = budgetFacts(
    snapshot(budgetProvider({ stale: true, measuredAt: NOW - 46 * MINUTE, windows: [budgetWindow({ percentRemaining: 0 })] })),
    NOW,
  );
  assert.deepEqual(summaryLine([accountFixture("Claude", 60)], [macLight], oldWorst), {
    text: "Work gateway 0% left, 46m ago",
    tone: "danger",
  });
});

// --- computers: facts ------------------------------------------------------

test("CPU samples average over the last minute and replace a repeated reading", () => {
  const one = pushCpuSample([], { at: NOW, busy: 80, epoch: "e1", sequence: 1 });
  assert.equal(one.length, 1);
  assert.equal(averageCpu(one), 80);

  const repeated = pushCpuSample(one, { at: NOW + 2000, busy: 40, epoch: "e1", sequence: 1 });
  assert.equal(repeated.length, 1);
  assert.equal(repeated[0].busy, 40);

  const otherEpoch = pushCpuSample(repeated, { at: NOW + 4000, busy: 70, epoch: "e2", sequence: 1 });
  assert.equal(otherEpoch.length, 2);

  const next = pushCpuSample(otherEpoch, { at: NOW + 6000, busy: 60, epoch: "e2", sequence: 2 });
  assert.equal(next.length, 3);
  assert.equal(averageCpu(next), 56.666666666666664);

  const old = pushCpuSample(next, { at: NOW + 65000, busy: 10 });
  assert.equal(old.length, 2);
  assert.equal(old.some((sample) => sample.at <= NOW + 4000), false);
  assert.equal(old.some((sample) => sample.at === NOW + 6000), true);
  assert.equal(old.some((sample) => sample.at === NOW + 65000), true);
  assert.equal(averageCpu([]), null);
});

test("averageCpu ignores anything older than a minute and uses the latest sample's time", () => {
  const history = [
    { at: NOW - 71_000, busy: 100 },
    { at: NOW - 30_000, busy: 80 },
    { at: NOW - 10_000, busy: 20 },
  ];
  assert.equal(averageCpu(history), 50);
  assert.equal(averageCpu([{ at: NOW - 500, busy: 0 }]), 0);
});

test("a fresh reading gives the four gauges, its word and its tone", () => {
  const fact = computerFact(computerEntry(fresh({ cpu: 60, gpu: 43, usedPercent: 70 })), NOW, []);
  assert.equal(fact.condition, "reading");
  assert.equal(fact.state, "busy");
  assert.equal(fact.tone, "ok");
  assert.deepEqual(fact.dials.map((dial) => dial.kind), ["cpu", "gpu", "ram", "disk"]);
  const [cpu, gpu, ram, disk] = fact.dials;
  assert.equal(Math.round(cpu.value), 60);
  assert.equal(cpu.level, "ok");
  assert.equal(Math.round(gpu.value), 43);
  assert.equal(Math.round(ram.value), 70);
  assert.equal(ram.level, "ok");
  assert.equal(Math.round(disk.value), 92);
  assert.equal(disk.level, "ok");
  assert.equal(computerWord(fact), "Busy");
  assert.equal(computerSentence(fact), "Laptop: Busy. CPU 60% in use, GPU 43% in use, RAM 70% in use, Disk 92% in use.");
  assert.equal(memoryDetail(fact), "11.2 of 16 GB in use");
  assert.equal(diskDetail(fact), "39 of 494 GB left");
});

test("a computer without a graphics reading leaves the GPU gauge out", () => {
  const fact = computerFact(computerEntry(fresh({ cpu: 12, gpu: null, usedPercent: 52 })), NOW, []);
  assert.deepEqual(fact.dials.map((dial) => dial.kind), ["cpu", "ram", "disk"]);
  assert.equal(fact.state, "light");
  assert.equal(computerWord(fact), "Light load");
  assert.equal(computerSentence(fact), "Laptop: Light load. CPU 12% in use, RAM 52% in use, Disk 92% in use.");

  const zero = computerFact(computerEntry(fresh({ cpu: 12, gpu: 0 })), NOW, []);
  assert.equal(zero.dials[1].kind, "gpu");
  assert.equal(zero.dials[1].value, 0);
  assert.equal(dialText(zero.dials[1]), "0%");
});

test("heavy load starts at 90% CPU or GPU and busy at 50%", () => {
  const heavyCpu = computerFact(computerEntry(fresh({ cpu: 95, gpu: 10 })), NOW, []);
  assert.equal(heavyCpu.state, "heavy");
  assert.equal(heavyCpu.tone, "mid");
  assert.equal(computerWord(heavyCpu), "Heavy load");
  assert.equal(heavyCpu.dials[0].level, "mid");
  assert.equal(heavyCpu.dials[0].value, 95);

  const heavyGpu = computerFact(computerEntry(fresh({ cpu: 10, gpu: 90 })), NOW, []);
  assert.equal(heavyGpu.state, "heavy");
  assert.equal(heavyGpu.dials[1].value, 90);

  const busy = computerFact(computerEntry(fresh({ cpu: 50, gpu: 10 })), NOW, []);
  assert.equal(busy.state, "busy");
  assert.equal(busy.tone, "ok");

  const light = computerFact(computerEntry(fresh({ cpu: 49.9, gpu: 10 })), NOW, []);
  assert.equal(light.state, "light");
});

test("CPU is the minute's average, not the last instant", () => {
  const reading = fresh({ cpu: 10, gpu: 0, ageMs: 0 });
  const history = [
    { at: NOW - 30_000, busy: 80, epoch: "e1", sequence: 1 },
    { at: NOW - 10_000, busy: 60, epoch: "e1", sequence: 2 },
  ];
  const fact = computerFact(computerEntry(reading), NOW, history);
  assert.equal(fact.dials[0].value, 70);
  assert.equal(fact.state, "busy");
  assert.equal(computerWord(fact), "Busy");
});

test("memory pressure moves RAM into its words and the computer's word", () => {
  const warning = computerFact(computerEntry(fresh({ cpu: 10, pressure: "warning" })), NOW, []);
  assert.equal(warning.state, "memory-short");
  assert.equal(warning.tone, "mid");
  assert.equal(computerWord(warning), "Memory is short");
  assert.equal(warning.dials.find((dial) => dial.kind === "ram").value, 100);
  assert.equal(warning.dials.find((dial) => dial.kind === "ram").word, "short");
  assert.equal(warning.dials.find((dial) => dial.kind === "ram").level, "mid");
  assert.equal(dialText(warning.dials.find((dial) => dial.kind === "ram")), "Short");
  assert.equal(memoryDetail(warning), "16 GB, no figure while it is short");
  assert.match(computerSentence(warning), /RAM short,/);

  const critical = computerFact(computerEntry(fresh({ cpu: 10, pressure: "critical" })), NOW, []);
  assert.equal(critical.state, "memory-limit");
  assert.equal(critical.tone, "low");
  assert.equal(computerWord(critical), "Memory at limit");
  assert.equal(critical.dials.find((dial) => dial.kind === "ram").value, 100);
  assert.equal(critical.dials.find((dial) => dial.kind === "ram").word, "limit");
  assert.equal(critical.dials.find((dial) => dial.kind === "ram").level, "low");
  assert.equal(dialText(critical.dials.find((dial) => dial.kind === "ram")), "Limit");
  assert.equal(memoryDetail(critical), "16 GB, no figure while it is short");
  assert.match(computerSentence(critical), /RAM at its limit,/);
});

test("a computer without a memory pressure level warns from 90% of memory in use", () => {
  const read = (over) => computerFact(computerEntry(fresh({ cpu: 10, gpu: null, ...over })), NOW, []);
  const full = read({ pressure: null, usedPercent: 90 });
  assert.equal(computerWord(full), "Memory almost full");
  assert.equal(full.tone, "mid");
  assert.equal(full.dials.find((dial) => dial.kind === "ram").level, "mid");
  assert.equal(computerWord(read({ pressure: null, usedPercent: 89 })), "Light load");
  assert.equal(computerWord(read({ pressure: "normal", usedPercent: 95 })), "Light load");
});

test("missing memory figures say unknown, never zero", () => {
  const fact = computerFact(computerEntry(fresh({ memoryUsed: false })), NOW, []);
  const ram = fact.dials.find((dial) => dial.kind === "ram");
  assert.equal(ram.value, null);
  assert.equal(ram.level, "none");
  assert.equal(dialText(ram), "–");
  assert.equal(memoryDetail(fact), "Unknown");
  assert.ok(computerSentence(fact).includes("RAM unknown,"));
});

test("disk is judged by free space, picks the disk with least room, and handles a full disk", () => {
  const low = computerFact(
    computerEntry(fresh({ disks: [{ name: "Macintosh HD", freeBytes: 5 * GB, totalBytes: 100 * GB }] })),
    NOW,
    [],
  );
  assert.equal(low.state, "disk-low");
  assert.equal(low.tone, "low");
  assert.equal(computerWord(low), "5 GB of disk left");
  assert.equal(Math.round(low.dials.find((dial) => dial.kind === "disk").value), 95);
  assert.equal(low.dials.find((dial) => dial.kind === "disk").level, "low");
  assert.equal(diskDetail(low), "5 of 100 GB left");

  const mid = computerFact(
    computerEntry(fresh({ disks: [{ name: "Macintosh HD", freeBytes: DISK_LOW_BYTES + 5 * GB, totalBytes: 100 * GB }] })),
    NOW,
    [],
  );
  assert.equal(mid.state, "disk-mid");
  assert.equal(mid.tone, "mid");
  assert.equal(computerWord(mid), "15 GB of disk left");

  const full = computerFact(
    computerEntry(fresh({ disks: [{ name: "Macintosh HD", freeBytes: 0, totalBytes: 100 * GB }] })),
    NOW,
    [],
  );
  assert.equal(full.state, "disk-low");
  assert.equal(full.tone, "low");
  assert.equal(computerWord(full), "0 GB of disk left");
  assert.equal(full.dials.find((dial) => dial.kind === "disk").value, 100);
  assert.equal(diskDetail(full), "0 of 100 GB left");

  const smallestFree = computerFact(
    computerEntry(
      fresh({
        disks: [
          { name: "Data", freeBytes: 50 * GB, totalBytes: 500 * GB },
          { name: "Macintosh HD", freeBytes: 5 * GB, totalBytes: 100 * GB },
        ],
      }),
    ),
    NOW,
    [],
  );
  assert.equal(smallestFree.disk.freeBytes, 5 * GB);
  assert.equal(computerWord(smallestFree), "5 GB of disk left");

  const missing = computerFact(computerEntry(fresh({ disks: null })), NOW, []);
  const disk = missing.dials.find((dial) => dial.kind === "disk");
  assert.equal(disk.value, null);
  assert.equal(disk.level, "none");
  assert.equal(dialText(disk), "–");
  assert.equal(diskDetail(missing), "Unknown");
  assert.equal(missing.state, "busy");
});

test("a computer's word follows the worst fact first", () => {
  const state = (over) => computerFact(computerEntry(fresh(over)), NOW, []).state;
  assert.equal(state({ pressure: "critical", cpu: 99, disks: [{ name: "Disk", freeBytes: 0, totalBytes: 100 * GB }] }), "memory-limit");
  assert.equal(state({ pressure: "warning", cpu: 99, disks: [{ name: "Disk", freeBytes: 5 * GB, totalBytes: 100 * GB }] }), "disk-low");
  assert.equal(state({ pressure: "warning", cpu: 99, disks: [{ name: "Disk", freeBytes: 15 * GB, totalBytes: 100 * GB }] }), "memory-short");
  assert.equal(state({ cpu: 99, disks: [{ name: "Disk", freeBytes: 15 * GB, totalBytes: 100 * GB }] }), "disk-mid");
  assert.equal(state({ cpu: 99 }), "heavy");
  assert.equal(state({ cpu: 60 }), "busy");
  assert.equal(state({ cpu: 10 }), "light");
});

test("an old reading keeps its figures, goes gray and says how old it is", () => {
  const reading = fresh({ cpu: 60, ageMs: 3 * MINUTE });
  const fact = computerFact(computerEntry(reading), NOW, []);
  assert.equal(fact.condition, "old");
  assert.equal(fact.tone, "old");
  assert.equal(fact.ageMs, 3 * MINUTE);
  assert.equal(computerWord(fact), "Read 3m ago");
  assert.equal(fact.dials.every((dial) => dial.level === "old"), true);
  assert.equal(fact.dials[0].value, 60);
  assert.match(computerSentence(fact), /Read 3m ago\. CPU 60% in use/);

  const atEdge = computerFact(computerEntry(fresh({ cpu: 60, ageMs: COMPUTER_OLD_AFTER })), NOW, []);
  assert.equal(atEdge.condition, "reading");
});

test("the last fresh reading stays as old when the reading stops, keeping its age", () => {
  const reading = fresh({ cpu: 60 });
  const memo = { at: NOW - 5 * MINUTE, reading };
  const stopped = computerFact(computerEntry(unknownReading("stale")), NOW, [], memo);
  assert.equal(stopped.condition, "old");
  assert.equal(stopped.tone, "old");
  assert.equal(stopped.ageMs, 5 * MINUTE);
  assert.equal(computerWord(stopped), "Read 5m ago");
  assert.equal(stopped.dials[0].value, 60);
  assert.equal(stopped.dials.every((dial) => dial.level === "old"), true);

  const bornAgain = computerFact(computerEntry(reading), NOW, [], memo);
  assert.equal(bornAgain.condition, "old");
  assert.equal(computerWord(bornAgain), "Read 5m ago");
  assert.equal(bornAgain.ageMs, 5 * MINUTE);
});

test("a computer with no reading says why and shows four empty gauges", () => {
  const expected = [
    ["missing", "Not read yet"],
    ["out-of-reach", "Out of reach"],
    ["unsupported", "Needs an update"],
    ["stale", "No answer"],
    ["unavailable", "No answer"],
    ["invalid", "No answer"],
    ["timeout", "No answer"],
  ];
  for (const [reason, word] of expected) {
    const fact = computerFact(computerEntry(unknownReading(reason)), NOW, []);
    assert.equal(fact.condition, "unread");
    assert.equal(fact.reason, reason);
    assert.equal(fact.tone, "none");
    assert.equal(computerWord(fact), word);
    assert.deepEqual(fact.dials.map((dial) => dial.kind), ["cpu", "gpu", "ram", "disk"]);
    assert.equal(fact.dials.every((dial) => dial.value === null && dial.level === "none"), true);
    assert.equal(fact.dials.every((dial) => dialText(dial) === "–"), true);
    assert.equal(memoryDetail(fact), "Unknown");
    assert.equal(diskDetail(fact), "Unknown");
    assert.match(computerSentence(fact), new RegExp(`: ${word}\\. CPU unknown, GPU unknown, RAM unknown, Disk unknown\\.`));
  }
});

// --- computers: words and gauges -------------------------------------------

test("gauge and dial words", () => {
  assert.equal(dialLabel("cpu"), "CPU");
  assert.equal(dialLabel("gpu"), "GPU");
  assert.equal(dialLabel("ram"), "RAM");
  assert.equal(dialLabel("disk"), "Disk");
  assert.equal(dialText({ kind: "cpu", value: 26, level: "ok" }), "26%");
  assert.equal(dialText({ kind: "cpu", value: 0, level: "ok" }), "0%");
  assert.equal(dialText({ kind: "cpu", value: 0.4, level: "ok" }), "<1%");
  assert.equal(dialText({ kind: "cpu", value: null, level: "none" }), "–");
  assert.equal(dialText({ kind: "ram", value: 100, level: "mid", word: "short" }), "Short");
  assert.equal(dialText({ kind: "ram", value: 100, level: "low", word: "limit" }), "Limit");
});

test("a gauge is ten blocks, the last cut to the exact share", () => {
  assert.equal(GAUGE_BLOCKS, 10);
  const empty = gaugeParts(null);
  assert.equal(empty.length, 10);
  assert.equal(empty.every((part) => part.lit === undefined), true);
  assert.equal(gaugeParts(0).some((part) => part.lit !== undefined), false);
  assert.equal(gaugeParts(0.1).some((part) => part.lit !== undefined), false);
  assert.equal(gaugeParts(-5).some((part) => part.lit !== undefined), false);
  assert.equal(gaugeParts(Number("unread")).some((part) => part.lit !== undefined), false);

  const full = gaugeParts(100);
  assert.equal(full.length, 10);
  assert.equal(full.every((part) => part.lit !== undefined), true);
  assert.equal(full[9].lit, full[9].track);
  assert.equal(gaugeParts(150).filter((part) => part.lit !== undefined).length, 10);

  const quarter = gaugeParts(26);
  assert.equal(quarter.slice(0, 2).every((part) => part.lit === part.track), true);
  assert.ok(quarter[2].lit);
  assert.notEqual(quarter[2].lit, quarter[2].track);
  assert.equal(quarter.slice(3).some((part) => part.lit !== undefined), false);
  for (const part of quarter) {
    assert.match(part.track, /^M[\d.]+ [\d.]+L[\d.]+ [\d.]+$/);
  }

  const single = gaugeParts(5);
  assert.ok(single[0].lit);
  assert.equal(single.slice(1).some((part) => part.lit !== undefined), false);
});

test("arrow keys, Home and End move one Tab stop", () => {
  const stops = ["a", "b", "c"];
  assert.equal(moveStop(stops, "a", "ArrowDown"), "b");
  assert.equal(moveStop(stops, "b", "ArrowUp"), "a");
  assert.equal(moveStop(stops, "a", "ArrowUp"), "a");
  assert.equal(moveStop(stops, "c", "ArrowDown"), "c");
  assert.equal(moveStop(stops, "b", "Home"), "a");
  assert.equal(moveStop(stops, "b", "End"), "c");
  assert.equal(moveStop(stops, "b", "Enter"), null);
  assert.equal(moveStop(stops, null, "ArrowDown"), "a");
  assert.equal(moveStop(stops, null, "ArrowUp"), "c");
  assert.equal(moveStop(stops, "missing", "ArrowDown"), "a");
  assert.equal(moveStop(stops, "missing", "ArrowUp"), "c");
  assert.equal(moveStop([], null, "ArrowDown"), null);
});

test("the one Tab stop visits every expandable account, sign-in button and computer", () => {
  const rows = [
    provider({ provider: "p0", label: "Read", windows: [window({ percentRemaining: 70 })] }),
    provider({ provider: "p1", label: "Old", stale: true, windows: [window({ percentRemaining: 70 })] }),
    provider({ provider: "p2", label: "Skipped", status: "skipped", windows: [] }),
    provider({ provider: "p3", label: "Sign in", status: "auth_required", windows: [] }),
    provider({ provider: "p4", label: "Not measured", status: "not_measured", windows: [] }),
    provider({ provider: "p5", label: "No limits", status: "ok", windows: [] }),
    provider({ provider: "p6", label: "Not read", status: "error", windows: [] }),
  ];
  const accounts = accountFacts(snapshot(...rows), NOW);
  const computers = [
    computerFact(computerEntry(fresh({ cpu: 10 })), NOW, []),
    computerFact(computerEntry(unknownReading("missing"), "Studio Mac", "studio"), NOW, []),
  ];
  assert.deepEqual(panelStops(accounts, computers, [], false), [
    "a:p0:0",
    "a:p1:0",
    "a:p3:0",
    "c:home",
    "c:studio",
  ]);
  assert.equal(accountStopKey(accounts[0]), "a:p0:0");
  const budgets = budgetFacts(
    snapshot(
      budgetProvider(),
      budgetProvider({ provider: "fm-custom-bb22cc33dd44ee55", label: "Design API", accountLabel: "Design API" }),
    ),
    NOW,
  );
  assert.deepEqual(panelStops(accounts, computers, budgets, false), [
    "a:p0:0",
    "a:p1:0",
    "a:p3:0",
    "b:fm-custom-aa11bb22cc33dd44:0",
    "b:fm-custom-bb22cc33dd44ee55:0",
    "c:home",
    "c:studio",
  ]);
  assert.equal(budgetStopKey(budgets[0]), "b:fm-custom-aa11bb22cc33dd44:0");
  assert.equal(computerStopKey(computers[0]), "c:home");
  assert.deepEqual(panelStops([], [], [], false), []);
  assert.deepEqual(panelStops([], computers, [], true), [CONNECT_STOP, "c:home", "c:studio"]);
});

// --- folded header ---------------------------------------------------------

test("the folded line puts the worst fact first", () => {
  const macBusy = computerFact(computerEntry(fresh({ cpu: 60 })), NOW, []);
  const healthy = [accountFixture("Claude", 70), accountFixture("Codex", 80)];

  assert.equal(summaryLine([], [], []), null);
  assert.deepEqual(summaryLine(healthy, [macBusy], []), { text: "Claude 70% left, Computer busy", tone: "ok" });

  const threeSpent = [accountFixture("Claude", 0), accountFixture("Codex", 0), accountFixture("Copilot", 0)];
  assert.deepEqual(summaryLine(threeSpent, [macBusy], []), {
    text: "3 accounts used up, Computer busy",
    tone: "danger",
  });

  const shortMem = computerFact(computerEntry(fresh({ cpu: 10, pressure: "warning" })), NOW, []);
  assert.deepEqual(summaryLine([accountFixture("Claude", 25)], [shortMem], []), {
    text: "Memory is short, Claude 25% left",
    tone: "warn",
  });
  const fourSpent = [
    accountFixture("Claude", 0),
    accountFixture("Codex", 0),
    accountFixture("Copilot", 0),
    accountFixture("Grok", 0),
  ];
  assert.deepEqual(summaryLine(fourSpent, [shortMem], []), {
    text: "Memory is short, 4 accounts used up",
    tone: "danger",
  });

  const limitMem = computerFact(computerEntry(fresh({ cpu: 10, pressure: "critical" })), NOW, []);
  assert.deepEqual(summaryLine([accountFixture("Claude", 60)], [limitMem], []), {
    text: "Memory at limit, Claude 60% left",
    tone: "danger",
  });

  const diskLow = computerFact(
    computerEntry(fresh({ cpu: 10, disks: [{ name: "Disk", freeBytes: 5 * GB, totalBytes: 100 * GB }] })),
    NOW,
    [],
  );
  assert.deepEqual(summaryLine([accountFixture("Claude", 60)], [diskLow], []), {
    text: "5 GB of disk left, Claude 60% left",
    tone: "danger",
  });
});

test("the folded line follows sign-in, old readings and calm readings", () => {
  const macLight = computerFact(computerEntry(fresh({ cpu: 10, gpu: 0 })), NOW, []);
  const ask = [accountFixture("Claude", null, "sign-in"), accountFixture("Codex", 70)];
  assert.deepEqual(summaryLine(ask, [macLight], []), { text: "Claude needs a sign-in", tone: "danger" });

  const old = [accountFixture("Claude", 60, "old", 46 * MINUTE), accountFixture("Codex", 70)];
  assert.deepEqual(summaryLine(old, [macLight], []), { text: "Claude 60% left, 46m ago", tone: "ok" });

  const unread = [accountFixture("Claude", null, "not-read"), accountFixture("Codex", null, "no-limit")];
  assert.deepEqual(summaryLine(unread, [macLight], []), { text: "No limits read", tone: "ok" });

  assert.deepEqual(summaryLine([accountFixture("Claude", 60)], [macLight], []), { text: "Claude 60% left", tone: "ok" });
  assert.deepEqual(summaryLine([accountFixture("Claude", 0)], [macLight], []), { text: "Claude 0% left", tone: "danger" });
  assert.deepEqual(summaryLine([accountFixture("Claude", 25)], [macLight], []), { text: "Claude 25% left", tone: "warn" });

  const macHeavy = computerFact(computerEntry(fresh({ cpu: 95 })), NOW, []);
  assert.deepEqual(summaryLine([accountFixture("Claude", 60)], [macHeavy], []), { text: "Heavy load, Claude 60% left", tone: "warn" });

  const oldMac = computerFact(computerEntry(fresh({ cpu: 60, ageMs: 3 * MINUTE })), NOW, []);
  assert.deepEqual(summaryLine([accountFixture("Claude", 60)], [oldMac], []), { text: "Claude 60% left", tone: "ok" });

  assert.equal(summaryLine([], [macLight], []), null);
});

test("with several computers the folded line names the one in the most trouble", () => {
  const laptop = (over) => computerFact(computerEntry(fresh({ cpu: 10, gpu: 0, ...over })), NOW, []);
  const server = (over) => computerFact(computerEntry(fresh({ cpu: 10, gpu: null, ...over }), "Build server", "c1"), NOW, []);
  const line = (...computers) => summaryLine([accountFixture("Claude", 60)], computers, []);
  const lowDisk = { disks: [{ name: "Disk", freeBytes: 6 * GB, totalBytes: 256 * GB }] };

  assert.deepEqual(line(laptop(), server()), { text: "Claude 60% left", tone: "ok" });
  assert.deepEqual(line(laptop(), server({ cpu: 60 })), { text: "Claude 60% left, Build server: busy", tone: "ok" });
  assert.deepEqual(line(laptop({ cpu: 95 }), server(lowDisk)), {
    text: "Build server: 6 GB of disk left, Claude 60% left",
    tone: "danger",
  });
  assert.deepEqual(line(laptop({ cpu: 95 }), server({ cpu: 95 })), {
    text: "Laptop: heavy load, Claude 60% left",
    tone: "warn",
  });
});
