import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { usePluginSdkFor, usePluginState, useSecretState } from '@/platform';
import { SplitPane } from '@/components/ui/split-pane';
import { StatusChip } from '@/components/ui/status-chip';
import { ExplainBand } from '@/components/ui/explain-band';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { RevealInput } from '@/components/ui/reveal-input';
import { IconTurn } from '@/components/ui/icon-motion';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Lock, LockOpen, ArrowLeftRight, ArrowRightFromLine, ArrowLeftToLine, Check, X, KeyRound, KeySquare, Code, AlertTriangle, ShieldCheck, Workflow, FileCheck, ImageIcon, Fingerprint } from 'lucide-react';
import { PipelineTab } from './PipelineTab';
import { JwtDebugger } from './jwt/JwtDebugger';
import { KeyGenerator } from './keygen/KeyGenerator';
import { ChecksumTool } from './ChecksumTool';
import { ImageBase64Tool } from './ImageBase64Tool';
import { PasswordHash } from './PasswordHash';
import { ToolForm, ToolSection, ToolLabel, ToolHint } from '@/components/ui/tool-section';
import { Segmented } from '@/components/ui/segmented';
import { Callout } from '@/components/ui/callout';
import {
  ToolPane, PaneHeader, PaneTextarea, PaneActions, PaneButton, PaneCopyButton, PaneInputButton, ToolToolbar,
} from '@/components/ui/tool-layout';
import { EnvelopeFormatError, decryptAesGcm, encryptAesGcm, isAesGcmEnvelope } from '@/lib/aesGcm';
import { cn } from '@/lib/utils';
import { SectionLabel } from '@/components/ui/section-label';
import { useHandedText } from '@/hooks/useHandedText';
import { useQuickPaste, useQuickPasteHint } from '@/hooks/useQuickPaste';
import { useSplitLayout } from '@/hooks/useSplitLayout';
import { useInputHistory } from '@/hooks/useInputHistory';
import { Spinner } from '@/components/ui/spinner';
import { useMessages } from '@/contexts/LocaleContext';
import COMMON from '@/components/tools/common.messages';
import MESSAGES from '@/components/tools/EncodeHashEncrypt.messages';
import { ToggleChip } from '@/components/ui/toggle-chip';
import {
  CODECS, ALGORITHMS, HMAC_ALGORITHMS, ENCRYPT_ALGOS,
  computeHash, computeHmac, doEncrypt, doDecrypt,
  type AlgoId, type EncryptAlgo,
} from './encodeCore';

// ─── Types ────────────────────────────────────────────────────────────────────

type Tab = 'encode' | 'image' | 'hash' | 'jwt' | 'keys' | 'checksum' | 'password' | 'encrypt' | 'pipeline';
const TABS: readonly Tab[] = ['encode', 'image', 'hash', 'jwt', 'keys', 'checksum', 'password', 'encrypt', 'pipeline'];
type EncodeMode = 'encode' | 'decode';
type CryptoMode = 'encrypt' | 'decrypt';

// ─── Codecs, hashes, ciphers ──────────────────────────────────────────────────

// Pure logic lives in encodeCore.ts (shared with the Pipeline tab); re-exported
// so existing imports from this module keep working.
export * from './encodeCore';

// ─── Component ────────────────────────────────────────────────────────────────

