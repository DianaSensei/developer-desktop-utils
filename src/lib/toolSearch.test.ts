import { describe, expect, it } from 'vitest';
import { foldText, searchTools, toolMatchRank, toolMatchesQuery } from '@/lib/toolSearch';
import { SETTINGS_SECTION_ALIASES, TOOL_ALIASES } from '@/lib/searchAliases';
import { extensionOffer } from '@/lib/extensionOffer';

const CRON = { label: 'Cron Generator', description: 'Build and validate cron expressions.', keywords: ['crontab', 'schedule', 'quartz'] };
const DATETIME = { label: 'Date / Time', description: 'Convert timestamps.', keywords: ['epoch', 'unix time'] };

describe('toolMatchesQuery', () => {
  it('truy vấn rỗng khớp mọi tool', () => {
    expect(toolMatchesQuery(CRON, '')).toBe(true);
    expect(toolMatchesQuery(CRON, '   ')).toBe(true);
  });

  it('khớp theo nhãn, không phân biệt hoa thường', () => {
    expect(toolMatchesQuery(CRON, 'CRON')).toBe(true);
  });

  it('khớp qua từ khoá đồng nghĩa dù không có trong nhãn/mô tả', () => {
    expect(toolMatchesQuery(DATETIME, 'epoch')).toBe(true);
    expect(toolMatchesQuery(CRON, 'quartz')).toBe(true);
  });

  it('truy vấn nhiều từ khớp kiểu AND, không cần liền kề', () => {
    expect(toolMatchesQuery(CRON, 'cron schedule')).toBe(true);
    expect(toolMatchesQuery(CRON, 'cron sql')).toBe(false);
  });

  it('không khớp khi thiếu một từ', () => {
    expect(toolMatchesQuery(DATETIME, 'epoch guid')).toBe(false);
  });
});

describe('searchTools ranking', () => {
  const tools = [
    { label: 'Data Converter', description: 'JSON, YAML, CSV', keywords: ['json to yaml'] },
    { label: 'Regex Tester', description: 'test patterns', keywords: [] },
    { label: 'JSON Formatter', description: 'format', keywords: [] },
    { label: 'Cron Generator', description: 'schedule', keywords: ['crontab'] },
  ];
  it('puts label matches before keyword/description matches, keeping order on ties', () => {
    expect(searchTools(tools, 'json').map((t) => t.label)).toEqual(['JSON Formatter', 'Data Converter']);
    expect(searchTools(tools, 'gen').map((t) => t.label)).toEqual(['Cron Generator']);
    expect(searchTools(tools, '').map((t) => t.label)).toEqual(tools.map((t) => t.label));
  });
  it('ranks a word-start in the label above a mid-word hit', () => {
    expect(toolMatchRank({ label: 'Cron Generator', description: '' }, 'gen')).toBe(1);
    expect(toolMatchRank({ label: 'Cron Generator', description: '' }, 'cron')).toBe(0);
    expect(toolMatchRank({ label: 'Cron Generator', description: '' }, 'erat')).toBe(2);
  });
});

describe('Vietnamese search', () => {
  const tools = [
    { id: 'base64', label: 'Encode·Hash·Encrypt', description: 'Encode, hash and encrypt', keywords: ['base64'] },
    { id: 'diff', label: 'Diff', description: 'Compare two text blocks', keywords: ['compare'] },
    { id: 'json', label: 'JSON Formatter', description: 'Format and explore JSON', keywords: ['json'] },
    { id: 'unix-time', label: 'Date / Time', description: 'Convert timestamps', keywords: ['epoch'] },
    { id: 'settings', label: 'Settings', description: '', keywords: [] },
  ].map((tool) => ({ ...tool, aliases: TOOL_ALIASES[tool.id] }));
  const find = (query: string) => searchTools(tools, query).map((t) => t.id);

  it('folds marks and đ', () => {
    expect(foldText('Đổi Giờ')).toBe('doi gio');
    expect(foldText('mã hoá')).toBe(foldText('mã hóa'));
  });

  it('finds tools by their Vietnamese name, with or without marks', () => {
    expect(find('mã hoá')).toEqual(['base64']);
    expect(find('ma hoa')).toEqual(['base64']);
    expect(find('so sánh')).toEqual(['diff']);
    expect(find('đổi giờ')).toEqual(['unix-time']);
    expect(find('cài đặt')).toEqual(['settings']);
    expect(find('cai d')).toEqual(['settings']);
  });

  it('matches whole syllables, not letters inside a word', () => {
    // "anh" is in no name here, only inside "sánh".
    expect(find('anh so')).toEqual([]);
  });

  it('knows every tool id it has names for', () => {
    expect(Object.values(TOOL_ALIASES).every((list) => list.length > 0)).toBe(true);
    expect(Object.values(SETTINGS_SECTION_ALIASES).every((list) => list.length > 0)).toBe(true);
  });
});

describe('extensionOffer', () => {
  const json = { label: 'JSON Formatter', description: 'Format JSON', keywords: ['json'] };
  const redis = { label: 'Redis', description: 'Browse keys', keywords: ['redis', 'cache'] };

  it('points at Extensions for a tool that is not installed', () => {
    expect(extensionOffer('redis', [json])).toBe('redis');
    expect(extensionOffer(' Kafka ', [json])).toBe('Kafka');
    expect(extensionOffer('hang doi', [json])).toBe('hang doi');
  });

  it('stays quiet once it is installed, and for anything else', () => {
    expect(extensionOffer('redis', [json, redis])).toBeNull();
    expect(extensionOffer('json', [json])).toBeNull();
    expect(extensionOffer('re', [json])).toBeNull();
    expect(extensionOffer('khong ton tai', [json])).toBeNull();
  });
});
