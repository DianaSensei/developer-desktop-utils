import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { usePluginSdkFor, usePluginState } from '@/platform';
import { Label } from '@/components/ui/label';
import { SectionLabel } from '@/components/ui/section-label';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DateTimePanel } from '@/components/ui/date-time-panel';
import {
  ArrowLeftRight, RotateCw, ChevronLeft, ChevronRight,
  Calendar, Info, Timer,
} from 'lucide-react';
import { IconButton } from '@/components/ui/icon-button';
import { IconTurn } from '@/components/ui/icon-motion';
import { CopyButton } from '@/components/ui/copy-button';
import {
  format, parseISO, getUnixTime,
  startOfDay, endOfDay, startOfWeek, endOfWeek,
  startOfMonth, endOfMonth, startOfYear, endOfYear,
  getWeekOfMonth,
  differenceInMilliseconds, differenceInSeconds, differenceInMinutes,
  differenceInHours, differenceInDays, differenceInWeeks,
  differenceInMonths, differenceInYears,
  intervalToDuration,
} from 'date-fns';
import { useHandedText } from '@/hooks/useHandedText';
import { useQuickPaste } from '@/hooks/useQuickPaste';
import { CollapsibleSection } from '@/components/ui/collapsible-section';
import { cn } from '@/lib/utils';
import { PaneButton } from '@/components/ui/tool-layout';
import { ToolForm } from '@/components/ui/tool-section';
import { useMessages } from '@/contexts/LocaleContext';
import { Tooltip } from '@/components/ui/tooltip';
import MESSAGES from '@/components/tools/DateTimeTool.messages';

// ─── constants ────────────────────────────────────────────────────────────

const TIMEZONES = [
  'UTC',
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
  'Europe/London', 'Europe/Paris', 'Europe/Berlin',
  'Asia/Dubai', 'Asia/Kolkata', 'Asia/Bangkok', 'Asia/Singapore',
  'Asia/Tokyo', 'Asia/Shanghai',
  'Australia/Sydney', 'Pacific/Auckland',
];

const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

// ─── helpers ──────────────────────────────────────────────────────────────

/** Extract wall-clock components in `tz` via Intl — reliable across all system timezones. */
function intlParts(date: Date, tz: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => parseInt(parts.find((p) => p.type === type)?.value ?? '0');
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') % 24, minute: get('minute'), second: get('second') };
}

// Minutes by which tz local time is AHEAD of UTC (positive = east of UTC)
function tzOffsetMinutes(date: Date, tz: string): number {
  try {
    const p = intlParts(date, tz);
    const wallMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    // `intlParts` has no milliseconds, so compare against the whole second.
    return Math.round((wallMs - Math.floor(date.getTime() / 1000) * 1000) / 60000);
  } catch { return 0; }
}

function getLocalTzLabel(tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en', {
      timeZone: tz, timeZoneName: 'shortOffset',
    }).formatToParts(new Date());
    return parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
  } catch { return ''; }
}

// Format a UTC Date into wall-clock display for the given timezone.
// Uses Intl to get correct wall-clock components, then builds a local Date
// so date-fns format reads the right values regardless of system timezone.
function formatInTz(date: Date, tz: string, fmt: string): string {
  try {
    const p = intlParts(date, tz);
    // new Date(y, m, d, h, min, s) — local constructor, date-fns format reads local getters correctly
    return format(new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second), fmt);
  } catch { return format(date, fmt); }
}

/** Wall-clock components in `tz` → the UTC instant. The offset is taken
 *  twice: the first guess can sit on the other side of a DST change than the
 *  wall time itself, which put such times an hour off. */
export function zonedWallToUtc(yr: number, mo: number, dy: number, hr: number, mn: number, sc: number, tz: string): Date {
  const utcGuess = Date.UTC(yr, mo, dy, hr, mn, sc);
  const first = tzOffsetMinutes(new Date(utcGuess), tz);
  const second = tzOffsetMinutes(new Date(utcGuess - first * 60000), tz);
  return new Date(utcGuess - second * 60000);
}

