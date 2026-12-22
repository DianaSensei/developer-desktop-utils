// Collections sidebar: the tree of collections → folders → requests, with a
// search filter, hover actions, and a Bruno-style right-click context menu.

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import {
  Boxes,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  CopyPlus,
  Download,
  FilePlus2,
  Folder as FolderIconClosed,
  Globe,
  FolderOpen as FolderIconOpen,
  FolderPlus,
  Code2,
  Layers,
  MoreVertical,
  Pencil,
  Play,
  Plug,
  Plus,
  SearchX,
  Trash2,
  X,
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { IconButton } from '@/components/ui/icon-button';
import { SearchInput } from '@/components/ui/search-input';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { ContextMenu, useContextMenu, type ContextMenuEntry } from '@/components/ui/context-menu';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import type { ApiStore } from './store';
import { type ApiRequest, type Auth, type Collection, type Folder, type KeyValue, type RequestScript, type TreeItem, newAuth, normalizeRequest } from './types';
import { exportPostman } from './postman';
import { type ScriptFinding, findScripts, stripScripts } from './collectionScripts';
import { ImportReviewDialog } from './ImportReviewDialog';
import type { Imported } from './importFile';
import { saveJsonFile } from '@/lib/fileio';
import { usePluginSdkFor } from '@/platform';
import { methodColor, methodShort } from './method-color';
import { NodeSettingsDialog, type NodeSettingsTarget } from './NodeSettingsDialog';
import { ImportDialog } from './ImportDialog';
import { McpSetupDialog } from '@/components/McpSetupDialog';
import { collectionMatches, itemMatches } from './treeSearch';
import { t } from './i18n';

const emptyScript = (s?: RequestScript): RequestScript => s ?? { req: '', res: '' };
const inheritAuth = (a?: Auth): Auth => a ?? newAuth();
const emptyHeaders = (h?: KeyValue[]): KeyValue[] => h ?? [];

// Flatten all requests under a list of tree items (depth-first), normalized for
// the engine.
function flattenRequests(items: TreeItem[]): ApiRequest[] {
  const out: ApiRequest[] = [];
  for (const it of items) {
    if (it.type === 'request') out.push(normalizeRequest(it));
    else out.push(...flattenRequests(it.items));
  }
  return out;
}


// Whether `id` (the active request) sits anywhere under `items` — used to put
// a small "contains the open request" dot on a folder/collection that's
// currently collapsed, so collapsing something you're actively working in
// never means losing track of where it is.
function containsRequestId(items: TreeItem[], id: string): boolean {
  return items.some((it) => it.id === id || (it.type === 'folder' && containsRequestId(it.items, id)));
}

// One shared width for every row's leading type-indicator — the request
// method badge (GET/POST/…) and the folder/collection icon alike — so every
// row's name starts at the exact same x regardless of what kind of node it
// is. Matches the width method-color.ts's `methodShort` abbreviations were
// already sized for.
const TYPE_COL = 'w-[2.25rem]';

// One entry in a context menu. `sep` draws a divider above the item. Same
// shape as the shared ContextMenu primitive's entries.
type MenuEntry = ContextMenuEntry;

// Options for a pending destructive-action confirmation (see ConfirmDialog below).
interface PendingDelete {
  title: string;
  description: string;
  onConfirm: () => void;
}

// Shared bits threaded to every tree node so prop lists stay small. Kept stable
// across renders (see useMemo below) so React.memo'd nodes only re-render when
// their own item changes. `storeRef` holds the latest store without forcing a
// new ctx identity each render; `activeRequestId` is the one reactive field
// nodes read, so it lives directly on ctx.
interface NodeCtx {
  storeRef: React.MutableRefObject<ApiStore>;
  activeRequestId: string | null;
  // Forces RequestNode's Row to re-run its scrollIntoView effect on demand
  // (see Sidebar's own revealTick prop) even when `active` itself hasn't
  // changed — that effect is keyed on `active` alone, so switching away and
  // back to the same tab wouldn't otherwise re-trigger it.
  revealTick: number;
  q: string;
  onError: (m: string | null) => void;
  onSettings: (t: NodeSettingsTarget) => void;
  openMenu: (e: React.MouseEvent, entries: MenuEntry[]) => void;
  confirmDelete: (opts: PendingDelete) => void;
  editingId: string | null;
  setEditingId: (id: string | null) => void;
  onRun: (title: string, requests: ApiRequest[], collectionId: string) => void;
  dragId: string | null;
  dropTarget: DropTarget | null;
  setDragId: (id: string | null) => void;
  setDropTarget: (t: DropTarget | null) => void;
  // Stable forever (see the empty-deps useCallback at its definition) — safe
  // for a Row's pointer-event listeners to close over once at pointerdown
  // and call much later, at pointerup, unlike a callback whose identity
  // would change mid-drag.
  commitDrop: () => void;
}

// `copy` mirrors the copy-modifier (Alt/Option) held during the drag — Bruno/
// Postman-style reorder-or-move by default, drag-to-copy (including across
// collections) when held. See Row's onPointerDown below.
type DropTarget = { id: string; where: 'before' | 'after' | 'inside'; copy: boolean };

// Hit-tests the pointer during a drag against the row under it. Reads
// data attributes from the DOM rather than React props because it runs
// from a window pointermove listener that outlives renders.
function findDropTarget(clientX: number, clientY: number, sourceId: string, copy: boolean): DropTarget | null {
  const el = document.elementFromPoint(clientX, clientY);
  const row = el?.closest<HTMLElement>('[data-tree-row]');
  const targetId = row?.dataset.rowId;
  if (!row || !targetId || targetId === sourceId) return null;
  const isContainer = row.dataset.container === 'true';
  const depth = Number(row.dataset.depth);
  const r = row.getBoundingClientRect();
  let where: DropTarget['where'];
  if (isContainer && depth > 0) {
    // A folder also accepts before/after (to reorder as a sibling), not just
    // inside (to nest into it) — split the row into three vertical bands
    // like VS Code Explorer: top/bottom quarters reorder around the row, the
    // middle half nests inside it. Without this, a request/folder could
    // never land next to a folder as a sibling — it always got nested into
    // it instead.
    const offset = (clientY - r.top) / r.height;
    where = offset < 0.25 ? 'before' : offset > 0.75 ? 'after' : 'inside';
  } else if (isContainer) {
    // Collections (depth 0): moveItem/copyItem always append into a
    // collection regardless of `where` (a collection is never a member of
    // any items[] array to reorder within), so showing a before/after
    // indicator on one would be a lie about what the drop actually does.
    where = 'inside';
  } else {
    where = clientY < r.top + r.height / 2 ? 'before' : 'after';
  }
  return { id: targetId, where, copy };
}

const HEADER_BTN = 'inline-flex h-6 items-center gap-1 rounded-sm px-1.5 text-xs font-medium text-fg-mute transition-colors hover:bg-bg-2 hover:text-fg focus-visible:outline-hidden focus-visible:ring-[3px] focus-visible:ring-focus';

interface Props {
  store: ApiStore;
  searchInputRef?: React.Ref<HTMLInputElement>;
  onRun: (title: string, requests: ApiRequest[], collectionId: string) => void;
  onNewRequest: () => void;
  onNewEnvironment: () => void;
  // The Import dialog is opened from here and by ⌘O, so the parent holds it.
  importOpen: boolean;
  onImportOpenChange: (open: boolean) => void;
  // Bumped by RequestTabs' "reveal in sidebar" button to force the active
  // row back into view even when `activeRequestId` itself hasn't changed
  // (switching tabs already does this on its own — see the effect below).
  revealTick?: number;
}

export function Sidebar({ store, searchInputRef, onRun, onNewRequest, onNewEnvironment, importOpen, onImportOpenChange, revealTick }: Props) {
  const [error, setError] = useState<string | null>(null);
  // Non-fatal notes from the last import (parts of a spec with no equivalent
  // here). Shown until dismissed so an import is never quietly lossy.
  const [notices, setNotices] = useState<string[]>([]);
  const [settings, setSettings] = useState<NodeSettingsTarget | null>(null);
  const [mcpSetupOpen, setMcpSetupOpen] = useState(false);
  // Set while the user decides what to do about an import that carries scripts.
  const [pendingImport, setPendingImport] = useState<{ collection: Collection; findings: ScriptFinding[] } | null>(null);
  // Set while a destructive action (delete collection/folder/request) awaits confirmation.
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const menu = useContextMenu();
  const treeRef = useRef<HTMLDivElement>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const q = query.trim().toLowerCase();

  // Latest store kept in a ref so the node context's identity doesn't change on
  // every render (store is a fresh object each render). Nodes read the current
  // store via storeRef.current when they actually render.
  const storeRef = useRef(store);
  storeRef.current = store;

  // Read through refs so the callback identity never changes: row pointer
  // listeners are created once at pointerdown and must see current
  // values for the whole drag.
  const dragIdRef = useRef(dragId);
  dragIdRef.current = dragId;
  const dropTargetRef = useRef(dropTarget);
  dropTargetRef.current = dropTarget;
  const commitDrop = useCallback(() => {
    const id = dragIdRef.current;
    const target = dropTargetRef.current;
    if (id && target) {
      if (target.copy) storeRef.current.copyItem(id, target.id, target.where);
      else storeRef.current.moveItem(id, target.id, target.where);
    }
    setDragId(null);
    setDropTarget(null);
  }, []);

  // Expand whatever ancestor folders/collection are hiding the active request
  // whenever it *changes* — reopening a tab, jumping in from History, the
  // Runner — so it's never left invisible behind a collapsed ancestor with no
  // clue where it lives. Deliberately keyed on activeRequestId alone (plus
  // revealTick, for the "reveal in sidebar" tab-bar button re-running this on
  // demand even when the id hasn't changed): this fires once per selection,
  // not on every render, so it never fights a collapse the user makes
  // afterwards while still working in that request.
  useEffect(() => {
    if (store.activeRequestId) store.revealRequest(store.activeRequestId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.activeRequestId, revealTick]);

  const openImport = () => { setError(null); setNotices([]); onImportOpenChange(true); };

  const handleImported = (result: Imported) => {
    if (result.kind === 'environment') {
      store.importEnvironment(result.environment);
      setNotices([t('side.envImported', { name: result.environment.name })]);
      return;
    }
    if (result.kind === 'request') {
      store.addRequest(store.activeCollectionId ?? store.collections[0]?.id ?? store.addCollection(), result.request);
      return;
    }
    setNotices(result.warnings);
    // Importing a collection with scripts means running someone else's code
    // on the next Send, so it goes through a review step. Script-free
    // collections import directly.
    const findings = findScripts(result.collection);
    if (findings.length === 0) store.importCollection(result.collection);
    else setPendingImport({ collection: result.collection, findings });
  };

  const confirmDelete = useCallback((opts: PendingDelete) => setPendingDelete(opts), []);

  // Collection + environment variables, for {{var}} highlighting in the
  // collection/folder settings dialog (headers, auth) — keyed by the node
  // actually being edited (`settings.collectionId`), not whatever tab happens
  // to be open, so a token referencing that collection's own Collection
  // Variables shows as known even when it's a different collection than the
  // active one.
  const nodeVars = useMemo(
    () => (settings ? store.getVarsForCollection(settings.collectionId) : {}),
    [settings, store.getVarsForCollection],
  );

  const nodeCtx: NodeCtx = useMemo(() => ({
    storeRef, activeRequestId: store.activeRequestId, revealTick: revealTick ?? 0, q, onError: setError, onSettings: setSettings,
    openMenu: menu.open, confirmDelete, editingId, setEditingId, onRun, dragId, dropTarget, setDragId, setDropTarget, commitDrop,
  }), [store.activeRequestId, revealTick, q, menu.open, confirmDelete, editingId, onRun, dragId, dropTarget, commitDrop]);
  const visible = store.collections.filter((c) => !q || collectionMatches(c, q));

  return (
    // The navigation column is chrome (`--chrome`), darker than the request
    // area, so the two columns read as separate (design/RULES.md).
    <div className="flex h-full w-full flex-col bg-chrome">
      {/* header */}
      {/* New and Import by name, as in Postman: they are the two things a new
          user looks for here. size="xs" (24px) keeps the header slim above a
          list of 28px rows. */}
      <div className="flex items-center justify-between gap-1 border-b border-line px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-fg-mute">
          <Boxes className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{t('side.collections')}</span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <DropdownMenu>
            <DropdownMenuTrigger title={t('side.newMenu')} className={HEADER_BTN}>
              <Plus className="h-3.5 w-3.5" /> {t('side.new')}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onClick={onNewRequest} icon={<FilePlus2 className="h-3.5 w-3.5" />}>{t('side.new.request')}</DropdownMenuItem>
              <DropdownMenuItem onClick={() => store.addCollection()} icon={<Layers className="h-3.5 w-3.5" />}>{t('side.new.collection')}</DropdownMenuItem>
              <DropdownMenuItem onClick={onNewEnvironment} icon={<Globe className="h-3.5 w-3.5" />}>{t('side.new.environment')}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <button type="button" onClick={openImport} className={HEADER_BTN}>{t('import')}</button>
          <DropdownMenu>
            <DropdownMenuTrigger title={t('more')} aria-label={t('more')} className="grid h-6 w-6 place-items-center rounded-sm text-fg-mute transition-colors hover:bg-bg-2 hover:text-fg focus-visible:outline-hidden focus-visible:ring-[3px] focus-visible:ring-focus">
              <MoreVertical className="h-3.5 w-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={() => setMcpSetupOpen(true)} icon={<Plug className="h-3.5 w-3.5" />}>{t('side.mcp')}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* search */}
      <div className="border-b border-line px-2 py-1.5">
        {/* Matches name, URL and method (see treeSearch.ts) — the
            placeholder says so because a name-only search is what every
            other tree search in the app does, and nobody would try "users"
            for a request called "List all" otherwise. */}
        <SearchInput ref={searchInputRef} value={query} onChange={setQuery} placeholder={t('side.searchPlaceholder')} className="h-ctl text-xs"
          onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); treeRef.current?.querySelector<HTMLElement>('[data-tree-row]')?.focus(); } }} />
      </div>

      {error && (
        <div className="border-b border-bad/20 bg-bad/8 px-3 py-1.5 text-[11px] text-bad">{error}</div>
      )}

      {notices.length > 0 && (
        <div className="flex items-start gap-2 border-b border-warn/20 bg-warn/8 px-3 py-1.5 text-[11px] text-fg-mute">
          <ul className="max-h-32 min-w-0 flex-1 space-y-1 overflow-y-auto">
            {notices.map((n) => <li key={n} className="break-words">{n}</li>)}
          </ul>
          <IconButton size="xs" title={t('dismiss')} aria-label={t('dismiss')} onClick={() => setNotices([])} className="hover:bg-bg-2">
            <X className="h-3.5 w-3.5" />
          </IconButton>
        </div>
      )}

      {/* tree */}
      <div ref={treeRef} role={visible.length > 0 ? 'tree' : undefined} aria-label={t('side.collections')} className="min-h-0 flex-1 overflow-y-auto py-1">
        {store.collections.length === 0 ? (
          <EmptyState
            icon={Boxes}
            title={t('side.noCollections')}
            description={t('side.noCollectionsDesc')}
            action={{ label: t('side.newCollection'), onClick: () => store.addCollection() }}
            secondaryAction={{ label: t('import'), onClick: openImport }}
            className="px-4 py-8"
          />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={SearchX}
            title={t('side.noMatches')}
            description={t('side.noMatchesDesc', { q: query })}
            className="px-4 py-8"
          />
        ) : (
          visible.map((c) => <CollectionNode key={c.id} collection={c} ctx={nodeCtx} />)
        )}
      </div>

      {settings && (
        <NodeSettingsDialog target={settings} onSave={store.setNodeScript} onSaveAuth={store.setNodeAuth} onSaveHeaders={store.setNodeHeaders} onSaveVariables={store.setCollectionVariables} onClose={() => setSettings(null)} vars={nodeVars} />
      )}
      {menu.state && <ContextMenu state={menu.state} onClose={menu.close} />}
      {pendingDelete && (
        <ConfirmDialog
          open
          onOpenChange={(o) => { if (!o) setPendingDelete(null); }}
          title={pendingDelete.title}
          description={pendingDelete.description}
          confirmLabel={t('delete')}
          onConfirm={pendingDelete.onConfirm}
        />
      )}
      <ImportDialog open={importOpen} onClose={() => onImportOpenChange(false)} onImported={handleImported} />
      <McpSetupDialog open={mcpSetupOpen} onClose={() => setMcpSetupOpen(false)} />
      {pendingImport && (
        <ImportReviewDialog
          open
          collectionName={pendingImport.collection.name}
          findings={pendingImport.findings}
          onImportWithScripts={() => { store.importCollection(pendingImport.collection); setPendingImport(null); }}
          onImportWithoutScripts={() => { store.importCollection(stripScripts(pendingImport.collection)); setPendingImport(null); }}
          onCancel={() => setPendingImport(null)}
        />
      )}
    </div>
  );
}

