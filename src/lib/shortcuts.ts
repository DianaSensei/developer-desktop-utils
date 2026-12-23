import { IS_MAC, MOD_KEY } from './platform';

/**
 * Reference data for the Settings → Keyboard Shortcuts section. Not run
 * through i18n (same precedent as `appPermissions.ts`'s permission
 * descriptions) — this is reference text, not app chrome.
 *
 * Only lists shortcuts bound at the window/document level (a user can't
 * discover these just by looking at the tool, unlike e.g. arrow-key history
 * inside a focused CLI input, which is the expected behavior of that kind of
 * control). Verified against each handler's actual key check, not guessed —
 * update this alongside the handler if the keys ever change.
 */
export interface Shortcut {
  keys: string[];
  /** How to read multiple `keys` entries: 'combo' (press together, joined with
   *  "+") or 'either' (any one of them, joined with "/"). Defaults to 'combo'. */
  join?: 'combo' | 'either';
  description: string;
}

export interface ShortcutGroup {
  /** A TOOL_DEFS id this group's shortcuts apply to, or null for shortcuts
   *  that work everywhere in the app regardless of the open tool. */
  toolId: string | null;
  shortcuts: Shortcut[];
}

export function getShortcutGroups(): ShortcutGroup[] {
  return [
    {
      toolId: null,
      shortcuts: [
        { keys: [MOD_KEY, 'K'], description: 'Open the command palette to search and jump to any tool' },
        { keys: [MOD_KEY, 'V'], description: "Quick-paste the clipboard into a tool's primary input" },
        { keys: [MOD_KEY, 'Z'], description: 'Undo the last edit' },
        { keys: [MOD_KEY, '⇧', 'Z'], description: 'Redo' },
        // WorkspaceContext.tsx — keys checked by `e.code`, see the handler there.
        { keys: [MOD_KEY, '1–8'], description: 'Jump to tab 1–8 of the current workspace' },
        { keys: [MOD_KEY, '9'], description: 'Jump to the last tab of the current workspace' },
        { keys: [MOD_KEY, '⇧', '[ / ]'], description: 'Previous / next tab in the current workspace' },
        ...(IS_MAC ? [] : [{ keys: [MOD_KEY, 'PgUp / PgDn'], description: 'Previous / next tab in the current workspace' }]),
        { keys: [MOD_KEY, IS_MAC ? '⌥' : 'Alt', '1–9'], description: 'Switch to workspace 1–9' },
        // SplitViewContext.tsx
        { keys: [MOD_KEY, '\\'], description: 'Split view: divide the work area, or go back to one pane; again brings the last layout back' },
        { keys: [MOD_KEY, '⇧', '\\'], description: 'Show only the focused pane, or all panes again' },
        { keys: ['F6'], description: 'Move to the next pane (⇧F6 to the previous one)' },
      ],
    },
    {
      toolId: 'api-client',
      shortcuts: [
        { keys: [MOD_KEY, '↵'], description: 'Send the active request' },
        { keys: [MOD_KEY, 'B'], description: 'Create a new request' },
        { keys: [MOD_KEY, 'E'], description: 'Open environments' },
        { keys: [MOD_KEY, 'W'], description: 'Close the active tab' },
      ],
    },
    {
      toolId: 'task-tracker',
      shortcuts: [
        { keys: [MOD_KEY, '↵'], description: 'Start or stop the timer, from anywhere in the tool' },
      ],
    },
    {
      toolId: 'network',
      shortcuts: [
        { keys: ['←', '↑', '→', '↓'], join: 'either', description: "Switch between Network Tools' sub-tools" },
        { keys: ['1–9'], description: 'Jump straight to a sub-tool by its position' },
      ],
    },
  ];
}