/** Unix time with the unit chosen by magnitude: s, ms, µs or ns. */
export function fromUnixAny(digits: string): Date | null {
  const n = Number(digits);
  if (!Number.isFinite(n)) return null;
  const abs = Math.abs(n);
  const ms = abs < 1e11 ? n * 1000 : abs < 1e14 ? n : abs < 1e17 ? n / 1000 : n / 1e6;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Whole-number input that is read as a Unix timestamp. Four digits stay a
 *  year (`2026`), as before. */
export function looksLikeUnixTime(s: string): boolean {
  return /^-?\d+$/.test(s) && !/^\d{4}$/.test(s);
}

// Parse a date string whose components are expressed in `tz` local time
export function parseInTz(str: string, tz: string): Date | null {
  const s = str.trim();
  if (!s) return null;

  // Unix timestamps are absolute — no tz adjustment
  if (looksLikeUnixTime(s)) return fromUnixAny(s);

  // Time-only: attach today's date (in tz context)
  const timeOnly = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (timeOnly) {
    const todayInTz = formatInTz(new Date(), tz, 'yyyy-MM-dd');
    return parseInTz(`${todayInTz} ${s}`, tz);
  }

  // Parse naive components then reinterpret in tz
  let naive: Date | null = null;
  try {
    // Use parseISO for ISO date / date-time strings so a bare `YYYY-MM-DD`
    // (or `YYYY-MM`, `YYYY`) is read as local wall-clock midnight. `new Date('YYYY-MM-DD')` would
    // parse it as UTC midnight, then the getLocal* reads below would shift it
    // a day backwards in any timezone west of UTC.
    const isIso = s.includes('T') || /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(s);
    naive = isIso ? parseISO(s) : new Date(s);
    if (isNaN(naive.getTime())) naive = null;
  } catch { /* */ }
  if (!naive) return null;

  // A string that names its own offset (`Z`, `+07:00`, `GMT`) is already an
  // instant; reading it as wall time in `tz` would move it.
  if (/(?:Z|[+-]\d{2}(?::?\d{2})?|\b(?:GMT|UTC)(?:[+-]\d{1,4})?)$/i.test(s)) return naive;

  // Treat the typed components as being in `tz`
  return zonedWallToUtc(
    naive.getFullYear(), naive.getMonth(), naive.getDate(),
    naive.getHours(), naive.getMinutes(), naive.getSeconds(), tz,
  );
}

export function formatRFC3339InTz(date: Date, tz: string): string {
  const offset = tzOffsetMinutes(date, tz);
  const wall = formatInTz(date, tz, "yyyy-MM-dd'T'HH:mm:ss");
  if (offset === 0) return `${wall}Z`;
  const sign = offset > 0 ? '+' : '-';
  const abs = Math.abs(offset);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${wall}${sign}${hh}:${mm}`;
}

function tryFormatInTz(date: Date, tz: string, fmt: string): string | null {
  try {
    const result = formatInTz(date, tz, fmt);
    // date-fns returns the format string unchanged when it has no valid tokens
    if (result === fmt && fmt.length > 0) return null;
    return result;
  } catch { return null; }
}

type T = (key: keyof typeof MESSAGES, params?: Record<string, string | number>) => string;

const DURATION_UNITS = ['year', 'month', 'day', 'hour', 'minute', 'second'] as const;

/** Localized parts such as "3 years", "2 hours". */
function durationParts(a: Date, b: Date, t: T): string[] {
  const [earlier, later] = a <= b ? [a, b] : [b, a];
  const dur = intervalToDuration({ start: earlier, end: later });
  return DURATION_UNITS.flatMap((u) => {
    const n = dur[`${u}s`] ?? 0;
    return n ? [t(n === 1 ? `dur.${u}` : `dur.${u}s`, { n })] : [];
  });
}

function humanReadableDuration(a: Date, b: Date, t: T): string {
  const parts = durationParts(a, b, t);
  return parts.length ? parts.join(', ') : t('zeroSeconds');
}

/** Fills `{{x}}` slots in a template with React nodes, keeping each locale's word order. */
function richText(template: string, slots: Record<string, React.ReactNode>) {
  return template.split(/(\{\{\w+\}\})/).map((part, i) => {
    const key = /^\{\{(\w+)\}\}$/.exec(part)?.[1];
    return key && key in slots ? <span key={i}>{slots[key]}</span> : part;
  });
}

// Units are distinguished by weight and separators, not color: the words
// already name the unit.
function DurationParts({ a, b, t }: { a: Date; b: Date; t: T }) {
  const parts = durationParts(a, b, t);

  if (!parts.length) return <span className="font-semibold font-mono">{t('zeroSeconds')}</span>;
  return (
    <>
      {parts.map((text, i) => (
        <span key={i}>
          <span className="font-semibold font-mono">{text}</span>
          {i < parts.length - 1 && <span className="text-fg-mute/50 mx-0.5">·</span>}
        </span>
      ))}
    </>
  );
}

// ─── format / boundary config ─────────────────────────────────────────────

interface FormatRow {
  label: string;
  description: string;
  tzSensitive: boolean;
  value: (d: Date, tz: string, t: T) => string;
}

const FORMAT_ROWS: FormatRow[] = [
  {
    label: 'Unix (s)', tzSensitive: false,
    description: 'Integer seconds since 00:00:00 UTC, 1 Jan 1970. Timezone-independent; identical for every tz.',
    value: (d) => getUnixTime(d).toString(),
  },
  {
    label: 'Unix (ms)', tzSensitive: false,
    description: 'Milliseconds since the Unix epoch. Multiply Unix (s) by 1000. Timezone-independent.',
    value: (d) => d.getTime().toString(),
  },
  {
    label: 'ISO 8601', tzSensitive: false,
    description: 'Full ISO 8601 in UTC: YYYY-MM-DDTHH:mm:ss.sssZ. Always ends in Z (zero UTC offset). Timezone-independent.',
    value: (d) => d.toISOString(),
  },
  {
    label: 'ISO 8601 (local)', tzSensitive: true,
    description: 'ISO 8601 extended with local timezone offset (±HH:MM). Same moment as ISO 8601, but expressed in the chosen timezone. Example: 2026-06-14T15:30:00+07:00.',
    value: (d, tz) => formatRFC3339InTz(d, tz),
  },
  {
    label: 'RFC 2822', tzSensitive: false,
    description: 'Email / HTTP date format defined in RFC 2822. Always expressed in UTC (GMT). Example: Sat, 14 Jun 2026 08:30:00 GMT.',
    value: (d) => d.toUTCString(),
  },
  {
    label: 'RFC 3339', tzSensitive: true,
    description: 'Internet timestamp (RFC 3339 / RFC 8601 profile). Like ISO 8601 extended but stricter: requires explicit offset or Z, no fractional seconds by default. Example: 2026-06-14T15:30:00+07:00.',
    value: (d, tz) => formatRFC3339InTz(d, tz),
  },
  {
    label: 'Date', tzSensitive: true,
    description: 'Date-only component in the selected timezone: YYYY-MM-DD. Changes when the timezone crosses midnight.',
    value: (d, tz) => formatInTz(d, tz, 'yyyy-MM-dd'),
  },
  {
    label: 'Date (long)', tzSensitive: true,
    description: 'Human-readable date with full month name. Example: June 14, 2026.',
    value: (d, tz) => formatInTz(d, tz, 'MMMM d, yyyy'),
  },
  {
    label: 'Time', tzSensitive: true,
    description: '24-hour wall-clock time in the selected timezone: HH:mm:ss.',
    value: (d, tz) => formatInTz(d, tz, 'HH:mm:ss'),
  },
  {
    label: 'Time (12 h)', tzSensitive: true,
    description: '12-hour clock with AM/PM in the selected timezone. Example: 03:30:00 PM.',
    value: (d, tz) => formatInTz(d, tz, 'hh:mm:ss a'),
  },
  {
    label: 'DateTime', tzSensitive: true,
    description: 'Combined date and time, space-separated: YYYY-MM-DD HH:mm:ss. Common SQL / log format.',
    value: (d, tz) => formatInTz(d, tz, 'yyyy-MM-dd HH:mm:ss'),
  },
  {
    label: 'Day of week', tzSensitive: true,
    description: 'Full weekday name in the selected timezone. The day can differ from UTC near midnight.',
    value: (d, tz) => formatInTz(d, tz, 'EEEE'),
  },
  {
    label: 'Week of year', tzSensitive: true,
    description: 'ISO week number (1–53). Week 1 is the week containing the first Thursday of the year (Mon-first weeks).',
    // I / RRRR: ISO week and ISO week-numbering year (2026-12-28 is week 53
    // of 2026; `w` / `yyyy` would say week 1).
    value: (d, tz, t) => t('weekOf', { w: formatInTz(d, tz, 'I'), period: formatInTz(d, tz, 'RRRR') }),
  },
  {
    label: 'Week of month', tzSensitive: true,
    description: 'Which week within the month the date falls in (1–5), counting Mon-first weeks.',
    value: (d, tz, t) => {
      const wall = new Date(formatInTz(d, tz, "yyyy-MM-dd'T'HH:mm:ss"));
      const w = getWeekOfMonth(wall, { weekStartsOn: 1 });
      return t('weekOf', { w, period: formatInTz(d, tz, 'MMMM yyyy') });
    },
  },
];

const BOUNDARY_PAIRS: [string, (d: Date) => Date, (d: Date) => Date][] = [
  ['Day',   startOfDay,   endOfDay],
  ['Week',  (d) => startOfWeek(d, { weekStartsOn: 1 }), (d) => endOfWeek(d, { weekStartsOn: 1 })],
  ['Month', startOfMonth, endOfMonth],
  ['Year',  startOfYear,  endOfYear],
];

// ─── sub-components ────────────────────────────────────────────────────────

// Kit Tooltip: opens on keyboard focus and is not clipped at edges.
function InfoTip({ text, label }: { text: string; label: string }) {
  return (
    <Tooltip label={label} description={text} side="top" width={240}>
      <button type="button" aria-label={label} className="inline-flex items-center rounded-xs text-fg-mute/40 hover:text-fg-mute focus-visible:outline-hidden focus-visible:ring-[3px] focus-visible:ring-focus">
        <Info className="h-2.5 w-2.5" />
      </button>
    </Tooltip>
  );
}

function CopyValue({ value, dim = false }: { value: string; dim?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-1">
      <span className={cn('min-w-0 font-mono text-xs break-words', dim && 'text-fg-mute')}>{value}</span>
      {!dim && (
        <CopyButton
          value={value}
          variant="ghost"
          className="h-6 w-6 shrink-0 p-0 text-fg-mute"
          iconClassName="h-3 w-3"
        />
      )}
    </div>
  );
}

function TzSelect({ label, value, onChange, availableTzs }: {
  label: string; value: string; onChange: (v: string) => void; availableTzs: string[];
}) {
  return (
    <div className="flex items-center gap-2 flex-1">
      <span className="text-xs text-fg-mute shrink-0">{label}</span>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="flex-1 h-ctl text-xs rounded-sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {availableTzs.map((t) => {
            const offset = getLocalTzLabel(t);
            return <SelectItem key={t} value={t}>{t}{offset ? ` (${offset})` : ''}</SelectItem>;
          })}
        </SelectContent>
      </Select>
    </div>
  );
}

// ─── Diff Date Input (picker-enabled, no live mode) ───────────────────────

function DiffDateInput({ value, onChange, tz }: {
  value: string; onChange: (v: string) => void; tz: string;
}) {
  const m = useMessages(MESSAGES);
  const [showPicker, setShowPicker] = useState(false);
  const [snapshot, setSnapshot] = useState<Date | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const parsed = useMemo(() => parseInTz(value, tz), [value, tz]);
  const hasError = !!value.trim() && !parsed;

  useEffect(() => {
    if (!showPicker) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as Element;
      // Ignore clicks inside a Radix popover/select portal (month/year dropdowns).
      if (t.closest?.('[data-radix-popper-content-wrapper]')) return;
      if (ref.current && !ref.current.contains(t)) setShowPicker(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showPicker]);

  return (
    <div className="relative" ref={ref}>
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={m('inputPlaceholder')}
        className={cn('font-mono text-xs h-ctl pr-9', hasError && 'border-bad')}
      />
      <button
        type="button"
        aria-label={m('pickDate')}
        title={m('pickDate')}
        onClick={() => {
          if (showPicker) { setShowPicker(false); return; }
          setSnapshot(parsed ?? new Date());
          setShowPicker(true);
        }}
        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded hover:bg-bg-2 text-fg-mute hover:text-fg transition-colors"
      >
        <Calendar className="h-3 w-3" />
      </button>
      {showPicker && snapshot && (
        <div className="absolute top-full left-0 z-50 mt-1">
          <DateTimePanel
            value={snapshot}
            tz={tz}
            onConfirm={(d) => {
              onChange(formatInTz(d, tz, "yyyy-MM-dd'T'HH:mm:ss"));
              setShowPicker(false);
              setSnapshot(null);
            }}
            onCancel={() => { setShowPicker(false); setSnapshot(null); }}
          />
        </div>
      )}
    </div>
  );
}

// ─── main ──────────────────────────────────────────────────────────────────

export function DateTimeTool() {
  const sdk = usePluginSdkFor('unix-time');
  const m = useMessages(MESSAGES);
  // `datetime:raw` held the live clock, rewritten every second, so it cannot
  // tell a typed value from a tick; start from a fresh key (empty = live).
  const [rawInput, setRawInput] = usePluginState(sdk, 'datetime:input', '');
  const [inputTz, setInputTz] = usePluginState(sdk, 'datetime:inputTz', LOCAL_TZ || 'UTC', { legacyKey: 'devtool:datetime:inputTz' });
  const [outputTz, setOutputTz] = usePluginState(sdk, 'datetime:outputTz', LOCAL_TZ || 'UTC', { legacyKey: 'devtool:datetime:outputTz' });
  const [showPicker, setShowPicker] = useState(false);
  // frozen snapshot of parsedDate at the moment picker was opened
  const [pickerSnapshot, setPickerSnapshot] = useState<Date | null>(null);

  const [diffA, setDiffA] = usePluginState(sdk, 'datetime:diffA', '', { legacyKey: 'devtool:datetime:diffA' });
  const [diffB, setDiffB] = usePluginState(sdk, 'datetime:diffB', '', { legacyKey: 'devtool:datetime:diffB' });
  const [showFormats, setShowFormats] = usePluginState(sdk, 'datetime:showFormats', true, { legacyKey: 'devtool:datetime:showFormats' });
  const [showBoundaries, setShowBoundaries] = usePluginState(sdk, 'datetime:showBoundaries', true, { legacyKey: 'devtool:datetime:showBoundaries' });
  const [showDiff, setShowDiff] = usePluginState(sdk, 'datetime:showDiff', true, { legacyKey: 'devtool:datetime:showDiff' });
  const [customFmt, setCustomFmt] = usePluginState(sdk, 'datetime:customFmt', '', { legacyKey: 'devtool:datetime:customFmt' });

  // Live mode is "no input of my own": an empty saved input. Deriving it
  // from the saved input keeps a timestamp the user entered when the tool
  // remounts or the app restarts, instead of the clock replacing it.
  const [isLive, setIsLive] = useState(() => !rawInput.trim());
  const [liveDate, setLiveDate] = useState(new Date());

  // Live tick. Only the clock state changes; the persisted input is not
  // rewritten every second.
  useEffect(() => {
    if (!isLive) return;
    const id = setInterval(() => setLiveDate(new Date()), 1000);
    return () => clearInterval(id);
  }, [isLive]);

  const liveText = formatInTz(liveDate, inputTz, "yyyy-MM-dd'T'HH:mm:ss");
  const inputValue = isLive ? liveText : rawInput;

  const handleRawChange = (val: string) => {
    setRawInput(val);
    setIsLive(!val.trim());
  };

  // Editing the ticking clock: freeze it at the shown time and select it,
  // so typing replaces it rather than appending to a value that keeps moving.
  const handleInputFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    if (!isLive) return;
    setRawInput(liveText);
    setIsLive(false);
    const el = e.currentTarget;
    requestAnimationFrame(() => el.select());
  };

  // ⌘V / Ctrl+V fills the date/time input (and exits live mode) when no field
  // is focused. While editing a field, ⌘V pastes normally at the cursor.
  useQuickPaste(handleRawChange);
  useHandedText('unix-time', (text) => handleRawChange(text.trim()));

  const resetToNow = useCallback(() => {
    setIsLive(true);
    setLiveDate(new Date());
    setRawInput('');
  }, [setRawInput]);

  // When inputTz changes, update raw display to show same UTC moment in new tz
  const prevInputTz = useRef(inputTz);
  useEffect(() => {
    if (prevInputTz.current === inputTz) return;
    // Parse with the zone the text was written in, then move the ref on.
    const previousTz = prevInputTz.current;
    prevInputTz.current = inputTz;
    if (isLive) return; // live mode handles it via the interval
    const d = parseInTz(rawInput, previousTz);
    if (d) setRawInput(formatInTz(d, inputTz, "yyyy-MM-dd'T'HH:mm:ss"));
  }, [inputTz]); // eslint-disable-line react-hooks/exhaustive-deps

  // Authoritative UTC Date
  const parsedDate: Date | null = useMemo(() => {
    if (isLive) return liveDate;
    return parseInTz(rawInput, inputTz);
  }, [isLive, liveDate, rawInput, inputTz]);

  const openPicker = useCallback(() => {
    setPickerSnapshot(parsedDate ?? new Date());
    setShowPicker(true);
  }, [parsedDate]);

  const confirmPicker = useCallback((d: Date) => {
    setIsLive(false);
    setRawInput(formatInTz(d, inputTz, "yyyy-MM-dd'T'HH:mm:ss"));
    setShowPicker(false);
    setPickerSnapshot(null);
  }, [setRawInput, inputTz]);

  const cancelPicker = useCallback(() => {
    setShowPicker(false);
    setPickerSnapshot(null);
  }, []);

  const isTimestamp = looksLikeUnixTime(rawInput.trim());
  const parseError = !isLive && !!rawInput.trim() && !parsedDate;
  const showHint = !isLive && isTimestamp && !!parsedDate;
  const tzsDiffer = inputTz !== outputTz;

  const availableTzs = useMemo(() => (
    TIMEZONES.includes(LOCAL_TZ) ? TIMEZONES : [LOCAL_TZ, ...TIMEZONES]
  ), []);

  const diffResult = useMemo(() => {
    const a = parseInTz(diffA, inputTz);
    const b = parseInTz(diffB, inputTz);
    if (!a || !b) return null;
    const [earlier, later, sign] = a <= b ? [a, b, 1] : [b, a, -1];
    const abs = (n: number) => (sign * n) || 0;
    return {
      Milliseconds: abs(differenceInMilliseconds(later, earlier)),
      Seconds:      abs(differenceInSeconds(later, earlier)),
      Minutes:      abs(differenceInMinutes(later, earlier)),
      Hours:        abs(differenceInHours(later, earlier)),
      Days:         abs(differenceInDays(later, earlier)),
      Weeks:        abs(differenceInWeeks(later, earlier)),
      Months:       abs(differenceInMonths(later, earlier)),
      Years:        abs(differenceInYears(later, earlier)),
    };
  }, [diffA, diffB, inputTz]);

  const pickerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showPicker) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as Element;
      if (t.closest?.('[data-radix-popper-content-wrapper]')) return;
      if (pickerRef.current && !pickerRef.current.contains(t))
        setShowPicker(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showPicker, setShowPicker]);

  const [resets, setResets] = useState(0);
  const [tzSwaps, setTzSwaps] = useState(0);

  // Boundary calculation: apply boundary fn in inputTz space, then convert back
  const applyBoundaryInTz = (fn: (d: Date) => Date, d: Date, tz: string): Date => {
    // Convert UTC date to naive local in tz
    const wallStr = formatInTz(d, tz, 'yyyy-MM-dd HH:mm:ss');
    const naive = new Date(wallStr.replace(' ', 'T'));
    const b = fn(naive);
    // Re-interpret the bounded components as tz time
    return zonedWallToUtc(b.getFullYear(), b.getMonth(), b.getDate(), b.getHours(), b.getMinutes(), b.getSeconds(), tz);
  };


  return (
    <div className="flex h-full flex-col">
      <ToolForm>
        {/* Input */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Label className="text-xs">{m('dateTime')}</Label>
              {isLive && (
                <span className="flex items-center gap-1 text-[11px] text-acc font-medium">
                  <span className="inline-block h-1.5 w-1.5 rounded-full bg-acc animate-pulse" />
                  {m('live')}
                </span>
              )}
            </div>
            <PaneButton
              icon={<IconTurn icon={RotateCw} turns={resets} className="h-3.5 w-3.5" />}
              label={m('resetToNow')}
              onClick={() => { setResets((n) => n + 1); resetToNow(); }}
            />
          </div>

          <div className="relative" ref={pickerRef}>
            <Input
              value={inputValue}
              onFocus={handleInputFocus}
              onChange={(e) => handleRawChange(e.target.value)}
              placeholder={m('mainPlaceholder')}
              className={cn('font-mono text-sm pr-9', parseError && 'border-bad')}
            />
            <button
              type="button"
              aria-label={m('pickDate')}
              title={m('pickDate')}
              onClick={() => showPicker ? cancelPicker() : openPicker()}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded hover:bg-bg-2 text-fg-mute hover:text-fg transition-colors"
            >
              <Calendar className="h-3.5 w-3.5" />
            </button>

            {showPicker && pickerSnapshot && (
              <div className="absolute top-full left-0 z-50 mt-1">
                <DateTimePanel
                  value={pickerSnapshot}
                  tz={inputTz}
                  onConfirm={confirmPicker}
                  onCancel={cancelPicker}
                />
              </div>
            )}
          </div>

          {parseError && (
            <p className="text-xs text-bad">
              {m('parseError')}
            </p>
          )}
          {showHint && parsedDate && (
            <p className="text-xs text-fg-mute font-mono">→ {parsedDate.toISOString()}</p>
          )}
        </div>

        {/* Timezone selectors. Input labels use text-info and output labels
            text-warn throughout, as a consistent input/output pair (not a
            warning). */}
        <div className="flex flex-col gap-2 @xl:flex-row @xl:items-start @xl:gap-3">
          <div className="min-w-0 flex-1 space-y-0.5">
            <TzSelect label={m('inputTz')} value={inputTz} onChange={setInputTz} availableTzs={availableTzs} />
            {tzsDiffer && parsedDate && (
              <p className="text-[11px] font-mono text-fg-mute">
                {formatInTz(parsedDate, inputTz, 'yyyy-MM-dd HH:mm:ss')}{' '}
                <span className="text-info">{getLocalTzLabel(inputTz)}</span>
              </p>
            )}
          </div>
          <IconButton
            onClick={() => { setTzSwaps((n) => n + 1); setInputTz(outputTz); setOutputTz(inputTz); }}
            title={m('swapTz')}
            aria-label={m('swapTz')}
            className="self-center @xl:self-start"
          >
            <IconTurn icon={ArrowLeftRight} turns={tzSwaps} by={180} />
          </IconButton>
          <div className="min-w-0 flex-1 space-y-0.5">
            <TzSelect label={m('outputTz')} value={outputTz} onChange={setOutputTz} availableTzs={availableTzs} />
            {tzsDiffer && parsedDate && (
              <p className="text-[11px] font-mono text-fg-mute">
                {formatInTz(parsedDate, outputTz, 'yyyy-MM-dd HH:mm:ss')}{' '}
                <span className="text-warn">{getLocalTzLabel(outputTz)}</span>
              </p>
            )}
          </div>
        </div>

        <div className="grid gap-5 @4xl:grid-cols-[1.15fr_1fr] @4xl:items-start">
          {/* ── Formats ── */}
          <CollapsibleSection variant="bordered" eyebrow title={m('formats')} open={showFormats} onOpenChange={setShowFormats}>
            <div className="grid grid-cols-2 gap-x-4">
              {FORMAT_ROWS.map((row) => {
                const showDual = row.tzSensitive && tzsDiffer;
                const inVal  = parsedDate ? row.value(parsedDate, inputTz, m)  : '—';
                const outVal = parsedDate ? row.value(parsedDate, outputTz, m) : '—';

                return (
                  <div key={row.label} className="py-1.5 space-y-0.5 border-b last:border-b-0 [&:nth-last-child(2)]:border-b-0">
                    <div className="flex items-center gap-1">
                      <span className="text-[11px] text-fg-mute">{m(`fmt.${row.label}` as 'fmt.Date')}</span>
                      <InfoTip label={m(`fmt.${row.label}` as 'fmt.Date')} text={m(`desc.${row.label}` as 'desc.Date')} />
                    </div>
                    {showDual ? (
                      <>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] w-10 shrink-0 text-info">{getLocalTzLabel(inputTz) || m('in')}</span>
                          <CopyValue value={inVal} dim={!parsedDate} />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] w-10 shrink-0 text-warn">{getLocalTzLabel(outputTz) || m('out')}</span>
                          <CopyValue value={outVal} dim={!parsedDate} />
                        </div>
                      </>
                    ) : (
                      <CopyValue value={inVal} dim={!parsedDate} />
                    )}
                  </div>
                );
              })}
            </div>
            {/* Custom format */}
            <div className="border-t mt-0.5 pt-2 space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-fg-mute shrink-0 w-10">{m('custom')}</span>
                <Input
                  value={customFmt}
                  onChange={(e) => setCustomFmt(e.target.value)}
                  placeholder={m('customPlaceholder')}
                  className="h-6 text-[11px] font-mono py-0"
                />
              </div>
              {customFmt.trim() && parsedDate && (() => {
                const inVal  = tryFormatInTz(parsedDate, inputTz,  customFmt);
                const outVal = tryFormatInTz(parsedDate, outputTz, customFmt);
                if (inVal === null) return (
                  <p className="text-[11px] text-bad pl-12">{m('invalidFormat')}</p>
                );
                return tzsDiffer ? (
                  <>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] w-10 shrink-0 text-info">{getLocalTzLabel(inputTz) || m('in')}</span>
                      <CopyValue value={inVal} />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] w-10 shrink-0 text-warn">{getLocalTzLabel(outputTz) || m('out')}</span>
                      <CopyValue value={outVal ?? inVal} />
                    </div>
                  </>
                ) : (
                  <div className="pl-12">
                    <CopyValue value={inVal} />
                  </div>
                );
              })()}
            </div>
          </CollapsibleSection>

          <div className="space-y-5">
            {/* ── Boundaries ── */}
            <CollapsibleSection variant="bordered" eyebrow title={m('boundaries')} open={showBoundaries} onOpenChange={setShowBoundaries}>
              <div className="pt-1">
                <div className="grid grid-cols-[4rem_1fr_1fr] gap-2 pb-1">
                  <span />
                  <span className="text-[11px] font-medium text-fg-mute">{m('start')}</span>
                  <span className="text-[11px] font-medium text-fg-mute">{m('end')}</span>
                </div>
                {BOUNDARY_PAIRS.map(([label, startFn, endFn]) => {
                  // Compute boundary in the inputTz context
                  const s = parsedDate ? applyBoundaryInTz(startFn, parsedDate, inputTz) : null;
                  const e = parsedDate ? applyBoundaryInTz(endFn,   parsedDate, inputTz) : null;

                  const renderCell = (bd: Date | null) => {
                    if (!bd) return <span className="text-xs text-fg-mute">—</span>;
                    const inStr  = formatInTz(bd, inputTz, 'yyyy-MM-dd HH:mm:ss');
                    const outStr = formatInTz(bd, outputTz, 'yyyy-MM-dd HH:mm:ss');
                    const ts = getUnixTime(bd);
                    return (
                      <div className="flex flex-col gap-0.5">
                        <div className="flex items-center gap-1">
                          <span className="font-mono text-xs">{inStr}</span>
                          <CopyButton value={inStr} variant="ghost" className="h-5 w-5 shrink-0 p-0 text-fg-mute" iconClassName="h-3 w-3" />
                        </div>
                        {tzsDiffer && inStr !== outStr && (
                          <span className="font-mono text-[11px] text-fg-mute">
                            {outStr}{' '}(<span className="text-warn">{getLocalTzLabel(outputTz)}</span>)
                          </span>
                        )}
                        <div className="flex items-center gap-1">
                          <span className="font-mono text-[11px] text-fg-mute">{ts}</span>
                          <CopyButton value={String(ts)} variant="ghost" className="h-5 w-5 shrink-0 p-0 text-fg-mute" iconClassName="h-3 w-3" />
                        </div>
                      </div>
                    );
                  };

                  return (
                    <div key={label} className="grid grid-cols-[4rem_1fr_1fr] gap-2 py-1.5 border-t">
                      <span className="text-xs text-fg-mute self-start pt-0.5">{m(`boundary.${label}` as 'boundary.Day')}</span>
                      {renderCell(s)}
                      {renderCell(e)}
                    </div>
                  );
                })}
              </div>
            </CollapsibleSection>

            {/* ── Time Diff ── */}
            <CollapsibleSection variant="bordered" eyebrow title={m('timeDifference')} icon={<Timer className="h-3.5 w-3.5" />} open={showDiff} onOpenChange={setShowDiff}>
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  {([['from', diffA, setDiffA], ['to', diffB, setDiffB]] as const).map(([lbl, val, set]) => (
                    <div key={lbl} className="space-y-1">
                      <div className="flex items-center justify-between">
                        <SectionLabel>{m(lbl)}</SectionLabel>
                        <button
                          onClick={() => set(formatInTz(new Date(), inputTz, "yyyy-MM-dd'T'HH:mm:ss"))}
                          className="text-[11px] text-fg-mute hover:text-fg transition-colors"
                        >
                          {m('now')}
                        </button>
                      </div>
                      <DiffDateInput value={val} onChange={set} tz={inputTz} />
                    </div>
                  ))}
                </div>
                {diffResult ? (() => {
                  const aDate = parseInTz(diffA, inputTz)!;
                  const bDate = parseInTz(diffB, inputTz)!;
                  const isForward = bDate >= aDate;
                  const duration = humanReadableDuration(aDate, bDate, m);
                  return (
                    <div className="space-y-2">
                      <div className="rounded-lg border border-line px-3 py-2.5 space-y-2.5">
                        {/* Timeline visual */}
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-semibold text-fg shrink-0">{m('from')}</span>
                          <div className="flex flex-1 items-center gap-1.5 min-w-0">
                            <div className={cn('h-0.5 flex-1 rounded-full', isForward ? 'bg-ok' : 'bg-bad')} />
                            <span className="shrink-0 text-xs"><DurationParts a={aDate} b={bDate} t={m} /></span>
                            <div className={cn('h-0.5 flex-1 rounded-full', isForward ? 'bg-ok' : 'bg-bad')} />
                          </div>
                          <div className={cn('flex items-center gap-0.5 shrink-0', isForward ? 'text-ok' : 'text-bad')}>
                            {isForward ? <ChevronRight className="h-4 w-4 stroke-[2.5]" /> : <ChevronLeft className="h-4 w-4 stroke-[2.5]" />}
                            <span className="text-[11px] font-semibold text-fg">{m('to')}</span>
                          </div>
                        </div>
                        {/* Plain-language explanation */}
                        <p className="text-[11px] text-fg-mute leading-relaxed">
                          {richText(m('diffSentence'), {
                            dur: <span className="font-semibold text-fg">{duration}</span>,
                            rel: isForward
                              ? <span className="font-semibold text-ok">{m('earlier')}</span>
                              : <span className="font-semibold text-bad">{m('later')}</span>,
                          })}
                        </p>
                      </div>
                      <div className="grid grid-cols-2 gap-x-4 border border-line rounded-lg px-3 py-1">
                        {(Object.entries(diffResult) as [string, number][])
                          .filter(([, val]) => val !== 0)
                          .map(([label, val]) => (
                            <div key={label} className="flex flex-col py-1.5 border-b [&:nth-last-child(-n+2)]:border-b-0">
                              <span className="text-[11px] text-fg-mute">{m(`unit.${label}` as 'unit.Days')}</span>
                              <CopyValue value={val.toLocaleString()} />
                            </div>
                          ))}
                      </div>
                    </div>
                  );
                })() : (
                  <p className="text-xs text-fg-mute">{m('enterTwoDates')}</p>
                )}
              </div>
            </CollapsibleSection>
          </div>
        </div>
      </ToolForm>
    </div>
  );
}
