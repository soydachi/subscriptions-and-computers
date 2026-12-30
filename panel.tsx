import type {
  PanelComputerResources,
  PanelProps,
  PanelQuotaSnapshot,
} from "@infinitary/contracts";
import { Button, Empty, focusWithRing } from "@infinitary/ui";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AccountFact,
  BudgetFact,
  ComputerFact,
  CpuSample,
  FreshMemo,
  Level,
} from "./facts";
import { accountFacts, budgetFacts, computerFact, pushCpuSample } from "./facts";
import { GAUGE_HEIGHT, GAUGE_WIDTH, gaugeParts } from "./gauge";
import {
  CONNECT_STOP,
  accountStopKey,
  budgetStopKey,
  computerStopKey,
  moveStop,
  panelStops,
} from "./keys";
import styles from "./panel.css";
import {
  BUDGET_DETAIL,
  WORDS,
  accountClosedTime,
  accountSentence,
  accountStateLabel,
  accountTitle,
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
  summaryLine,
} from "./words";

/** Up to this many accounts start open; a longer list starts folded so it fits on the rail. */
const ACCOUNTS_OPEN_UP_TO = 6;
/** From this many computers on, a computer's gauges show only when its row is open. */
const COMPUTERS_FOLDED_FROM = 4;
const TICK_MS = 30_000;
const EMPTY_ALIGNED = { padding: "0 0 var(--space-2)", color: "var(--fg-2)" };

type Kept = { open: Record<string, boolean>; stop: string | null };

function readKept(value: unknown): Kept {
  if (typeof value !== "object" || value === null) return { open: {}, stop: null };
  const record = value as { open?: unknown; stop?: unknown };
  const open: Record<string, boolean> = {};
  if (typeof record.open === "object" && record.open !== null) {
    for (const [key, entry] of Object.entries(record.open as Record<string, unknown>)) {
      if (typeof entry === "boolean") open[key] = entry;
    }
  }
  return { open, stop: typeof record.stop === "string" ? record.stop : null };
}

