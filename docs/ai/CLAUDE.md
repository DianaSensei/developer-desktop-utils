# DevTool - Project Guide for AI Agents

> Complete reference for AI coding agents. Read this before writing any code.

## Project Overview

**DevTool** is a cross-platform desktop application built with Tauri 2 + React + TypeScript providing developer utilities (text processing, encoding, hashing, color tools, API client, mock server, etc.).

> **Redis/RabbitMQ/Container Manager/Kafka Explorer are no longer compiled into this repo.**
> They moved to [`developer-desktop-miniapp`](https://github.com/DianaSensei/developer-desktop-miniapp)
> as optional, install-from-URL plugins (Settings → Extensions) — see
> `docs/decisions/architecture/platform-plugin-architecture.md` and
> `docs/decisions/architecture/optional-broker-plugins.md`. Sections
> below that still describe their internals (liveConnections examples,
> `docs/human/TOOLS.md`, etc.) are describing code that now lives in that
> repo; the pattern still applies verbatim there. Each such tool bundles its
> own MCP tool schema and self-registers with the platform MCP bridge at
> runtime (see `mcp_bridge.rs`'s `mcp_register_tools`/`mcp_unregister_tools`
> and `devtool-mcp-server.rs`'s `fetch_registered_tools()`) instead of
> being hardcoded into `devtool-mcp-server.rs`.

**Key Technologies:**
- **Frontend**: React 18, TypeScript, Vite 8 (Rolldown bundler)
- **Desktop**: Tauri 2 (Rust backend)
- **UI**: Tailwind CSS, shadcn/ui components (`src/components/ui/`)
- **Design System**: `src/design-system/` — single import surface (`@/design-system`), CSS tokens (`tokens.css`), Tailwind preset (`tailwind-preset.cjs`)
- **State**: React Context API (`AppConfigContext`, `FeatureContext`, `UpdateContext`, `MeetingsProvider`)
- **Routing**: React Router v6

**Version**: 1.0.0  
**Platform Support**: macOS 11+ · Windows 10/11 · Ubuntu 22.04+

---

## Quick Start Commands

```bash
npm run dev              # Web only (fast)
npm run tauri:dev        # Desktop app
npm run build            # Build web assets (tsc + vite build)
npm run tauri:build      # Build desktop binary
```

> **For AI agents — never run the app or dev server yourself.**
> Do not execute `npm run dev`, `npm run tauri:dev`, or any command that opens a port or launches a window. Instead, tell the user to run it in their own terminal. The user must control when the app starts and stops. Only `npm run build` (asset build, exits cleanly) is safe to run without asking.

---

## Project Structure

```
devtool/
├── src/
│   ├── components/
│   │   ├── ui/              # shadcn/ui components (Button, Input, CopyButton, etc.)
│   │   ├── tools/           # Tool components (one per utility; sub-dirs for complex tools)
│   │   ├── AppLogo.tsx      # App icon/logo component
│   │   ├── ErrorBoundary.tsx    # Catches render errors per-route; resets on pathname change
│   │   ├── LoadingOverlay.tsx   # Full-screen spinner for async operations
│   │   ├── StatusMessage.tsx    # Inline success/error/info banner
│   │   ├── ToolGuideModal.tsx   # "How to use" modal opened by the header ? button
│   │   ├── ToolHeaderActions.tsx # Portal: renders tool-specific buttons into the app header
│   │   └── UpdateDialog.tsx     # Auto-update install prompt
│   ├── config/
│   │   └── appConfig.ts     # AppConfig type + DEFAULT_APP_CONFIG + CONFIG_FIELDS (Settings editor)
│   ├── contexts/
│   │   ├── AppConfigContext.tsx  # Tunable app-wide numbers (editor, generator, kafka, updates)
│   │   ├── FeatureContext.tsx    # Tool enable/disable + sidebar order + favorites
│   │   ├── UpdateContext.tsx     # Auto-update state, badge, toggle
│   │   └── (MeetingsProvider in src/lib/meetings.tsx)
│   ├── design-system/
│   │   ├── index.ts         # Single re-export surface — import from '@/design-system'
│   │   ├── tokens.css       # CSS custom properties (colors, radii, shadows, etc.)
│   │   ├── tailwind-preset.cjs  # Tailwind theme preset
│   │   └── README.md
│   ├── hooks/
│   │   ├── usePersistentState.ts  # nền của usePluginState — plugin KHÔNG dùng trực tiếp
│   │   ├── useQuickPaste.ts       # ⌘V / Ctrl+V clipboard paste
│   │   ├── useInputHistory.ts     # ⌘Z / ⌘⇧Z undo/redo
│   │   ├── useImagePaste.ts       # ⌘V / paste event → PNG data URL
│   │   ├── useCopyFeedback.ts     # Animated Copy→Check state (used inside CopyButton)
│   │   ├── useDesktopChrome.ts    # Blocks browser nav shortcuts (Backspace, ⌘R, ⌘F, ⌘W…)
│   │   ├── useDismissable.ts      # Click-outside / Escape dismissal for overlays
│   │   └── useTauriFileDrop.ts    # OS-level file drag-drop (Tauri webview event)
│   ├── lib/
│   │   ├── toolDefs.ts      # VIEW dẫn xuất từ registry (nguồn sự thật: src/plugins/)
│   │   ├── toolGuides.tsx   # Per-tool "how to use" guide content for ToolGuideModal
│   │   ├── liveConnections.ts   # Global live-connection registry (rabbit/kafka live dot)
│   │   ├── utils.ts         # cn() classname merger
│   │   ├── clipboard.ts     # nền của sdk.clipboard — plugin đi qua SDK
│   │   ├── fileio.ts        # nhập/xuất file dùng chung (nhận sdk), 4 plugin dùng
│   │   ├── faker.ts         # Faker.js helpers for the Generator tool
│   │   ├── meetings.tsx     # MeetingsProvider + useMeetings() — time-tracker meeting notes
│   │   ├── network.ts       # DNS / IP utilities for the Network tool
│   │   ├── otpauth.ts       # TOTP/HOTP logic for the 2FA tool
│   │   └── properties.ts    # .properties format parser/serializer for Data Converter
│   ├── platform/            # Platform: hợp đồng Plugin + SDK + registry + audit
│   │   ├── types.ts         # PluginManifest, PluginPermission, SDK_VERSION
│   │   ├── manifest.ts      # definePlugin(), validateManifest(), satisfiesSdk()
│   │   ├── registry.ts      # auto-discovery qua import.meta.glob → PLUGINS
│   │   ├── sdk.ts           # SDK theo plugin: storage/clipboard/http/native
│   │   ├── audit.ts         # nhật ký mọi lời gọi plugin → Platform
│   │   ├── context.ts       # usePluginSdk() — SDK của chính plugin đang render
│   │   └── index.ts         # bề mặt import duy nhất: '@/platform'
│   ├── plugins/             # MỘT thư mục cho mỗi tool: <id>/plugin.ts (manifest)
│   ├── workers/             # Web Workers for heavy computation
│   │   ├── checksum.worker.ts
│   │   ├── deduplicate.worker.ts
│   │   └── regex.worker.ts
│   ├── styles/
│   │   └── globals.css      # Tailwind directives + CSS theme variables + custom scrollbar
│   ├── App.tsx              # Router, layout, TOOL_ROUTES, sidebar, provider hierarchy
│   └── main.tsx             # React entry point
├── src-tauri/               # Tauri 2 (Rust) backend
│   ├── src/main.rs          # Rust main — registers all plugins + Edit menu (undo/redo/copy/paste)
│   ├── Cargo.toml           # Rust dependencies
│   ├── capabilities/
│   │   └── default.json     # Permission grants (Tauri 2 capability system)
│   └── tauri.conf.json      # Tauri 2 configuration (version: 1.0.0)
├── docs/
│   ├── ai/                  # AI agent guides (this file)
│   ├── human/               # Human contributor guides
│   └── design/DESIGN-SYSTEM.md
├── testing/kafka/           # Kafka integration test harness (Python + Docker)
├── public/                  # Static assets
└── package.json
```

---

## Provider Hierarchy (App.tsx)

```
AppConfigProvider          ← tunable numbers (src/config/appConfig.ts)
  FeatureProvider          ← tool enable/disable, sidebar order, favorites
    UpdateProvider         ← auto-update polling and state
      MeetingsProvider     ← time-tracker meeting notes
        Router
          AppContent       ← sidebar + header + routes
          UpdateDialog     ← install-update prompt
```

---

## Design Principles (mandatory — read before writing any UI or feature code)

> **Two systems exist right now.** [`design/`](../../design/) is the **approved v4 design
> kit** (accent swappable via three HSL channels, status colors as a separate fixed system,
> bilingual VI/EN); `src/design-system/` is what the app **ships today**. The migration is
> phased — see [`design/README.md`](../../design/README.md).
>
> - **New UI, or any design decision** → [`design/RULES.md`](../../design/RULES.md) first.
>   It supersedes DESIGN-SYSTEM.md wherever the two disagree, and its checklist is what a
>   UI PR is reviewed against. Component specs: [`design/COMPONENTS.md`](../../design/COMPONENTS.md).
>   Live sample page: `design/preview/index.html` (opens directly in a browser).
> - **Values the app currently compiles** → [`src/design-system/`](../../src/design-system/)
>   (`tokens.css`, `tailwind-preset.cjs`, `index.ts`).
> - **Radius**: every corner reads from the `--r-*` scale, because the user picks a corner
>   style in Settings (`[data-corner]`: sharp / default / round). `rounded-[12px]` is a
>   guard failure — use `rounded-xs`…`rounded-xl`, `rounded-full`, or bare `rounded`
>   (`--r-default`, 4px). See `design/reference/ANALYSIS-DBX.md`.
> - **App-specific concerns the kit does not cover** (layout utilities, cross-platform
>   webview parity, accessibility checklist) → [../design/DESIGN-SYSTEM.md](../design/DESIGN-SYSTEM.md).
>
> Several values deliberately differ between the two (radius scale, control heights, shadow
> system, `fontFamily.mono`). Do not assume they match until the migration reaches that phase.

### UI Components — always use the shared library, never OS-native

- **Always** use components from `src/components/ui/` (shadcn/ui) for every interactive element: buttons, inputs, selects, dialogs, toggles, checkboxes, dropdowns.
- **Never** use browser- or OS-native elements (`<select>`, `window.alert`, `window.confirm`, native context menus, etc.). They break visual consistency across macOS / Windows / Linux.
- If a needed component doesn't exist in `src/components/ui/`, create a new shadcn/ui-style component using Radix UI primitives and Tailwind.
- You can import all shared components directly from `@/design-system` as a convenience (see `src/design-system/index.ts`).

### Tool Layout — use the standard container pattern

Two layout patterns exist. Pick the right one for the tool:

**Pattern A — `ToolToolbar` + `SplitPane`** (preferred for input/output tools: side by side with a
draggable divider, stacked by itself in a narrow pane; use `ToolPanes` only for a fixed vertical stack):
```tsx
import {
  ToolToolbar, ToolPane, PaneHeader, PaneTextarea, PaneInputButton, PaneCopyButton,
} from '@/components/ui/tool-layout';
import { SplitPane } from '@/components/ui/split-pane';
import { useSplitLayout } from '@/hooks/useSplitLayout';

const layout = useSplitLayout(sdk);   // size, side by side or stacked, one pane alone: all remembered

<div className="flex flex-col h-full">
  <ToolToolbar>
    {/* mode toggles, format selectors, action buttons */}
  </ToolToolbar>
  <SplitPane
    direction="horizontal" {...layout} minPanePx={260}
    first={<ToolPane>
      <PaneHeader label="Input" hint={quickPasteHint}
        action={<PaneInputButton value={input} onChange={setInput} />} />
      <PaneTextarea … />
    </ToolPane>}
    second={<ToolPane>
      <PaneHeader label="Output" action={<PaneCopyButton value={output} disabled={!output} />} />
      <PaneTextarea readOnly … />
    </ToolPane>}
  />
</div>
```

Rules shared by every tool: Clear and Copy sit in the header of the pane they act on (`PaneActions`
groups several); copy buttons are always visible, not only on hover; the main action sits at the right
of the `ToolToolbar`; the tool's main mode switch is a solid `Segmented`, any switch below it uses
`tone="quiet"`; the result pane is there before there is a result (`EmptyState`), so typing does not move
the layout. A text input's pane has one `PaneInputButton` (Paste when empty, Clear when not, Undo right after
a clear). Which control for which job, and which motion means what: "Combining icons and buttons" and
"Motion" in `docs/design/DESIGN-SYSTEM.md`.

**Pattern B — `ToolSection` / `ToolLabel` / `ToolHint`** (for form-style tools):
```tsx
import { ToolForm, ToolSection, ToolLabel, ToolHint } from '@/components/ui/tool-section';

<div className="flex h-full flex-col">
  <ToolToolbar>{/* optional */}</ToolToolbar>
  <ToolForm>                    {/* scrolls, pads, caps the line width */}
    <ToolSection>
      <ToolLabel>Label</ToolLabel>
      <ToolHint>Helper text</ToolHint>
      <Input />
    </ToolSection>
    <ToolSection>
      <ToolLabel>Output</ToolLabel>
      <Textarea readOnly />
    </ToolSection>
  </ToolForm>
</div>
```

**Key utilities:**
- `tool-full-height` — container that fills viewport height
- `tool-scrollable` — content area that scrolls with custom scrollbar
- `tool-padding` — responsive padding (3px on mobile, 4-5px on desktop)
- `tool-spacer` — consistent section spacing (`space-y-5 sm:space-y-6`)
- `ToolSection` — wrapper for input/output groups
- `ToolLabel` — consistent label styling (bold, foreground color)
- `ToolHint` — helper text under labels (muted, smaller)

### UI / UX — minimalist, smooth, and user-first

- **Minimalist**: Remove every element that isn't directly serving the user's task. No decorative chrome, no nested cards inside cards.
- **Tool space first**: The content area is the hero. Inputs and outputs fill available width. Sidebars and controls shrink to the minimum.
- **Rounded-corner design**: Use `rounded-md` or `rounded-lg` consistently. Never `rounded-none` for containers or interactive elements.
- **Smooth and seamless**: All state transitions use CSS transitions or Tailwind's `transition-*` utilities. No jarring instant swaps.
- **Follow user behavior**: Primary actions where eyes land first — top-left for input, inline or right for output, icon-only for secondary actions.
- **Keyboard-first**: Respect `useQuickPaste` (⌘V) and `useInputHistory` (⌘Z/⌘⇧Z) on every text tool.
- **Consistent typography**: Labels `text-xs font-medium`, hints `text-[11px] text-muted-foreground`, body `text-sm`, mono `font-mono text-sm`.

### Stability and Resource Usage — the app must never be the problem

- **No blocking the main thread**: offload heavy computation (hashing, large file reads, diffing) to a Web Worker (`src/workers/`) or a Tauri Rust command. If a task can block >16 ms, it doesn't belong in a React handler.
- **Always responsive**: Show a progress indicator while background work runs; never freeze the UI.
- **No memory leaks**: every `setInterval`, `setTimeout`, event listener, and worker must be torn down in its cleanup function.
- **Lazy-load heavy libraries**: use dynamic `import()` inside `useEffect` or `useCallback` for libraries only needed conditionally.
- **Minimize Tauri IPC**: batch or debounce calls. Never call a Tauri command in a render loop.

### Transparency — the user must always know what the app is doing

- **No silent network calls**: any network feature must be user-initiated or preceded by an explicit opt-in (toggle in Settings).
- **Document permissions**: a plugin declares what it touches in its own manifest
  (`permissions`, `commands`, `hosts`) — Settings → Plugins renders that list, and the
  audit log records every call. App-wide Tauri capabilities live in
  `src-tauri/capabilities/default.json` and surface automatically via `appPermissions.ts`.
- **Visible progress**: file reads, downloads, and long async operations must show status (spinner, progress text, done/error state).
- **Minimum-scope access**: use the narrowest Tauri capability that the feature needs (e.g. `fs:read-file` not `fs:allow-all`).

---

## Adding a New Tool = Adding a Plugin

Every tool is a **plugin**: one folder, one manifest. The Platform discovers it
automatically — there is no registration table to update, and no route to wire in
`App.tsx`. See [`docs/decisions/architecture/platform-plugin-architecture.md`](../decisions/architecture/platform-plugin-architecture.md)
for why.

This section covers **compile-time** plugins (`src/plugins/`), always bundled into
the app. For the full plugin-authoring reference (manifest fields, SDK, Tier B
sidecars, and installing a plugin/sidecar at runtime from a URL instead of
compiling it in), see **[`docs/plugin-sdk/`](../plugin-sdk/README.md)**.

### Step 1: Create the tool component

Create `src/components/tools/YourTool.tsx`. Layout, hooks and styling are unchanged;
the one difference from pre-Platform code is that persisted state goes through the SDK.

```tsx
import { useMemo } from 'react';
import {
  ToolToolbar, ToolPane, PaneHeader, PaneTextarea, PaneInputButton, PaneCopyButton,
} from '@/components/ui/tool-layout';
import { SplitPane } from '@/components/ui/split-pane';
import { useSplitLayout } from '@/hooks/useSplitLayout';
import { quickPasteHint, useQuickPaste } from '@/hooks/useQuickPaste';
import { usePluginSdkFor, usePluginState } from '@/platform';
import { useInputHistory } from '@/hooks/useInputHistory';

export function YourTool() {
  const sdk = usePluginSdkFor('your-tool');
  const [input, setInput] = usePluginState(sdk, 'input', '');
  const layout = useSplitLayout(sdk);
  const output = useMemo(() => input.toUpperCase(), [input]);

  useQuickPaste(setInput);
  useInputHistory(input, setInput);

  return (
    <div className="flex flex-col h-full">
      <ToolToolbar>{/* mode selectors, options */}</ToolToolbar>
      <SplitPane
        direction="horizontal" {...layout} minPanePx={260}
        first={<ToolPane>
          <PaneHeader label="Input" hint={quickPasteHint}
            action={<PaneInputButton value={input} onChange={setInput} />} />
          <PaneTextarea value={input} onChange={(e) => setInput(e.target.value)} aria-label="Input" />
        </ToolPane>}
        second={<ToolPane>
          <PaneHeader label="Output" action={<PaneCopyButton value={output} disabled={!output} />} />
          <PaneTextarea value={output} readOnly aria-label="Output" />
        </ToolPane>}
      />
    </div>
  );
}
```

### Step 2: Declare the plugin — `src/plugins/<id>/plugin.ts`

**This is the only registration step.** The folder name MUST equal the `id`.

```ts
import { YourIcon } from 'lucide-react';
import { definePlugin } from '@/platform';

export default definePlugin({
  id: 'your-tool',                       // kebab-case; also the storage namespace
  label: 'Your Tool',
  icon: YourIcon,
  description: 'One-line description shown in sidebar tooltip and Settings.',
  keywords: ['synonym1', 'synonym2'],    // optional; improves sidebar search
  route: '/your-tool',                   // absolute, unique
  order: 265,                            // sidebar position; unique, gaps of 10 by convention
  defaultEnabled: true,                  // on/off for a fresh install
  permissions: ['storage', 'clipboard:read', 'clipboard:write'],
  sdk: '^1.0.0',
  load: () => import('@/components/tools/YourTool').then((m) => m.YourTool),
});
```

**That's it.** Metadata, sidebar order, route, code-splitting and the default
on/off state all come from this file. `TOOL_DEFS`, `TOOL_ROUTES` and
`DEFAULT_FEATURES` are now derived views — do not edit them.

### Step 3 (optional): Add a tool guide — `src/lib/toolGuides.tsx`

Tools listed in `toolGuides.tsx` get a hand-written help section shown by the `?`
button in the app header. Any tool not listed falls back to a generic guide built
from its description. Add a named export matching the tool id (camelCase the id).

### Permissions and the SDK — full reference lives in `docs/plugin-sdk/`

The permission table, validation rules, and the entire `sdk.*` surface
(`storage`, `secrets`, `clipboard`, `files`, `http`, `native`, `service`,
`openExternal`, `env`) are documented once, kept in sync with the source, in
**[`docs/plugin-sdk/02-manifest.md`](../plugin-sdk/02-manifest.md)** and
**[`docs/plugin-sdk/03-sdk-reference.md`](../plugin-sdk/03-sdk-reference.md)**
— read those instead of duplicating them here. That doc set is written for
anyone authoring a plugin (compile-time or installed from a URL); this file
only adds what's specific to a **compile-time** tool living in this repo:

- `usePluginSdk()` only works inside a component the Platform mounted —
  shared components take the SDK as a prop. For plugin code that
  deliberately mounts outside its own route (e.g. `ApiClientRuntimeProvider`,
  mounted in `App.tsx` so the MCP bridge answers while another tool is on
  screen), use `usePluginSdkFor('<plugin-id>')`.
- Every tool in THIS repo already runs on the SDK: no plugin code reaches
  `@tauri-apps/*` directly (`guard.test.ts` keeps that at zero), and only two
  shared-store reads remain — both one-time migrations of keys that predate
  the namespace.
- **Never put a credential in `sdk.storage` / `usePersistentState`.** See
  `src/platform/secrets.ts` for the full reasoning; add a row to
  `MIGRATIONS` there when moving an existing key into the vault.

### Checks that will fail you

- `src/platform/registry.test.ts` — locks the full plugin set, sidebar order,
  routes and default on/off state. A bad manifest is dropped from the registry and
  turns this test red rather than silently vanishing from the sidebar.
- `src/platform/manifest.test.ts` — manifest validation and SDK range rules.
- `src/platform/sdk.test.ts` — permission enforcement and audit records.

---

## Shared Tool Hooks (UX conventions)

All text tools must use these hooks for consistent behavior.

### `usePluginState(sdk, key, initial, opts?)` — `@/platform`

Drop-in for `useState` that persists. The key is namespaced to the plugin
(`devtool:<pluginId>:<key>`) and the `storage` permission is checked.

```tsx
const sdk = usePluginSdkFor('json');
const [input, setInput] = usePluginState(sdk, 'input', '');
```

`usePersistentState` (`src/hooks/usePersistentState.ts`) is what this is built on.
Plugin code must not use it directly — `src/platform/guard.test.ts` counts every
such import and fails CI when the count rises.

### `useQuickPaste(onPaste, enabled?)` — `src/hooks/useQuickPaste.ts`

⌘V / Ctrl+V reads clipboard and calls `onPaste(text)` — no extra click. Uses Tauri clipboard plugin in the desktop app (avoids WebKit permission prompt). Also exports `quickPasteHint` for placeholder text.

```tsx
useQuickPaste(setInput);
```

### `useImagePaste(onImage, enabled?)` — `src/hooks/useImagePaste.ts`

Image counterpart to `useQuickPaste`: ⌘V / Ctrl+V (and the native `paste` event) captures an image from the clipboard and calls `onImage(dataUrl)` with a PNG data URL. Tauri-aware (clipboard plugin in the desktop app, async Clipboard API on the web). Use for tools that take image input (e.g. `ImageBase64Tool`).

```tsx
useImagePaste(loadFromDataUrl, mode === 'encode');
```

### `useInputHistory(value, applyValue, enabled?)` — `src/hooks/useInputHistory.ts`

Adds undo (⌘Z) / redo (⌘⇧Z / Ctrl+Y) to a tool's primary input. Debounces user edits ~400ms into history entries (configurable via `AppConfig.editor.historyDebounceMs`).

```tsx
useInputHistory(input, setInput);
```

### `useTauriFileDrop(onDropPaths, enabled?)` — `src/hooks/useTauriFileDrop.ts`

OS-level file drag-and-drop (Finder / Explorer → app). Tauri intercepts native file drops before the webview, so HTML5 `ondrop` never receives them. This hook listens for the Tauri window event, hit-tests against the element referenced by `dropRef`, and calls `onDropPaths(paths[])`. Returns `{ dropRef, dragging, isTauri }`.

```tsx
const { dropRef, dragging } = useTauriFileDrop((paths) => loadFile(paths[0]));
<div ref={dropRef} className={dragging ? 'ring-2 ring-primary' : ''}>…</div>
```

### `useDismissable(onDismiss)` — `src/hooks/useDismissable.ts`

Registers click-outside + Escape key handlers to dismiss an overlay/popover. Returns a `ref` to attach to the container.

> Convention: **real-time output** (`useMemo`), **persisted input** (`usePluginState`), **quick paste** (`useQuickPaste`), **undo/redo** (`useInputHistory`). Tools with no transformable input (UUID/QR generator) may keep an action button.

---

## ToolHeaderActions — injecting buttons into the app header

Tools that need their own header controls (e.g. import/export, connection status) use the `ToolHeaderActions` portal to render into the shared app header without lifting state:

```tsx
import { ToolHeaderActions } from '@/components/ToolHeaderActions';

export function YourTool() {
  return (
    <>
      <ToolHeaderActions>
        <Button size="sm" onClick={handleExport}>Export</Button>
      </ToolHeaderActions>
      {/* … tool body … */}
    </>
  );
}
```

The slot is `#tool-header-actions` in `App.tsx`. Portals are cleaned up automatically on unmount.

---

## Cross-Platform Rules (macOS · Windows · Linux)

The app runs on three different WebView engines: WKWebView (macOS), WebView2/Chromium (Windows), WebKitGTK (Linux). Write defensively for all three.

### CSS
- **Never use `-webkit-*` properties alone** — always pair with the standard value or test that the fallback is acceptable. Example: `-webkit-optimize-contrast` is silently ignored on Windows/Chromium, so also add `crisp-edges` (the standard `image-rendering` value).
- **Never apply `image-rendering` to SVG elements** — SVGs are vector; DPR scaling is handled by the browser. Apply only to raster `<img>` and `<canvas>`.
- **Use `color-scheme` CSS property** in `:root` / `.dark` to tell the OS to theme native controls (scrollbars, form widgets) for the active mode — prevents flash of wrong-theme chrome on Windows/Linux.

### Scrollbars — never use native OS rendering
`globals.css` defines a single custom scrollbar that looks identical on all three platforms. **Never add inline scrollbar CSS or use `[scrollbar-width:none]` / `[&::-webkit-scrollbar]:hidden` Tailwind arbitrary values** — use the provided utilities instead:

| Situation | Class to use |
|---|---|
| Content area that scrolls vertically | `overflow-y-auto` (picks up global scrollbar automatically) |
| Nav/tab strip that scrolls horizontally | `overflow-x-auto no-scrollbar` |
| Scroll-wheel picker / drum roll (no visible bar desired) | `overflow-y-auto no-scrollbar` |
| Horizontal data table (scrollbar should be visible) | `overflow-x-auto` (global style applies) |

The `no-scrollbar` utility class is defined in `@layer utilities` in `globals.css`. It sets `scrollbar-width: none` (Firefox) and `::-webkit-scrollbar { display: none }` (WebKit). Do not re-implement this inline.

### CodeMirror 6 in flex layouts
CodeMirror 6's internal structure is:
```
.cm-editor   (display: flex; flex-direction: column)
  .cm-scroller (display: flex; flex-direction: row — gutter left, content right)
    .cm-gutters
    .cm-content
```
`height: 100%` on `.cm-editor` only works when the parent has an **explicit pixel height**. In flex chains where the parent uses `flex: 1` (no explicit height), `height: 100%` resolves to `0` on Windows WebView2/Chromium — this causes the gutter and content to stack vertically instead of side-by-side.

**Always use the flex approach instead:**
```ts
// In EditorView.theme()
'&': { flex: '1 1 0', minHeight: '0', ... },  // NOT height: '100%'
'.cm-scroller': { overflow: 'auto', minHeight: '0' },  // min-height:0 required
```

**Container divs** that hold CodeMirror must also be flex:
```tsx
// The div that CodeMirror mounts into
<div ref={containerRef} className="flex flex-col flex-1 min-h-0 overflow-hidden" />

// Any intermediate wrapper between a flex parent and the CodeMirror container
<div className="flex flex-col flex-1 min-h-0">
  <CodeEditor ... />
</div>
```

CodeMirror components in this repo that implement this pattern: `CodeEditor.tsx`, `ResponseViewer.tsx`, `SqlFormatter.tsx`.

### JavaScript / Browser APIs
- **Do not use `navigator.platform`** — deprecated and unreliable on Windows/Chromium. Use `navigator.userAgent` instead:
  ```ts
  const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent);
  ```
- **Do not use `window.alert`, `window.confirm`, `window.prompt`** — these spawn native OS dialogs that look wrong on every platform. Use shadcn/ui `Dialog` or `AlertDialog`.
- **Do not use native `<select>`** — rendering differs dramatically between macOS, Windows, and Linux. Always use shadcn/ui `Select` (Radix UI `SelectPrimitive`).
- **Tauri detection**: `'__TAURI_INTERNALS__' in window` (not `window.__TAURI__` or any other symbol).
- **Blocked keyboard shortcuts** (handled globally by `useDesktopChrome`): ⌘R/Ctrl+R (reload), ⌘F/Ctrl+F (find), ⌘W/Ctrl+W (close window), ⌘P/Ctrl+P (print), Backspace nav, ⌘[/] history. Do not re-implement these; `useDesktopChrome` is called once at the app root. A tool *may* still claim one of those keys for its own action (API Client uses ⌘W / ⌘F / ⌘P — see below): the global block only calls `preventDefault`, it doesn't stop propagation, so a tool's own `window` listener still runs.
- **Responsive = container queries.** Tools render in an `@container` and may sit in half a split view, so tool code uses `@lg:/@2xl:/@4xl:/@6xl:` (≈ old `sm/md/lg/xl` minus the sidebar), not viewport breakpoints (except inside dialogs/popovers, which are portalled out). `SplitPane` auto-stacks below 560px, and a pane can also be short (two rows, ~200px): keep fixed heights small; `useElementWidth(ref)` for layouts that change shape (drawers). See docs/design/DESIGN-SYSTEM.md → Responsive.
- **Tools stay mounted** (`src/components/ToolHost.tsx`): the open tabs of the current workspace (up to 6, LRU) are kept alive and hidden instead of remounting on every navigation, and the work area can show up to four at once (`SplitViewContext.tsx`; rules and saved format in `src/lib/paneLayout.ts`, one layout per workspace; ⌘\\). Each kept tool renders through its own `<Routes location>`, so `useLocation`/`useSearchParams` keep answering for that tool. Consequences for tool code:
  - Any **window/document listener** (keydown, paste, OS file drop) must bail out unless `useToolActiveRef().current` (from `@/platform`) is true — otherwise a background tab reacts to keys meant for the tool in front. `useQuickPaste`, `useInputHistory`, `useImagePaste` and `ToolHeaderActions` already do.
  - Don't rely on "leaving the tool unmounts it" to reset state or stop work; closing the tab does. Background tools keep their timers/polls running (that's the point).
  - DOM-presence checks (`document.querySelector('[data-…]')`) must only mark the active tool (see API Client's `data-claims-shortcuts`).
- **"Open a tool" shortcuts** (user-assigned, `src/lib/toolShortcuts.ts` + `GlobalToolShortcuts.tsx`, edited in Settings → Keyboard Shortcuts, stored in `devtool-tool-shortcuts` via `useSharedSetting`): ≤ 3 keys matched by `e.code`, must include ⌘/Ctrl/⌥/⌃ (F1–F24 may stand alone). The listener runs in the **capture** phase and stops propagation, so a user binding beats a tool's own shortcut. When you add a window-level shortcut to the app, add it to `RESERVED` there (it is refused); when a tool adds its own, add it to `TOOL_COMBOS` (Settings warns about the overlap) — and to `src/lib/shortcuts.ts` for the reference list.
- **API Client shortcuts** (one `window` keydown listener in `ApiClient.tsx`; all are no-ops while any `[role="dialog"]` is open): ⌘/Ctrl+Enter send · ⌘L focus URL · ⌘P go-to-request palette (`RequestQuickOpen.tsx`, ranking in `quickOpen.ts`) · ⌘B new request (creates a collection first if there is none) · ⌘E environments · ⌘W close tab (or History) · ⌘⇧T reopen closed tab · ⌘1…9 jump to tab (9 = last) · Ctrl+Tab / Ctrl+⇧Tab next/previous tab · ⌘F focus collection search unless a CodeMirror editor has focus (its own search wins). ⌘K stays the app-wide `CommandPalette`. The tab strip also takes middle-click (close), right-click (Close / Others / to the Right / All via `store.closeTabs`) and double-click on empty strip (new request). Sidebar search matches name, URL and method (`treeSearch.ts`).

### React Hooks
- **Never call hooks inside IIFEs, callbacks, or conditionals** inside a component's render. This violates the Rules of Hooks and causes unpredictable behavior. If you need hooks in a logically-grouped sub-section of JSX, extract that section into its own named component.
  ```tsx
  // ❌ Wrong — hooks inside IIFE in JSX
  {(() => {
    const ref = useRef(null);
    useEffect(() => { ... });
    return <div ref={ref} />;
  })()}

  // ✅ Correct — extract to a proper component
  function MySection() {
    const ref = useRef(null);
    useEffect(() => { ... });
    return <div ref={ref} />;
  }
  ```
- **`useLayoutEffect` must always have a dependency array.** Without one it runs after *every* render. Only omit the array if you have a measured, documented reason.
- **Stable refs for long-lived event listeners.** When a `useEffect` adds a `window` event listener and its handler reads React state, keep the handler registered once (empty `[]` deps) by storing the latest state in a `useRef` and reading from the ref inside the handler:
  ```ts
  const valueRef = useRef(value);
  valueRef.current = value;
  useEffect(() => {
    const handler = () => { /* read valueRef.current, not value */ };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
  ```
- **Always clean up timers on unmount.** Any `setTimeout` or `setInterval` stored in a `useRef` must be cleared in a `useEffect` cleanup:
  ```ts
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  ```

---

## Code Conventions

### Naming
- Components: `PascalCase` (`ColorPicker.tsx`)
- Feature/tool IDs: `kebab-case` (`'color-picker'`)
- Variables: `camelCase`; Constants: `UPPER_SNAKE_CASE`

### Styling
```tsx
className={cn(
  'base-classes',
  condition && 'conditional-classes',
  isActive ? 'active-classes' : 'inactive-classes'
)}
```
Common: `space-y-4`, `flex gap-2`, `rounded-lg`, `border`, `p-4`, `text-xs`, `font-medium`.

### TypeScript
- Use interfaces for component props; `type` for unions
- Avoid `any`; use `unknown` when the type is truly unknown
- Export types alongside their components

---

## Key Patterns

### Tauri detection
```tsx
const sdk = usePluginSdkFor('your-tool');
if (sdk.env.isTauri) { … }        // plugin code
```
Shell code (outside `src/components/tools/`) uses `isTauri` from `@/lib/platform`.

### Clipboard (text and images)
```tsx
await sdk.clipboard.writeText(text);     // needs 'clipboard:write'
await sdk.clipboard.readText();          // needs 'clipboard:read'
await sdk.clipboard.writeImage(blobOrDataUrl);
const dataUrl = await sdk.clipboard.readImage();   // null when no image
```
The underlying helpers live in `@/lib/clipboard`; plugin code reaches them through
the SDK so the permission is checked and the call is audited.
For "copy image" buttons, reuse `CopyButton` with its `copyAction` prop so the animated Copy→Check affordance is identical to text copies:
```tsx
<CopyButton copyAction={async () => { try { await copyImageToClipboard(src); return true; } catch { return false; } }} label="Copy image" />
```
Requires the `clipboard-manager:allow-read-image` / `allow-write-image` capabilities (already granted in `capabilities/default.json`).

### Copy button — always use the shared `CopyButton`
For any user-facing "copy" control, use `CopyButton` instead of wiring a raw `Button` to `copyToClipboard`. It gives every copy the same affordance: an animated Copy→Check cross-fade held for the user-configurable `editor.copyFeedbackMs` duration (default 1500 ms), with its own timer cleanup. Do **not** re-implement a local `copied` state / `setTimeout` swap.

```tsx
import { CopyButton } from '@/components/ui/copy-button';

// Icon-only
<CopyButton value={output} iconClassName="h-3.5 w-3.5" />

// With a label and a lazily-computed value (resolved at click time)
<CopyButton value={() => buildExport()} label="Copy" variant="outline" size="sm" />

// Custom idle glyph
<CopyButton value={all} icon={Layers} label="Copy all" />
```

### AppConfig — reading tunable numbers
```tsx
import { usePluginConfig } from '@/platform';

const config = usePluginConfig();
const ms = config.editor.historyDebounceMs;   // default 400
const feedbackMs = config.editor.copyFeedbackMs;  // default 1500
```
All tunable values are defined in `src/config/appConfig.ts`. Users edit them in Settings → Configuration. Never hard-code a value that belongs in `AppConfig`.

### Persist a setting
```tsx
sdk.storage.set('my-setting', value);          // → devtool:<pluginId>:my-setting
const saved = sdk.storage.get('my-setting');
```
Never `localStorage` directly: the app's own store (`@/lib/persistentStore`) is what
survives in the desktop build, and the SDK is what namespaces and audits it. For
anything credential-shaped use `sdk.secrets` / `useSecretState` instead.

### Lazy-load a heavy library
```tsx
useEffect(() => {
  import('heavy-library').then(({ util }) => util.doSomething(input));
}, [input]);
```

### Web Worker (for blocking computation)
```tsx
const worker = new Worker(new URL('../../workers/your.worker.ts', import.meta.url), { type: 'module' });
```
See `src/workers/checksum.worker.ts` for a reference implementation.

---

## State Management

### AppConfigContext — `src/contexts/AppConfigContext.tsx`
Centralized tunable numbers. Sections: `updates`, `editor`, `generator`, `kafka`. Every value has min/max/step metadata in `CONFIG_FIELDS` and appears automatically in Settings → Configuration.

```tsx
const { config, setField, resetConfig } = useAppConfig();   // shell only
const config = usePluginConfig();                           // plugin code (read-only)
```

### FeatureContext — `src/contexts/FeatureContext.tsx`
Manages tool enable/disable, sidebar drag order, and **favorites** (starred tools that float to the top of the sidebar). All persisted in `localStorage`.

```tsx
const { features, toggleFeature, isFeatureEnabled, resetToDefaults,
        toolOrder, reorderTools,
        favorites, toggleFavorite, isFavorite } = useFeatures();
```

Storage keys:
- `devtool-features` — `{ [featureId]: boolean }` enabled/disabled map
- `devtool-tool-order` — `string[]` sidebar drag order
- `devtool-favorites` — `string[]` favorited tool ids (most-recently-starred first)

Default enabled/disabled state is in `DEFAULT_FEATURES`. Tools not listed default to `enabled`.

**Favorites in the sidebar:** starred tools float to the top of the nav list sorted by most-recently-starred. When favorites exist and the sidebar is expanded, "Favorites" / "All tools" section headers appear. Each nav item shows a star toggle on hover (filled amber = favorited). The star is also accessible in Settings → tool list. No changes needed to add favorites to new tools — the behavior is automatic.

### UpdateContext — `src/contexts/UpdateContext.tsx`
Auto-update polling, badge state, and install flow. Persisted in `localStorage` (`devtool-auto-update`, `devtool-last-update-check`).

```tsx
const { status, updateInfo, updateAvailable, autoCheckEnabled, toggleAutoCheck, checkForUpdates, installUpdate } = useUpdate();
```

### Dark Mode

3-state theme preference (`'light' | 'dark' | 'system'`), stored in the Tauri
store (not localStorage) under key `devtool-theme` as a raw string. Single
source of truth — always read/write it through the two wrappers in
`src/lib/persistentStore.ts`, never via `storageGet/storageSet('devtool-theme', ...)`
directly:

- `getThemePreference(): ThemePreference` — self-heals to `'system'` (and
  persists the fix) if the stored value is missing/corrupt.
- `setThemePreference(value)` — validates the enum, writes the Tauri store,
  and mirrors the value into a plain `localStorage` key
  (`devtool-theme-shadow`) for the anti-flash bootstrap below.

**Anti-flash bootstrap**: the Tauri store is async, so it isn't readable
before first paint. `index.html` has an inline `<script>` that runs before
`main.tsx`/React and reads `devtool-theme-shadow` from plain `localStorage`
(kept in sync by `setThemePreference`) to set the `dark` class / background
color immediately. If the shadow value is `'system'` or missing, it falls
back to `matchMedia('(prefers-color-scheme: dark)')`. `devtool-theme-shadow`
is write-only from the rest of the app — only that bootstrap script reads it.

**Resolution + live OS sync**: `AppContent` (`src/App.tsx`) holds
`themePreference` state (init from `getThemePreference()`) and resolves it to
an actual `isDark` boolean via the `useThemeSync` hook
(`src/hooks/useThemeSync.ts`), which applies/removes the `dark` class on
`<html>`. While preference is `'system'`, that hook subscribes to
`matchMedia('(prefers-color-scheme: dark)').addEventListener('change', ...)`
so the app switches theme in real time if the OS theme changes while the app
is open — the listener is added/removed exactly on entering/leaving
`'system'` and on unmount.

**Migration**: a one-time step in `initPersistentStore()`
(`migrateThemeKey`, guarded by its own flag `__migratedThemeKey_v1`,
independent of the general `__migratedFromLocalStorage` flag) maps the old
boolean `devtool-dark-mode` key to the new enum (`'true'` → `'dark'`,
`'false'` → `'light'`, missing/corrupt → `'system'`) and then deletes
`devtool-dark-mode` outright — it is not kept for rollback.

### Sidebar Collapse
`localStorage` key `devtool-sidebar-collapsed`. Width: `w-56` (224 px) ↔ `w-14` (56 px).

---

## Open Tools Strip

`src/components/OpenToolsStrip.tsx` + `src/hooks/useOpenTools.ts` — a
browser-tab-style row of the tools visited this session, rendered once above
the routed tool content in `App.tsx` (one injection point covers all three
titlebar-chrome variants). `useOpenTools(activeToolId)` tracks visited
`featureId`s in visit order, in-memory only (resets on app restart —
deliberately not persisted, since "this session" is exactly what it tracks),
capped at 8 with the oldest evicted past that. `'settings'` is excluded, same
as CommandPalette's fallback-path logic. Distinct from **Favorites**
(hand-picked, persisted) and the sidebar's own drag order: this is purely
"what have I had open since I launched the app". The strip hides itself
entirely below 2 open tools (nothing to switch back to yet), and a tool
disabled after being opened drops out of it rather than sitting there as a
dead tab. The × button removes a tool from the strip only — it does not
navigate away or disable the tool, so closing the currently-active tab's tab
just stops highlighting it there.

---

## Sidebar Live Connection Indicator

`src/lib/liveConnections.ts` maintains a module-scope `Set<string>` of currently-connected tool `featureId`s (e.g. `'rabbit-client'`, `'kafka-explorer'`). It is seeded on startup from each tool's persisted connected-id key in `localStorage`, so the dot is correct before the tool component mounts.

```tsx
import { liveConnections, useLiveConnections } from '@/lib/liveConnections';

// In a tool component — report live state:
useEffect(() => { liveConnections.set('rabbit-client', isConnected); }, [isConnected]);

// In the sidebar — read reactive list:
const liveIds = useLiveConnections();
const isLive = liveIds.includes(tool.featureId);
```

When `isLive` is true, `App.tsx` renders a small emerald dot absolutely positioned on the tool's icon (`-top-1 -right-1`), visible both in collapsed and expanded sidebar mode.

Currently registered feature IDs: `'rabbit-client'` (seeded from `devtool:rabbit:connectedConnId`), `'kafka-explorer'` (seeded from `devtool:kafka:connectedBrokerId`), `'redis-client'` (seeded from `devtool:redis:connectedConnId`).

---

## Tauri 2 Notes

- **Permissions**: `src-tauri/capabilities/default.json` — Tauri 2 capability system, not the old v1 `allowlist`
- **Plugin imports**: `@tauri-apps/plugin-*` packages (not `@tauri-apps/api/*` subpaths for plugins)
- **Tauri detection**: `'__TAURI_INTERNALS__' in window` (not `__TAURI_IPC__`)
- **Config keys**: `build.devUrl` (not `devPath`), `build.frontendDist` (not `distDir`), `plugins.updater` (not `tauri.updater`)
- **Adding a capability**: add permission string to `capabilities/default.json` AND describe it in `PERMISSION_DESCRIPTIONS` (plus `NAMESPACE_NAMES` for a new namespace) in `src/lib/appPermissions.ts` — Settings → App Permissions renders from there
- **Background work for a tool** (runs whichever tool is open): mount a small component in `App.tsx` next to the MCP bridges, like `TaskReminders` (`src/components/tools/clockify/reminders.tsx`). It may read the tool's storage, but must not write state a mounted tool also holds in `usePersistentState` (no cross-instance sync) — route writes through the mounted tool instead (`taskBus.ts`)
- **macOS Edit menu**: `src-tauri/src/main.rs` registers a native Edit menu (`Undo`, `Redo`, `Cut`, `Copy`, `Paste`, `Select All`) via `tauri::menu::PredefinedMenuItem`. This is required on macOS to route Cmd+Z/X/C/V/A into the WebView; Windows/Linux work without it.

Common capability strings:
```json
"clipboard-manager:allow-read-text",
"clipboard-manager:allow-write-text",
"fs:allow-read-file",
"fs:allow-write-file",
"dialog:allow-open",
"dialog:allow-save",
"process:allow-restart",
"updater:allow-check",
"updater:allow-download-and-install"
```

The HTTP plugin is **URL-scoped** — instead of a bare string, add an object with an `allow` list (see Network Tools in `capabilities/default.json`):
```json
{ "identifier": "http:default", "allow": [{ "url": "https://cloudflare-dns.com/*" }] }
```

---

## Build & Deployment

### Production build
```bash
npm run tauri:build
```
`tauri.conf.json`'s `beforeBuildCommand` (`npm run build && node
../scripts/prepare-mcp-sidecar.mjs`) also builds `devtool-mcp-server`
(release) and copies it into `src-tauri/binaries/` under the target-triple-
suffixed name Tauri's `bundle.externalBin` expects, so it's bundled into the
app — see "API Client — MCP bridge" above. Wired through `beforeBuildCommand`
(not the `tauri:build` npm script) specifically so CI's `tauri-action` picks
it up too, since that invokes the Tauri CLI directly. `beforeDevCommand`
does **not** run this step (the sidecar isn't needed by the dev loop itself);
run `npm run build:mcp-sidecar` by hand if you need to test it locally
without a full build.

Output: `src-tauri/target/release/bundle/`
- macOS: `bundle/macos/DevTool.app`, `bundle/dmg/*.dmg`
- Windows: `bundle/nsis/*.exe`
- Linux: `bundle/appimage/*.AppImage`, `bundle/deb/*.deb`

### CI/CD — GitHub Actions
Configured in `.github/workflows/release.yml`. Triggers on `git push origin v*` tags.  
Builds on: `macos-latest` (Apple Silicon), `windows-latest`, `ubuntu-22.04`.

**Signing secrets** (GitHub repo → Settings → Secrets):
- `TAURI_SIGNING_PRIVATE_KEY` — from `npm run tauri signer generate`
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`

**macOS runner**: hosted `macos-latest` by default. To build on a self-hosted macOS runner
(needs labels `self-hosted`, `macOS`, `ARM64`), set repo variable `MACOS_RUNNER=self-hosted`, or
pick `self-hosted` in the `macos-runner` input of a manual run. There is no automatic fallback:
if the runner is offline the job queues until cancelled, so switch back to `hosted` then.

### Trigger a release
```bash
# Update "version" in src-tauri/tauri.conf.json, then:
git tag v1.x.x
git push origin main --tags
```

---

## Architecture

```
┌──────────────────────────────────────────┐
│           Desktop Shell (Tauri/Rust)     │
│  ┌────────────────────────────────────┐  │
│  │         WebView Container          │  │
│  │  ┌──────────────────────────────┐  │  │
│  │  │      React Application       │  │  │
│  │  │  AppConfigProvider           │  │  │
│  │  │  └─ FeatureProvider          │  │  │
│  │  │     └─ UpdateProvider        │  │  │
│  │  │        └─ MeetingsProvider   │  │  │
│  │  │           └─ Router          │  │  │
│  │  │              ├─ Sidebar      │  │  │
│  │  │              └─ Tool Components│  │  │
│  │  └──────────────────────────────┘  │  │
│  └────────────────────────────────────┘  │
│  System APIs: Clipboard · FS · Dialogs   │
└──────────────────────────────────────────┘
         │                    │
    localStorage         Tauri IPC (Rust)
```

**Why Tauri over Electron**: ~3 MB bundle vs ~150 MB; native webview; lower memory; Rust backend.  
**Why Context API over Redux/Zustand**: state is simple (feature flags + update status); no extra dependency.  
**Why Tailwind over CSS Modules**: faster iteration; shadcn/ui compatibility; no naming conflicts.

---

## Tool Inventory

| Tool ID | Label | Default On | Notes |
|---|---|---|---|
| `task-tracker` | Time Tracker | ✅ | Tasks/to-do (list + board, due dates, reminders, Jira Cloud sync: `clockify/jira.ts` + `jiraContext.tsx`), timesheet, calendar, pomodoro, meeting notes |
| `api-client` | API Client | ✅ | Collections, environments, collection/folder variables + headers + pre/post scripts (Bruno-style inheritance), Postman import/export, OpenAPI 3 / Swagger 2 import (`openapi.ts`) |
| `mock-server` | Mock Server | ✅ | Local HTTP mock: Rhai scripts, live request log |
| `cron-generator` | Cron Generator | ✅ | Visual editor, Quartz/Spring support |
| `text-transform` | Text Transformer | ✅ | Case, join/split, arrays, Vietnamese phone numbers |
| `text-counter` | Text Counter | ✅ | Chars, words, lines, reading time |
| `base64` | Encode·Hash·Encrypt | ✅ | Base64, URL, Hex, Morse, MD5, SHA, HMAC, bcrypt, Argon2, AES-256, JWT tab (decode/verify/sign, ex-`jwt` plugin), Pipeline + templates |
| `unix-time` | Date / Time | ✅ | Timestamp conversion, timezone, ISO 8601 |
| `json` | JSON Formatter | ✅ | Format, validate, minify, tree view |
| `data-converter` | Data Converter | ✅ | JSON ↔ YAML ↔ TOML ↔ XML ↔ .properties |
| `generator` | Generator | ✅ | UUID, random, fake datasets (JSON/CSV/SQL) |
| `qrcode` | QR Code | ✅ | Generate + decode |
| `text-editor` | Text Editor | ✅ | VS Code-style: open folders, file tree, tabs, create/rename/move/delete, Quick Open, Search in files + Replace, untitled tabs with hot exit, IntelliJ/VS Code themes + SQL column hints, Prettier/SQL formatter (Rust `editor_*` commands) |
| `2fa` | 2FA Authenticator | ✅ | TOTP/HOTP, SHA-1/256/512, 6/8 digits |
| `color-picker` | Color Picker | ❌ | HEX/RGB/HSL/CMYK, image eyedropper |
| `regex` | Regex Tester | ❌ | Live match highlighting, Web Worker |
| `diff` | Diff | ❌ | CodeMirror merge view (live diff, revert chunks), structural JSON diff |
| `markdown` | Markdown | ❌ | Live preview, GFM |
| `deduplicate` | Deduplicate | ❌ | Remove duplicate lines, Web Worker |
| `kafka-explorer` | Kafka Explorer | ❌ | Topics, partitions, consumer groups, live produce/consume |
| `rabbit-client` | RabbitMQ | ❌ | Management REST + AMQP via Rust (lapin), live consume/RPC |
| `redis-client` | Redis | ❌ | Key browser (SCAN-based), type-aware editors incl. streams, CLI console w/ autocomplete, Pub/Sub, server admin (clients/slowlog/config), INFO overview |
| `sql-formatter` | SQL Formatter | ❌ | SQL + MongoDB aggregation formatting |
| `network` | Network Tools | ❌ | DNS, propagation, DNSSEC, IP, listening ports |
| `lucky-wheel` | Lucky Wheel | ❌ | Random winner spinner |
| `claude-manager` | Claude Manager | ✅ | Claude Code monitor: live/past sessions + status, transcript viewer + content search, token usage + cost estimate, chart / budgets with notifications / CSV·JSON export, multiple accounts (= config dirs, auto-detected), per-account Config tab (edits only `settings.json` + `CLAUDE.md`). Rust `claude_monitor_*` (`claude_monitor.rs`, `claude_transcript.rs`, `claude_config.rs`), pure logic in `tools/claude/usage.ts` — see `docs/decisions/architecture/claude-manager-local-monitor.md` |

---

## Complex Tool Reference

### API Client — Runner (`RunnerDialog.tsx`, `runnerStats.ts`, `runnerFlow.ts`, `runnerExport.ts`, `datafile.ts`)

Collection/folder run with an optional CSV/JSON data file bound as `{{var}}` per row. **Built to handle ~100k rows**, which constrains how the results may be stored — read [decisions/architecture/runner-large-data-runs.md](../decisions/architecture/runner-large-data-runs.md) before touching this dialog.

- **Never put the run history in React state.** Records live in `recordsRef` (append-only, read once at export) plus `byIterRef: Map<iter, RunRecord[]>` for O(1) access to the iteration on screen. Stats are folded O(1) per record into `accRef` (`fold`/`toStats` in `runnerStats.ts`). A `tick` state bumped on a 120 ms throttle (`scheduleFlush`/`flushNow`) is the *only* thing that triggers re-render. Re-introducing `setRecords([...prev, r])` or `summarize(records)` in a `useMemo` makes a 100k-row run O(n²) — that was the original bug.
- **Built-in HTTP 2xx assertion:** the `Require HTTP 2xx` option (default **on**) injects `httpOkTest(...)` at the front of every execution's `tests` — including into the `ExecResult` copy kept for the detail view — so a non-2xx fails like a scripted assertion without anyone writing one. `isOk` itself stays lenient (200–399) on purpose: "only 2xx counts" is the assertion's job, so turning the option off restores the older meaning. Separately, `stats.http2xx` counts HTTP success regardless of the option (the "HTTP 2xx" tile, the by-request column, CSV `httpOk`, JSON `http`).
- **Response-code tracking:** `stats.byStatus` (run-wide), `stats.byRequest[]` (per-request rollup — the "By request" tab), and `statusSamples` (status → iterations that produced it, capped at `STATUS_SAMPLE_CAP`; drives the click-a-code-to-jump navigation). Counts stay exact; only the sample index is capped.
- **`VirtualIterRail`** renders only on-screen iterations. Its `ITER_ROW_H`/`ITER_ROW_H_DATA` constants must match the row markup's real height (padding + line-height per line) — nothing type-checks that contract.
- **Data files** parse through `parseDataFileAsync` (Web Worker above 200k chars — `src/workers/datafile.worker.ts`); parsing logic stays pure in `datafile.ts`. "Save responses" defaults off above 2,000 rows.
- **Exports stream.** `runnerExport.ts` yields chunks (`csvChunks`, `jsonReportChunks`) and `saveStreamedTextFile` (`fileio.ts`) buffers ~4 MB before each `writeTextFile(..., { append: true })` — never build the whole report as one string (a large run's JSON is hundreds of MB). `buildResultsCsv` remains only as a join-it-all convenience for tests. Each format also exports failures-only.
- Tests: `runnerStats.test.ts` (aggregation), `runnerExport.test.ts` (CSV shape/escaping, chunk boundaries still parse as one document), `RunnerDialog.test.tsx` (the run loop, data binding, export — the throttled-flush plumbing is only observable here).

### API Client — Name/Value tables (`KeyValueEditor.tsx`)

Shared by query params, headers, url-encoded bodies and environment variables. Three things are easy to break here — see [decisions/ui/keyvalue-resolved-column.md](../decisions/ui/keyvalue-resolved-column.md):

- **Resolved column**: read-only preview of what a row's `{{tokens}}` are worth now (`previewVars` in `vars.ts`, pure + tested). The cell and the show/hide rule live in `ResolvedValue.tsx` and are shared by all three request-pane tables — `KeyValueEditor`, `MultipartEditor` (form-data, which is `{{var}}`-substituted on send and so takes `vars` too) and `RequestPanel`'s path-params table; don't re-implement it in a fourth. Shown only when a table has at least one token, decided over *all* its rows so filtering can't yank the column out mid-type. Unresolved tokens render red and named — they get sent literally. Secrets need no handling here: the `vars` map the UI receives already masks Vault/secret entries at the source (`varMap` in `ApiClient.tsx`).
- **Zebra `bg-bg-2/20` + hover `bg-bg-2/40`** — DataTable's own pair. Don't set hover equal to the stripe (it was `/20` before the stripe existed); hovering a striped row would then show nothing.
- **Filters are render-only**: `onChange` always receives every row, so editing while filtered can't drop hidden rows. The table's own filter (past `FILTER_THRESHOLD` rows) ANDs with the caller's `filterQuery`; either one emptying the table must still explain why.

Bulk edit fills its pane (`flex-1` + a vh floor) rather than `CodeSurface`'s fixed `min-h-[180px]`.

### Kafka Explorer (`src/components/tools/kafka/`)

**Connect/Disconnect flow:** a broker must be explicitly connected (`handleConnect` in `KafkaExplorer.tsx`) before any views are accessible. `connectedBrokerId` is persisted in `localStorage` (`devtool:kafka:connectedBrokerId`). Connecting a new broker stops the previous broker's consumers (`kafkaConsumerStore.stopForBroker`). The right panel shows a `DisconnectedPanel` until connected.

**Live consumers:** `kafkaConsumerStore.ts` (module-scope `Map`) manages streaming consumers via `kafka_consume_start` / `kafka_consume_stop` Rust commands. Tauri `Channel` pushes messages to the frontend. Store is outside the component tree so consumers survive view switches; `stopAll()` is called on tool unmount.

**Input history:** `kafkaInputHistoryStore.ts` — per-broker history (localStorage, fields `'topic'|'key'`, cap 25, most-recent-first). `kafkaInputHistory.add/remove/get`, `useKafkaRecentMatches(brokerId, field, query)`. `RecentSuggestions.tsx` renders a "Recent" dropdown group with clock icon + hover × to remove.

**Produce draft:** `produceDraft.ts` — in-memory module-scope object (`topic`, `key`, `value`, `headers`, `batch`, `partitionMode`, `partition`, `valueFormat`). Survives tool and tab switches; reset only on app restart (not written to disk). `ProduceTab.tsx` seeds from it and writes back on every render via `useEffect(() => { Object.assign(produceDraft, {...}); })` (no deps).

**Format for produce value / consume body:** `ProduceTab.tsx` uses `CodeEditor` (CodeMirror, editable, JSON/plain Segmented toggle + Format button). `ConsumeView.tsx` uses `ResponseViewer` (read-only, JSON/plain) for message body; hex stays `<pre>`.

**Live indicator:** `useEffect(() => { liveConnections.set('kafka-explorer', isConnected); }, [isConnected])` in `KafkaExplorer.tsx`.

**MCP (`mcpBridge.ts`, `mcpRuntimeContext.tsx`):** `kafka_*` tools cover
connection profile management only (list/add/update/delete/test/connect/
disconnect) — no topic/consumer-group/produce/consume tools, unlike the API
Client/Mock Server MCP surface. See "MCP bridge" further down for the
shared architecture; `KafkaExplorer.tsx` reads `useKafkaState()` via
`useKafkaRuntime()` (not directly) so the MCP bridge and the UI share one
instance of `connectedBrokerId`/`selectedBrokerId`.

Key files:
- `KafkaExplorer.tsx` — root component, connect/disconnect, resize, routing
- `LeftPanel.tsx` — broker selector + status dot + Connect/Disconnect button
- `useKafkaState.ts` — navigation state + persisted `connectedBrokerId`
- `mcpRuntimeContext.tsx` / `mcpBridge.ts` — MCP connection-management tools
- `kafkaConsumerStore.ts` — module-scope consumer registry + `stopForBroker(id)`
- `kafkaInputHistoryStore.ts` — per-broker topic/key history
- `produceDraft.ts` — in-memory produce form state
- `types.ts` — `kafkaApi` (thin wrappers over Tauri `invoke`)

---

### RabbitMQ Client (`src/components/tools/rabbit/`)

**Connect/Disconnect flow:** a connection must be explicitly connected (`handleConnect` in `RabbitClient.tsx`) — runs AMQP test + management test (if not AMQP-only), then sets `connectedConnId` in `localStorage` (`devtool:rabbit:connectedConnId`). Connecting elsewhere stops the previous connection's consumers (`consumerStore.stopForConn`). The right panel shows `DisconnectedPanel` until connected.

**Connection profiles:** stored in `connections.json` inside the sidecar's own data directory (`<app_data>/service-data/devtool-svc-rabbit/` — set via `DEVTOOL_SERVICE_DATA_DIR`, see [`docs/plugin-sdk/04-tier-b-sidecars.md`](../plugin-sdk/04-tier-b-sidecars.md)). Fields: `id`, `name`, `host`, `port` (management), `amqpPort`, `vhost`, `username`, `password`, `useTls`, `caPem`, `clientIdentityPkcs12` (base64), `clientIdentityPassword`, `heartbeat`, `connectionName`, `amqpOnly`, `extraHosts` (for HA failover). All fields with `#[serde(default)]` for backward compatibility. `null_as_default` custom deserializer handles legacy `null` values for `Vec<String>` fields.

**Multiple hosts (HA failover):** `extraHosts: string[]` — additional `"host"` or `"host:port"` entries. `connect_amqp` iterates all endpoints (primary + extras) with a 15 s per-endpoint timeout, returning on first success. `ConnectionForm.tsx` exposes an **Addresses** field (comma-separated `host:port`).

**AMQP-only mode:** when `amqpOnly: true`, the management API is not called. Queue/exchange topology is tracked by name per connection in `knownNamesStore.ts` (`localStorage`). `useKnownNames(connId, kind)` provides the typed-name list. Management-dependent views (Overview, Connections) resolve to Queues in this mode.

**Queue list pagination:** `QueueListView.tsx` fetches pages of 200 via management API (`page`, `page_size`, `pagination=true`, `disable_stats=true`, `enable_queue_totals=true`). Server-side name filter with 300 ms debounce. `useRabbitData.ts` is **load-once** — serves cache and does not background-revalidate; `refresh()` is explicit.

**Input history:** `inputHistoryStore.ts` — per-connection history (localStorage, fields `'exchange'|'routingKey'|'queue'`, cap 25). `inputHistory.add/remove/get`, `useRecentMatches(connId, field, query)`. `RecentSuggestions.tsx` renders a "Recent" group combobox dropdown.

**RPC view:** `RpcView.tsx` — module-scope `rpcDraft` (in-memory) seeds and mirrors all fields. Payload uses `CodeEditor` (JSON/plain Segmented + Format button). Reply uses `ResponseViewer` (JSON/plain, auto-detect from contentType). Exchange/routing-key/queue comboboxes use `useRecentMatches` + `RecentSuggestions`.

**Live consumers:** `consumerStore.ts` (module-scope `Map`) manages consumers via `rabbitApi.consumeStart`/the returned subscription's `.stop()` (Tier B — `sdk.service.stream('consume-start', …)`/`'consume-stop'` under the hood, not a direct Tauri command). `stopForConn(connId)` stops all consumers for a connection; `stopAll()` on unmount.

**Sidecar backend (`src-tauri/src/bin/devtool-svc-rabbit.rs`, Tier B):** RabbitMQ runs entirely as a sidecar process (`rabbit.rs`, the old compiled-in Tauri commands, is deleted) — see [`docs/plugin-sdk/04-tier-b-sidecars.md`](../plugin-sdk/04-tier-b-sidecars.md) for the general Tier B model. JSONL methods (called via `sdk.service.call`/`stream`, never `sdk.native.invoke`):
- `amqp-test` — connect test (iterates all endpoints)
- `publish` — full AMQP publish with properties + mandatory + publisher confirms → `PublishOutcome`
- `consume-start` (stream) / `consume-stop` — live consumer via an internal `Notify`-keyed registry; prefetch-bounded; peek (non-destructive) or consume (ack). Mid-stream failures are sent as an app-level `{"type":"error"}` event, never a protocol-level error — see the ADR's Tier B section for why.
- `rpc-call` — one-shot request/response via `amq.rabbitmq.reply-to`
- `amqp-queues-info` / `amqp-exchanges-info` — passive declare for AMQP-only mode
- `amqp-declare-queue` / `amqp-declare-exchange` / `amqp-bind-queue` — topology management over AMQP

**Live indicator:** `useEffect(() => { liveConnections.set('rabbit-client', isConnected); }, [isConnected])` in `RabbitClient.tsx`.

**MCP (`mcpBridge.ts`, `mcpRuntimeContext.tsx`):** `rabbit_*` tools cover
connection profile management only (list/add/update/delete/test/connect/
disconnect) — no queue/exchange/publish/consume/RPC tools, unlike the API
Client/Mock Server MCP surface. See "MCP bridge" further down for the
shared architecture; `RabbitClient.tsx` reads `useRabbitState()` via
`useRabbitRuntime()` (not directly) so the MCP bridge and the UI share one
instance of `connectedConnId`/`selectedConnId`. `rabbit_test_connection`/
`rabbit_connect` run the same two-step check as `handleConnect` (AMQP test,
plus the management API test when the profile isn't `amqpOnly`).

Key files:
- `RabbitClient.tsx` — root component, connect/disconnect, resize, routing
- `LeftPanel.tsx` — connection selector + status dot + Connect/Disconnect button
- `useRabbitState.ts` — navigation state + persisted `connectedConnId`
- `mcpRuntimeContext.tsx` / `mcpBridge.ts` — MCP connection-management tools
- `ConnectionForm.tsx` — AMQP-first form: Addresses (comma-separated multi-host), optional management API toggle, Advanced (vhost), Paste URI collapsible
- `api.ts` — `rabbitMgmt` HTTP client + `QUEUE_LIST_QUERY` / `EXCHANGE_LIST_QUERY` constants
- `types.ts` — `RabbitConnection`, `createRabbitApi(sdk)` — the one seam, all `sdk.service.call`/`stream`
- `consumerStore.ts` — module-scope consumer registry + `stopForConn(id)`
- `inputHistoryStore.ts` — per-connection exchange/routingKey/queue history
- `knownNamesStore.ts` — AMQP-only typed queue/exchange names per connection
- `useRabbitData.ts` — load-once SWR-style data cache

---

### Redis Client (`src/components/tools/redis/`)

**Connect/Disconnect flow:** same shape as Kafka/RabbitMQ — `handleConnect` in `RedisClient.tsx` runs `redis_test_connection` (PING) before setting `connectedConnId` (`localStorage`, `devtool:redis:connectedConnId`). Selecting a different connection always navigates back to Overview first (`useRedisState`'s `setSelectedConnId`), so a view that assumes a live `conn`/`db` never keeps rendering against a stale one.

**Views (left-nav):** Overview (`INFO` + `DBSIZE`), Keys (SCAN-based browser), Key detail (type-aware editors), CLI Console, Pub/Sub, Admin (Clients / Slow Log / Config) — routed in `RedisClient.tsx` off `RedisView` (`useRedisState.ts`).

**Keys view (`KeysListView.tsx`):** SCAN-paginated (200/page), debounced filter auto-promoted to a prefix match (`toScanPattern` — `user:1` → `user:1*`) unless the input already has glob syntax, a client-side type filter over the loaded page(s), and row checkboxes + a bulk-delete bar. "New key" creates any type (not just string) — hash/list/set/zset/stream content is typed as free-text lines (`field = value`, `score member`, etc.) parsed by `buildCreateCommand` into the matching `HSET`/`RPUSH`/`SADD`/`ZADD`/`XADD` call.

**Key detail view (`KeyDetailView.tsx`):** type-aware editors for string/hash/list/set/zset/stream, plus TTL and `MEMORY USAGE` rows. Mutations (`onSetField`, `onPush`, `onSet`, …) apply an **optimistic local update** to the already-fetched `KeyValue` instead of re-running `load()` (a full HSCAN/SSCAN/ZSCAN/XRANGE) after every single field edit — important for a large collection, where a full reload per keystroke-blur would be slow. Errors from a mutation are caught by a shared `runMutation` wrapper and shown inline rather than becoming an unhandled promise rejection. The zset editor's optimistic update deliberately does **not** re-sort by score: the initial fetch comes from `ZSCAN`, whose order isn't guaranteed sorted, so sorting only on edit would make the list visibly reorder itself in a way a plain Refresh wouldn't reproduce.

**Pub/Sub (`PubSubView.tsx`):** subscribes to channels/patterns via `redisApi.pubsubSubscribe` (Tier B — `sdk.service.stream('pubsub-subscribe', …)` under the hood; resolves only once the sidecar confirms `{"type":"subscribed"}` or rejects on `{"type":"error"}`, never resolves optimistically). Unlike Kafka/RabbitMQ's live consumers, there's no module-scope store keeping the subscription alive across view switches — it's owned by the component and stopped on unmount (`.stop()` on the returned subscription, held in a `useRef`, cleaned up in a `useEffect` cleanup). This is a deliberate scope call: Pub/Sub here is an ad-hoc debug helper, not a persistent monitor.

**Admin (`AdminView.tsx`):** three `Tabs`-switched sub-views — Clients (`CLIENT LIST`, parsed into loose `key=value` rows so the table survives field-set differences across Redis versions), Slow Log (`SLOWLOG GET`), Config (`CONFIG GET` search + inline edit, `CONFIG SET` gated behind `MathConfirmDialog` since it changes live server behavior for every connected client, not just this one).

**CLI Console (`CliConsole.tsx`):** autocomplete dropdown over `commands.ts` (~90 common commands) while typing the command name, a syntax hint once it's fully typed, and multi-line paste — pasting text containing `\n` runs each line as a sequential command instead of being silently dropped by the single-line `<input>`.

**Sidecar backend (`src-tauri/src/bin/devtool-svc-redis.rs`, Tier B):** Redis runs entirely as a sidecar process (`redis_tool.rs`, the old compiled-in Tauri commands, is deleted) — see [`docs/plugin-sdk/04-tier-b-sidecars.md`](../plugin-sdk/04-tier-b-sidecars.md) for the general Tier B model. Every JSONL method opens its own fresh `MultiplexedConnection` (SELECTs `db`, runs, drops) — **except `pubsub-subscribe`**, which is inherently long-lived and gets a registry-tracked background task (an internal `Notify`-keyed map, same shape as the RabbitMQ sidecar's consumer registry), stopped by the separate `unsubscribe` method (the host's `service_stream_stop` only unregisters its own waiter — it does not signal the sidecar). `connect()` wraps connection establishment in a 6s `tokio::time::timeout` so an unreachable host fails fast instead of hanging the UI. Key browsing always goes through SCAN/HSCAN/SSCAN/ZSCAN/XRANGE (capped at `VALUE_CAP` = 2000), never KEYS/SMEMBERS/HGETALL unbounded. `exec` runs an arbitrary command (args passed as separate RESP protocol arguments, never string-concatenated) and backs both the CLI Console and every type editor's mutate actions, so there's one generic method surface instead of one bespoke method per Redis command.

**Live indicator:** `useEffect(() => { liveConnections.set('redis-client', isConnected); }, [isConnected])` in `RedisClient.tsx`.

**MCP (`mcpBridge.ts`, `mcpRuntimeContext.tsx`):** `redis_*` tools cover
connection profile management only (list/add/update/delete/test/connect/
disconnect) — no key/pub-sub/admin tools, unlike the API Client/Mock Server
MCP surface. See "MCP bridge" further down for the shared architecture;
`RedisClient.tsx` reads `useRedisState()` via `useRedisRuntime()` (not
directly) so the MCP bridge and the UI share one instance of
`connectedConnId`/`selectedConnId`/`db`.

Key files:
- `RedisClient.tsx` — root component, connect/disconnect, resize, routing
- `LeftPanel.tsx` — connection selector + status dot + Connect/Disconnect button + view nav
- `useRedisState.ts` — navigation state (`RedisView`) + persisted `connectedConnId`/`db`
- `mcpRuntimeContext.tsx` / `mcpBridge.ts` — MCP connection-management tools
- `ConnectionForm.tsx` — host/port/username/password/TLS form
- `types.ts` — `RedisConnection`, `KeyValue`, `PubSubMessage`, `createRedisApi(sdk)` — the one seam, all `sdk.service.call`/`stream`
- `useRedisData.ts` — stale-while-revalidate data cache (Overview, Admin tabs)
- `format.ts` — `INFO` output parsing, byte/uptime/number formatting
- `commands.ts` — CLI Console autocomplete reference list

---

### Text Editor (`src/components/tools/editor/`, `src-tauri/src/editor.rs`, `src-tauri/src/editor_fs.rs`)

- **Filesystem boundary**: a folder becomes reachable only through `editor_pick_folder`, which opens the OS folder dialog *from Rust* and records the pick in `<app_data>/editor-roots.json`. Every other `editor_*` command checks the canonical path is inside one of those roots (`Roots::resolve` follows symlinks — read/write/list; `Roots::resolve_entry` resolves only the parent — delete/rename/move act on a link, not its target). Never add an `editor_*` command that takes a root from the webview. Decision + rationale: `docs/decisions/architecture/text-editor-workspace-fs.md`.
- **Store** (`store.ts`) is module-scope (the shell unmounts tools on switch; unsaved edits must survive). One `EditorView`; each tab owns an `EditorState` that the store swaps in (`attachView` / `syncView`). Theme, language and wrap are shared `Compartment`s — reconfigure theme+wrap whenever a stored state is put into the view. Cursor position has its own subscription (`subscribeCursor`) so typing doesn't re-render the tree.
- **Backends** (`fs.ts`): `createNativeFs(sdk)` (Tauri) and `createMemoryFs()` (`memoryFs.ts`, browser build + tests, same error codes). Store and component tests drive the real UI on the memory backend.
- **Shortcuts** (one `window` keydown listener in `WorkspaceEditor.tsx`, ignored while a `[role="dialog"]` is open; matched on `e.code` because ⌥ changes `e.key` on macOS): ⌘S save · ⌘⇧S save as · ⌘⌥S save all · ⌘W close tab (asks about unsaved files) · ⌘⇧T reopen closed tab · ⌘P Go to File · ⌘N new untitled tab · Ctrl+Tab / Ctrl+⇧Tab cycle tabs · ⇧⌥F format document · ⌥Z word wrap. Tree (focused): arrows, Enter, F2 rename, Delete / ⌘⌫ delete, ⌘X / ⌘V cut-paste move, pointer drag onto a folder moves.
- **Untitled tabs (⌘N)**: `kind: 'untitled'`, pseudo-path `untitled:<key>`. Text is backed up to `fs.backups` (Rust `editor_backup_*` → `<app_data>/editor-backups/<key>.txt`; never `sdk.storage`, whose store file is rewritten whole on every change). Closing one never prompts — it moves to `snap.closed` (Recently Closed, ⌘⇧T, cap 30) with its backup; `requestClose` only asks about dirty *file* tabs. Save As (`editor_save_as`) / Open File (`editor_pick_file`) authorise that single file (`Roots.files`: read/write/stat only). `store.focusEditor()` defers to the next frame because the view's container is `hidden` until the first tab renders.
- **Appearance**: `appearance.ts` (`EditorAppearance` in the snapshot, persisted key `appearance`, status bar "Aa" menu, `store.setAppearance`) builds the theme compartment: `codeTheme` with the chosen font/size + `intellijHighlight` (`--ij-*`, default) or `vscodeHighlight` (`--vsc-*`) + per-theme chrome + `sqlAssist` (`sqlAssist.ts`: `.cm-sql-fn` / `.cm-sql-type` marks — SQL grammars tag calls as plain identifiers/keywords — and INSERT column inlay hints from the pure `insertColumnHints`). The IntelliJ chrome neutralises bracket colors via `EditorView.theme` (beats the colorizer's baseTheme).
- **Search (⌘⇧F)**: `search.ts` `SearchSession` (module-scope via `getSearchSession`, options persisted under `searchOptions`) → `fs.searchText` = Rust `editor_search` (`editor_search.rs`: roots-only, `WALK_SKIP_DIRS`, root `.gitignore`, globs via `glob_to_regex`, epoch cancel) or the memory fs; `textSearch.ts` mirrors the glob/match rules in TS (keep both in sync — tests on both sides use the same cases) and does Replace (`replaceAll`). Dirty tabs are overlaid from `store.dirtyBuffers()`; `store.openAt` reveals a hit; `store.replaceFileText` edits open tabs in place or writes closed files. UI: `SearchPanel.tsx`, `ActivityBar` in `WorkspaceEditor.tsx` (`sidebarView`).
- **Highlighting/format**: the Text Editor uses the appearance extension above plus `bracketPairColorization()` / `indentGuides()` / `detectIndent()` from `src/components/ui/code-vscode.ts`; other editors keep `codeHighlight`. Format Document (⇧⌥F, `store.format`) → `format.ts`: Prettier standalone (lazy per parser), `sql-formatter`, else CodeMirror `indentRange` re-indent; applied as one `minimalChange`. Project `.prettierrc`/`package.json#prettier` is looked up through `fs.readFile`. Change Language Mode = `LanguagePicker.tsx` / `store.setLanguage` (`PLAIN_TEXT` = explicit plain, `null` = auto).
- **Local History** (`Timeline.tsx` at the bottom of the Explorer, `SnapshotDiff.tsx`): global switch `historyEnabled`; `store.save` records a `previous` snapshot (deduped by Rust against the newest) before writing and a `save` one after. Rust `editor_history_*` (`editor_history.rs`) re-checks every path with `Roots::history_path` (which also accepts a deleted file inside a root), caps 50/file, and `editor_rename`/`editor_move` relocate history. Restore = one undoable change, never auto-saved.
- **Large files**: `editor_read_file`/`editor_write_file` move raw bytes (`ipc::Response`/`ipc::Request`; `fs.ts` `decodeFramed`, `x-path` header). Tabs ≤ 200 MB edit (`large` above 10 MB = plain text, no format/history); bigger ones or "Open in Viewer" get `mode: 'viewer'` → `LargeFileViewer.tsx` over `editor_view_*` (`editor_view.rs`: sparse line index, bounded line reads, Rust search, tail via `extend`). The viewer handle lives in the store per tab (`viewerHandle`), not in the component. Thresholds are `store.limits` (tests pass small ones).
- **Saving** keeps LF/CRLF (detected on read) and a UTF-8 BOM; a stale mtime returns `conflict` and the UI offers Overwrite / Discard & Reload. No file watcher — window focus triggers `store.checkAll()`.

### MCP bridge — API Client + Mock Server + Redis/Kafka/RabbitMQ/Container Clients + Encode·Hash·Encrypt + JWT Debugger + JSON Formatter (`src-tauri/src/mcp_bridge.rs`, `src-tauri/src/bin/devtool-mcp-server.rs`, `src/components/tools/{apiclient,mockserver,redis,kafka,rabbit,container}/mcpBridge.ts`, `src/components/tools/{codec,jwt,json}McpBridge.ts`)

An external MCP client (Claude Desktop/Code) can inspect and drive nine
DevTool tools through one server. API Client: list/read/edit collections,
requests, scripts, environments, and actually **send a request** through the
same engine the Send button uses (result lands in the UI + History like any
other send). Mock Server: list/read/edit stubs and the fallback response,
**start/stop** the server, test a Rhai response script, and read the request
log — including `set_environment_variable`/`delete_environment_variable` for
touching one or a few environment variables without resending the whole
array via `update_environment`. Redis Client (`redis_*`), Kafka Explorer
(`kafka_*`), and RabbitMQ Client (`rabbit_*`): **connection management
only** — list/add/update/delete/test saved connection profiles, plus
connect/disconnect. Deliberately excludes data operations (no Redis
key/pub-sub/admin tools, no Kafka topic/consumer-group/produce/consume
tools, no RabbitMQ queue/exchange/publish/consume/RPC tools) — a narrower
surface than API Client/Mock Server on purpose. Containers (`container_*`):
connection management PLUS full lifecycle (list/inspect/start/stop/
restart/pause/unpause/remove, one-shot logs/stats) and image list/inspect/
remove — the one connection-based tool with the wider scope, by explicit
request. Encode·Hash·Encrypt (`codec_*`/`hash_*`/`encrypt_text`/
`decrypt_text`), JWT Debugger (`jwt_decode`), and JSON Formatter (`json_*`)
are **stateless** — pure functions of their own call arguments, no
persisted state read or written at all, so unlike every tool above they
need no "tool on screen" and answer regardless of the Background MCP
bridge setting (see "Stateless utility bridges" below). Plus three
management tools (`devtool_mcp_status`, `devtool_mcp_set_background`,
`devtool_mcp_set_tool_enabled`) that let a caller check and flip the
Background MCP bridge setting and each tool's own MCP kill switch itself
instead of asking the user to click it.
109 tools; see `docs/human/mcp-server.md` for the full list and setup
instructions.

**The bridge:** `mcp_bridge.rs` starts a loopback-only axum server in
`.setup()` (OS-assigned port, random token written to
`<app_data_dir>/mcp-bridge.json`). It has no access to app state itself — a
`POST /call` emits an `mcp:call` Tauri event and blocks on a
`tokio::sync::oneshot` (30s timeout) until the frontend answers via the
`mcp_respond` command. Six frontend listeners answer it, one per
connection-based tool — `apiclient/mcpBridge.ts`'s `useMcpBridge(store,
runRequest, enabled)` against the **live** `ApiStore`; `mockserver/
mcpBridge.ts`'s `useMcpBridge(state, enabled)` against `useMockServer()`'s
return value; `redis/mcpBridge.ts`'s, `kafka/mcpBridge.ts`'s,
`rabbit/mcpBridge.ts`'s, and `container/mcpBridge.ts`'s `useMcpBridge(state,
enabled)` against `useRedisState()`'s/`useKafkaState()`'s/
`useRabbitState()`'s/`useContainerState()`'s return value (connection CRUD
itself needs no React state — `redisApi`/`kafkaApi`/`rabbitApi`/
`containerApi` are thin Tauri-invoke wrappers over a JSON file in the app
data dir, callable directly; RabbitMQ's connect/test additionally call
`rabbitMgmt.testConnection`, a plain HTTP request, when the profile isn't
AMQP-only; Containers' lifecycle/image tools resolve the state's
`connectedConnId` to a full `ContainerConnection` and pass THAT to
`containerApi.list`/`start`/`stop`/etc., since those take a connection
object per call rather than an id). Each ignores tool names it doesn't own
rather than erroring, since all six can now be listening on the shared
`mcp:call` event at once (see below). A seventh, stateless bridge
(`McpUtilityBridge.tsx`) covers the three utility tools — see "Stateless
utility bridges" below.

**Where the store lives, and why it's shared:** `apiclient/
mcpRuntimeContext.tsx`, `mockserver/mcpRuntimeContext.tsx`,
`redis/mcpRuntimeContext.tsx`, `kafka/mcpRuntimeContext.tsx`,
`rabbit/mcpRuntimeContext.tsx`, and `container/mcpRuntimeContext.tsx` each
hold one `useApiStore()`/`useMockServer()`/`useRedisState()`/
`useKafkaState()`/`useRabbitState()`/`useContainerState()` instance in a
context, provided once at the app root
(`ApiClientRuntimeProvider`/`MockServerRuntimeProvider`/
`RedisRuntimeProvider`/`KafkaRuntimeProvider`/`RabbitRuntimeProvider`/
`ContainerRuntimeProvider` in `App.tsx`, always mounted — cheap, since none
of these hooks does I/O beyond an initial localStorage read).
`ApiClient.tsx`/`MockServer.tsx`/`RedisClient.tsx`/`KafkaExplorer.tsx`/
`RabbitClient.tsx`/`ContainerManager.tsx` read it via
`useApiClientRuntime()`/`useMockServerRuntime()`/`useRedisRuntime()`/
`useKafkaRuntime()`/`useRabbitRuntime()`/`useContainerRuntime()` instead of
instantiating their own. This used to not matter — React Router unmounts
the previous route on every tool switch, so at most one instance of either
store was ever alive. It matters now because of the background bridge
below: two independent instances mounted at once would let a UI edit and a
concurrent MCP edit each overwrite localStorage with their own stale
snapshot of everything else, silently dropping whichever wrote second.

**Background bridge (Settings → MCP):** by default, each bridge only
answers while its own tool is the one on screen — `useMcpBridge(..., enabled)`
is called with `enabled = mcpToolEnabled && !mcpBackgroundEnabled` from
`ApiClient.tsx`/`MockServer.tsx`/`RedisClient.tsx`/`KafkaExplorer.tsx`/
`RabbitClient.tsx`/`ContainerManager.tsx`. `useMcpBackgroundBridge()`
(`src/hooks/useMcpBackgroundBridge.ts`) is an opt-in, persisted,
off-by-default toggle (per the "no silent network calls" rule above) that
lets an MCP client drive any of the six connection-based tools regardless
of which one is on screen. When it's on, `McpBackgroundBridge.tsx` —
mounted once at the app root, reading all six runtime contexts — calls all
six `useMcpBridge`s itself with `enabled = isEnabled(toolId)` (still gated
by the per-tool toggle below, just not by "on screen"); the per-tool calls
stay `enabled = false` at the same time so no mount point ever
double-answers the same call. A call only ever succeeds while the app is
open, the tool is enabled (see next paragraph), and — unless the background
bridge is on — only while the tool that owns it is the one on screen;
anything else times out with a clear error rather than hanging
(`get_scripting_reference` is the one tool answered without any of this,
directly by the sidecar — see below). This entire on-screen/background
distinction is specific to the six connection-based tools — see next.

**Stateless utility bridges (`src/components/McpUtilityBridge.tsx`,
`src/components/tools/{codec,jwt,json}McpBridge.ts`):** Encode·Hash·Encrypt,
JWT Debugger, and JSON Formatter read/write no persisted state at all —
every handler is a pure function of its own call arguments. That removes
the entire reason the six bridges above need an on-screen/background
distinction (two listeners can't race over state that doesn't exist), so
`McpUtilityBridge` is mounted exactly once, unconditionally, at the app
root — no runtime context, no `enabled` prop threaded through a tool
component. It answers regardless of whether its tool is open, closed, or
the app is showing something else, with no Background MCP bridge toggle
needed to reach that. The only gate left is the per-tool kill switch (next
paragraph). `codecMcpBridge.ts`'s `buildCodecHandlers()` re-exports and
reuses `EncodeHashEncrypt.tsx`'s own `CODECS`/`ALGORITHMS`/
`HMAC_ALGORITHMS`/`computeHash`/`computeHmac`/`ENCRYPT_ALGOS`/`doEncrypt`/
`doDecrypt` (all `export`ed from that file for exactly this) plus
`lib/aesGcm.ts`'s `encryptAesGcm`/`decryptAesGcm`, so there is one
implementation of each codec/hash/cipher, not a second copy for MCP — same
for `jsonMcpBridge.ts` reusing `JsonFormatter.tsx`'s exported
`parseInput`/`serialize`/`quoteText`/`INDENT_OPTIONS`. A caller supplies
its own encryption key/passphrase per call; nothing here ever reads the
tool's own persisted `devtool:hash:key`/`devtool:hash:hmacKey` fields, so
there's no separate secret store this bridge could leak (unlike the Vault
exclusion below).

**Per-tool kill switch (`src/hooks/useMcpToolEnabled.ts`, Settings → MCP →
Per-tool MCP access):** a second, independent, stricter gate layered UNDER
the background bridge — `useMcpToolEnabledMap()` persists a
`Record<McpToolId, boolean>` (`McpToolId` = `'api-client' | 'mock-server' |
'redis-client' | 'kafka-explorer' | 'rabbit-client' | 'container-manager' |
'base64' | 'jwt' | 'json'`, the same ids `TOOL_DEFS`/`FeatureContext` use),
absent-key-means-enabled so it changes nothing for anyone who hasn't
touched it. A tool switched off here is `enabled=false` everywhere it's
checked — both mount points for a connection-based tool (its own component
AND `McpBackgroundBridge.tsx`), or the single check inside
`McpUtilityBridge.tsx` for the three stateless ones — so it never answers
any of its MCP calls at all, on screen or in the background; for the
stateless tools that means "at all", full stop. This is the difference
from the background bridge, which only ever widens *when* a connection-
based tool answers, never *whether* it can at all. `Settings.tsx` and
`McpSetupDialog.tsx` both render one row per `MCP_TOOL_IDS` entry (label
looked up from `TOOL_DEFS`, capability blurb from `MCP_TOOL_CAPABILITIES`)
bound to the same persisted map, so flipping it from either place stays in
sync immediately, and both lists pick up a new tool automatically the
moment it's added to `MCP_TOOL_IDS` — no separate UI change needed per tool.

**Managing the bridge from MCP itself (`src/components/McpManageBridge.tsx`):**
an eighth `mcp:call` listener, mounted once at the app root next to
`McpBackgroundBridge`, that is **never** gated by the background-bridge
toggle OR the per-tool toggles — it exists specifically so an MCP caller
can flip either (and check their state) without the user opening Settings.
It answers three tool names — `devtool_mcp_status` (background-bridge
state + `toolsEnabled` map + mock server status), `devtool_mcp_set_background`
(writes `useMcpBackgroundBridge`'s persisted setting), and
`devtool_mcp_set_tool_enabled` (writes one entry in
`useMcpToolEnabledMap`'s persisted map, validating `tool` against
`MCP_TOOL_IDS`) — and, like the other seven bridges, ignores every other
tool name so all eight can share the one `mcp:call` event safely. Still
bound by the same hard constraint as everything else here: it only answers
while the DevTool app process is open, since that's what actually runs the
webview `mcp:call` listener — there's no way to reach a fully closed app.

**One sidecar, `src-tauri/src/bin/devtool-mcp-server.rs`:** built on `rmcp`
(the official Rust MCP SDK — protocol framing, capability negotiation, and
tool routing all come from the crate) over its stdio transport, auto-
discovered by Cargo from `src/bin/`. Tools are registered programmatically —
`build_router()` turns each `tool_definitions()` entry (name/description/raw
JSON Schema, same data driving the old hand-rolled version) into a
`ToolRoute::new_dyn(...)` that forwards to the one generic `call_tool`
dispatcher, rather than a macro-annotated method per tool. Talking to
`mcp_bridge.rs` itself is still a small hand-rolled async HTTP/1.1 client
over `tokio::net::TcpStream` (tokio's already a dependency of both `rmcp`
and the main app) — one POST shape doesn't need a full HTTP client crate.
Two ways this binary gets run:
- **Bundled into the installed app** as a Tauri sidecar
  (`tauri.conf.json`'s `bundle.externalBin`), built by
  `scripts/prepare-mcp-sidecar.mjs` via `beforeBuildCommand` (so both
  `npm run tauri:build` and CI's `tauri-action` pick it up) — a user who
  installed DevTool from a binary never needs Rust or Node.js.
  `mcp_bridge.rs`'s `mcp_sidecar_path` command resolves its absolute path at
  runtime (next to the running app's own executable — where Tauri places
  `externalBin` sidecars on every platform); `src/components/
  McpSetupDialog.tsx` shows a ready-to-paste `claude mcp add` command built
  from it, plus a live `Switch` bound to `useMcpBackgroundBridge()` — the
  same persisted setting Settings → MCP's toggle reads/writes, so flipping
  it from either place takes effect immediately and isn't gated on whether
  API Client or Mock Server has ever been opened (it's an app-level
  setting, not local to either tool). Deliberately kept as ONE shared
  component (not duplicated per tool) since the two tools register through
  the exact same sidecar process. Two entry points open it: API Client's
  Sidebar **More ⋮ → MCP for Claude Code…** (`apiclient/Sidebar.tsx`) and
  Mock Server's toolbar **MCP** button (`mockserver/MockServer.tsx`).
  Copy-only, never auto-run.
- **Run via `cargo run --bin devtool-mcp-server`** when developing this repo
  from source — the checked-in root `.mcp.json` does exactly this, so
  opening Claude Code anywhere in the repo picks it up with zero manual
  setup (needs the same Rust toolchain building the app already requires;
  the first call compiles it, every call after is instant via Cargo's own
  incremental cache).

**Patch semantics for nested object fields:** `store.updateRequest`/
`setNodeScript`/`setNodeAuth` all do a shallow top-level merge (`{...item,
...patch}`), so a caller's `patch.script = { req: "..." }` would otherwise
silently wipe `script.res` (same risk for `auth`, `body`, `settings`, and
`auth`'s own nested `apiKey`/`oauth2`). `apiclient/mcpBridge.ts`'s
`mergeScript`/`mergeAuth`/`mergeBody`/`mergeSettings` merge one level
deeper before calling the store, so `update_request`'s `patch.script`/
`.auth`/`.body`/`.settings` and `set_node_script`/`set_node_auth`'s
`script`/`auth` args accept either a full object (same result as a plain
replace) or just the part being changed. Array-valued fields (params,
headers, variables, etc.) still fully replace on write, matching every
other array field across this MCP surface (`set_collection_variables`,
`set_node_headers`, `set_environment_variable`'s single-row exception
aside) — only object-valued fields get this deeper merge.

**Adding a tool:** add a handler function to `buildHandlers()` in the
matching frontend's `mcpBridge.ts` (reuse existing state-mutating actions —
`ApiStore.*` for API Client, `useMockServer()`'s returned functions for Mock
Server — don't reimplement mutation logic; if the action doesn't exist yet
there either, add it there first so the UI and the MCP bridge share one
implementation, as `useMockServer.ts`'s `addStub`/`duplicateStub`/
`deleteStub`/`moveStub` do), then add a matching entry to `tool_definitions()`
(a raw JSON Schema `Value`) in `devtool-mcp-server.rs`. Write descriptions for
an LLM caller, not a human reading the UI. A tool that answers from **static
content rather than live app state** (like `get_scripting_reference`) skips
the bridge entirely — special-case its name in `build_router()`'s loop to
return the answer directly, so it works even while the app is closed (see
that tool for the pattern).

**Keeping MCP callers token-efficient:** this surface is read by an LLM, not
rendered in a UI, so payload size is a real cost, not just bandwidth — both
per-call (a large response) and per-session (every tool's name/description/
schema is sent on every `list_tools`, in every session this MCP server is
registered in, whether or not that session ever calls one). For per-call
cost: don't return a full nested object graph when a summary will do
(`get_collection` returns collection-level fields plus a *summarized* item
tree, not every nested request's full body/script/tests — see
`summarizeItems`); cap anything that can be arbitrarily large before it
leaves `mcpBridge.ts` — not just a response body (`run_request`'s
`summarizeResponseForMcp`, dropping `bodyBase64` for a `bodyBase64Omitted`
flag) but also anything a script can produce unboundedly, like console output
(`summarizeLogsForMcp` caps entry count and each entry's length — a stray
`console.log` in a loop is just as capable of flooding the response as a
large body). For per-session cost: prefer a dedicated on-demand tool over
inflating every tool's description/schema for information only occasionally
needed (`get_scripting_reference` instead of folding the `dt`/`req`/`res`/
`pm` API into `update_request`'s description), and keep descriptions terse —
state the contract, not a tutorial; the full detail belongs in
`get_scripting_reference`'s content (paid for only when actually called), not
in every tool's always-sent description.

**Deliberately excluded:** the Vault (`store.vault`) — the UI itself keeps
Vault values out of generated code (unless the user opts in per snippet), cURL export, and history, so exposing it
to an MCP client would defeat that boundary.

---

## Shared Components for Complex Tools

### `ViewHeader` — `src/components/ui/view-header.tsx`
Reusable detail/list header: icon chip + title + muted subtitle + action buttons + optional back chevron. Used by `QueueView`, `ExchangeView`, `GroupView`, `TopicListView`, etc.

```tsx
import { ViewHeader } from '@/components/ui/view-header';

<ViewHeader
  icon={<Layers className="h-4 w-4" />}
  title={queueName}
  subtitle={`${readyCount} ready`}
  actions={<Button size="sm">Publish</Button>}
  onBack={handleBack}
/>
```

### `CodeEditor` — `src/components/tools/apiclient/CodeEditor.tsx`
Editable CodeMirror 6 editor. Props: `value`, `onChange`, `language` (`'json'|'text'|…`), `placeholder`. Used for request payloads (RPC, Produce). Implements the flex layout pattern described in Cross-Platform Rules.

### `ResponseViewer` — `src/components/tools/apiclient/ResponseViewer.tsx`
Read-only CodeMirror 6 viewer with JSON/text syntax highlight. Props: `value`, `language`. Used for RPC reply and Kafka/RabbitMQ consume message body.

### Settings backup — `src/lib/configTransfer.ts`
Export/import of the settings store as a `devtool-config` v1 JSON file: `tools` = `devtool:<id>:*` namespaces (raw strings), `app` = `devtool-*` keys minus `APP_EXCLUDED`. The vault (`platform/secrets.ts`) and on-disk files are never included. `importConfig` (replace|merge) and `resetToolData` store one undo snapshot under `devtool-config-undo`; `reloadWith` flushes, calls `freezeWrites()` (persistentStore drops later writes so a tool's debounced save can't clobber the import) and reloads; `ConfigNotice` shows the one-time notice + Undo. UI: `ConfigBackup.tsx` (Settings → Backup & restore), `ToolDataMenu.tsx` (⋯ in the tool header), file dialogs in `lib/configFile.ts` (shell code: dialog/fs plugins directly, not a plugin SDK). A new per-machine `devtool-*` key that must not travel between machines goes in `APP_EXCLUDED`.

### CodeMirror theming — `src/components/ui/code-theme.ts`
All four CodeMirror editors (`CodeEditor`, `ResponseViewer`, `VarInput`, `SqlFormatter`) share one theme and one syntax palette. **Never write a new `EditorView.theme()` or `HighlightStyle.define()` for a new editor** — use `useCodeTheme`:

```tsx
const viewRef = useRef<EditorView | null>(null);
const theme = useCodeTheme(viewRef, { fontSize: '12px', gutter: 'flush', activeLine: false });
// EditorState.create({ extensions: [basicSetup, theme.extension, …] })
```

Why the hook rather than a plain constant: CodeMirror chooses between its `&light` and `&dark` base rules from the flag passed to `EditorView.theme(spec, { dark })` — it cannot see the app's `.dark` class. A theme built without the flag pins the editor to CodeMirror's light base rules forever, so unstated surfaces (autocomplete tooltips, text-selection fill) stay light in dark mode. `useCodeTheme` supplies the flag and reconfigures a `Compartment` when the theme flips. Syntax colors live in `codeHighlight`, sourced from the `--sql-*` / `--js-*` tokens — add a tag there, and don't add fallback colors (the tokens are always defined).

**Find widget**: `codeTheme()` returns `[findWidget, theme]` — `code-find.ts` replaces CodeMirror's search panel for every editor (floating card, match count, Replace row, `--find-*` match tokens, ⌘⌥F / Ctrl+H `openReplace`). Never add a second `search({...})` config (merge conflict on `createPanel` throws); tests look for `.cm-find`, not `.cm-search`.

### CodeMirror `basicSetup` already includes more than it looks like

`codemirror`'s `basicSetup` (used by every editor in this app, editable or bespoke) silently bundles keybindings that are easy to assume are missing and re-add — check before binding a key basicSetup already owns:

| Shortcut | Command | From |
|---|---|---|
| `Mod-/` | toggle line comment | `defaultKeymap` |
| `Mod-d` | select next occurrence (multi-cursor) | `searchKeymap` |
| `Alt-↑` / `Alt-↓` | move line up/down | `defaultKeymap` |
| `Shift-Alt-↑` / `Shift-Alt-↓` | duplicate line up/down | `defaultKeymap` |
| `Mod-Alt-↑` / `Mod-Alt-↓` | add cursor above/below | `defaultKeymap` |
| `Shift-Mod-k` | delete line | `defaultKeymap` |
| `Shift-Mod-\` | jump to matching bracket | `defaultKeymap` |
| `Mod-f` | open CodeMirror's own search panel | `searchKeymap` |
| — | bracket matching highlight, bracket auto-close, fold gutter | `bracketMatching()`, `closeBrackets()`, `foldGutter()` |

Because `Alt-↑`/`Alt-↓` are taken, the Diff tool's chunk-navigation (`DiffMergeView.tsx`) uses `F7` / `Shift-F7` instead (matching VS Code's diff editor) — don't reuse `Alt-↑`/`Alt-↓` for a new per-editor command; it'll lose to `moveLineUp`/`moveLineDown` (bound earlier in the same extensions array).

`useDesktopChrome`'s global blocks on `⌘F`/`⌘[`/`⌘]` don't actually break the CodeMirror bindings above that share those keys — CodeMirror's listener is on the focused editor DOM (target phase), which always runs before `useDesktopChrome`'s `window`-level bubble-phase listener, so the editor's own handling already completed by the time the global one fires.

### Completion & lint beyond the language grammar

- `JsonEditor`/`SqlEditor` — `jsonParseLinter()` / a generic syntax-error linter (`src/components/ui/syntax-lint.ts`, flags whatever the lezer parser already marks as an error node — cheap, approximate, no real linter package needed).
- `JavaScriptEditor` — **no** linter by default, because it also renders Mock Server's Rhai scripts (JS-like highlighting only; a JS-grammar linter would flag valid Rhai as broken). Pass `extraExtensions` to opt in per call site.
- ApiClient's pre-request/post-response/test script editors pass `extraExtensions={scriptApiExtensions}` (`src/components/tools/apiclient/scriptCompletion.ts`) — dt/pm/req/res/assert/console autocomplete plus the syntax-error linter, since those scripts really do run as JavaScript. Built on `scopeCompletionSource` from `@codemirror/lang-javascript` against a hand-maintained plain-object shape of the real runtime API (kept in sync with `runtime.ts` by hand); the fluent `expect(x).to.be.true` chain is out of reach since it resolves through a function call, which the path walker doesn't follow.
- `{{variable}}` completion/highlight/hover (`src/components/ui/var-support.ts`) is a separate, older mechanism (URL bar, key/value tables, request body) — unrelated to the two above.

---

## Dependencies Quick Reference

### Design System import (preferred)
```tsx
import { Button, Card, Textarea, Select, CopyButton, ToolSection, ToolToolbar, ToolPanes, ToolPane, PaneHeader, cn } from '@/design-system';
```

### Interaction foundation — reuse before hand-rolling

Before writing a new icon-only button, popover menu, or resizable split, check whether it already exists:

```tsx
import { IconButton, DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, SplitPane, StatusDot, ContextMenu, useContextMenu, ConfirmDialog, SearchInput, Tabs } from '@/design-system';
```

- `IconButton` — icon-only action button, always with a `title`.
- `DropdownMenu` (+ `Trigger`/`Content`/`Item`/`Label`/`Separator`) — any "▾ opens a small action list" pattern. Dependency-free (built on `useDismissable`), not Radix.
- `SplitPane` — any resizable two-pane layout (drag divider, persisted or self-managed percent).
- `StatusDot` — connection/live/recording indicator dot (`tone`: `live`/`starting`/`paused`/`idle`/`error`/`recording`).
- `ContextMenu` + `useContextMenu` — right-click menu for tree/list rows; same entry shape as `DropdownMenu`.
- `ConfirmDialog` — confirmation for any destructive/irreversible action. Every delete/purge/disconnect-losing-state action must go through this.
- `ModalShell` — centred modal chrome (backdrop, `role="dialog"` + `aria-modal`, named header, labelled close button, Escape, Tab trap, focus restore) for a modal the parent renders conditionally with no trigger element. With a trigger, use Radix `Dialog` instead. Never hand-roll `createPortal` + a fixed `<div>` again — every copy that did was missing a different piece of the dialog contract.
- `SearchInput` — icon-in-input search box; wraps `Input`, don't reposition a `Search` icon by hand.
- `Tabs` — horizontal tab strip that auto-collapses overflow into a `»` menu; use for any multi-tab view instead of a plain non-responsive tab row.

### Display foundation — reuse before hand-rolling

The same rule for the things a tool *shows*. Never hand-write the class string for one of these:

```tsx
import { Callout, Badge, DataTable, Thead, Tbody, Tr, Th, Td, Stat, StatGrid, Spinner, LoadingRow, SectionLabel, CollapsibleSection, Field } from '@/design-system';
```

| Need | Use | Not |
|---|---|---|
| A view has an error / warning / success / info to show | `<Callout tone="error">{error}</Callout>` | `border-destructive/40 bg-destructive/10 …`, or a bare `<p className="text-sm text-destructive">` |
| Small inline label: state, count, mode, type | `<Badge tone="success" uppercase>running</Badge>` · `<Badge pill>{n}</Badge>` | a fresh `rounded px-1.5 py-0.5 text-[10px]` span |
| A list of rows from a server | `DataTable` + `Thead`/`Tbody`/`Tr`/`Th`/`Td` | a raw `<table>` with hand-typed cell padding |
| A labelled number | `<Stat label="Ready" value={n} />` inside `<StatGrid>` | a private `Stat`/`StatCard` in the tool |
| Busy indicator / "Loading…" placeholder | `<Spinner size="sm" />` · `<LoadingRow label="Loading topics…" />` | `<Loader2 className="h-4 w-4 animate-spin" />` |
| Uppercase caption over a group | `<SectionLabel>Advanced</SectionLabel>` | another `text-[10px] font-semibold uppercase tracking-…` span |
| A header that toggles a body open | `<CollapsibleSection title="Advanced" …>` | a `<button>` + chevron + `{open && …}` |
| One labelled form control | `<Field label="Timeout" hint="…" htmlFor="t">` | `<Label className="text-xs">` + `<Input className="mt-1">` |

Key details worth knowing before you use them:

- **`Callout`** tones are `error` / `warning` / `success` / `info`; `size="sm"` (11px) for inside a panel, default `md` (14px). `title` adds a bold first line, `icon={false}` drops the glyph, `actions` docks a button. Distinct from `StatusMessage`, which is the transient, dismissable result banner.
- **`Badge`** has two closed axes: `tone` (`neutral`/`success`/`warning`/`danger`/`info`/`accent`) and `variant` (`soft`/`solid`/`outline`), plus `size` (`xs`/`sm`), `pill`, `mono`, `uppercase`. Set `uppercase` for state chips, leave it off for counts.
- **`DataTable`** — `Th align="right"`, `Td numeric` (right + `tabular-nums`), `Td mono`, `Tr interactive`, `Tbody zebra`, `Thead sticky`, and `DataTable density="compact"` for a table inside a dialog or panel (density travels by context — set it once on `DataTable`).
- **`Stat`** — `variant` `card` (default) / `compact` / `inline`; `tone` colors the value; `mono` for identifier values (IP, hostname); `sub` for a secondary line; `action` for a docked `CopyButton`.
- **`CollapsibleSection`** fixes the house behaviour: one chevron that **rotates** (right when closed, down when open), never an icon swap. `variant="bordered"`, `eyebrow`, `hint`, `actions`.

Full usage examples are in [design/DESIGN-SYSTEM.md](../design/DESIGN-SYSTEM.md#interaction-foundation--reuse-before-hand-rolling) and [Display foundation](../design/DESIGN-SYSTEM.md#display-foundation--one-answer-per-pattern). Both sets exist because API Client, Kafka Explorer, RabbitMQ, Mock Server and the single-file tools had each hand-rolled their own version — new tool code should consume the shared one instead of adding another copy.

### Most Used UI Components (direct path)
```tsx
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';
import { CopyButton } from '@/components/ui/copy-button';
import { ToolToolbar, ToolPanes, ToolPane, PaneHeader } from '@/components/ui/tool-layout';
import { ToolSection, ToolLabel, ToolHint } from '@/components/ui/tool-section';
import { ViewHeader } from '@/components/ui/view-header';
```

### Most Used Utilities

Plugin code — everything platform-ish comes from one door:
```tsx
import {
  usePluginSdkFor,   // SDK of this plugin (getPluginSdk outside React)
  usePluginState,    // persisted state, namespaced + permission-checked
  useSecretState,    // same, but in the encrypted vault
  usePluginConfig,   // app tunables, read-only
  useLiveConnection, // the sidebar's live dot
} from '@/platform';
```

Shared libraries and UX hooks (no trust boundary, import directly):
```tsx
import { cn } from '@/lib/utils';
import { quickPasteHint, useQuickPaste } from '@/hooks/useQuickPaste';
import { useInputHistory } from '@/hooks/useInputHistory';
import { useTauriFileDrop } from '@/hooks/useTauriFileDrop';
import { ToolHeaderActions } from '@/components/ToolHeaderActions';
import { liveConnections, useLiveConnections } from '@/lib/liveConnections';
```

### Key npm Packages
- `@tauri-apps/plugin-clipboard-manager` — clipboard read/write
- `@tauri-apps/plugin-dialog` — file open/save dialogs
- `@tauri-apps/plugin-fs` — file system access
- `@tauri-apps/plugin-process` — `relaunch()`
- `@tauri-apps/plugin-updater` — `check()` → `update.downloadAndInstall()`
- `@tauri-apps/plugin-http` — Rust-side `fetch` for Network Tools (bypasses WebView CORS/Origin)
- `@tauri-apps/plugin-opener` — open URLs in the default browser
- `crypto-js` — hashing & AES encryption
- `hash-wasm` — WASM-accelerated checksums
- `smol-toml` — TOML parse/serialize (Data Converter)
- `fast-xml-parser` — XML parse/serialize (Data Converter)
- `js-yaml` — YAML parse/serialize
- `rskafka` (Rust, v0.6) — Kafka client (via `rustls 0.23`)
- `lapin` (Rust, v4.x) — AMQP 0-9-1 client; TLS via `rustls-platform-verifier` (OS trust store) + optional CA PEM / PKCS#12 mTLS
- `redis` (Rust, v1.x / redis-rs) — Redis client, `tokio-comp` (async) + `tls-rustls`/`tokio-rustls-comp` (OS trust store); every command opens its own multiplexed connection (no pool)
- `local-ip-address` + `hostname` (Rust) — back `local_network_info` for Network tool Local Network view
- `netstat2` + `sysinfo` (Rust) — back `list_listening_ports` for Network tool Ports view
- `@codemirror/merge` — side-by-side diff/merge view (Diff tool's `DiffMergeView`)
- `@codemirror/lint` + `@codemirror/autocomplete` — imported directly for `syntax-lint.ts`'s generic error linter and ApiClient's `scriptCompletion.ts`, in addition to what `codemirror`'s `basicSetup` already wires up
- `qrcode` — QR generation
- `jsqr` — QR image decoding
- `react-markdown` — markdown rendering
- `@codemirror/lang-markdown` — markdown syntax highlighting (Markdown tool's source pane)
- `@faker-js/faker` — fake data generation
- `date-fns` — date formatting
- `lodash` — utility functions
- `jwt-decode` — JWT parsing
- `uuid` — UUID v4/v7 generation

> **Network Tools** (`src/components/tools/NetworkTools.tsx`, `src/lib/network.ts`): DNS-over-HTTPS lookups, propagation, DNSSEC, public-IP/geo, local network info, and a **Ports** view (listening sockets + owning process, with Processes/Sockets layouts, column sort, scope local/LAN/all, and persisted favourite ports). Uses an **in-memory session store** (not persisted state) so results survive tab switches but clear on app restart — the one exception is favourite ports, which are persisted. Outbound requests go through `sdk.http.fetch`, restricted to the 7 hosts declared in its manifest.

---

## Knowledge Log — mandatory

Any session that debugs a non-obvious bug, uncovers a gotcha, or makes a
design/architecture decision worth remembering **must** write it down before
finishing the task — don't rely on conversation history or session memory;
the next agent (possibly a future you, with none of this context) starts
cold and will otherwise re-discover the same thing the hard way, or worse,
re-break it.

- **`docs/knowledge/experience-log.md`** — append-only log of debugging/
  troubleshooting experience: a bug found, its root cause, the fix, and —
  the actual point of the log — a **general lesson** stated broadly enough to
  prevent the same *class* of mistake next time, not just this one instance.
  One `## [YYYY-MM-DD] <area> — <short problem>` entry per item; match the
  structure of the existing entries in that file exactly (root cause /
  attempt count / outcome / fix / general lesson).
- **`docs/decisions/<topic>.md`** — one file per non-trivial design decision
  (a new subsystem, a chosen approach among real alternatives, a flow with
  several interacting parts): the approach chosen, why, and known risk /
  follow-up work. See `onboarding-flow.md` for the template and depth
  expected — a flow diagram where one clarifies the design is welcome.

These are two different documents for two different kinds of memory — don't
conflate them. Append new knowledge-log entries to the existing file; start a
fresh file per topic under `docs/decisions/`. Write for the next reader, not
for wrapping up the current conversation — a decision or fix that isn't
written here effectively didn't happen, as far as future work on this repo
is concerned.

## Docs

| File | Contents |
|------|----------|
| [CONTRIBUTING.md](../human/CONTRIBUTING.md) | How to add a new tool (step-by-step) |
| [SETUP.md](../human/SETUP.md) | Prerequisites, running, building, troubleshooting |
| [TOOLS.md](../human/TOOLS.md) | Per-tool transparency: system access, permissions, storage, risk |
| [kafka-explorer.md](../human/kafka-explorer.md) | Kafka Explorer — full operation-level Kafka API reference |
| [design/DESIGN-SYSTEM.md](../design/DESIGN-SYSTEM.md) | Design system — tokens, utilities, components, accessibility |
| [knowledge/experience-log.md](../knowledge/experience-log.md) | Debugging/troubleshooting experience log — append new entries here (see Knowledge Log above) |
| [decisions/](../decisions/) | One file per non-trivial design/architecture decision — see Knowledge Log above |

---

## File Modification Guide

| Path | Safety |
|---|---|
| `src/components/tools/*.tsx` | ✅ Safe — add/edit tools freely |
| `src/lib/toolGuides.tsx` | ✅ Safe — add/edit per-tool help text |
| `src/hooks/*.ts` | ⚠️ Careful — many tools depend on these |
| `src/lib/toolDefs.ts` | ⚠️ Careful — all tools depend on this |
| `src/lib/liveConnections.ts` | ⚠️ Careful — sidebar live dot reads this |
| `src/config/appConfig.ts` | ⚠️ Careful — Settings editor is driven by this |
| `src/App.tsx` | ⚠️ Careful — core routing and layout |
| `src/contexts/*.tsx` | ⚠️ Careful — shared state |
| `src/components/Settings.tsx` | ⚠️ Careful — Settings UI |
| `src/design-system/` | ⚠️ Careful — shared tokens; changes affect whole app |
| `src/components/ui/*.tsx` | ❌ Rarely — regenerate via shadcn CLI instead |
| `vite.config.ts` | ❌ Rarely — build pipeline |
| `src-tauri/*` | ❌ Rarely — only for new Rust features or capabilities |

---

## Common Issues

**Tool not in sidebar**: check `id` in `TOOL_DEFS` matches key in `TOOL_ROUTES` and `DEFAULT_FEATURES`, and that the id appears in `DEFAULT_TOOL_ORDER`. Clear stale localStorage: `localStorage.clear()`.

**TypeScript errors**: run `npm run build` to surface all errors at once.

**Tailwind classes not applying**: restart dev server; ensure file is covered by `tailwind.config.js` content glob.

**Tauri capability denied**: add the permission string to `src-tauri/capabilities/default.json` — the build error message prints the valid strings.

**Worker build fails**: workers must be imported as `new Worker(new URL('./file.ts', import.meta.url), { type: 'module' })`. Do not use esbuild minify option — Vite 8 uses OXC (`minify: true` boolean).

**AppConfig value not updating in Settings**: verify that `CONFIG_FIELDS` in `src/config/appConfig.ts` has a matching entry with the right `section`/`key`/`min`/`max` — the Settings editor is code-generated from that array.

**Undo/redo/copy/paste not working (macOS)**: the native Edit menu is registered in `src-tauri/src/main.rs` via `tauri::menu::PredefinedMenuItem`. If these shortcuts stop working after a `main.rs` change, verify the `.setup()` block is still present and `app.set_menu(menu)?` is called.

**Kafka/RabbitMQ live dot missing**: check that the tool's `useEffect(() => { liveConnections.set(featureId, isConnected); }, [isConnected])` is present and that `liveConnections.ts` has a matching `seed()` call for that tool's localStorage key.

---

*Last updated: 2026-09-07*
