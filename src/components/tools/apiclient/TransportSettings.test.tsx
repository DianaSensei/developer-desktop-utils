import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CurlReport } from './nativeTransport';

let isTauri = true;
const checkCurl = vi.fn();

vi.mock('@/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform')>()),
  getPluginSdk: () => ({ env: { isTauri } }),
}));
vi.mock('./nativeTransport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./nativeTransport')>()),
  checkCurl: (...a: unknown[]) => checkCurl(...a),
}));

import { TransportSetting } from './TransportSettings';

const report = (over: Partial<CurlReport> = {}): CurlReport => ({
  ok: true,
  path: '/usr/bin/curl',
  version: '8.5.0',
  tls: 'OpenSSL/3.0.13',
  os: 'linux',
  arch: 'x86_64',
  checks: [
    { id: 'found', status: 'pass', detail: '/usr/bin/curl' },
    { id: 'loopback', status: 'pass', detail: 'POST round-trip OK' },
  ],
  ...over,
});

const tab = (name: string) => screen.getByRole('tab', { name });

beforeEach(() => { isTauri = true; checkCurl.mockReset(); });

describe('TransportSetting', () => {
  it('switches to standard and native without checking curl', () => {
    const onChange = vi.fn();
    render(<TransportSetting value="standard" onChange={onChange} />);
    fireEvent.click(tab('Native'));
    expect(onChange).toHaveBeenCalledWith('native');
    expect(checkCurl).not.toHaveBeenCalled();
  });

  it('checks curl first and switches only when every check passes', async () => {
    checkCurl.mockResolvedValue(report());
    const onChange = vi.fn();
    render(<TransportSetting value="standard" onChange={onChange} />);
    fireEvent.click(tab('curl'));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('curl'));
    expect(checkCurl).toHaveBeenCalledTimes(1);
  });

  it('keeps the current engine and lists what failed when curl cannot be used', async () => {
    checkCurl.mockResolvedValue(report({
      ok: false,
      version: null,
      checks: [{ id: 'found', status: 'fail', detail: 'curl was not found on PATH' }],
    }));
    const onChange = vi.fn();
    render(<TransportSetting value="native" onChange={onChange} />);
    fireEvent.click(tab('curl'));
    expect(await screen.findByText('curl was not found on PATH')).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps the engine and shows the error when the check itself cannot run', async () => {
    checkCurl.mockRejectedValue('command not allowed');
    const onChange = vi.fn();
    render(<TransportSetting value="standard" onChange={onChange} />);
    fireEvent.click(tab('curl'));
    expect(await screen.findByText(/command not allowed/)).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('refuses native engines outside the desktop app', () => {
    isTauri = false;
    const onChange = vi.fn();
    render(<TransportSetting value="standard" onChange={onChange} />);
    fireEvent.click(tab('curl'));
    fireEvent.click(tab('Native'));
    expect(onChange).not.toHaveBeenCalled();
    expect(checkCurl).not.toHaveBeenCalled();
  });

  it('always lets you go back to standard', () => {
    isTauri = false;
    const onChange = vi.fn();
    render(<TransportSetting value="curl" onChange={onChange} />);
    fireEvent.click(tab('Standard'));
    expect(onChange).toHaveBeenCalledWith('standard');
  });
});
