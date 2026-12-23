// Text Editor — a VS Code-style workspace: Explorer on the left (open
// folders, file tree, create/rename/move/delete), tabbed CodeMirror editor
// on the right, status bar below. State lives in the session store
// (store.ts) so unsaved edits survive switching tools; this component wires
// it to the screen, the keyboard and the confirmation dialogs.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { usePluginSdkFor, usePluginState } from '@/platform';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { SplitPane } from '@/components/ui/split-pane';
import { useCurrentLocale, useMessages } from '@/contexts/LocaleContext';
import MESSAGES from './WorkspaceEditor.messages';
import { DEFAULT_APPEARANCE } from './appearance';
import { Explorer, type PendingEdit } from './Explorer';
import { EditorTabs } from './EditorTabs';
import { EditorPane } from './EditorPane';
import { StatusBar } from './StatusBar';
import { QuickOpen } from './QuickOpen';
import { LanguagePicker } from './LanguagePicker';
import { Timeline, absoluteTime } from './Timeline';
import { SnapshotDiff } from './SnapshotDiff';
import type { HistoryEntry } from './fs';
import { getEditorStore, getSearchSession } from './session';
import { SearchPanel } from './SearchPanel';
import { Files, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { IS_MAC } from '@/components/ui/keycap';
import type { Notice } from './store';
import { toFsError } from './fs';
import { basename, isUnder, relativeTo } from './paths';
import { useToolActiveRef } from '@/contexts/ToolActivityContext';

type Choice = 'primary' | 'secondary' | 'cancel';

/** The localised sentence for a store notice (its `code` picks it; `text`
 *  carries the name/detail it mentions, or the backend's own message). */
function noticeMessage(notice: Notice, m: ReturnType<typeof useMessages<typeof MESSAGES>>): string {
  switch (notice.code) {
    case 'closedUntitled': return m('closedUntitledNotice', { name: notice.text });
    case 'noFormatter': return m('noFormatter', { lang: notice.text || m('plainTextLower') });
    case 'formatFailed': return m('formatFailed', { msg: notice.text });
    case 'largeNoFormat': return m('largeNoFormat');
    case 'saveBeforeViewer': return m('saveBeforeViewer', { name: notice.text });
    case 'tooLargeToEdit': return m('tooLargeToEdit', { name: notice.text });
    default: {
      const key = `err.${notice.code}` as keyof typeof MESSAGES;
      return notice.code && MESSAGES[key] ? m(key) : notice.text;
    }
  }
}

interface ChoicePrompt {
  title: string;
  description: string;
  primary: string;
  secondary: string;
  destructiveSecondary?: boolean;
  resolve: (choice: Choice) => void;
}

export function WorkspaceEditor() {
  const m = useMessages(MESSAGES);
  const sdk = usePluginSdkFor('text-editor');
  const store = getEditorStore(sdk);
  const search = getSearchSession(sdk);
  const [view, showView] = usePluginState<'explorer' | 'search'>(sdk, 'sidebarView', 'explorer');
  const [sidebarHidden, setSidebarHidden] = usePluginState(sdk, 'sidebarHidden', false);
  /** Asking for a view brings the sidebar back. */
  const setView = useCallback((v: 'explorer' | 'search') => {
    showView(v);
    setSidebarHidden(false);
  }, [showView, setSidebarHidden]);
  const toggleSidebar = useCallback(() => setSidebarHidden((h) => !h), [setSidebarHidden]);
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [sidebarPct, setSidebarPct] = usePluginState(sdk, 'sidebarPct', 22);
  const [pending, setPending] = useState<PendingEdit | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [languagePicker, setLanguagePicker] = useState(false);
  const [viewing, setViewing] = useState<HistoryEntry | null>(null);
  const [snapshotToDelete, setSnapshotToDelete] = useState<{ path: string; entry: HistoryEntry } | null>(null);
  const locale = useCurrentLocale();
  const [deletePath, setDeletePath] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<ChoicePrompt | null>(null);

  const activeTab = store.tab(snap.activeId);

  useEffect(() => { void store.hydrate(); }, [store]);

  // No file watcher: when the window regains focus, re-list open folders and
  // compare open files with disk (a clean tab reloads, a dirty one is flagged).
  useEffect(() => {
    let last = 0;
    const check = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 1500) return;
      last = Date.now();
      void store.checkAll();
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [store]);

  // Info notices (e.g. "Path copied") fade on their own; errors stay. One
  // that offers Restore stays long enough to reach the button.
  useEffect(() => {
    if (snap.notice?.tone !== 'info') return;
    const t = setTimeout(() => store.dismissNotice(), snap.notice.restoreKey ? 8000 : 2000);
    return () => clearTimeout(t);
  }, [snap.notice, store]);

  const ask = useCallback((p: Omit<ChoicePrompt, 'resolve'>) =>
    new Promise<Choice>((resolve) => setPrompt({ ...p, resolve })), []);

  const answer = (choice: Choice) => {
    prompt?.resolve(choice);
    setPrompt(null);
  };

  /** Save with the on-disk conflict check; asks Overwrite / Reload on a clash. */
  const save = useCallback(async (id: string): Promise<boolean> => {
    const result = await store.save(id);
    if (result !== 'conflict') return result === 'saved' || result === 'skipped';
    // (Untitled tabs go through Save As inside store.save; 'cancelled' → false.)
    const tab = store.tab(id);
    const choice = await ask({
      title: m('conflictTitle'),
      description: m('conflictDesc', { name: tab?.name ?? '' }),
      primary: m('overwrite'),
      secondary: m('discardReload'),
      destructiveSecondary: true,
    });
    if (choice === 'primary') return (await store.save(id, true)) === 'saved';
    if (choice === 'secondary') await store.reload(id);
    return false;
  }, [store, ask, m]);

  /** Closes tabs, asking first about unsaved files. Untitled tabs never ask:
   *  their text moves to Recently Closed. Resolves false on Cancel. */
  const requestClose = useCallback(async (ids: string[]): Promise<boolean> => {
    const dirty = ids.map((id) => store.tab(id)).filter((t) => t?.dirty && t.kind === 'file');
    if (dirty.length > 0) {
      const choice = await ask({
        title: dirty.length === 1
          ? m('saveChangesTitle', { name: dirty[0]!.name })
          : m('saveChangesManyTitle', { n: dirty.length }),
        description: m('saveChangesDesc'),
        primary: dirty.length === 1 ? m('save') : m('saveAll'),
        secondary: m('dontSave'),
        destructiveSecondary: true,
      });
      if (choice === 'cancel') return false;
      if (choice === 'primary') {
        for (const t of dirty) if (!(await save(t!.id))) return false;
      }
    }
    store.closeTabs(ids);
    return true;
  }, [store, ask, save, m]);

  const requestCloseFolder = useCallback(async (path: string) => {
    const ids = store.getSnapshot().tabs.filter((t) => isUnder(t.path, path)).map((t) => t.id);
    if (await requestClose(ids)) store.closeFolder(path);
  }, [store, requestClose]);

  const copyPath = useCallback(async (path: string, relative: boolean) => {
    const root = store.rootOf(path);
    const text = relative && root ? relativeTo(path, root) || basename(path) : path;
    try {
      await sdk.clipboard.writeText(text);
      store.notify(m('pathCopied'), 'info');
    } catch (e) {
      store.notify(e instanceof Error ? e.message : String(e));
    }
  }, [sdk, store, m]);

  // ── keyboard ───────────────────────────────────────────────────────────
  const newUntitled = useCallback(() => {
    store.newUntitled();
    store.focusEditor();
  }, [store]);

  const saveAs = useCallback(async (id: string) => { await store.saveAs(id); }, [store]);

  const format = useCallback(async (id: string | null) => {
    if (!id) return;
    await store.format(id);
    store.focusEditor();
  }, [store]);

  /** ⌘⇧F: the Search view, seeded with the editor's one-line selection. */
  const openSearch = useCallback(() => {
    setView('search');
    const sel = store.selectedText();
    search.focus(sel && !sel.includes('\n') && sel.length <= 200 ? sel : undefined);
  }, [store, search, setView]);

  const handlers = useRef({ save, saveAs, requestClose, setQuickOpen, newUntitled, format, openSearch, setView, toggleSidebar });
  handlers.current = { save, saveAs, requestClose, setQuickOpen, newUntitled, format, openSearch, setView, toggleSidebar };

  const activeRef = useToolActiveRef();
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // A background tab / unfocused split pane doesn't own the keyboard,
      // and a modal owns it while open.
      if (!activeRef.current || document.querySelector('[role="dialog"]')) return;
      const mod = e.metaKey || e.ctrlKey;
      const h = handlers.current;
      const snapNow = store.getSnapshot();
      const active = snapNow.activeId;
      // e.code, not e.key: ⌥S types "ß" on a Mac keyboard.
      if (mod && e.altKey && e.code === 'KeyS') {
        e.preventDefault();
        void (async () => { for (const t of store.getSnapshot().tabs) if (t.dirty) await h.save(t.id); })();
      } else if (mod && !e.altKey && e.shiftKey && e.code === 'KeyS') {
        e.preventDefault();
        if (active) void h.saveAs(active);
      } else if (mod && !e.altKey && !e.shiftKey && e.code === 'KeyS') {
        e.preventDefault();
        if (active) void h.save(active);
      } else if (mod && !e.altKey && e.shiftKey && e.code === 'KeyF') {
        e.preventDefault();
        h.openSearch();
      } else if (mod && !e.altKey && e.shiftKey && e.code === 'KeyE') {
        e.preventDefault();
        h.setView('explorer');
      } else if (mod && !e.altKey && !e.shiftKey && e.code === 'KeyB') {
        // VS Code's sidebar toggle.
        e.preventDefault();
        h.toggleSidebar();
      } else if (mod && !e.altKey && e.shiftKey && e.code === 'KeyT') {
        e.preventDefault();
        void store.reopenClosed();
      } else if (mod && !e.altKey && e.code === 'KeyW') {
        e.preventDefault();
        if (active) void h.requestClose([active]);
      } else if (mod && !e.altKey && !e.shiftKey && e.code === 'KeyP') {
        e.preventDefault();
        h.setQuickOpen(true);
      } else if (mod && !e.altKey && !e.shiftKey && e.code === 'KeyN') {
        // VS Code: ⌘N is a new untitled tab; New File in a folder lives in
        // the Explorer (button, right-click).
        e.preventDefault();
        h.newUntitled();
      } else if (e.ctrlKey && e.key === 'Tab') {
        e.preventDefault();
        store.activateRelative(e.shiftKey ? -1 : 1);
      } else if (e.altKey && e.shiftKey && !mod && e.code === 'KeyF') {
        // Format Document — VS Code's ⇧⌥F (Shift+Alt+F on Windows/Linux).
        e.preventDefault();
        void h.format(active);
      } else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyZ') {
        e.preventDefault();
        store.toggleWrap();
      } else if (mod && !e.altKey && (e.code === 'Equal' || e.code === 'Minus' || e.code === 'Digit0')) {
        // Editor font size, as in VS Code / IntelliJ: ⌘= / ⌘− / ⌘0.
        e.preventDefault();
        const size = store.getSnapshot().appearance.fontSize;
        store.setAppearance({ fontSize: e.code === 'Digit0' ? DEFAULT_APPEARANCE.fontSize : size + (e.code === 'Equal' ? 1 : -1) });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [store]);

  const noticeText = snap.notice ? noticeMessage(snap.notice, m) : null;
  const deleteIsDir = deletePath ? store.isDir(deletePath) : false;
  const deleteHasDirty = deletePath ? snap.tabs.some((t) => t.dirty && isUnder(t.path, deletePath)) : false;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {store.fs.kind === 'memory' && (
        <Callout tone="info" size="sm" className="m-2 mb-0">{m('webDemo')}</Callout>
      )}
      <SplitPane
        direction="horizontal"
        percent={sidebarPct}
        onPercentChange={setSidebarPct}
        initialPercent={22}
        minPercent={12}
        maxPercent={50}
        minPanePx={200}
        solo={sidebarHidden ? 'second' : null}
        first={(
          <div className="flex h-full min-h-0 min-w-0">
            <ActivityBar
              view={view}
              onChange={(v) => (v === 'search' ? openSearch() : setView(v))}
              labels={{ explorer: m('viewExplorer'), search: m('viewSearch') }}
            />
            {/* Both stay mounted: switching keeps the tree's inline edits and
                the search field's caret. */}
            <div className={cn('min-h-0 min-w-0 flex-1', view !== 'explorer' && 'hidden')}>
              <Explorer
                store={store}
                snap={snap}
                activePath={activeTab?.path ?? null}
                pending={pending}
                setPending={setPending}
                onRequestDelete={setDeletePath}
                onRequestCloseFolder={(p) => void requestCloseFolder(p)}
                onCopyPath={(p, rel) => void copyPath(p, rel)}
                footer={<Timeline store={store} snap={snap} tab={activeTab} onView={setViewing} />}
              />
            </div>
            <div className={cn('min-h-0 min-w-0 flex-1', view !== 'search' && 'hidden')}>
              <SearchPanel store={store} search={search} folderCount={snap.folders.length} />
            </div>
          </div>
        )}
        second={(
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <EditorTabs
              store={store}
              snap={snap}
              onRequestClose={(ids) => void requestClose(ids)}
              onCopyPath={(p, rel) => void copyPath(p, rel)}
              onSaveAs={(id) => void saveAs(id)}
              onFormat={(id) => void format(id)}
              onNewUntitled={newUntitled}
            />
            {noticeText && (
              <Callout
                tone={snap.notice!.tone === 'info' ? 'success' : 'error'}
                size="sm"
                className="m-2 mb-0"
                actions={(
                  <>
                    {snap.notice!.restoreKey && (
                      <Button size="sm" variant="outline" onClick={() => void store.reopenClosed(snap.notice!.restoreKey)}>
                        {m('restore')}
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => store.dismissNotice()}>{m('dismiss')}</Button>
                  </>
                )}
              >
                {noticeText}
              </Callout>
            )}
            <EditorPane store={store} snap={snap} />
            <StatusBar
              store={store}
              tab={activeTab}
              wrap={snap.wrap}
              formatOnSave={snap.formatOnSave}
              appearance={snap.appearance}
              onFormat={() => void format(activeTab?.id ?? null)}
              onChangeLanguage={() => setLanguagePicker(true)}
              sidebarHidden={sidebarHidden}
              onToggleSidebar={toggleSidebar}
            />
          </div>
        )}
      />

      {viewing && activeTab?.kind === 'file' && (
        <SnapshotDiff
          store={store}
          tab={activeTab}
          entry={viewing}
          onClose={() => setViewing(null)}
          onRestore={() => {
            const entry = viewing;
            setViewing(null);
            void store.restoreSnapshot(activeTab.id, entry.id).then((ok) => {
              if (ok) { store.notify(m('restoredNotice'), 'info'); store.focusEditor(); }
            });
          }}
          onDelete={() => { setSnapshotToDelete({ path: activeTab.path, entry: viewing }); setViewing(null); }}
        />
      )}
      <ConfirmDialog
        open={snapshotToDelete !== null}
        onOpenChange={(o) => { if (!o) setSnapshotToDelete(null); }}
        title={m('deleteSnapshotTitle', { time: snapshotToDelete ? absoluteTime(snapshotToDelete.entry.ts, locale) : '' })}
        description={m('deleteSnapshotDesc')}
        confirmLabel={m('delete')}
        onConfirm={async () => {
          if (snapshotToDelete) await store.deleteSnapshot(snapshotToDelete.path, snapshotToDelete.entry.id);
        }}
      />

      <LanguagePicker open={languagePicker} onOpenChange={setLanguagePicker} store={store} tab={activeTab} />

      <QuickOpen
        open={quickOpen}
        onOpenChange={setQuickOpen}
        store={store}
        folderCount={snap.folders.length}
        openPaths={snap.tabs.map((t) => t.path)}
      />

      <ConfirmDialog
        open={deletePath !== null}
        onOpenChange={(o) => { if (!o) setDeletePath(null); }}
        title={m('deleteTitle', { name: deletePath ? basename(deletePath) : '' })}
        description={[
          deleteIsDir ? m('deleteFolderDesc') : m('deleteFileDesc'),
          deleteHasDirty ? m('deleteUnsaved') : '',
        ].filter(Boolean).join(' ')}
        confirmLabel={m('delete')}
        onConfirm={async () => {
          if (!deletePath) return;
          try {
            await store.remove(deletePath);
          } catch (e) {
            // ConfirmDialog shows the message and offers Retry.
            const err = toFsError(e);
            const key = `err.${err.code}` as keyof typeof MESSAGES;
            throw new Error(MESSAGES[key] ? m(key) : err.message);
          }
        }}
      />

      <Dialog open={prompt !== null} onOpenChange={(o) => { if (!o) answer('cancel'); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{prompt?.title}</DialogTitle>
            <DialogDescription>{prompt?.description}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => answer('cancel')}>{m('cancel')}</Button>
            <Button variant={prompt?.destructiveSecondary ? 'destructive' : 'secondary'} onClick={() => answer('secondary')}>
              {prompt?.secondary}
            </Button>
            <Button onClick={() => answer('primary')} autoFocus>{prompt?.primary}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** VS Code's activity bar: switches the side bar between Explorer and Search. */
function ActivityBar({ view, onChange, labels }: {
  view: 'explorer' | 'search';
  onChange: (v: 'explorer' | 'search') => void;
  labels: Record<'explorer' | 'search', string>;
}) {
  const keys = { explorer: IS_MAC ? '⇧⌘E' : 'Ctrl+Shift+E', search: IS_MAC ? '⇧⌘F' : 'Ctrl+Shift+F' };
  return (
    <div role="tablist" aria-orientation="vertical" className="flex w-9 shrink-0 flex-col items-center gap-1 border-r border-line bg-chrome py-1.5">
      {(['explorer', 'search'] as const).map((v) => {
        const Icon = v === 'explorer' ? Files : Search;
        const on = view === v;
        return (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={on}
            title={`${labels[v]} (${keys[v]})`}
            aria-label={labels[v]}
            onClick={() => onChange(v)}
            className={cn(
              'relative inline-flex h-ctl w-ctl items-center justify-center rounded-sm transition-colors focus-visible:outline-hidden focus-visible:ring-[3px] focus-visible:ring-focus',
              on ? 'text-fg' : 'text-fg-mute/70 hover:bg-bg-2 hover:text-fg',
            )}
          >
            {on && <span className="absolute inset-y-1.5 -left-0.5 w-0.5 rounded-full bg-acc" aria-hidden />}
            <Icon className="h-[18px] w-[18px]" />
          </button>
        );
      })}
    </div>
  );
}