// ─── collection node ────────────────────────────────────────────────────────

const CollectionNode = memo(function CollectionNode({ collection, ctx }: { collection: Collection; ctx: NodeCtx }) {
  const sdk = usePluginSdkFor('api-client');
  const store = ctx.storeRef.current;
  const collapsed = !!collection.collapsed && !ctx.q;

  const handleExport = async () => {
    ctx.onError(null);
    try {
      const json = JSON.stringify(exportPostman(collection), null, 2);
      await saveJsonFile(sdk, `${collection.name || 'collection'}.postman_collection.json`, json);
    } catch (e) {
      ctx.onError((e as Error).message);
    }
  };

  const removeCollection = () => ctx.confirmDelete({
    title: t('side.deleteCollection'),
    description: t('side.deleteCollectionDesc', { name: collection.name }),
    onConfirm: () => store.deleteCollection(collection.id),
  });

  // New Request first — the action taken most often — with New Folder right
  // behind it, so both survive being folded into one "More" menu instead of
  // a second hover button next to it (one action per row keeps the row from
  // getting crowded — see RequestNode's own entries below for the same call).
  const entries: MenuEntry[] = [
    { icon: <FilePlus2 className="h-3.5 w-3.5" />, label: t('side.newRequest'), onClick: () => store.addItem(collection.id, 'request') },
    { icon: <FolderPlus className="h-3.5 w-3.5" />, label: t('side.newFolder'), onClick: () => store.addItem(collection.id, 'folder') },
    { icon: <Play className="h-3.5 w-3.5" />, label: t('side.run'), sep: true, onClick: () => ctx.onRun(collection.name, flattenRequests(collection.items), collection.id) },
    { icon: <CopyPlus className="h-3.5 w-3.5" />, label: t('side.clone'), sep: true, onClick: () => store.cloneCollection(collection.id) },
    { icon: <Pencil className="h-3.5 w-3.5" />, label: t('side.rename'), onClick: () => ctx.setEditingId(collection.id) },
    { icon: <Download className="h-3.5 w-3.5" />, label: t('side.exportPostman'), onClick: handleExport },
    { icon: <Code2 className="h-3.5 w-3.5" />, label: t('side.settings'), onClick: () => ctx.onSettings({ collectionId: collection.id, nodeId: null, name: collection.name, kind: 'Collection', script: emptyScript(collection.script), auth: inheritAuth(collection.auth), headers: emptyHeaders(collection.headers), variables: collection.variables ?? [] }) },
    { icon: <ChevronsDownUp className="h-3.5 w-3.5" />, label: collapsed ? t('side.expand') : t('side.collapse'), onClick: () => store.toggleCollapse(collection.id) },
    { icon: <Trash2 className="h-3.5 w-3.5" />, label: t('delete'), danger: true, sep: true, onClick: removeCollection },
  ];

  // Collapsed and still holding the open request — the dot on Row is the only
  // thing left saying so once its contents are hidden.
  const containsActive = collapsed && !!ctx.activeRequestId && containsRequestId(collection.items, ctx.activeRequestId);

  return (
    <div>
      <Row
        ctx={ctx}
        id={collection.id}
        container
        depth={0}
        collapsed={collapsed}
        hasChildren
        icon={<Layers className="h-3.5 w-3.5 text-fg-mute" />}
        name={collection.name}
        nameClassName="font-semibold"
        dot={containsActive}
        onToggle={() => store.toggleCollapse(collection.id)}
        onRename={(name) => store.renameCollection(collection.id, name)}
        entries={entries}
        actions={<>
          <IconBtn title={t('side.newRequest')} onClick={() => store.addItem(collection.id, 'request')}><Plus className="h-3.5 w-3.5" /></IconBtn>
          <IconBtn title={t('more')} onClick={(e) => ctx.openMenu(e, entries)}><MoreVertical className="h-3.5 w-3.5" /></IconBtn>
        </>}
        onDuplicate={() => store.cloneCollection(collection.id)}
        onDelete={removeCollection}
      />
      {!collapsed && collection.items.filter((it) => !ctx.q || itemMatches(it, ctx.q)).map((item) => (
        <TreeNode key={item.id} item={item} depth={1} collectionId={collection.id} ctx={ctx} />
      ))}
    </div>
  );
});

