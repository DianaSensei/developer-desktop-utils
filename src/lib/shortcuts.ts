import { IS_MAC, MOD_KEY } from './platform';
import type { Locale } from './i18n';

/**
 * Reference data for the Settings → Keyboard Shortcuts section.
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
  description: Record<Locale, string>;
}

export interface ShortcutGroup {
  /** A TOOL_DEFS id this group's shortcuts apply to, or null for shortcuts
   *  that work everywhere in the app regardless of the open tool. */
  toolId: string | null;
  shortcuts: Shortcut[];
}

const ALT = IS_MAC ? '⌥' : 'Alt';
const key = (keys: string[], vi: string, en: string): Shortcut => ({ keys, description: { vi, en } });
const either = (keys: string[], vi: string, en: string): Shortcut => ({ keys, join: 'either', description: { vi, en } });

export function getShortcutGroups(): ShortcutGroup[] {
  return [
    {
      toolId: null,
      shortcuts: [
        key([MOD_KEY, 'K'], 'Mở bảng lệnh để tìm và nhảy tới tool, workspace, mục cài đặt', 'Open the command palette to find any tool, workspace or setting'),
        key([MOD_KEY, ','], 'Mở Cài đặt', 'Open Settings'),
        key([MOD_KEY, 'V'], 'Dán nhanh clipboard vào ô nhập chính của tool', "Quick-paste the clipboard into a tool's primary input"),
        key([MOD_KEY, 'Z'], 'Hoàn tác lần sửa vừa rồi', 'Undo the last edit'),
        key([MOD_KEY, '⇧', 'Z'], 'Làm lại', 'Redo'),
        // WorkspaceContext.tsx — keys checked by `e.code`, see the handler there.
        key([MOD_KEY, '1–8'], 'Tới tab 1–8 của workspace đang mở', 'Jump to tab 1–8 of the current workspace'),
        key([MOD_KEY, '9'], 'Tới tab cuối của workspace đang mở', 'Jump to the last tab of the current workspace'),
        key([MOD_KEY, '⇧', '[ / ]'], 'Tab trước / tab sau trong workspace đang mở', 'Previous / next tab in the current workspace'),
        ...(IS_MAC ? [] : [key([MOD_KEY, 'PgUp / PgDn'], 'Tab trước / tab sau trong workspace đang mở', 'Previous / next tab in the current workspace')]),
        key([MOD_KEY, ALT, '1–9'], 'Chuyển sang workspace 1–9', 'Switch to workspace 1–9'),
        // SplitViewContext.tsx
        key([MOD_KEY, '\\'], 'Chia khung làm việc, hoặc về một khung; bấm lại để lấy lại cách chia trước', 'Split view: divide the work area, or go back to one pane; again brings the last layout back'),
        key([MOD_KEY, '⇧', '\\'], 'Chỉ hiện khung đang dùng, hoặc hiện lại tất cả', 'Show only the focused pane, or all panes again'),
        key(['F6'], 'Sang khung kế tiếp (⇧F6 về khung trước)', 'Move to the next pane (⇧F6 to the previous one)'),
      ],
    },
    {
      // apiclient/ApiClient.tsx
      toolId: 'api-client',
      shortcuts: [
        key([MOD_KEY, '↵'], 'Gửi request đang mở', 'Send the active request'),
        key([MOD_KEY, 'P'], 'Tìm và mở nhanh một request', 'Find and open a request'),
        key([MOD_KEY, 'N'], 'Tạo request mới', 'Create a new request'),
        key([MOD_KEY, 'D'], 'Nhân đôi request đang mở', 'Duplicate the active request'),
        key([MOD_KEY, 'L'], 'Tới ô URL', 'Focus the URL'),
        key([MOD_KEY, 'E'], 'Mở environment', 'Open environments'),
        key([MOD_KEY, 'O'], 'Import cURL, Postman, OpenAPI, Bruno', 'Import cURL, Postman, OpenAPI, Bruno'),
        key([MOD_KEY, 'F'], 'Tìm trong danh sách request', 'Search the request list'),
        key([MOD_KEY, ALT, 'B'], 'Định dạng body JSON', 'Format the JSON body'),
        key([MOD_KEY, 'W'], 'Đóng tab đang mở', 'Close the active tab'),
        key([MOD_KEY, '⇧', 'T'], 'Mở lại tab vừa đóng', 'Reopen the closed tab'),
        key(['Ctrl', 'Tab'], 'Tab request kế tiếp (thêm ⇧ để về tab trước)', 'Next request tab (with ⇧ the previous one)'),
      ],
    },
    {
      // editor/WorkspaceEditor.tsx
      toolId: 'text-editor',
      shortcuts: [
        key([MOD_KEY, 'S'], 'Lưu', 'Save'),
        key([MOD_KEY, '⇧', 'S'], 'Lưu thành file khác', 'Save as'),
        key([MOD_KEY, ALT, 'S'], 'Lưu tất cả', 'Save all'),
        key([MOD_KEY, 'P'], 'Mở nhanh file theo tên', 'Open a file by name'),
        key([MOD_KEY, 'N'], 'File mới', 'New file'),
        key([MOD_KEY, '⇧', 'F'], 'Tìm trong mọi file', 'Search in files'),
        key([MOD_KEY, 'B'], 'Ẩn hoặc hiện thanh bên', 'Hide or show the sidebar'),
        key([ALT, '⇧', 'F'], 'Định dạng tài liệu', 'Format the document'),
        key([ALT, 'Z'], 'Bật tắt xuống dòng', 'Toggle word wrap'),
        key([MOD_KEY, 'W'], 'Đóng tab đang mở', 'Close the active tab'),
        key([MOD_KEY, '⇧', 'T'], 'Mở lại tab vừa đóng', 'Reopen the closed tab'),
        key([MOD_KEY, '= / − / 0'], 'Chữ to hơn, nhỏ hơn, cỡ mặc định', 'Larger font, smaller font, default size'),
      ],
    },
    {
      toolId: 'task-tracker',
      shortcuts: [
        key([MOD_KEY, '↵'], 'Bắt đầu hoặc dừng đồng hồ, ở bất kỳ đâu trong tool', 'Start or stop the timer, from anywhere in the tool'),
      ],
    },
    {
      toolId: 'network',
      shortcuts: [
        either(['←', '↑', '→', '↓'], 'Chuyển giữa các công cụ con của Network Tools', "Switch between Network Tools' sub-tools"),
        key(['1–9'], 'Tới thẳng công cụ con theo thứ tự', 'Jump straight to a sub-tool by its position'),
      ],
    },
  ];
}
