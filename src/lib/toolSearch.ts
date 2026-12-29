/**
 * Tool search shared by the sidebar, ⌘K and the shortcut settings, so all
 * give the same results.
 */

export interface SearchableTool {
  label: string;
  description: string;
  keywords?: string[];
  /** Vietnamese names people type (lib/searchAliases.ts); searched, not shown. */
  aliases?: string[];
}

/**
 * Lower case without Vietnamese marks, so "mã hoá", "mã hóa" and "ma hoa" are
 * the same query. `đ` has no decomposed form and is mapped by hand.
 */
export function foldText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/đ/g, 'd');
}

/** True when the words of the query are whole words of an alias, in order:
 *  Vietnamese syllables are short, and "an" or "so" inside an English word
 *  is not a match. The last word may still be half typed. */
function matchesAlias(alias: string, query: string): boolean {
  return ` ${foldText(alias)}`.includes(` ${query}`);
}

/**
 * Searches label, description, keywords ("epoch" finds Date/Time) and the
 * Vietnamese aliases ("so sánh" finds Diff). Every word of a multi-word query
 * must match somewhere (AND), not necessarily adjacent.
 */
export function toolMatchesQuery(tool: SearchableTool, query: string): boolean {
  const q = foldText(query).trim().replace(/\s+/g, ' ');
  if (!q) return true;
  if (tool.aliases?.some((alias) => matchesAlias(alias, q))) return true;
  const haystack = foldText([tool.label, tool.description, ...(tool.keywords ?? [])].join(' '));
  return q.split(' ').every((term) => haystack.includes(term) || tool.aliases?.some((alias) => matchesAlias(alias, term)));
}

/**
 * How well a matching tool fits, for ordering results: lower is better.
 * The label beats keywords and description, and a label that starts with
 * the query beats one that only contains it — so "js" puts JSON first.
 */
export function toolMatchRank(tool: SearchableTool, query: string): number {
  const q = foldText(query).trim().replace(/\s+/g, ' ');
  if (!q) return 0;
  const label = foldText(tool.label);
  if (label.startsWith(q)) return 0;
  if (label.split(/[\s/·&-]+/).some((w) => w.startsWith(q))) return 1;
  if (label.includes(q)) return 2;
  const starts = (word: string) => foldText(word).startsWith(q);
  if (tool.keywords?.some(starts) || tool.aliases?.some(starts)) return 3;
  return 4;
}

/** Matching tools, best first; ties keep the input order. */
export function searchTools<T extends SearchableTool>(tools: T[], query: string): T[] {
  return tools
    .filter((t) => toolMatchesQuery(t, query))
    .map((t, i) => ({ t, i, r: toolMatchRank(t, query) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.t);
}
