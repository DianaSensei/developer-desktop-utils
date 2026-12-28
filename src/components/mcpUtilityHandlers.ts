// Handlers for the utility MCP tools that reuse a tool's own functions. The
// tools' code is loaded with the first call, not with the app.

import type { McpToolHandler } from '@/lib/mcpBridge';
import { nextCronRuns, type CronFlavor } from '@/lib/cronNext';
import { DOH_PROVIDERS, listListeningPorts, queryAllRecords, queryDns } from '@/lib/network';

const FORMATS = ['json', 'yaml', 'toml', 'xml', 'properties'] as const;
type Format = (typeof FORMATS)[number];

function format(v: unknown, name: string): Format {
  if (!FORMATS.includes(v as Format)) throw new Error(`"${name}" must be one of ${FORMATS.join(', ')}`);
  return v as Format;
}

function validZone(zone: string): string {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return zone;
  } catch {
    throw new Error(`"${zone}" is not a time zone. Use an IANA name such as "Asia/Ho_Chi_Minh".`);
  }
}

export const utilityHandlers: Record<string, McpToolHandler> = {
  data_convert: async (args) => {
    if (typeof args.text !== 'string') throw new Error('"text" is required and must be a string');
    const from = format(args.from, 'from');
    const to = format(args.to, 'to');
    const indent = typeof args.indent === 'number' ? Math.min(Math.max(Math.trunc(args.indent), 1), 8) : 2;
    const { parseInput, serializeOutput } = await import('./tools/DataConverter');
    const value = await parseInput(from, args.text);
    if (to === 'toml' && (value === null || typeof value !== 'object' || Array.isArray(value))) {
      throw new Error('TOML needs a table at the top level: wrap the list or value in an object first.');
    }
    return { text: await serializeOutput(to, value, { indent, xmlPretty: true }) };
  },

  time_convert: async (args) => {
    const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const timeZone = typeof args.timeZone === 'string' && args.timeZone ? validZone(args.timeZone) : local;
    const { formatRFC3339InTz, parseInTz } = await import('./tools/DateTimeTool');
    const input = typeof args.time === 'number' ? String(args.time) : args.time;
    const date = typeof input === 'string' && input.trim() ? parseInTz(input, timeZone) : new Date();
    if (!date) throw new Error(`"${String(args.time)}" could not be read as a time.`);
    return {
      utc: date.toISOString(),
      timeZone,
      inTimeZone: formatRFC3339InTz(date, timeZone),
      weekday: new Intl.DateTimeFormat('en', { weekday: 'long', timeZone }).format(date),
      unixSeconds: Math.floor(date.getTime() / 1000),
      unixMilliseconds: date.getTime(),
    };
  },

  cron_next_runs: async (args) => {
    const expression = String(args.expression ?? '').trim();
    const parts = expression.split(/\s+/);
    const flavor = (args.flavor ?? { 5: 'linux', 6: 'spring', 7: 'quartz' }[parts.length]) as CronFlavor | undefined;
    const allowed = { linux: [5], spring: [6], quartz: [6, 7] };
    if (!flavor || !allowed[flavor].includes(parts.length)) {
      throw new Error(`"${expression}" has ${parts.length} fields. Linux cron has 5, Spring 6 (seconds first), Quartz 6 or 7 (seconds first, year last).`);
    }
    const [seconds, minute, hour, dayOfMonth, month, dayOfWeek, year = ''] = flavor === 'linux' ? ['0', ...parts] : parts;
    const found = nextCronRuns(flavor, { seconds, minute, hour, dayOfMonth, month, dayOfWeek, year }, new Date(), typeof args.count === 'number' ? args.count : 5);
    if ('unsupported' in found) throw new Error(`"${found.unsupported}" is wrong here, or a form that DevTool cannot work out (W, LW, L-n).`);
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const { formatRFC3339InTz } = await import('./tools/DateTimeTool');
    return {
      flavor,
      timeZone,
      runs: found.runs.map((run) => formatRFC3339InTz(run, timeZone)),
      ...(found.runs.length === 0 ? { note: found.searchedYears === null ? 'It never runs again.' : `It does not run in the next ${found.searchedYears} years.` } : {}),
    };
  },

  dns_lookup: async (args, { signal }) => {
    const name = String(args.name ?? '').trim();
    if (!name) throw new Error('"name" is required');
    const type = typeof args.type === 'string' ? args.type : 'A';
    const provider = DOH_PROVIDERS.find((p) => p.id === args.resolver) ?? DOH_PROVIDERS[0];
    const result = type === 'ALL' ? await queryAllRecords(name, provider, signal) : await queryDns(name, type, provider, false, signal);
    return {
      resolver: provider.label,
      status: result.statusName,
      answers: result.answers.map((a) => ({ name: a.name, type: a.typeName, ttl: a.ttl, data: a.data })),
    };
  },

  list_ports: async (args) => {
    const ports = await listListeningPorts();
    return typeof args.port === 'number' ? ports.filter((p) => p.localPort === args.port) : ports;
  },
};
