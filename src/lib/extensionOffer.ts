import { EXTENSION_WORDS } from '@/lib/searchAliases';
import { foldText, toolMatchRank, toolMatchesQuery, type SearchableTool } from '@/lib/toolSearch';

/**
 * The search text to look for in Extensions when it names something the app
 * has no tool for, else null. An installed extension is in the tool list with
 * its own name and keywords, so its words stop leading here.
 */
export function extensionOffer(query: string, tools: SearchableTool[]): string | null {
  const q = foldText(query).trim();
  if (q.length < 3 || !EXTENSION_WORDS.some((word) => foldText(word).startsWith(q))) return null;
  // Rank 4 is a word somewhere in a description, not a tool for it.
  const covered = tools.some((tool) => toolMatchesQuery(tool, query) && toolMatchRank(tool, query) < 4);
  return covered ? null : query.trim();
}