// ─── folder / request node ──────────────────────────────────────────────────

function TreeNode({ item, depth, collectionId, ctx }: { item: TreeItem; depth: number; collectionId: string; ctx: NodeCtx }) {
  if (item.type === 'folder') return <FolderNode folder={item} depth={depth} collectionId={collectionId} ctx={ctx} />;
  return <RequestNode request={item} depth={depth} collectionId={collectionId} ctx={ctx} />;
}

const FolderNode = memo(function FolderNode({ folder, depth, collectionId, ctx }: { folder: Folder; depth: number; collectionId: string; ctx: NodeCtx }) {
  const store = ctx.storeRef.current;
  const collapsed = !!folder.collapsed && !ctx.q;

  const removeFolder = () => ctx.confirmDelete({
    title: t('side.deleteFolder'),
    description: t('side.deleteCollectionDesc', { name: folder.name }),
    onConfirm: () => store.deleteItem(collectionId, folder.id),
  });

  const entries: MenuEntry[] = [
    { icon: <FilePlus2 className="h-3.5 w-3.5" />, label: t('side.newRequest'), onClick: () => store.addItem(collectionId, 'request', folder.id) },
    { icon: <FolderPlus className="h-3.5 w-3.5" />, label: t('side.newFolder'), onClick: () => store.addItem(collectionId, 'folder', folder.id) },
    { icon: <Play className="h-3.5 w-3.5" />, label: t('side.run'), sep: true, onClick: () => ctx.onRun(folder.name, flattenRequests(folder.items), collectionId) },
    { icon: <CopyPlus className="h-3.5 w-3.5" />, label: t('side.clone'), sep: true, onClick: () => store.cloneItem(collectionId, folder.id) },
    { icon: <Pencil className="h-3.5 w-3.5" />, label: t('side.rename'), onClick: () => ctx.setEditingId(folder.id) },
    { icon: <Code2 className="h-3.5 w-3.5" />, label: t('side.settings'), onClick: () => ctx.onSettings({ collectionId, nodeId: folder.id, name: folder.name, kind: 'Folder', script: emptyScript(folder.script), auth: inheritAuth(folder.auth), headers: emptyHeaders(folder.headers) }) },
    { icon: <ChevronsDownUp className="h-3.5 w-3.5" />, label: collapsed ? t('side.expand') : t('side.collapse'), onClick: () => store.toggleCollapse(collectionId, folder.id) },
    { icon: <Trash2 className="h-3.5 w-3.5" />, label: t('delete'), danger: true, sep: true, onClick: removeFolder },
  ];

  // Open/closed folder icon (VS Code convention), a second visible cue for
  // collapsed state next to the chevron.
  const FolderIcon = collapsed ? FolderIconClosed : FolderIconOpen;
  const containsActive = collapsed && !!ctx.activeRequestId && containsRequestId(folder.items, ctx.activeRequestId);

  return (
    <div>
      <Row
        ctx={ctx}
        id={folder.id}
        container
        depth={depth}
        collapsed={collapsed}
        hasChildren
        icon={<FolderIcon className="h-3.5 w-3.5 text-fg-mute" />}
        name={folder.name}
        nameClassName="font-medium"
        dot={containsActive}
        onToggle={() => store.toggleCollapse(collectionId, folder.id)}
        onRename={(name) => store.renameItem(folder.id, name)}
        entries={entries}
        actions={<>
          <IconBtn title={t('side.newRequest')} onClick={() => store.addItem(collectionId, 'request', folder.id)}><Plus className="h-3.5 w-3.5" /></IconBtn>
          <IconBtn title={t('more')} onClick={(e) => ctx.openMenu(e, entries)}><MoreVertical className="h-3.5 w-3.5" /></IconBtn>
        </>}
        onDuplicate={() => store.cloneItem(collectionId, folder.id)}
        onDelete={removeFolder}
      />
      {!collapsed && folder.items.filter((it) => !ctx.q || itemMatches(it, ctx.q)).map((child) => (
        <TreeNode key={child.id} item={child} depth={depth + 1} collectionId={collectionId} ctx={ctx} />
      ))}
    </div>
  );
});

