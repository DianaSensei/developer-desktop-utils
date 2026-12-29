import { useEffect, useState } from 'react';
import { Check, Sparkles } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { AppLogo } from '@/components/AppLogo';
import { cn } from '@/lib/utils';
import { IS_MAC } from '@/lib/platform';
import { useOnboarding } from '@/contexts/OnboardingContext';
import { useFeatures } from '@/contexts/FeatureContext';
import { useLocale } from '@/contexts/LocaleContext';
import { ONBOARDING_TOOL_GROUPS } from '@/lib/onboardingToolGroups';

type Step = 'welcome' | 'tools' | 'done';
const STEPS: Step[] = ['welcome', 'tools', 'done'];

// Pre-check a group only when EVERY tool in it is already enabled — using
// `.some(...)` here used to pre-check a group from a single default-on tool
// (e.g. api-client) and then, on plain "Continue", force-enable+favorite the
// rest of that group's tools too (kafka-explorer, rabbit-client…) even though
// they default to off. Since 6 of the 7 groups have at least one default-on
// tool, that blanket-selected almost the entire catalog on a fresh install.
function selectedGroupsFromCurrentFeatures(isFeatureEnabled: (id: string) => boolean) {
  return new Set(
    ONBOARDING_TOOL_GROUPS.filter((g) => g.toolIds.every((id) => isFeatureEnabled(id))).map((g) => g.id)
  );
}

export function OnboardingFlow() {
  const { show, completed, close } = useOnboarding();
  const { toggleFeature, isFeatureEnabled } = useFeatures();
  const { t } = useLocale();
  const [step, setStep] = useState<Step>('welcome');
  // Pre-check groups that are ALREADY fully enabled, so re-opening from
  // Settings after customization doesn't look like a reset.
  const [selected, setSelected] = useState<Set<string>>(() => selectedGroupsFromCurrentFeatures(isFeatureEnabled));
  // What was ticked when the picker opened, so unticking a group can turn
  // its tools off (a reopen from Settings shows enabled groups ticked).
  const [initiallySelected, setInitiallySelected] = useState<Set<string>>(selected);

  // Re-sync on every open (not just first mount, since this component stays
  // mounted for the app's lifetime): a reopen from Settings skips straight to
  // the tool picker (already know the app) and reflects whatever's enabled
  // right now, not a stale snapshot from the very first time it was shown.
  useEffect(() => {
    if (!show) return;
    setStep(completed ? 'tools' : 'welcome');
    const current = selectedGroupsFromCurrentFeatures(isFeatureEnabled);
    setSelected(current);
    setInitiallySelected(current);
    // Only re-sync when the dialog transitions to open, not on every keystroke/toggle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show]);

  const stepIndex = STEPS.indexOf(step);

  const toggleGroup = (groupId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  // Enables the picked groups and disables groups the user unticked. It no
  // longer stars them: picking every group used to make all 22 tools
  // favorites, which left "Favorites" meaning nothing.
  const applySelection = () => {
    for (const group of ONBOARDING_TOOL_GROUPS) {
      if (selected.has(group.id)) {
        for (const toolId of group.toolIds) {
          if (!isFeatureEnabled(toolId)) toggleFeature(toolId);
        }
      } else if (initiallySelected.has(group.id)) {
        for (const toolId of group.toolIds) {
          if (isFeatureEnabled(toolId)) toggleFeature(toolId);
        }
      }
    }
    setStep('done');
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) close(); // Esc / overlay click behaves like Skip
  };

  return (
    <Dialog open={show} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-lg" hideClose>
        <div className="flex items-center justify-center gap-1.5" aria-hidden>
          {STEPS.map((s, i) => (
            <span
              key={s}
              className={cn(
                'h-1.5 rounded-full transition-all',
                i === stepIndex ? 'w-6 bg-acc' : 'w-1.5 bg-fg-mute/25'
              )}
            />
          ))}
        </div>

        {step === 'welcome' && (
          <>
            <DialogHeader className="items-center text-center">
              <AppLogo size={48} className="mb-2" />
              <DialogTitle className="text-lg">{t('onboarding.welcome.title')}</DialogTitle>
              <DialogDescription>
                {t('onboarding.welcome.description')}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="sm:justify-between">
              <Button variant="ghost" onClick={close}>{t('onboarding.skip')}</Button>
              {/* autoFocus: Enter should move forward, not skip (the dialog
                  would otherwise focus Skip, the first button). */}
              <Button autoFocus onClick={() => setStep('tools')}>{t('onboarding.start')}</Button>
            </DialogFooter>
          </>
        )}

        {step === 'tools' && (
          <>
            <DialogHeader>
              <DialogTitle>{t('onboarding.tools.title')}</DialogTitle>
              <DialogDescription>
                {t('onboarding.tools.description')}
              </DialogDescription>
            </DialogHeader>
            <div className="grid grid-cols-2 gap-2">
              {ONBOARDING_TOOL_GROUPS.map((group) => {
                const active = selected.has(group.id);
                const Icon = group.icon;
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => toggleGroup(group.id)}
                    aria-pressed={active}
                    className={cn(
                      'flex items-center gap-2 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors',
                      active
                        ? 'border-acc/50 bg-acc/10 text-fg'
                        : 'border-line hover:bg-bg-2/50 text-fg-mute hover:text-fg'
                    )}
                  >
                    <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-acc' : 'text-fg-mute')} />
                    <span className="min-w-0 flex-1 truncate font-medium">{t(group.labelKey)}</span>
                    {active && <Check className="h-3.5 w-3.5 shrink-0 text-acc" />}
                  </button>
                );
              })}
            </div>
            <DialogFooter className="sm:justify-between">
              <Button variant="ghost" onClick={close}>{t('onboarding.skip')}</Button>
              <Button autoFocus onClick={applySelection}>{t('onboarding.continue')}</Button>
            </DialogFooter>
          </>
        )}

        {step === 'done' && (
          <>
            <DialogHeader className="items-center text-center">
              <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-acc/10">
                <Sparkles className="h-6 w-6 text-acc" />
              </div>
              <DialogTitle className="text-lg">{t('onboarding.done.title')}</DialogTitle>
              <DialogDescription>
                {t('onboarding.done.before')} <span className="font-medium text-fg">?</span> {t('onboarding.done.after')}
              </DialogDescription>
              <p className="text-sm text-fg-mute">{t('onboarding.done.more', { shortcut: IS_MAC ? '⌘K' : 'Ctrl+K' })}</p>
            </DialogHeader>
            <DialogFooter>
              <Button autoFocus onClick={close} className="w-full">{t('onboarding.done.cta')}</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
