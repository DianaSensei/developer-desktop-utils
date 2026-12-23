import { useEffect, useMemo, useState } from 'react';
import { usePluginSdkFor, usePluginState } from '@/platform';
import { MarkdownView } from '@/components/ui/markdown-view';
import { Segmented } from '@/components/ui/segmented';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { SearchInput } from '@/components/ui/search-input';
import { Plus, Trash2, NotebookPen, Clock } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  buildMeetingMarkdown,
  formatDuration,
  meetingDurationMs,
  useMeetings,
  type Meeting,
} from '@/lib/meetings';
import { MeetingFields } from '@/components/meetings/MeetingFields';
import { useMessages } from '@/contexts/LocaleContext';
import MESSAGES from '@/components/tools/clockify/TimeTracker.messages';
import { ConfirmButton } from '@/components/tools/clockify/ui';

type ViewMode = 'edit' | 'markdown' | 'preview';

function meetingMatches(m: Meeting, q: string): boolean {
  const hay = `${m.title} ${m.participants} ${m.agenda} ${m.decisions} ${m.actions}`.toLowerCase();
  return hay.includes(q);
}

function whenLabel(m: Meeting): string {
  const d = new Date(m.start);
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

export function MeetingNotes({ focusId, onFocused }: { focusId?: string | null; onFocused?: () => void }) {
  const tr = useMessages(MESSAGES);
  const sdk = usePluginSdkFor('task-tracker');
  const { meetings, addMeeting, updateMeeting, deleteMeeting, getMeeting } = useMeetings();
  const [selectedId, setSelectedId] = usePluginState<string | null>(sdk, 'meeting:selected', null, { legacyKey: 'devtool:meeting:selected' });
  // A meeting reminder's "Open" lands here.
  useEffect(() => {
    if (!focusId) return;
    if (getMeeting(focusId)) setSelectedId(focusId);
    onFocused?.();
  }, [focusId, getMeeting, setSelectedId, onFocused]);
  const [query, setQuery] = useState('');
  const [mode, setMode] = usePluginState<ViewMode>(sdk, 'meeting:mode', 'edit', { legacyKey: 'devtool:meeting:mode' });

  const sorted = useMemo(
    () => [...meetings].sort((a, b) => b.start - a.start),
    [meetings],
  );
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? sorted.filter((m) => meetingMatches(m, q)) : sorted;
  }, [sorted, query]);

  const selected = getMeeting(selectedId) ?? null;
  const markdown = useMemo(() => (selected ? buildMeetingMarkdown(selected) : ''), [selected]);

  const createNew = () => {
    const m = addMeeting();
    setSelectedId(m.id);
  };

  const remove = (id: string) => {
    deleteMeeting(id);
    if (selectedId === id) setSelectedId(null);
  };

  return (
    <div className="grid h-full grid-cols-1 overflow-hidden @2xl:grid-cols-[260px_1fr]">
      {/* List pane */}
      <div className="flex min-h-0 flex-col border-r">
        <div className="shrink-0 space-y-2 border-b border-line p-2.5">
          <Button onClick={createNew} size="sm" className="w-full gap-1.5">
            <Plus className="h-4 w-4" /> {tr('newNote')}
          </Button>
          <SearchInput value={query} onChange={setQuery} placeholder={tr('searchNotes')} className="h-ctl text-xs" />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs text-fg-mute">
              {meetings.length === 0 ? tr('noNotes') : tr('noNotesMatch')}
            </p>
          ) : (
            <div className="space-y-0.5">
              {filtered.map((m) => (
                <button
                  key={m.id}
                  onClick={() => setSelectedId(m.id)}
                  className={cn(
                    'group flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors',
                    selectedId === m.id ? 'bg-fg/10' : 'hover:bg-bg-2',
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{m.title.trim() || tr('untitledMeeting')}</p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-fg-mute">
                      <Clock className="h-3 w-3" />
                      {whenLabel(m)} · {formatDuration(meetingDurationMs(m))}
                    </p>
                  </div>
                  {/* Deleting meeting notes loses content, so it takes two clicks (ConfirmButton). */}
                  <ConfirmButton
                    onConfirm={() => remove(m.id)}
                    title={tr('deleteNote')}
                    className="mt-0.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </ConfirmButton>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Detail pane — full-width editor with Edit / Markdown / Preview tabs */}
      {selected ? (
        <div className="flex min-h-0 flex-col">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-bg-2/10 px-4 py-2">
            <Segmented
              tone="quiet"
              value={mode}
              onValueChange={setMode}
              options={[
                { value: 'edit', label: tr('edit') },
                { value: 'markdown', label: tr('markdown') },
                { value: 'preview', label: tr('preview') },
              ]}
              aria-label={tr('noteView')}
            />
            <div className="flex items-center gap-1.5">
              <CopyButton
                value={() => markdown}
                label={tr('copyMarkdown')}
                variant="outline"
                size="sm"
                className="text-xs text-fg-mute"
                iconClassName="h-3.5 w-3.5"
              />
              <ConfirmButton
                onConfirm={() => remove(selected.id)}
                title={tr('deleteNote')}
                className="flex items-center gap-1.5 rounded-sm px-2 py-1.5 text-xs hover:bg-bad/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </ConfirmButton>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {mode === 'edit' ? (
              <div className="mx-auto max-w-3xl p-5">
                <MeetingFields meeting={selected} onChange={(patch) => updateMeeting(selected.id, patch)} variant="page" />
              </div>
            ) : mode === 'markdown' ? (
              <pre className="mx-auto max-w-3xl whitespace-pre-wrap break-words p-5 font-mono text-sm">{markdown}</pre>
            ) : (
              <MarkdownView className="mx-auto max-w-3xl p-5" onOpenLink={(url) => void sdk.openExternal(url)}>
                {markdown}
              </MarkdownView>
            )}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-col items-center justify-center gap-3 p-4 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-line bg-card">
            <NotebookPen className="h-6 w-6 text-fg-mute/40" />
          </div>
          <p className="max-w-xs text-sm text-fg-mute">
            {tr('selectNote')}
          </p>
          <Button onClick={createNew} size="sm" className="gap-1.5">
            <Plus className="h-4 w-4" /> {tr('newNote')}
          </Button>
        </div>
      )}
    </div>
  );
}