export function EncodeHashEncrypt() {
  const m = useMessages(MESSAGES);
  const c = useMessages(COMMON);
  const quickPasteHint = useQuickPasteHint();
  const sdk = usePluginSdkFor('base64');
  // Top-level tab
  const [tab, setTab] = usePluginState<Tab>(sdk, 'codec:tab', 'encode', { legacyKey: 'devtool:codec:tab' });

  // `?tab=jwt` opens a tab directly: the old /jwt route and the ⌘K clipboard
  // suggestion for a copied token land here. Consumed once, then dropped
  // from the URL so a reload doesn't keep forcing it.
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    const wanted = new URLSearchParams(location.search).get('tab');
    if (!wanted) return;
    if ((TABS as readonly string[]).includes(wanted)) setTab(wanted as Tab);
    navigate({ pathname: location.pathname, search: '' }, { replace: true });
  }, [location.search, location.pathname, navigate, setTab]);

  // Encode tab
  const [input, setInput]           = usePluginState(sdk, 'codec:input', '', { legacyKey: 'devtool:codec:input' });
  const [algorithm, setAlgorithm]   = usePluginState(sdk, 'codec:algorithm', 'base64', { legacyKey: 'devtool:codec:algorithm' });
  const [encodeMode, setEncodeMode] = usePluginState<EncodeMode>(sdk, 'codec:mode', 'encode', { legacyKey: 'devtool:codec:mode' });

  // Hash tab
  const [hashInput, setHashInput]     = usePluginState(sdk, 'hash:hashInput', '', { legacyKey: 'devtool:hash:hashInput' });
  const [upperHex, setUpperHex]       = usePluginState(sdk, 'hash:upperHex', false, { legacyKey: 'devtool:hash:upperHex' });
  // Keys are credentials: they live in the encrypted vault, not in the
  // plain settings file (platform/secrets.ts migrates the old keys).
  const [hmacKey, setHmacKey]         = useSecretState(sdk, 'hmac-key', '');
  const [showHmacKey, setShowHmacKey] = useState(false);
  const [verifyAlgo, setVerifyAlgo]   = useState<AlgoId | null>(null);
  const [verifyValue, setVerifyValue] = useState('');

  // Encrypt tab
  // The text being encrypted is the secret itself; it belongs in the vault
  // with the key, not in the plain settings file.
  const [encryptInput, setEncryptInput] = useSecretState(sdk, 'encrypt-input', '');
  const [encryptKey, setEncryptKey]     = useSecretState(sdk, 'aes-key', '');
  const [cryptoMode, setCryptoMode]     = usePluginState<CryptoMode>(sdk, 'hash:aesMode', 'encrypt', { legacyKey: 'devtool:hash:aesMode' });
  const [encryptAlgo, setEncryptAlgo]   = usePluginState<EncryptAlgo>(sdk, 'hash:encryptAlgo', 'aes-gcm', { legacyKey: 'devtool:hash:encryptAlgo' });
  const [showKey, setShowKey]           = useState(false);

  // Hooks (always called; enabled param gates the listener)
  useQuickPaste(setInput,         tab === 'encode');
  useQuickPaste(setHashInput,     tab === 'hash');
  useQuickPaste(setEncryptInput,  tab === 'encrypt');
  // Pipeline tab manages its own quick-paste internally
  // Base64 or hex recognised by ⌘K: the wish is to read it, so decode it.
  useHandedText('base64:encode', (text, kind) => {
    if (kind === 'hex' || kind === 'base64') {
      setAlgorithm(kind);
      setEncodeMode('decode');
    }
    setInput(text.trim());
  });
  useInputHistory(input,         setInput,         tab === 'encode');
  useInputHistory(hashInput,     setHashInput,     tab === 'hash');
  useInputHistory(encryptInput,  setEncryptInput,  tab === 'encrypt');

  const deferredInput   = useDeferredValue(input);
  const deferredHash    = useDeferredValue(hashInput);
  const deferredEncrypt = useDeferredValue(encryptInput);

  // Encode computation
  const codec = useMemo(() => CODECS.find((c) => c.id === algorithm) ?? CODECS[0], [algorithm]);
  const { output: encodeOutput, error: encodeError } = useMemo(() => {
    if (!deferredInput) return { output: '', error: '' };
    try {
      const result = encodeMode === 'encode' ? codec.encode(deferredInput) : codec.decode(deferredInput);
      return { output: result, error: '' };
    } catch (err) {
      return { output: '', error: err instanceof Error ? err.message : m('conversionFailed') };
    }
  }, [deferredInput, codec, encodeMode]);

  const splitLayout = useSplitLayout(sdk);

  // Hash computation — all 9 algorithms
  const hashes = useMemo((): Record<AlgoId, string> => {
    if (!deferredHash) {
      return Object.fromEntries(ALGORITHMS.map((a) => [a.id, ''])) as Record<AlgoId, string>;
    }
    return Object.fromEntries(
      ALGORITHMS.map(({ id }) => {
        const v = computeHash(id, deferredHash);
        return [id, upperHex ? v.toUpperCase() : v];
      })
    ) as Record<AlgoId, string>;
  }, [deferredHash, upperHex]);

  // HMAC computation — only algorithms with a dedicated HmacXXX function
  const hmacs = useMemo((): Record<AlgoId, string> => {
    if (!deferredHash || !hmacKey) {
      return Object.fromEntries(ALGORITHMS.map((a) => [a.id, ''])) as Record<AlgoId, string>;
    }
    const computed = Object.fromEntries(
      HMAC_ALGORITHMS.map(({ id }) => {
        const v = computeHmac(id, deferredHash, hmacKey);
        return [id, upperHex ? v.toUpperCase() : v];
      })
    );
    return Object.fromEntries(
      ALGORITHMS.map((a) => [a.id, computed[a.id] ?? ''])
    ) as Record<AlgoId, string>;
  }, [deferredHash, hmacKey, upperHex]);

  // Encrypt/decrypt computation
  const selectedEncryptAlgo = useMemo(
    () => ENCRYPT_ALGOS.find((a) => a.id === encryptAlgo) ?? ENCRYPT_ALGOS[0],
    [encryptAlgo]
  );

  // AES-GCM is async (Web Crypto) and deliberately slow (600k PBKDF2
  // rounds), so the encrypt tab resolves in state rather than `useMemo`.
  // The crypto-js modes finish on the first tick; only GCM shows busy.
  const [cryptoResult, setCryptoResult] = useState<{ output: string; error: string }>({ output: '', error: '' });
  const [cryptoBusy, setCryptoBusy] = useState(false);

  useEffect(() => {
    if (!deferredEncrypt || !encryptKey) {
      setCryptoResult({ output: '', error: '' });
      setCryptoBusy(false);
      return;
    }

    if (encryptAlgo !== 'aes-gcm') {
      try {
        if (cryptoMode === 'encrypt') {
          setCryptoResult({ output: doEncrypt(encryptAlgo, deferredEncrypt, encryptKey), error: '' });
        } else {
          const text = doDecrypt(encryptAlgo, deferredEncrypt, encryptKey);
          setCryptoResult(text
            ? { output: text, error: '' }
            : { output: '', error: m('invalidKeyOrCipher') });
        }
      } catch {
        setCryptoResult({ output: '', error: m('decryptFailedKey') });
      }
      setCryptoBusy(false);
      return;
    }

    // Every keystroke restarts the derivation; `stale` drops the answer from a
    // run the user has already typed past, so results can't arrive out of order.
    let stale = false;
    setCryptoBusy(true);
    (async () => {
      try {
        const output = cryptoMode === 'encrypt'
          ? await encryptAesGcm(deferredEncrypt, encryptKey)
          : await decryptAesGcm(deferredEncrypt, encryptKey);
        if (!stale) setCryptoResult({ output, error: '' });
      } catch (err) {
        if (stale) return;
        setCryptoResult({
          output: '',
          error: err instanceof EnvelopeFormatError
            ? err.message
            : isAesGcmEnvelope(deferredEncrypt)
              // The tag failed, and the envelope really is ours — so it is the
              // passphrase or the message, and GCM cannot tell you which.
              ? m('wrongPassphrase')
              : m('decryptFailedPass'),
        });
      } finally {
        if (!stale) setCryptoBusy(false);
      }
    })();
    return () => { stale = true; };
  }, [deferredEncrypt, encryptKey, cryptoMode, encryptAlgo]);

  // Inline hash verification
  const verifyMatch = useMemo(() => {
    if (!verifyAlgo || !verifyValue.trim() || !hashes[verifyAlgo]) return null;
    return verifyValue.trim().toLowerCase() === hashes[verifyAlgo].toLowerCase();
  }, [verifyAlgo, verifyValue, hashes]);

  // Runs the result back the other way: it becomes the input and the
  // direction flips, to check a round trip without copying by hand.
  const [reuses, setReuses] = useState(0);
  const reuseResult = () => {
    setReuses((n) => n + 1);
    setInput(encodeOutput);
    setEncodeMode(encodeMode === 'encode' ? 'decode' : 'encode');
  };

  const toggleVerify = (id: AlgoId) => {
    if (verifyAlgo === id) { setVerifyAlgo(null); setVerifyValue(''); }
    else { setVerifyAlgo(id); setVerifyValue(''); }
  };

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="tool-full-height">

      {/* One toolbar with two rows (tabs, then the active tab's options)
          under a single background and border, instead of stacked bands. */}
      <ToolToolbar className="px-4 py-1.5 flex flex-col gap-1.5">
      <div className="flex min-w-0 items-center gap-3">
        <Segmented
          collapse
          value={tab}
          onValueChange={setTab}
          options={[
            { value: 'encode', label: m('tab.encode'), icon: Code },
            { value: 'image', label: m('tab.image'), icon: ImageIcon },
            { value: 'hash', label: m('tab.hash'), icon: Lock },
            { value: 'jwt', label: m('tab.jwt'), icon: KeyRound },
            { value: 'keys', label: m('tab.keys'), icon: KeySquare },
            { value: 'checksum', label: m('tab.checksum'), icon: FileCheck },
            { value: 'password', label: m('tab.password'), icon: Fingerprint },
            { value: 'encrypt', label: m('tab.encrypt'), icon: ArrowLeftRight },
            { value: 'pipeline', label: m('tab.pipeline'), icon: Workflow },
          ]}
          aria-label={m('tabLabel')}
        />
      </div>
        {tab === 'encode' && (
          <div className="flex flex-wrap items-center gap-3">
            <Select value={algorithm} onValueChange={setAlgorithm}>
              <SelectTrigger className="h-ctl w-44 text-xs rounded-sm"><SelectValue /></SelectTrigger>
              <SelectContent>
                {CODECS.map((c) => <SelectItem key={c.id} value={c.id}>{c.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Segmented
              value={encodeMode}
              onValueChange={setEncodeMode}
              size="sm"
              tone="quiet"
              options={[
                { value: 'encode', label: m('encode'), icon: ArrowRightFromLine },
                { value: 'decode', label: m('decode'), icon: ArrowLeftToLine },
              ]}
              aria-label={m('encodeModeLabel')}
            />
            <Button
              variant="outline"
              size="icon"
              onClick={reuseResult}
              disabled={!encodeOutput || !!encodeError}
              title={m('reuseResult')}
              aria-label={m('reuseResult')}
              className="text-fg-mute"
            >
              <IconTurn icon={ArrowLeftRight} turns={reuses} by={180} />
            </Button>
            <span className="text-xs text-fg-mute truncate hidden @lg:block">{m(`codec.${codec.id}` as 'codec.base64')}</span>
          </div>
        )}
      </ToolToolbar>

      {/* ── Encode tab ───────────────────────────────────────────────────────── */}
      {tab === 'encode' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden motion-safe:animate-view-in">
          <SplitPane
            direction="horizontal"
            {...splitLayout}
            minPanePx={260}
            first={(
              <ToolPane>
                <PaneHeader
                  label={c('input')}
                  hint={quickPasteHint}
                  action={<PaneInputButton value={input} onChange={setInput} />}
                />
                <PaneTextarea
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={encodeMode === 'encode' ? m('encodePlaceholder') : m('decodePlaceholder', { codec: codec.label })}
                  aria-label={c('input')}
                />
              </ToolPane>
            )}
            second={(
              <ToolPane>
                <PaneHeader
                  label={c('output')}
                  hint={encodeError ? <StatusChip tone="bad">{c('error')}</StatusChip> : undefined}
                  action={<PaneCopyButton value={encodeOutput} disabled={!encodeOutput} />}
                />
                {encodeError ? (
                  <div className="p-2"><ExplainBand tone="bad">{encodeError}</ExplainBand></div>
                ) : (
                  <PaneTextarea value={encodeOutput} readOnly placeholder={m('resultPlaceholder')} aria-label={c('output')} />
                )}
              </ToolPane>
            )}
          />
        </div>
      )}

      {/* ── Hash tab ─────────────────────────────────────────────────────────── */}
      {tab === 'hash' && (
        <ToolForm>

          <Callout tone="info" size="sm" icon={Lock} title={m('oneWay')}>
            {m('oneWayBody')}
          </Callout>

          <ToolSection>
            <ToolLabel>{m('inputText')}</ToolLabel>
            <ToolHint>{quickPasteHint}</ToolHint>
            <Textarea
              value={hashInput}
              onChange={(e) => setHashInput(e.target.value)}
              placeholder={m('hashPlaceholder')}
              className="min-h-[100px] font-mono text-sm"
            />
          </ToolSection>

          {/* Results header with uppercase toggle */}
          <div className="flex items-center justify-between">
            <SectionLabel size="sm">{m('hashResults')}</SectionLabel>
            <ToggleChip
              pressed={upperHex}
              onPressedChange={setUpperHex}
              title={upperHex ? m('toLower') : m('toUpper')}
              aria-label={m('toUpper')}
              className="px-2 font-mono"
            >
              {upperHex ? 'ABC' : 'abc'}
            </ToggleChip>
          </div>

          {/* One bordered list; the row actions are always visible, so they
              can be found without hovering. */}
          <div className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-card">
            {ALGORITHMS.map(({ id, label, bits, chars }) => {
              const value = hashes[id];
              const isVerifying = verifyAlgo === id;
              return (
                <div key={id}>
                  <div className="flex items-center gap-3 px-3 pt-1.5">
                    <div className="shrink-0 w-24">
                      <p className="text-xs font-semibold text-fg leading-none mb-0.5">{label}</p>
                      <p className="text-[11px] text-fg-mute">{m('bits', { n: bits })}</p>
                    </div>
                    <p className={cn('min-w-0 flex-1 select-all break-all font-mono text-xs', value ? 'text-fg' : 'text-fg-mute')}>
                        {value || m('hexChars', { n: chars })}
                      </p>
                    <PaneActions>
                      <PaneButton disabled={!value} onClick={() => toggleVerify(id)} title={m('verifyHash')} aria-pressed={isVerifying} className={cn(isVerifying && 'bg-acc-tint text-acc-ink')}>
                        <ShieldCheck className="h-3.5 w-3.5" />
                        {m('verifyShort')}
                      </PaneButton>
                      <PaneCopyButton value={value} disabled={!value} />
                    </PaneActions>
                  </div>
                  <p className="text-[11px] text-fg-mute px-3 pb-2">{m(`hash.${id}` as 'hash.md5')}</p>
                  {isVerifying && (
                    <div className="px-3 pb-3 border-t border-line-soft pt-2.5 space-y-2">
                      <p className="text-[11px] text-fg-mute font-medium">{m('verifyLabel', { algo: label })}</p>
                      <div className="flex items-center gap-2">
                        <Input
                          value={verifyValue}
                          onChange={(e) => setVerifyValue(e.target.value)}
                          placeholder={m('comparePlaceholder')}
                          className="h-ctl font-mono text-xs flex-1"
                          autoFocus
                        />
                        {verifyValue.trim() && verifyMatch !== null && (
                          <div className={cn(
                            'flex items-center gap-1 text-xs font-medium shrink-0 motion-safe:animate-pop-in',
                            verifyMatch ? 'text-ok' : 'text-bad'
                          )}>
                            {verifyMatch
                              ? <><Check className="h-3.5 w-3.5" /> {m('match')}</>
                              : <><X className="h-3.5 w-3.5" /> {m('noMatch')}</>
                            }
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* HMAC section (7 algorithms — SHA-3 excluded, no per-length HmacSHA3) */}
          <ToolSection>
            <div className="flex items-center gap-1.5">
              <KeyRound className="h-3.5 w-3.5 text-fg-mute" />
              <ToolLabel>{m('hmacTitle')}</ToolLabel>
            </div>
            <ToolHint>{m('hmacHint')}</ToolHint>
            <RevealInput
              revealed={showHmacKey}
              onRevealedChange={setShowHmacKey}
              showLabel={m('showHmacKey')}
              hideLabel={m('hideHmacKey')}
              value={hmacKey}
              onChange={(e) => setHmacKey(e.target.value)}
              placeholder={m('hmacPlaceholder')}
              className="h-ctl text-sm font-mono"
            />
            {hmacKey ? (
              <div className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-card">
                {HMAC_ALGORITHMS.map(({ id, label, bits, chars }) => {
                  const value = hmacs[id];
                  return (
                    <div key={id} className="flex items-center gap-3 px-3 py-1.5">
                      <div className="shrink-0 w-28">
                        <p className="text-xs font-semibold text-fg leading-none mb-0.5">HMAC-{label}</p>
                        <p className="text-[11px] text-fg-mute">{m('bits', { n: bits })}</p>
                      </div>
                      <p className={cn('min-w-0 flex-1 select-all break-all font-mono text-xs', value ? 'text-fg' : 'text-fg-mute')}>
                        {value || m('hexChars', { n: chars })}
                      </p>
                      <PaneCopyButton value={value} disabled={!value} />
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-fg-mute py-1">
                {m('hmacEmpty')}
              </p>
            )}
          </ToolSection>
        </ToolForm>
      )}

      {/* ── Image ↔ Base64 tab ───────────────────────────────────────────────── */}
      {tab === 'image' && (
        <div className="flex-1 min-h-0 motion-safe:animate-view-in">
          <ImageBase64Tool />
        </div>
      )}

      {/* ── JWT tab (the former JWT Debugger tool) ───────────────────────────── */}
      {tab === 'jwt' && (
        <div className="flex-1 min-h-0 motion-safe:animate-view-in">
          <JwtDebugger />
        </div>
      )}

      {/* ── Keys tab (key / secret generator) ───────────────────────────────── */}
      {tab === 'keys' && <KeyGenerator />}

      {/* ── Checksum (file hash) tab ─────────────────────────────────────────── */}
      {tab === 'checksum' && (
        <div className="flex-1 min-h-0 motion-safe:animate-view-in">
          <ChecksumTool />
        </div>
      )}

      {/* ── Password (bcrypt / Argon2) tab ───────────────────────────────────── */}
      {tab === 'password' && (
        <div className="flex-1 min-h-0 motion-safe:animate-view-in">
          <PasswordHash />
        </div>
      )}

      {/* ── Pipeline tab ─────────────────────────────────────────────────────── */}
      {tab === 'pipeline' && <PipelineTab active={tab === 'pipeline'} />}

      {/* ── Encrypt tab ──────────────────────────────────────────────────────── */}
      {tab === 'encrypt' && (
        <ToolForm>

          {/* Algorithm + mode row */}
          <div className="flex items-center gap-3 flex-wrap">
            <Select value={encryptAlgo} onValueChange={(v) => setEncryptAlgo(v as EncryptAlgo)}>
              <SelectTrigger className="h-ctl w-44 text-xs rounded-sm"><SelectValue /></SelectTrigger>
              <SelectContent>
                {ENCRYPT_ALGOS.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    <span className="flex items-center gap-2">
                      {a.weak && <AlertTriangle className="h-3 w-3 shrink-0 text-warn" />}
                      {a.family === 'webcrypto' && <ShieldCheck className="h-3 w-3 shrink-0 text-ok" />}
                      {a.label}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Segmented
              value={cryptoMode}
              onValueChange={setCryptoMode}
              size="sm"
              tone="quiet"
              options={[
                { value: 'encrypt', label: m('encrypt'), icon: Lock },
                { value: 'decrypt', label: m('decrypt'), icon: LockOpen },
              ]}
              aria-label={m('cryptoModeLabel')}
            />
          </div>

          {/* One banner per mode, saying the thing that actually matters about it.
              Every crypto-js mode carries the same caveat, because it is the same
              caveat: they are here so you can exchange ciphertext with a crypto-js
              caller, not because they are a good way to protect something. */}
          {selectedEncryptAlgo.family === 'webcrypto' ? (
            <Callout tone="success" size="sm" icon={ShieldCheck} title={m('authenticated')}>
              {m(`cipher.${selectedEncryptAlgo.id}` as 'cipher.aes-gcm')}
            </Callout>
          ) : (
            <Callout
              tone="warning"
              size="sm"
              icon={selectedEncryptAlgo.weak ? undefined : ArrowLeftRight}
              title={selectedEncryptAlgo.weak
                ? m('insecureInterop')
                : m('interopOnly')}
            >
              {selectedEncryptAlgo.weak && (
                <>
                  {m('ecbWarning')}{' '}
                </>
              )}
              {m('cryptojsWarningBefore')} <span className="font-mono">MD5</span>{m('cryptojsWarningMid')}{' '}
              <span className="font-medium text-fg">AES-256 GCM</span> {m('cryptojsWarningAfter')}
            </Callout>
          )}

          <ToolSection>
            <ToolLabel>{m('encryptionKey')}</ToolLabel>
            <ToolHint>{m('strongPassphrase')}</ToolHint>
            <RevealInput
              revealed={showKey}
              onRevealedChange={setShowKey}
              showLabel={m('showPassphrase')}
              hideLabel={m('hidePassphrase')}
              value={encryptKey}
              onChange={(e) => setEncryptKey(e.target.value)}
              placeholder={m('passphrasePlaceholder')}
              className="h-ctl text-sm font-mono"
            />
          </ToolSection>

          <ToolSection>
            <ToolLabel>{cryptoMode === 'encrypt' ? m('plaintext') : m('ciphertext')}</ToolLabel>
            <ToolHint>{quickPasteHint}</ToolHint>
            <Textarea
              value={encryptInput}
              onChange={(e) => setEncryptInput(e.target.value)}
              placeholder={cryptoMode === 'encrypt' ? m('encryptPlaceholder') : m('decryptPlaceholder')}
              className="min-h-[100px] font-mono text-sm"
            />
          </ToolSection>

          {(cryptoBusy || cryptoResult.output || cryptoResult.error) && (
            <ToolSection>
              <div className="flex items-center justify-between">
                <ToolLabel>{cryptoMode === 'encrypt' ? m('ciphertext') : m('plaintext')}</ToolLabel>
                {cryptoBusy
                  ? (
                    // 600k PBKDF2 rounds take a beat; say so rather than leaving
                    // the previous answer on screen looking current.
                    <span className="flex items-center gap-1.5 text-[11px] text-fg-mute">
                      <Spinner size="xs" />
                      {m('derivingKey')}
                    </span>
                  )
                  : cryptoResult.output && (
                    <PaneCopyButton value={cryptoResult.output} />
                  )}
              </div>
              {cryptoResult.error && !cryptoBusy ? (
                <div className="px-3 py-2.5 bg-bad/8 border border-bad/20 rounded-lg">
                  <p className="text-sm text-bad">{cryptoResult.error}</p>
                </div>
              ) : (
                <Textarea
                  value={cryptoBusy ? '' : cryptoResult.output}
                  readOnly
                  placeholder={cryptoBusy ? m('working') : undefined}
                  className="min-h-[80px] font-mono text-xs"
                />
              )}
            </ToolSection>
          )}
        </ToolForm>
      )}

    </div>
  );
}
