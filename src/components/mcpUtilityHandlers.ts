// Handlers for the utility MCP tools that reuse a tool's own functions. The
// tools' code is loaded with the first call, not with the app.

import type { McpToolHandler } from '@/lib/mcpBridge';
import { listListeningPorts } from '@/lib/network';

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

  list_ports: async (args) => {
    const ports = await listListeningPorts();
    return typeof args.port === 'number' ? ports.filter((p) => p.localPort === args.port) : ports;
  },
};
