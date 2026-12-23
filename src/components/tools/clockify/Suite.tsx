import { useCallback, useEffect, useState, type JSX } from 'react';
import {
  Clock,
  CalendarDays,
  LayoutGrid,
  NotebookPen,
  Settings as SettingsIcon,
  FolderKanban,
  Plus,
  Trash2,
  Square,
  ListTodo,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ToolToolbar } from '@/components/ui/tool-layout';
import { cn } from '@/lib/utils';
import { ClockifyProvider, PROJECT_COLORS, useClockify } from './store';
import { ConfirmButton, Modal, NumberStepper, Toggle } from './ui';
import { TimePicker } from '@/components/ui/time-picker';
import { fmtTimer, workHoursForRanges } from './time';
import { TimeTracker } from './TimeTracker';
import { Timesheet } from './Timesheet';
import { CalendarView } from './CalendarView';
import { MeetingNotes } from './MeetingNotes';
import { TaskList } from './TaskList';
import { JiraProvider } from './jiraContext';
import { onOpenRequest, peekPendingOpen, takePendingOpen, type OpenTarget } from './taskBus';
import { usePluginSdkFor } from '@/platform';
import { useMessages } from '@/contexts/LocaleContext';
import MESSAGES from '@/components/tools/clockify/TimeTracker.messages';

type TabId = 'tracker' | 'tasks' | 'timesheet' | 'calendar' | 'notes';

/** What a reminder's "Open" asked to show (taskBus.ts). */
interface Focus {
  target: OpenTarget | null;
  clear: () => void;
}

const TABS: { id: TabId; label: string; icon: typeof Clock; render: (focus: Focus) => JSX.Element }[] = [
  { id: 'tracker', label: 'Time Tracker', icon: Clock, render: () => <TimeTracker /> },
  {
    id: 'tasks', label: 'Tasks', icon: ListTodo,
    render: ({ target, clear }) => <TaskList focusId={target?.tab === 'tasks' ? target.id : null} onFocused={clear} />,
  },
  { id: 'timesheet', label: 'Timesheet', icon: LayoutGrid, render: () => <Timesheet /> },
  { id: 'calendar', label: 'Calendar', icon: CalendarDays, render: () => <CalendarView /> },
  {
    id: 'notes', label: 'Meeting Notes', icon: NotebookPen,
    render: ({ target, clear }) => <MeetingNotes focusId={target?.tab === 'notes' ? target.id : null} onFocused={clear} />,
  },
];

function SuiteInner() {
  const tr = useMessages(MESSAGES);
  const { running, now, stopRunning, projectById } = useClockify();
  const [focus, setFocus] = useState<OpenTarget | null>(peekPendingOpen);
  const [tab, setTab] = useState<TabId>(() => peekPendingOpen()?.tab ?? 'tracker');
  // A reminder's "Open": pending from before this mount, or sent while the
  // suite is already on screen.
  useEffect(() => {
    const take = () => {
      const target = takePendingOpen();
      if (!target) return;
      setFocus(target);
      setTab(target.tab);
    };
    take();
    return onOpenRequest(take);
  }, []);
  const clearFocus = useCallback(() => setFocus(null), []);
  const [showProjects, setShowProjects] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const active = TABS.find((t) => t.id === tab)!;
  const runningProject = projectById(running?.projectId ?? null);

  return (
    <div className="flex h-full flex-col">
      {/* Header: tabs + actions */}
      <ToolToolbar className="flex items-center gap-1 px-3 py-2">
        <nav aria-label="Time Tracker" className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto no-scrollbar">
          {TABS.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                aria-current={tab === t.id ? 'page' : undefined}
                className={cn(
                  'flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                  tab === t.id ? 'bg-acc-tint text-acc-ink' : 'text-fg-mute hover:bg-bg-2 hover:text-fg'
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {tr(`tab.${t.id}` as 'tab.tracker')}
              </button>
            );
          })}
        </nav>

        {/* Mini running indicator (visible from any tab) */}
        {running && tab !== 'tracker' && (
          <button
            onClick={() => setTab('tracker')}
            className="flex shrink-0 items-center gap-1.5 rounded-sm bg-[hsl(var(--live-c)/0.10)] px-2 py-1 text-xs font-medium text-[var(--live)]"
          >
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--live)]" />
            <span className="font-mono tabular-nums">{fmtTimer(now - running.start)}</span>
            <span className="max-w-[120px] truncate">{running.description || runningProject?.name || tr('tracking')}</span>
            <Square
              className="h-3 w-3 fill-current"
              onClick={(e) => { e.stopPropagation(); stopRunning(); }}
            />
          </button>
        )}

        <Button variant="ghost" size="icon" className="h-ctl w-ctl shrink-0" title={tr('projects')} aria-label={tr('projects')} onClick={() => setShowProjects(true)}>
          <FolderKanban className="h-4 w-4" />
        </Button>
        <Button variant="ghost" size="icon" className="h-ctl w-ctl shrink-0" title={tr('settings')} aria-label={tr('settings')} onClick={() => setShowSettings(true)}>
          <SettingsIcon className="h-4 w-4" />
        </Button>
      </ToolToolbar>

      {/* Active tab */}
      <div className="min-h-0 flex-1">{active.render({ target: focus, clear: clearFocus })}</div>

      {showProjects && <ProjectManager onClose={() => setShowProjects(false)} />}
      {showSettings && <SettingsPanel onClose={() => setShowSettings(false)} />}
    </div>
  );
}