const RequestNode = memo(function RequestNode({ request, depth, collectionId, ctx }: { request: ApiRequest; depth: number; collectionId: string; ctx: NodeCtx }) {
  const store = ctx.storeRef.current;
  const active = ctx.activeRequestId === request.id;

  // The copy opens, as in Postman: a duplicate is made to be changed.
  const duplicate = () => {
    const id = store.cloneItem(collectionId, request.id);
    if (id) store.selectRequest(id);
  };

  const removeRequest = () => ctx.confirmDelete({
    title: t('side.deleteRequest'),
    description: t('side.deleteRequestDesc', { name: request.name }),
    onConfirm: () => store.deleteItem(collectionId, request.id),
  });

  const entries: MenuEntry[] = [
    { icon: <CopyPlus className="h-3.5 w-3.5" />, label: t('side.clone'), onClick: duplicate },
    { icon: <Pencil className="h-3.5 w-3.5" />, label: t('side.rename'), onClick: () => ctx.setEditingId(request.id) },
    { icon: <Trash2 className="h-3.5 w-3.5" />, label: t('delete'), danger: true, sep: true, onClick: removeRequest },
  ];

  return (
    <Row
      ctx={ctx}
      id={request.id}
      depth={depth}
      active={active}
      badge={
        // Text, not a tinted pill: at one pill per row the tint became the
        // loudest thing in the panel. Width comes from Row's shared TYPE_COL
        // wrapper (same column every folder/collection icon sits in too), so
        // every row's name — request, folder, or collection alike — starts at
        // the same x; only the color + label need to carry the method.
        <span title={request.method} className={cn('text-[11px] font-bold uppercase', methodColor(request.method))}>
          {methodShort(request.method)}
        </span>
      }
      name={request.name}
      // The tree shows names only; the URL on hover is what tells "Get user"
      // in one folder from "Get user" in another without opening either.
      title={request.url ? `${request.method} ${request.url}` : undefined}
      onClick={() => store.selectRequest(request.id)}
      onRename={(name) => store.renameItem(request.id, name)}
      entries={entries}
      // One hover affordance per row — clone and remove both live in this menu
      // (and on right-click), so a second and third button only cost the name
      // the width it needs.
      actions={<IconBtn title={t('more')} onClick={(e) => ctx.openMenu(e, entries)}><MoreVertical className="h-3.5 w-3.5" /></IconBtn>}
      onDuplicate={duplicate}
      onDelete={removeRequest}
    />
  );
});