function Chevron() {
  return (
    <svg className="sc-chev" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
      <path d="M3.5 1.5 7 5 3.5 8.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function Bar({ left, level }: { left: number; level: Level }) {
  const share = Math.max(0, Math.min(100, left));
  return (
    <span className="sc-bar" data-level={level} aria-hidden="true">
      <span style={{ width: `${share}%` }} />
    </span>
  );
}

/** What is left of one limit or budget: its bar, its percentage and its time. */
function Figures({ left, level, time }: { left: number; level: Level; time: string }) {
  return (
    <>
      <Bar left={left} level={level} />
      <span className="sc-pct" data-level={level}>
        {pct(left)}
      </span>
      <span className="sc-time">{time}</span>
    </>
  );
}

function Dials({ fact }: { fact: ComputerFact }) {
  return (
    <span className="sc-dials" aria-hidden="true">
      {fact.dials.map((dial) => (
        <span key={dial.kind} className="sc-dial" data-level={dial.level}>
          <svg
            viewBox={`0 0 ${GAUGE_WIDTH} ${GAUGE_HEIGHT}`}
            width={GAUGE_WIDTH}
            height={GAUGE_HEIGHT}
            aria-hidden="true"
            focusable="false"
          >
            {gaugeParts(dial.value).map((part, index) => (
              <g key={index}>
                <path className="t" d={part.track} />
                {part.lit !== undefined && <path className="b" d={part.lit} />}
              </g>
            ))}
            <text x="28" y="32.5" textAnchor="middle" className={dial.word !== undefined ? "w" : undefined}>
              {dialText(dial)}
            </text>
          </svg>
          <span>{dialLabel(dial.kind)}</span>
        </span>
      ))}
    </span>
  );
}

function Details({ fact }: { fact: ComputerFact }) {
  return (
    <dl className="sc-more">
      <div>
        <dt>{WORDS.memory}</dt>
        <dd>{memoryDetail(fact)}</dd>
      </div>
      <div>
        <dt>{WORDS.disk}</dt>
        <dd>{diskDetail(fact)}</dd>
      </div>
    </dl>
  );
}

type RowProps = {
  open: boolean;
  /** The panel's one Tab stop is on this row. */
  active: boolean;
  onToggle: (key: string) => void;
  onFocusStop: (key: string) => void;
};

function AccountName({ account, open }: { account: AccountFact; open: boolean }) {
  const title = accountTitle(account);
  if (account.holder === undefined || open) return <span title={title}>{account.name}</span>;
  return (
    <span className="sc-two" title={title}>
      <span>{account.service}</span>
      <span>{account.holder}</span>
    </span>
  );
}

function AccountRow({
  account,
  open,
  active,
  onToggle,
  onFocusStop,
  onSignIn,
}: RowProps & { account: AccountFact; onSignIn: () => void }) {
  const stop = accountStopKey(account);
  if (account.lowest === null) {
    return (
      <li className="sc-item">
        <div className="sc-row sc-flat">
          <span className="sc-name">
            <span className="sc-gap" aria-hidden="true" />
            <AccountName account={account} open={false} />
          </span>
          <span className="sc-said">
            {account.state === "sign-in" ? (
              <Button
                size="sm"
                variant="secondary"
                data-stop={stop}
                tabIndex={active ? 0 : -1}
                aria-label={signInLabel(account)}
                onClick={onSignIn}
                onFocus={() => onFocusStop(stop)}
              >
                {WORDS.signInAgain}
              </Button>
            ) : (
              accountStateLabel(account)
            )}
          </span>
        </div>
        {account.detail !== undefined && <p className="sc-note">{account.detail}</p>}
      </li>
    );
  }

  const old = account.state === "old";
  return (
    <li className="sc-item" data-open={open ? "" : undefined}>
      <button
        type="button"
        className="sc-row"
        aria-expanded={open}
        aria-label={accountSentence(account)}
        data-stop={stop}
        tabIndex={active ? 0 : -1}
        onClick={() => onToggle(stop)}
        onFocus={() => onFocusStop(stop)}
      >
        <span className="sc-name">
          <Chevron />
          <AccountName account={account} open={open} />
        </span>
        {!open && (
          <>
            <span className="sc-lanes" aria-hidden="true">
              {account.limits.map((limit) => (
                <Bar key={limit.id} left={limit.left} level={old ? "old" : limit.level} />
              ))}
            </span>
            <span className="sc-pct" data-level={old ? "old" : account.lowest.level}>
              {pct(account.lowest.left)}
            </span>
            <span className="sc-time">{accountClosedTime(account)}</span>
          </>
        )}
      </button>
      {open &&
        account.limits.map((limit) => (
          <div key={limit.id} className="sc-line">
            <span className="sc-label" title={limitLabel(limit)}>
              {limitShortLabel(limit)}
            </span>
            <Figures left={limit.left} level={old ? "old" : limit.level} time={limitTime(limit)} />
          </div>
        ))}
    </li>
  );
}

function BudgetRow({ fact, open, active, onToggle, onFocusStop }: RowProps & { fact: BudgetFact }) {
  const stop = budgetStopKey(fact);
  return (
    <li className="sc-item sc-budget" data-open={open ? "" : undefined}>
      <button
        type="button"
        className="sc-row"
        aria-expanded={open}
        aria-label={budgetSentence(fact)}
        data-stop={stop}
        tabIndex={active ? 0 : -1}
        onClick={() => onToggle(stop)}
        onFocus={() => onFocusStop(stop)}
      >
        <span className="sc-name sc-wide">
          <Chevron />
          <span title={fact.name}>{fact.name}</span>
        </span>
      </button>
      <div className="sc-line">
        <span className="sc-label" title={budgetMeasure(fact)}>
          {budgetShortMeasure(fact)}
        </span>
        {fact.left !== undefined ? (
          <Figures left={fact.left} level={fact.level} time={budgetTime(fact)} />
        ) : (
          <span className="sc-said">{WORDS.unknown}</span>
        )}
      </div>
      {fact.detail !== undefined && <p className="sc-note">{fact.detail}</p>}
      {open && <p className="sc-note">{BUDGET_DETAIL}</p>}
    </li>
  );
}

function ComputerRow({
  fact,
  open,
  active,
  many,
  onToggle,
  onFocusStop,
}: RowProps & { fact: ComputerFact; many: boolean }) {
  const stop = computerStopKey(fact);
  return (
    <li className="sc-item sc-computer" data-open={open ? "" : undefined}>
      <button
        type="button"
        className="sc-row sc-pc"
        aria-expanded={open}
        aria-label={computerSentence(fact)}
        data-stop={stop}
        tabIndex={active ? 0 : -1}
        onClick={() => onToggle(stop)}
        onFocus={() => onFocusStop(stop)}
      >
        <span className="sc-pcname">
          <span className="sc-name">
            <Chevron />
            <span title={fact.name}>{fact.name}</span>
          </span>
          <span className="sc-word" data-level={fact.tone}>
            {computerWord(fact)}
          </span>
        </span>
        {!many && <Dials fact={fact} />}
      </button>
      {many && open && <Dials fact={fact} />}
      {open && <Details fact={fact} />}
    </li>
  );
}

export default function Panel({ reads, point, rail, asks }: PanelProps) {
  const [snapshot, setSnapshot] = useState<PanelQuotaSnapshot>(null);
  const [computers, setComputers] = useState<PanelComputerResources | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [openRows, setOpenRows] = useState<Record<string, boolean>>(() => readKept(rail?.kept).open);
  const [currentStop, setCurrentStop] = useState<string | null>(() => readKept(rail?.kept).stop);
  const rootRef = useRef<HTMLDivElement>(null);
  const cpuHistory = useRef<Map<string, CpuSample[]>>(new Map());
  const freshMemo = useRef<Map<string, FreshMemo>>(new Map());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  useEffect(
    () =>
      reads.subscribe("quota.snapshot", (value) => {
        setSnapshot(value);
        setNow(Date.now());
      }),
    [reads],
  );

  useEffect(
    () =>
      reads.subscribe("computers.resources", (value) => {
        const arrived = Date.now();
        for (const computer of value.computers) {
          const reading = computer.reading;
          if (reading.status !== "fresh") continue;
          const key = computer.computerId ?? "home";
          const at = arrived - Math.max(0, reading.ageMs ?? 0);
          const busy = Math.max(0, Math.min(100, 100 * (1 - reading.observation.cpu.idleFraction)));
          const previous = cpuHistory.current.get(key) ?? [];
          cpuHistory.current.set(
            key,
            pushCpuSample(previous, {
              at,
              busy,
              epoch: reading.observation.epoch,
              sequence: reading.observation.sequence,
            }),
          );
          freshMemo.current.set(key, { at, reading });
        }
        setComputers(value);
        setNow(arrived);
      }),
    [reads],
  );

  const accounts = useMemo(() => accountFacts(snapshot, now), [snapshot, now]);
  const budgets = useMemo(() => budgetFacts(snapshot, now), [snapshot, now]);
  const computerFacts = useMemo(() => {
    if (!computers) return [];
    const ordered = [...computers.computers].sort(
      (one, other) => Number(one.computerId !== null) - Number(other.computerId !== null),
    );
    return ordered.map((computer) =>
      computerFact(
        computer,
        now,
        cpuHistory.current.get(computer.computerId ?? "home") ?? [],
        freshMemo.current.get(computer.computerId ?? "home"),
      ),
    );
  }, [computers, now]);

  const nothingConnected = snapshot !== null && accounts.length === 0 && budgets.length === 0;
  const stopKeys = useMemo(
    () => panelStops(accounts, computerFacts, budgets, nothingConnected),
    [accounts, computerFacts, budgets, nothingConnected],
  );
  const activeStop = currentStop !== null && stopKeys.includes(currentStop) ? currentStop : (stopKeys[0] ?? null);

  const summary = useMemo(
    () => summaryLine(accounts, computerFacts, budgets),
    [accounts, computerFacts, budgets],
  );
  const summaryKey = summary ? `${summary.tone}|${summary.text}` : "";

  useEffect(() => {
    if (!rail) return;
    rail.summarize(summary ? [{ line: summary.text, tone: summary.tone }] : null);
    return () => rail.summarize(null);
    // Keyed on the words: the summary object is new on every tick, and sending it each time would blink the header.
  }, [rail, summaryKey]);

  useEffect(() => {
    if (!rail) return;
    void rail.keep({ open: openRows, stop: activeStop });
  }, [rail, openRows, activeStop]);

  useEffect(
    () =>
      asks.onFocus(() => {
        const rows = rootRef.current?.querySelectorAll<HTMLElement>("[data-stop]") ?? [];
        const row = [...rows].find((element) => element.tabIndex === 0) ?? rows[0];
        if (row) focusWithRing(row);
      }),
    [asks],
  );

  const isOpen = (key: string, fallback: boolean): boolean => openRows[key] ?? fallback;
  const toggle = (key: string, fallback: boolean) => {
    setCurrentStop(key);
    setOpenRows((previous) => ({ ...previous, [key]: !(previous[key] ?? fallback) }));
  };
  const openAccountSettings = () => void point.openSettings("subscriptions");

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const row = target?.closest<HTMLElement>("[data-stop]");
    if (!row || event.altKey || event.ctrlKey || event.metaKey) return;
    const key = row.dataset.stop ?? "";
    const next = moveStop(stopKeys, key, event.key);
    if (next === null) return;
    event.preventDefault();
    setCurrentStop(next);
    focusStop(next);
  };

  const focusStop = (key: string) => {
    const rows = rootRef.current?.querySelectorAll<HTMLElement>("[data-stop]") ?? [];
    for (const row of rows) if (row.dataset.stop === key) row.focus();
  };

  const accountsStartOpen = accounts.length <= ACCOUNTS_OPEN_UP_TO;
  const manyComputers = computerFacts.length >= COMPUTERS_FOLDED_FROM;

  return (
    <div ref={rootRef} className="sc" onKeyDown={handleKeyDown}>
      <style>{styles}</style>
      {(accounts.length > 0 || budgets.length === 0) && (
        <section aria-label={WORDS.subscriptions}>
          <div className="sc-heads">
            <span>{WORDS.subscriptions}</span>
            {accounts.length > 0 && (
              <>
                <span>{WORDS.left}</span>
                <span>{WORDS.resets}</span>
              </>
            )}
          </div>
          {accounts.length > 0 && (
            <ul className="sc-list">
              {accounts.map((account) => {
                const key = accountStopKey(account);
                return (
                  <AccountRow
                    key={account.key}
                    account={account}
                    open={isOpen(key, accountsStartOpen)}
                    active={activeStop === key}
                    onToggle={(stop) => toggle(stop, accountsStartOpen)}
                    onFocusStop={setCurrentStop}
                    onSignIn={openAccountSettings}
                  />
                );
              })}
            </ul>
          )}
          {snapshot === null && <Empty style={EMPTY_ALIGNED}>{WORDS.noAccountsRead}</Empty>}
          {nothingConnected && (
            <>
              <Empty style={EMPTY_ALIGNED}>{WORDS.noAccounts}</Empty>
              <Button
                size="sm"
                variant="secondary"
                data-stop={CONNECT_STOP}
                tabIndex={activeStop === CONNECT_STOP ? 0 : -1}
                onClick={openAccountSettings}
                onFocus={() => setCurrentStop(CONNECT_STOP)}
              >
                {WORDS.openSettings}
              </Button>
            </>
          )}
        </section>
      )}
      {budgets.length > 0 && (
        <section aria-label={WORDS.budgets}>
          <div className="sc-heads">
            <span>{WORDS.budgets}</span>
            <span>{WORDS.left}</span>
            <span>{WORDS.resets}</span>
          </div>
          <ul className="sc-list sc-budgets">
            {budgets.map((fact) => {
              const key = budgetStopKey(fact);
              return (
                <BudgetRow
                  key={fact.key}
                  fact={fact}
                  open={isOpen(key, false)}
                  active={activeStop === key}
                  onToggle={(stop) => toggle(stop, false)}
                  onFocusStop={setCurrentStop}
                />
              );
            })}
          </ul>
        </section>
      )}
      <section aria-label={WORDS.computers}>
        <div className="sc-heads sc-heads-pc">
          <span>{computerFacts.length > 1 ? WORDS.computers : WORDS.computer}</span>
          {computerFacts.length > 0 && <span>{WORDS.inUse}</span>}
        </div>
        {computerFacts.length === 0 ? (
          <Empty style={EMPTY_ALIGNED}>{WORDS.noComputersRead}</Empty>
        ) : (
          <ul className="sc-list sc-computers">
            {computerFacts.map((fact) => {
              const key = computerStopKey(fact);
              return (
                <ComputerRow
                  key={fact.key}
                  fact={fact}
                  open={isOpen(key, false)}
                  active={activeStop === key}
                  many={manyComputers}
                  onToggle={(stop) => toggle(stop, false)}
                  onFocusStop={setCurrentStop}
                />
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