function ProjectManager({ onClose }: { onClose: () => void }) {
  const tr = useMessages(MESSAGES);
  const { projects, addProject, updateProject, deleteProject } = useClockify();
  const [name, setName] = useState('');

  return (
    <Modal open onClose={onClose} title={tr('projects')} width="max-w-lg">
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) { addProject(name.trim()); setName(''); } }}
            placeholder={tr('newProjectName')}
            className="h-ctl flex-1"
          />
          <Button size="sm" className="gap-1.5" onClick={() => { if (name.trim()) { addProject(name.trim()); setName(''); } }}>
            <Plus className="h-4 w-4" /> {tr('add')}
          </Button>
        </div>

        <div className="max-h-[50vh] divide-y overflow-y-auto rounded-lg border border-line">
          {projects.length === 0 && <p className="px-3 py-4 text-center text-xs text-fg-mute">{tr('noProjects')}</p>}
          {projects.map((p) => (
            <div key={p.id} className={cn('flex items-center gap-2 px-2.5 py-2', p.archived && 'opacity-50')}>
              <ColorMenu color={p.color} onPick={(c) => updateProject(p.id, { color: c })} />
              <Input value={p.name} onChange={(e) => updateProject(p.id, { name: e.target.value })} className="h-ctl flex-1 text-sm rounded-sm" />
              <button
                onClick={() => updateProject(p.id, { archived: !p.archived })}
                className="text-[11px] text-fg-mute hover:text-fg"
              >
                {p.archived ? tr('restore') : tr('archive')}
              </button>
              <ConfirmButton onConfirm={() => deleteProject(p.id)} title={tr('deleteProject')}>
                <Trash2 className="h-3.5 w-3.5" />
              </ConfirmButton>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-fg-mute">{tr('deleteProjectHint')}</p>
      </div>
    </Modal>
  );
}

function ColorMenu({ color, onPick }: { color: string; onPick: (c: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} className="h-4 w-4 rounded-full ring-1 ring-line" style={{ backgroundColor: color }} />
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-full z-50 mt-1 grid w-40 grid-cols-8 gap-1 rounded-lg border border-line bg-card p-2 shadow-lg">
            {PROJECT_COLORS.map((c) => (
              <button key={c} onClick={() => { onPick(c); setOpen(false); }} className="h-4 w-4 rounded-full" style={{ backgroundColor: c }} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function SettingsPanel({ onClose }: { onClose: () => void }) {
  const tr = useMessages(MESSAGES);
  const { settings, updateSettings } = useClockify();

  // Daily target is derived from the work-hours ranges so the rest of the suite stays consistent.
  const dailyTarget = workHoursForRanges(settings.workStart, settings.lunchStart, settings.lunchEnd, settings.workEnd);
  const setWorkHours = (patch: Partial<typeof settings>) => {
    const next = { ...settings, ...patch };
    updateSettings({ ...patch, dailyTargetHours: workHoursForRanges(next.workStart, next.lunchStart, next.lunchEnd, next.workEnd) });
  };

  return (
    <Modal open onClose={onClose} title={tr('settings')}>
      <div className="space-y-4">
        <section className="space-y-2.5">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-fg-mute">{tr('general')}</h4>
          <Toggle label={tr('weekStartsMonday')} checked={settings.weekStartsMon} onChange={(v) => updateSettings({ weekStartsMon: v })} />
        </section>

        <section className="space-y-2.5 border-t border-line pt-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-fg-mute">{tr('workHours')}</h4>
            <span className="text-[11px] text-fg-mute">
              {tr('dailyTargetLabel')} <span className="font-mono font-medium text-fg">{dailyTarget}h</span>
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="text-fg-mute">{tr('workBeforeLunch')}</span>
            <div className="flex items-center gap-1.5">
              <TimePicker value={settings.workStart} onChange={(v) => setWorkHours({ workStart: v })} />
              <span className="text-fg-mute">–</span>
              <TimePicker value={settings.lunchStart} onChange={(v) => setWorkHours({ lunchStart: v })} />
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="text-fg-mute">{tr('lunchBreak')}</span>
            <div className="flex items-center gap-1.5">
              <TimePicker value={settings.lunchStart} onChange={(v) => setWorkHours({ lunchStart: v })} />
              <span className="text-fg-mute">–</span>
              <TimePicker value={settings.lunchEnd} onChange={(v) => setWorkHours({ lunchEnd: v })} />
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="text-fg-mute">{tr('workAfterLunch')}</span>
            <div className="flex items-center gap-1.5">
              <TimePicker value={settings.lunchEnd} onChange={(v) => setWorkHours({ lunchEnd: v })} />
              <span className="text-fg-mute">–</span>
              <TimePicker value={settings.workEnd} onChange={(v) => setWorkHours({ workEnd: v })} />
            </div>
          </div>
        </section>

        <section className="space-y-2.5 border-t border-line pt-3">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-fg-mute">{tr('pomodoro')}</h4>
          <Toggle label={tr('enablePomodoro')} checked={settings.pomodoro} onChange={(v) => updateSettings({ pomodoro: v })} />
          <label className="flex items-center justify-between gap-3 text-xs">
            <span className="text-fg-mute">{tr('workMin')}</span>
            <NumberStepper value={settings.workMinutes} min={1} max={180} onChange={(v) => updateSettings({ workMinutes: v })} />
          </label>
          <label className="flex items-center justify-between gap-3 text-xs">
            <span className="text-fg-mute">{tr('breakMin')}</span>
            <NumberStepper value={settings.breakMinutes} min={1} max={120} onChange={(v) => updateSettings({ breakMinutes: v })} />
          </label>
          <Toggle label={tr('phaseChime')} checked={settings.sound} onChange={(v) => updateSettings({ sound: v })} />
        </section>

        <ReminderSettings />

        <div className="flex justify-end border-t border-line pt-3">
          <Button size="sm" onClick={onClose}>{tr('done')}</Button>
        </div>
      </div>
    </Modal>
  );
}

function ReminderSettings() {
  const tr = useMessages(MESSAGES);
  const sdk = usePluginSdkFor('task-tracker');
  const { settings, updateSettings } = useClockify();
  const [test, setTest] = useState<'idle' | 'ok' | 'blocked'>('idle');
  const sendTest = async () => {
    const shown = await sdk.notify({ title: tr('testNotificationTitle'), body: tr('testNotificationBody') });
    setTest(shown ? 'ok' : 'blocked');
  };
  return (
    <section className="space-y-2.5 border-t border-line pt-3">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-fg-mute">{tr('reminders')}</h4>
      <Toggle
        label={tr('systemNotifications')}
        checked={settings.systemNotifications}
        onChange={(v) => updateSettings({ systemNotifications: v })}
      />
      <label className="flex items-center justify-between gap-3 text-xs">
        <span className="text-fg-mute">{tr('meetingReminder')}</span>
        <NumberStepper
          value={settings.meetingReminderMinutes}
          min={0}
          max={120}
          onChange={(v) => updateSettings({ meetingReminderMinutes: v })}
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" className="text-xs" onClick={() => { void sendTest(); }}>
          {tr('testNotification')}
        </Button>
        {test === 'ok' && <span className="text-[11px] text-ok">{tr('notificationsOk')}</span>}
      </div>
      {test === 'blocked' && <p className="text-[11px] text-warn">{tr('notificationsBlocked')}</p>}
      <p className="text-[11px] text-fg-mute">{tr('remindersHint')}</p>
    </section>
  );
}

export function ClockifySuite() {
  return (
    <ClockifyProvider>
      <JiraProvider>
        <SuiteInner />
      </JiraProvider>
    </ClockifyProvider>
  );
}