// ─── generic row (selectable + inline-renamable) ────────────────────────────

interface RowProps {
  ctx: NodeCtx;
  id: string;
  depth: number;
  name: string;
  onRename: (name: string) => void;
  entries: MenuEntry[];
  active?: boolean;
  container?: boolean;
  collapsed?: boolean;
  hasChildren?: boolean;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  // Small "contains the active request" indicator, shown on the icon corner
  // — only meaningful (and only ever passed) while collapsed, since once
  // expanded the active row itself is the indicator.
  dot?: boolean;
  // Typographic weight cue for the row's kind — collection heavier than
  // folder, folder heavier than a plain request — so the three read as a
  // hierarchy at a glance instead of three visually identical text lines.
  nameClassName?: string;
  actions?: React.ReactNode;
  onClick?: () => void;
  onToggle?: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  // Native tooltip for the whole row (a request's URL) — none for folders.
  title?: string;
}

function Row({
  ctx, id, depth, name, onRename, entries, active, container, collapsed, hasChildren, icon, badge, dot, nameClassName, actions, onClick, onToggle, onDuplicate, onDelete, title,
}: RowProps) {
  const editing = ctx.editingId === id;
  const [draft, setDraft] = useState(name);

  useEffect(() => { if (editing) setDraft(name); }, [editing, name]);

  const commit = () => {
    const v = draft.trim();
    if (v && v !== name) onRename(v);
    ctx.setEditingId(null);
  };

  const dragging = ctx.dragId === id;
  const dt = ctx.dragId && ctx.dropTarget?.id === id ? ctx.dropTarget : null;

  // Bring the active request into view the moment it becomes active (opening
  // a tab, reopening from History, the Runner) — expanding its ancestors
  // (see store.revealRequest) is wasted if the row itself is still scrolled
  // off-screen. `active` is only ever true on a RequestNode's Row, so this is
  // a no-op for every folder/collection row. Also re-fires on `revealTick`
  // alone (the tab bar's "reveal in sidebar" button) so scrolling back to an
  // already-active request that the user scrolled away from still works —
  // `active` itself doesn't change in that case.
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) rowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [active, ctx.revealTick]);

  // Up/Down move, Right/Left open and close, Enter opens, F2 renames, Delete
  // deletes (after the usual question), ⌘D duplicates.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const rows = [...(rowRef.current?.closest('[role="tree"]')?.querySelectorAll<HTMLElement>('[data-tree-row]') ?? [])];
    const at = rows.indexOf(e.currentTarget as HTMLElement);
    // Back to the row this one sits in.
    const parent = () => rows.slice(0, at).reverse().find((row) => Number(row.dataset.depth) < depth);
    const mod = e.metaKey || e.ctrlKey;
    let act: (() => void) | undefined;
    if (mod && e.key.toLowerCase() === 'd') act = onDuplicate;
    else if (mod || e.altKey) return;
    else if (e.key === 'ArrowDown') act = () => rows[at + 1]?.focus();
    else if (e.key === 'ArrowUp') act = () => rows[at - 1]?.focus();
    else if (e.key === 'ArrowRight') act = () => (hasChildren && collapsed ? onToggle?.() : hasChildren ? rows[at + 1]?.focus() : undefined);
    else if (e.key === 'ArrowLeft') act = () => (hasChildren && !collapsed ? onToggle?.() : parent()?.focus());
    else if (e.key === 'Enter') act = hasChildren ? onToggle : onClick;
    else if (e.key === 'F2') act = () => ctx.setEditingId(id);
    else if (e.key === 'Delete' || e.key === 'Backspace') act = onDelete;
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    act();
  };

  return (
    <div
      ref={rowRef}
      title={title}
      role="treeitem"
      aria-level={depth + 1}
      aria-selected={!!active}
      aria-expanded={hasChildren ? !collapsed : undefined}
      // One stop per collection plus the open request; arrows do the rest.
      tabIndex={active || depth === 0 ? 0 : -1}
      onKeyDown={onKeyDown}
      // Collections (depth 0) are not draggable: moveItem/copyItem only move
      // items within collections. Folders and requests can be reordered.
      //
      // Pointer events, not HTML5 drag and drop: Tauri intercepts native drag
      // gestures for OS file drops (`dragDropEnabled`), so HTML5 drag events
      // never reach the webview. The data attributes below let
      // `findDropTarget` hit-test with `document.elementFromPoint`.
      data-tree-row
      data-row-id={id}
      data-container={container ? 'true' : undefined}
      data-depth={depth}
      onPointerDown={(e) => {
        if (editing || depth === 0 || e.button !== 0) return;
        const startX = e.clientX;
        const startY = e.clientY;
        const THRESHOLD = 4;
        let dragging = false;

        const cleanup = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onCancel);
          window.removeEventListener('keydown', onKeyDown);
          document.body.style.removeProperty('user-select');
          document.body.style.removeProperty('cursor');
        };
        const onMove = (ev: PointerEvent) => {
          if (!dragging) {
            if (Math.abs(ev.clientX - startX) < THRESHOLD && Math.abs(ev.clientY - startY) < THRESHOLD) return;
            dragging = true;
            ctx.setDragId(id);
            // Prevents text-selection during the drag — native HTML5 DnD did
            // this automatically; a plain pointer-driven drag has to ask for
            // it explicitly, same as SplitPane's own resize drag.
            document.body.style.setProperty('user-select', 'none');
            document.body.style.setProperty('cursor', 'grabbing');
          }
          ctx.setDropTarget(findDropTarget(ev.clientX, ev.clientY, id, ev.altKey));
        };
        const onUp = () => {
          cleanup();
          if (dragging) ctx.commitDrop();
          // A press that never crossed the threshold was a plain click —
          // never touched drag state, so nothing to reset.
        };
        const onCancel = () => {
          cleanup();
          ctx.setDragId(null);
          ctx.setDropTarget(null);
        };
        const onKeyDown = (ev: KeyboardEvent) => {
          if (ev.key === 'Escape' && dragging) onCancel();
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onCancel);
        window.addEventListener('keydown', onKeyDown);
      }}
      className={cn(
        // Plays once wherever the row is freshly mounted — a new request/folder,
        // a folder just expanded, a drag-copy landing — and never replays on a
        // re-render of a row that already existed (React keeps its DOM node by
        // `key`), so plain reorders and edits stay perfectly still.
        // min-h-[28px]/gap-2, not the previous 26px/1.5: dense is the right
        // default for this tree, but 26px left icon/chevron/badge/name
        // touching each other with no breathing room, which read as clutter
        // rather than density — this is the smallest bump that fixes that.
        'group relative flex min-h-[28px] items-center gap-2 py-1 pr-1 text-xs cursor-pointer transition-colors hover:bg-bg-2/60 motion-safe:animate-fade-in-up focus-visible:outline-hidden focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-focus',
        // Selection is a tint, not a saturated accent fill: bg-acc is the solid
        // action blue, and body text on it clears neither AA nor the rule that
        // solid accent belongs to the one primary action on a screen.
        active && 'bg-acc-tint text-acc-ink',
        dragging && 'opacity-40',
        dt?.where === 'inside' && (dt.copy ? 'bg-ok/10 ring-1 ring-inset ring-ok/40' : 'bg-acc/10 ring-1 ring-inset ring-acc/40'),
      )}
      style={{ paddingLeft: 6 + depth * 12 }}
      onClick={hasChildren ? onToggle : onClick}
      onContextMenu={(e) => ctx.openMenu(e, entries)}
    >
      {/* Bruno-style left accent stripe on the active request */}
      {active && <span className="pointer-events-none absolute inset-y-0 left-0 w-0.5 rounded-r-full bg-acc" />}
      {dt?.where === 'before' && <span className={cn('pointer-events-none absolute inset-x-0 top-0 h-0.5', dt.copy ? 'bg-ok' : 'bg-acc')} />}
      {dt?.where === 'after' && <span className={cn('pointer-events-none absolute inset-x-0 bottom-0 h-0.5', dt.copy ? 'bg-ok' : 'bg-acc')} />}
      {hasChildren ? (
        collapsed ? <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-mute" />
          : <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-mute" />
      ) : (
        <span className="w-0 shrink-0" />
      )}
      {/* One shared-width column for whatever marks the row's kind — method
          badge for a request, folder/collection icon otherwise — so every
          row's name starts at the same x (see TYPE_COL). */}
      {(icon || badge) && (
        <span className={cn('relative flex shrink-0 items-center justify-center', TYPE_COL)}>
          {icon}
          {badge}
          {dot && (
            <span
              title={t('side.containsOpen')}
              className="absolute -bottom-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-acc"
            />
          )}
        </span>
      )}
      {editing ? (
        <Input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') ctx.setEditingId(null);
          }}
          onClick={(e) => e.stopPropagation()}
          className="h-6 flex-1 px-1 text-xs"
        />
      ) : (
        <span className={cn('flex-1 truncate', nameClassName)} onDoubleClick={(e) => { e.stopPropagation(); ctx.setEditingId(id); }}>
          {name}
        </span>
      )}
      <div
        className="flex items-center opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100"
        onClick={(e) => e.stopPropagation()}
      >
        {actions}
      </div>
    </div>
  );
}

// Thin wrapper around the shared IconButton with the sidebar's own hover tone
// (the panel background differs from the app chrome IconButton defaults to).
// size="xs" (24px) is deliberate: at the default 34px these row actions, not the
// text, set the row height — the tree rendered ~30% fewer requests per screen
// for buttons that are invisible until hover.
function IconBtn({ children, title, onClick }: { children: React.ReactNode; title: string; onClick: (e: React.MouseEvent) => void }) {
  return (
    <IconButton size="xs" title={title} onClick={onClick} className="hover:bg-bg-2">
      {children}
    </IconButton>
  );
}
