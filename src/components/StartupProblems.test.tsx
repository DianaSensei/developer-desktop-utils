import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LocaleProvider } from '@/contexts/LocaleContext';
import { storageSet } from '@/lib/persistentStore';

const state = vi.hoisted(() => ({
  vaultError: null as string | null,
  status: { encrypted: true, keyMode: 'keychain', readable: false, error: 'still locked' as string | null },
  reset: 0,
}));

vi.mock('@/platform', () => ({
  vaultStartupError: () => state.vaultError,
  vaultStatus: async () => state.status,
  resetVault: async () => { state.reset++; },
}));

import { StartupProblems } from './StartupProblems';

const show = () => render(<LocaleProvider><StartupProblems /></LocaleProvider>);

beforeEach(() => {
  storageSet('devtool-locale', 'en');
  state.vaultError = null;
  state.reset = 0;
});

describe('StartupProblems', () => {
  it('shows nothing when the app started normally', () => {
    show();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('explains a vault that did not open; trying again shows what still fails', async () => {
    state.vaultError = 'keychain locked';
    show();
    expect(screen.getByText('keychain locked')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByText('still locked')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('deletes the old vault only after a second confirmation', async () => {
    state.vaultError = 'keychain locked';
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Create a new vault…' }));
    expect(state.reset).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Delete and create new' }));
    await waitFor(() => expect(state.reset).toBe(1));
  });
});
