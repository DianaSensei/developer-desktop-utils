import type { ReactNode } from 'react';
import {
  Send, Braces, ShieldCheck, Code2, FolderTree, Keyboard,
  Play, Filter, FileCode2, Ban, ListChecks, Lightbulb, AlertTriangle,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { MOD_KEY } from '@/lib/platform';
import { useLocale } from '@/contexts/LocaleContext';
import type { TranslationKey } from '@/lib/i18n';

// Per-tool "how to use" guides shown by the header help (?) button. Tools listed
// here get a hand-written guide; any tool not listed falls back to a generic
// guide built from its description plus the shared tool conventions.

const mod = MOD_KEY;

export function GuideSection({
  icon: Icon, title, tone, children,
}: { icon: typeof Send; title: ReactNode; tone?: 'caveat'; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="flex items-center gap-2 text-xs font-semibold text-fg">
        <Icon className={cn('h-3.5 w-3.5', tone === 'caveat' ? 'text-warn' : 'text-acc-ink')} />
        {title}
      </h3>
      <div className="space-y-1 pl-5 text-xs leading-relaxed text-fg-mute">{children}</div>
    </section>
  );
}

function Key({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line bg-bg-2 px-1 py-0.5 font-mono text-[11px] text-fg">{children}</kbd>;
}
function Tok({ children }: { children: ReactNode }) {
  return <code className="rounded bg-bg-2 px-1 text-[11px] text-fg">{children}</code>;
}
function Var({ children }: { children: ReactNode }) {
  return <code className="rounded-xs bg-ok-tint px-1 text-[11px] text-ok">{children}</code>;
}

// Compact bullet list under a section heading.
function List({ items, tone }: { items: ReactNode[]; tone?: 'caveat' }) {
  return (
    <ul className={cn('list-disc space-y-1 pl-4', tone === 'caveat' && 'marker:text-warn')}>
      {items.map((it, i) => <li key={i}>{it}</li>)}
    </ul>
  );
}

// Translated text inside the guide constants below. TOOL_GUIDES is built
// once at import, so a plain t() call would freeze the locale; a component
// reads it when the guide renders.
function Tr({ k }: { k: TranslationKey }) {
  const { t } = useLocale();
  return <>{t(k)}</>;
}

// Most tools follow the same shape: how to use, things to know, and heads-up.
function makeGuide(g: { use: ReactNode[]; know?: ReactNode[]; caveat?: ReactNode[] }): ReactNode {
  return (
    <>
      <GuideSection icon={ListChecks} title={<Tr k="guide.howToUse" />}><List items={g.use} /></GuideSection>
      {g.know && <GuideSection icon={Lightbulb} title={<Tr k="guide.goodToKnow" />}><List items={g.know} /></GuideSection>}
      {g.caveat && <GuideSection icon={AlertTriangle} title={<Tr k="guide.headsUp" />} tone="caveat"><List items={g.caveat} tone="caveat" /></GuideSection>}
    </>
  );
}

// Generic guide for tools without a dedicated entry: their own description plus
// the conventions shared across the app's tools.
export function GenericGuide({ description }: { description: string }) {
  const { t } = useLocale();
  return (
    <>
      {description && <p className="text-xs leading-relaxed text-fg-mute">{description}</p>}
      <GuideSection icon={Lightbulb} title={t('guide.goodToKnow')}>
        <List items={[
          t('guide.generic.live'),
          <>{t('guide.generic.pasteBefore')} <Key>{mod}</Key>+<Key>V</Key>; {t('guide.generic.undo')} <Key>{mod}</Key>+<Key>Z</Key> / <Key>{mod}</Key>+<Key>⇧</Key>+<Key>Z</Key>.</>,
          t('guide.generic.copy'),
          t('guide.generic.saved'),
          t('guide.generic.local'),
        ]} />
      </GuideSection>
    </>
  );
}

export const TOOL_GUIDES: Record<string, ReactNode> = {
  // ── Complex tools: richer multi-topic guides ────────────────────────────────
  'api-client': (
    <>
      <GuideSection icon={Send} title="Send a request">
        <p>Pick a method, type the URL, and click <strong className="text-fg">Send</strong> (or <Key>{mod}</Key>+<Key>↵</Key>). The response — status, time, size, headers, and a pretty-printed body — shows below it. The button at the top right puts the two side by side.</p>
        <p>The tabs are the ones Postman has: <strong className="text-fg">Params, Authorization, Headers, Body, Scripts</strong> and <strong className="text-fg">Settings</strong> for the request; <strong className="text-fg">Body, Cookies, Headers</strong> and <strong className="text-fg">Test Results</strong> for the response. The Headers tab can also list the headers added automatically, with where each comes from.</p>
        <p>In the desktop app requests go through Rust, so there’s no browser CORS restriction — you can call any API.</p>
        <p>The magnifying-glass icon above the response body opens a find/replace panel (or press <Key>{mod}</Key>+<Key>F</Key> with the body focused) — next/previous, match case, regex, and whole-word, same as the request editors.</p>
      </GuideSection>
      <GuideSection icon={Braces} title="Variables">
        <p>Use <Var>{'{{name}}'}</Var> anywhere — URL, query, headers, body, or auth. A token turns <span className="text-ok">green</span> when it resolves in the current context and <span className="text-bad">red</span> when it doesn’t; hover to see its value. In the Key/Value tables (query, path, headers, url-encoded and form-data bodies) a <strong className="text-fg">Resolved</strong> column appears as soon as any row uses a token, showing what each one is worth right now — and naming, in red, any token nothing defines, which would otherwise be sent literally. Tables past a handful of rows also get their own filter box.</p>
        <p>Two environment pickers, top-right: a <strong className="text-fg">Collection</strong> one (scoped to one collection, follows whichever one the active request belongs to) and a <strong className="text-fg">Global</strong> one (applies everywhere, unaffected by which collection is active) — both can be active at once. Scripts write straight into a persisted store with <Tok>dt.setCollectionVar()</Tok> or <Tok>dt.setEnvVar(name, value, 'collection' | 'global')</Tok>.</p>
        <p>Postman's generated values work anywhere a variable does: <Var>{'{{$guid}}'}</Var>, <Var>{'{{$timestamp}}'}</Var>, <Var>{'{{$isoTimestamp}}'}</Var>, <Var>{'{{$randomInt}}'}</Var>, <Var>{'{{$randomEmail}}'}</Var> and more. Type <Var>{'{{$'}</Var> to list them.</p>
        <p>Variables come from four places — the active Collection environment, the active Global environment, Collection Variables, and the Vault — each with its own editor. When a name is defined in more than one: the Collection environment wins, then the Global environment, then Collection Variables; Vault entries are referenced as <Var>{'{{vault.name}}'}</Var> and never collide with the rest. The eye icon next to the environment pickers shows every one currently in scope, grouped by source, with a link straight to each editor.</p>
      </GuideSection>
      <GuideSection icon={Code2} title="Body & auth">
        <p>Body types: form-data (with file upload), x-www-form-urlencoded, raw (Text, JSON, XML, SPARQL), binary, or GraphQL. <strong className="text-fg">Beautify</strong> formats JSON.</p>
        <p>Auth: Bearer, Basic, Digest, API key, or OAuth2 — or <strong className="text-fg">Inherit auth from parent</strong>, which uses the folder's or collection's.</p>
        <p>Right-click a collection or folder → <strong className="text-fg">Settings…</strong> to set headers, scripts, and auth shared by every request inside it. A request's own header with the same name overrides the inherited one; an inner folder's overrides its collection's.</p>
      </GuideSection>
      <GuideSection icon={ShieldCheck} title="Scripts, tests & cookies">
        <p>The <strong className="text-fg">Scripts</strong> tab has the pre-request script, the post-response script and the tests with their assertions (a Bruno-shaped <Tok>dt</Tok>/<Tok>req</Tok>/<Tok>res</Tok> API — same variable/flow-control surface as Bruno's own <Tok>bru</Tok>, under this app's own name instead — with a Postman <Tok>pm.*</Tok>/<Tok>postman.*</Tok> shim for imported Postman scripts). Collection/folder scripts are inherited.</p>
        <p>Scripts get <Tok>dt.setEnvVar</Tok>/<Tok>getEnvVar</Tok>/<Tok>setCollectionVar</Tok>/<Tok>getCollectionVar</Tok>, <Tok>dt.interpolate()</Tok> to expand <Var>{'{{tokens}}'}</Var>, and <Tok>dt.sleep(ms)</Tok>. <Tok>req</Tok> can rewrite the URL, method, headers, query params, and per-request timeout/redirect settings before the send. Assertions use a chai subset — <Tok>expect().to.deep.equal</Tok>, <Tok>.oneOf</Tok>, <Tok>.closeTo</Tok>, <Tok>.keys</Tok>, <Tok>.throw</Tok> — or the named <Tok>assert.*</Tok> helpers.</p>
        <p>A failing script names which one failed and the line it failed on, and the rest still run — so your tests report even when a post-response script throws.</p>
        <p>Scripts run in a sandbox off the main thread, so a runaway loop can’t freeze the app — it’s stopped once it passes the script timeout (Settings → Configuration → API Client). That sandbox has no access to the app’s own window or storage.</p>
        <p>Set-Cookie responses are captured into a per-domain jar (toggle in the status bar) and re-sent automatically.</p>
      </GuideSection>
      <GuideSection icon={FileCode2} title="Scripting reference">
        <p><strong className="text-fg">Execution order</strong> for one send: inherited pre-request scripts (collection, then folder, outer to inner) → the request's own pre-request script → the HTTP send → the request's own post-response script → inherited post-response scripts → the test script → declarative assertions. A pre-request failure stops the send entirely (a request built by a script that threw isn't worth sending); a post-response/test/assertion failure is recorded and everything after it still runs, so one broken test never hides the rest.</p>
        <p><strong className="text-fg">Globals available</strong>: <Tok>dt</Tok> (variables + flow control, above), <Tok>req</Tok> (pre-request only — mutate the outgoing request), <Tok>res</Tok> (post-response/test/assert only — read the response), <Tok>pm</Tok>/<Tok>postman</Tok> (Postman-compatibility shim over the same <Tok>dt</Tok>/<Tok>req</Tok>/<Tok>res</Tok> data), <Tok>test(name, fn)</Tok> + <Tok>expect(actual)</Tok> (chai-style BDD), <Tok>assert</Tok> (chai <Tok>assert</Tok> style), and <Tok>console.*</Tok> (captured as script logs, visible per-request).</p>
        <p><strong className="text-fg">require(name)</strong> pulls in a small curated set of bundled libraries — never <Tok>require(anything)</Tok>, only these: <Tok>crypto-js</Tok>, <Tok>uuid</Tok>, <Tok>nanoid</Tok>, <Tok>lodash</Tok>, <Tok>jwt-decode</Tok>, <Tok>dayjs</Tok>, <Tok>jose</Tok>, <Tok>jsonwebtoken</Tok>, <Tok>ajv</Tok>, <Tok>xml2js</Tok>, <Tok>cheerio</Tok> — the same set Postman's and Bruno's own script sandboxes bundle. <Tok>jose</Tok> and <Tok>jsonwebtoken</Tok> generate real JWS/JWT signatures — HMAC (HS256/384/512), RSA (RS256/384/512, PS256/384/512), ECDSA (ES256/384/512), and EdDSA — using the browser's Web Crypto API. <Tok>jsonwebtoken</Tok> here is a same-shaped stand-in for the real npm package (which needs Node's <Tok>crypto</Tok>/<Tok>Buffer</Tok> and can't run in this app at all): its <Tok>sign()</Tok>/<Tok>verify()</Tok> must be <Tok>await</Tok>ed, and <Tok>verify()</Tok> requires an explicit <Tok>algorithms</Tok> list rather than trusting the token's own header. <Tok>ajv</Tok> schema-validates a JSON response (<Tok>new (require('ajv'))().compile(schema)</Tok>), <Tok>xml2js</Tok> parses an XML/SOAP response into an object, and <Tok>cheerio</Tok> queries/scrapes an HTML response with a jQuery-like API.</p>
        <p><strong className="text-fg">Deliberately off-limits to scripts</strong>: the Vault (<Tok>store.vault</Tok>) never enters any script's scope, so a script — or one pasted in from an untrusted collection — can't read or exfiltrate a secret it was never given; secret-flagged environment variables get the same treatment. Declarative assertions are a restricted expression grammar (property paths, one method call, literals, arithmetic/comparison/logical operators) rather than real JS, so an imported collection's Assert rows can't run arbitrary code even before you've decided whether to trust its scripts.</p>
        <p><strong className="text-fg">MCP</strong>: an MCP client (Claude Code, Claude Desktop) can inspect and drive this exact tool — list/edit collections, requests, scripts, environments, and actually send a request through the same engine the Send button uses. By default it only answers while this tool is the one on screen; turn on <strong className="text-fg">Settings → MCP → Background MCP bridge</strong> to let it answer regardless of which tool you're looking at. Ask the MCP client to call <Tok>get_scripting_reference</Tok> for this same rundown in machine-readable form, including the exact <Tok>bru</Tok>→<Tok>dt</Tok> naming note above.</p>
      </GuideSection>
      <GuideSection icon={Play} title="Runner">
        <p>Right-click a collection or folder → <strong className="text-fg">Run</strong> to execute its requests in order, with iterations, a delay, parallel mode, and tag filters.</p>
        <p>Bind a CSV or JSON <strong className="text-fg">data file</strong> to drive one iteration per row. CSV files may be comma-, semicolon-, or tab-separated (detected automatically) and may carry an Excel byte-order mark. The Runner shows each column beside the <Var>{'{{variable}}'}</Var> it binds and a sample value, marks columns no request references as <strong className="text-fg">unused</strong>, and warns about variables the run needs that neither the file nor your environment supplies.</p>
        <p><strong className="text-fg">Flow control</strong>: call <Tok>dt.setNextRequest("Login")</Tok> (or <Tok>pm.execution.setNextRequest</Tok> / <Tok>postman.setNextRequest</Tok>) from a script to jump to another request by name, or pass <Tok>null</Tok> to end the iteration early. Jumps are shown under the row that made them, so retry loops and conditional paths are visible in the results.</p>
        <p><strong className="text-fg">Require HTTP 2xx</strong> is on by default: every request gets a built-in check, so anything that isn’t 2xx — a redirect, a 404, no response at all — counts as failed and is reported like an assertion, without writing a test for it. Turn it off if redirects or error codes are expected outcomes for your collection.</p>
        <p>Other advanced options: <strong className="text-fg">stop the run on the first failure</strong>, and turn off <strong className="text-fg">save responses</strong> for long runs you don’t need to inspect afterwards (it defaults off above 2,000 data rows, so a very large run can’t exhaust memory — statistics still cover every row).</p>
        <p>Results show a live progress bar, wall-clock duration, average response time, total data received, an <strong className="text-fg">HTTP 2xx</strong> tally counted separately from assertions, and a per-status-code breakdown with min/avg/max timing — collected for every execution even when responses aren’t saved. Click a status code to jump to an iteration that returned it, or switch to <strong className="text-fg">By request</strong> to see every iteration rolled up per request: runs, HTTP 2xx, pass/fail and that request’s own response codes. Filter by passed/failed, or <strong className="text-fg">Export</strong> the run as CSV (one row per executed request, with the data-file columns that produced it) or as a JSON report: options used, summary counts, timings, per-request tests, console output, iteration data, and response bodies when kept. Either format can be exported <strong className="text-fg">failures only</strong>, which is usually what you want after a run over a large data file; both are written to disk in pieces, so even a very large run exports without loading the whole report into memory.</p>
        <p><strong className="text-fg">Stop</strong> aborts the request in flight. Runner results stay in the Runner and don’t crowd out your History.</p>
      </GuideSection>
      <GuideSection icon={FolderTree} title="Organize, import & export">
        <p>Group requests into collections and folders in the left sidebar; open several in tabs — each remembers the tab you were working in. Drag a request or folder to reorder it, drop it onto another folder or collection to move it there, or hold <Key>Alt</Key> while dragging to copy it instead — the drop target highlights green in copy mode, blue in move mode.</p>
        <p>Opening a request always expands its collection and folders if they were collapsed and scrolls it into view — a folder or collection you collapse while still working inside it gets a small dot instead, so you never lose track of where the open request lives.</p>
        <p><strong className="text-fg">History</strong> records every send you make by hand, grouped by day and searchable by URL, method or status, with an <strong className="text-fg">All / OK / Failed</strong> filter. Selecting an entry shows what was actually sent — general, query, path params, headers and body — and the captured response, as two switchable views rather than stacked. <Tok>↗</Tok> reopens any past send as a new request.</p>
        <p><strong className="text-fg">Import</strong>, at the top of the sidebar, takes a <strong className="text-fg">Postman</strong> collection (v2.1 or v2.0, with its variables, auth and scripts) or environment, an <strong className="text-fg">OpenAPI 3.x / Swagger 2.0</strong> spec (JSON or YAML), or a <strong className="text-fg">cURL</strong> command; export the collection or generate a code snippet with the <Tok>{'</>'}</Tok> button.</p>
        <p>An OpenAPI import turns each operation into a request, folders them by <strong className="text-fg">tag</strong>, prefixes every URL with a <Var>{'{{baseUrl}}'}</Var> variable from <Tok>servers</Tok>, pre-fills params and a body from the schema’s examples, and maps security schemes to auth with the secrets left as collection variables to fill in. Anything with no equivalent here is listed above the tree instead of dropped silently.</p>
        <p>If an imported collection carries <strong className="text-fg">scripts</strong>, they’d run the next time you press Send — so the import pauses and shows you each one and its source. Choose <strong className="text-fg">Import without scripts</strong> to keep the requests and drop the executable parts, or import them as-is if you trust the source.</p>
      </GuideSection>
      <GuideSection icon={Keyboard} title="Shortcuts">
        <p><Key>{mod}</Key>+<Key>↵</Key> send · <Key>{mod}</Key>+<Key>T</Key> new request · <Key>{mod}</Key>+<Key>D</Key> duplicate · <Key>{mod}</Key>+<Key>O</Key> import · <Key>{mod}</Key>+<Key>L</Key> URL · <Key>{mod}</Key>+<Key>P</Key> go to request · <Key>{mod}</Key>+<Key>E</Key> environments · <Key>{mod}</Key>+<Key>W</Key> close tab</p>
        <p>In the sidebar: arrows move, open and close · <Key>↵</Key> open · <Key>F2</Key> rename · <Key>Delete</Key> delete</p>
      </GuideSection>
    </>
  ),

  'mock-server': (
    <>
      <GuideSection icon={Play} title="Start the server">
        <p>Choose a host and port and click <strong className="text-fg">Start</strong>. <strong className="text-fg">Local</strong> binds both IPv4 and IPv6, so <Tok>http://localhost:&lt;port&gt;</Tok> works from any client (browser, curl, the API Client). Pick <Tok>0.0.0.0</Tok> to expose it to your LAN.</p>
        <p>Edits apply live while the server runs — no restart needed.</p>
      </GuideSection>
      <GuideSection icon={Filter} title="Define stubs">
        <p>Each stub matches on <strong className="text-fg">method</strong> + <strong className="text-fg">path</strong>. Paths support <Tok>:param</Tok> captures and <Tok>*</Tok> wildcards (e.g. <Tok>/users/:id</Tok>); method <Tok>ANY</Tok> matches every verb.</p>
        <p>Add <strong className="text-fg">matchers</strong> to also require a query param, header, path param, or body — by <Tok>equals</Tok>, <Tok>contains</Tok>, <Tok>regex</Tok>, or <Tok>exists</Tok>. A body matcher can target the whole body or a JSON field path like <Tok>user.name</Tok>.</p>
        <p>Stubs are tried top to bottom — <strong className="text-fg">first match wins</strong>, so order matters. Reorder with the ▲▼ buttons.</p>
      </GuideSection>
      <GuideSection icon={FileCode2} title="Responses">
        <p><strong className="text-fg">Static</strong>: a status, headers, and body. Text/JSON bodies support templates like <Tok>{'{{path.id}}'}</Tok>, <Tok>{'{{request.query.x}}'}</Tok>, <Tok>{'{{uuid}}'}</Tok>, <Tok>{'{{now.iso}}'}</Tok>. Body type <strong className="text-fg">File</strong> serves base64 bytes as a download.</p>
        <p><strong className="text-fg">Script</strong>: a sandboxed Rhai script gets <Tok>req</Tok> and returns a string or <Tok>{'#{ status, headers, body }'}</Tok>. Preview it with <strong className="text-fg">Test script</strong>.</p>
      </GuideSection>
      <GuideSection icon={Ban} title="No-match response">
        <p>The pinned entry at the bottom of the stub list edits the response returned when nothing matches (default <Tok>404</Tok>).</p>
      </GuideSection>
      <GuideSection icon={ListChecks} title="Request log">
        <p>Incoming requests are logged live (method, path, status, timing) — even from another tab or a browser. Click an entry to inspect it and jump to the stub it matched.</p>
      </GuideSection>
      <GuideSection icon={Lightbulb} title="Tips">
        <p>Duplicate and reorder stubs from the list; copy the whole config as JSON or import it back for backup/sharing. Drag the dividers to resize the panels.</p>
      </GuideSection>
    </>
  ),

  // ── Standard tools ──────────────────────────────────────────────────────────
  'cron-generator': makeGuide({
    use: [
      'Pick the scheduler dialect (Linux, Quartz, or Spring) at the top.',
      'Type a cron expression, or build it field-by-field with the per-field inputs and suggestions.',
      'Apply a preset (every minute, hourly, daily…) as a starting point.',
      'Read the plain-English explanation to confirm what it will do.',
      'Check “Next runs”: the next five fire times in your local time zone.',
    ],
    know: [
      'Linux uses 5 fields; Quartz 6–7 (adds seconds + optional year); Spring uses 6.',
      <>Each field takes ranges (<Tok>9-17</Tok>), lists (<Tok>1,15</Tok>), steps (<Tok>*/5</Tok>) and aliases (<Tok>JAN</Tok>, <Tok>MON</Tok>).</>,
      <>Quartz/Spring also support <Tok>?</Tok>, <Tok>L</Tok>, <Tok>W</Tok> and <Tok>#</Tok> for advanced day rules.</>,
    ],
    caveat: [
      'It explains the expression but does not simulate actual run times.',
      'Quartz/Spring warn when day-of-month and day-of-week are both set (ambiguous).',
    ],
  }),

  'text-transform': makeGuide({
    use: [
      'Choose a transformation from the dropdown (case changes, single/multi-line, array, VN phone…).',
      'Paste text on the left; the result updates live on the right.',
      'For the single-/multi-line modes, set the characters to strip or the delimiters to split on.',
    ],
    know: [
      '“Array” outputs a JSON array; case modes treat _ and - as word boundaries.',
      'Case modes (camelCase, PascalCase, snake_case, CONSTANT_CASE, kebab-case, Title Case) convert each line on its own — paste a list of identifiers and get a list back.',
      '“All cases at once” shows every case side by side, each with its own Copy button.',
      'VN phone converts between the old 11-digit and new 10-digit formats (handles 0, +84 and separators).',
    ],
    caveat: ['VN phone leaves unrecognized prefixes unchanged.'],
  }),

  'text-counter': makeGuide({
    use: [
      'Paste text on the left; statistics appear on the right.',
      'Expand sections for byte size (UTF-8/16/32), encoding fit, and Unicode character composition.',
    ],
    know: [
      'Words split on whitespace, paragraphs on blank lines, sentences on . ! ?; reading time = words ÷ 200, shown as “< 1 min” below one minute.',
      'Emoji and surrogate pairs are counted correctly as single code points.',
    ],
    caveat: ['Sentence detection is naive — abbreviations and ellipses aren’t special-cased.'],
  }),

  'color-picker': makeGuide({
    use: [
      'Move over the image for a magnified loupe; click a pixel to lock its color.',
      'Read or copy HEX, RGB, HSL and CMYK for the hovered and selected colors.',
      'Use the auto-extracted palette: click a swatch, download it as PNG, or copy all hex codes.',
      'Load your own image, or use the system eyedropper where the OS supports it.',
    ],
    know: ['The palette is built by median-cut quantization (16 colors) from a downsampled copy of the image.'],
    caveat: [
      'The OS eyedropper isn’t available in Safari/WebKit (including this macOS app) — upload a screenshot and pick from it.',
      'Transparent pixels are skipped and very large images are scaled down.',
    ],
  }),

  base64: makeGuide({
    use: [
      'Encode tab: pick a codec (Base64/62, URL, HTML, Hex, Morse, Punycode…) and toggle Encode/Decode.',
      'Image tab: convert an image to Base64 (drop/paste/upload, copy raw or data URL) or paste Base64 back to a preview.',
      'Hash tab: see MD5/SHA-1/2/3 & RIPEMD at once; toggle case, verify against a known hash, or add a key for HMAC.',
      'Checksum tab: drag a file in to compute MD5/SHA-1/256/512 with a progress bar, then verify against a known hash.',
      'Password tab: hash a password with bcrypt or Argon2 (id/i/d) and a fresh random salt, or Verify a password against an existing hash (algorithm auto-detected).',
      'Encrypt tab: AES-256 GCM by default — enter a passphrase and encrypt/decrypt. The AES-CBC/CTR/CFB/OFB, 3DES and Rabbit modes below it exist to exchange ciphertext with a crypto-js caller.',
      'Keys tab: generate Ed25519, RSA 2048/3072/4096, EC P-256/384/521 and X25519 key pairs — as PEM (PKCS#8 / SPKI), JWK and a public JWK Set (kid = RFC 7638 thumbprint), OpenSSH (authorized_keys line + private key, SHA256 fingerprint) or WireGuard keys — and HMAC / AES / random secrets as base64, base64url, hex or an oct JWK.',
      'Pipeline tab: chain steps — Input (text / JSON fields), Encode/Decode (every codec), Hash / HMAC / Encrypt / Decrypt, JWT & JWS (decode, sign, verify), Extract (JSON path, regex, split, and Compose — several labelled fields, each with its own transforms, joined into one string to sign) Transform (case, trim, prepend/append, find & replace with regex) and JSON (format with 2/4 spaces or tab, minify, JSON → escaped string and back, sort keys, JSON ⇄ YAML). Long pipeline? “Collapse to first step and result” folds every later step into one bar. Each step shows its own output; the last is the final result. Save a pipeline as a template to reuse it, or start from an example (Apple Advanced Commerce / App Store notification JWS, payment HMAC).',
      'JWT tab (formerly the JWT Debugger tool) — Decode: paste a JWT (header.payload.signature) — header and payload show as formatted JSON instantly, with exp / nbf / iat rendered as real times and flagged when expired.',
      <>Verify: pick the algorithm you <strong className="text-fg">expect</strong>, paste the key (shared secret for <Tok>HS*</Tok>; PEM public key, X.509 certificate, JWK or a whole JWK Set for the rest), and optionally require an issuer / audience.</>,
      <>Sign: edit the claims, set an expiry like <Tok>1h</Tok> or <Tok>7d</Tok>, paste a private key — or press <strong className="text-fg">Generate pair</strong> to get a fresh one, which also fills the public key for the Verify side.</>,
      <>Algorithms: <Tok>HS256/384/512</Tok>, <Tok>RS256/384/512</Tok>, <Tok>PS256/384/512</Tok>, <Tok>ES256/384/512</Tok>, <Tok>EdDSA</Tok>, and unsigned <Tok>none</Tok>.</>,
    ],
    know: [
      'Generated keys are never saved: they exist only while the Keys tab is open. OpenSSH private keys have no passphrase — add one with ssh-keygen -p -f <file>.',
      'Hashes are one-way; most codecs are reversible. Everything runs locally — files and text are never uploaded.',
      'Files are checksummed in chunks (in Rust on desktop, a Web Worker on the web), so the UI stays responsive.',
      'Password hashing uses hash-wasm (WASM bundled inline → offline) and runs on a button since it’s intentionally slow.',
      'JWT/JWS verify can take the key from the token’s own x5c certificate (Apple’s signed payloads). That checks the signature against that certificate only, not the chain to Apple’s root — a server must still validate the chain.',
      'Templates never contain keys, and exported template JSON never does either; “Remember keys” keeps them in the encrypted vault next to the template.',
      'Pipeline keys, passphrases and PEM keys live in the encrypted vault, not in the saved steps. A step whose output is random (AES-GCM) or time-based (JWT iat) holds still until its input or settings change.',
      'AES-256 GCM ciphertext is a self-describing envelope (magic, iteration count, salt, IV, tag), so raising the iteration count later still leaves older messages readable. It is this tool’s own format — crypto-js cannot read it.',
      'Everything runs on your machine through the OS webview’s own Web Crypto — no key, token or claim is ever sent anywhere.',
      <>For <Tok>HS*</Tok>, pick how the secret is written down (plain text / base64 / base64url / hex). A secret from <Tok>openssl rand -base64 32</Tok> is <em>bytes</em>, and HMAC-ing its printed characters instead produces a token the real service rejects.</>,
      'Tokens and keys are held in the OS secret store, not in ordinary app storage.',
    ],
    caveat: [
      'Only AES-256 GCM stretches the passphrase properly (PBKDF2-SHA256, 600k rounds) and detects tampering. Every other mode is crypto-js, which derives its key with a single MD5 and authenticates nothing — interop, not protection. ECB additionally leaks plaintext patterns.',
      'Base64 is ~33% larger than the binary; very large images/files strain memory, and clipboard image copy isn’t supported on every platform.',
      'Higher bcrypt cost / Argon2 memory is slower by design; bcrypt only uses the first 72 bytes of a password.',
      <>Verify never reads the algorithm off the token’s own <Tok>alg</Tok> header — trusting it is exactly how algorithm-confusion attacks work — so a token whose header disagrees with your choice is rejected as a mismatch.</>,
      <>Web Crypto only imports PKCS#8 private keys (<Tok>-----BEGIN PRIVATE KEY-----</Tok>). Convert a PKCS#1 or SEC1 key with <Tok>openssl pkcs8 -topk8 -nocrypt</Tok>.</>,
      <>Ed25519 is missing from some webviews; unavailable algorithms are greyed out in the picker. A token signed with <Tok>none</Tok> carries no signature and proves nothing.</>,
    ],
  }),

  'unix-time': makeGuide({
    use: [
      'Type a Unix timestamp (10/13-digit), ISO 8601, “YYYY-MM-DD HH:mm”, or natural language — or use the calendar picker.',
      'Pick input and output timezones to convert the same instant.',
      'Expand Formats (13 standard + a custom date-fns pattern), day/week/month/year Boundaries, and Time Difference.',
      '“LIVE” ticks every second; “Reset to now” jumps to the current time.',
    ],
    know: ['Conversions use the Intl API, so daylight-saving transitions are handled correctly.'],
    caveat: ['Parsing is lenient (no calendar validation, e.g. Feb 30); a time-only input assumes today’s date.'],
  }),

  json: makeGuide({
    use: [
      'Paste JSON — lenient input is allowed (single quotes, unquoted keys, trailing commas, comments).',
      'Switch mode: Beautify (interactive tree), Minify, or JSON String (escaped for pasting into code).',
      'In Beautify, click nodes to collapse/expand, search to filter, and copy the selected path.',
      'Search shows a match count — press Enter / ⇧Enter (or the arrows) to jump between matches.',
      'Keyboard: focus the tree, then ↑/↓ to move, → / ← to expand or collapse, Enter to toggle.',
      'Choose indent (2/4/tab) and quote style; in the Result header, hide the input for more room or stack the two panes.',
    ],
    know: ['The status bar flags parse errors; the tree shows item/field counts and a breadcrumb path.'],
    caveat: [
      'The tree is read-only (no editing) and search is plain text, not regex.',
      'Comments aren’t preserved in output; JS number precision limits very large integers.',
    ],
  }),

  regex: makeGuide({
    use: [
      <>Enter a pattern and toggle flags (<Tok>g i m s u y</Tok>); type your test string.</>,
      'Switch tabs: Matches, Highlight, Extract (capture groups), and Replace.',
      <>Replace supports <Tok>$1</Tok>, <Tok>$&lt;name&gt;</Tok> and <Tok>$&amp;</Tok>.</>,
      'Load a preset (email, URL, UUID…) to start from a working pattern + sample.',
    ],
    know: ['Named groups are labeled in Extract; up to 500 matches are shown to stay responsive.'],
    caveat: ['The pattern is validated on every keystroke, so you’ll see transient errors mid-edit.'],
  }),

  diff: makeGuide({
    use: [
      'Paste (or type into) the original on the left and the modified version on the right — both panes stay editable.',
      'The exact characters that differ are filled in red / green as you type — not just the line — with unchanged lines aligned between the two sides so they stay in sync while scrolling.',
      'Text mode lists every change below the diff with its line:column on both sides (removed → added, whitespace shown as · ⇥ ↵); click a row to select that change in both panes.',
      <>Click the <Tok>⇝</Tok> arrow next to a changed chunk to revert it — copies that chunk from Original into Modified.</>,
      'JSON mode also auto-formats each side (on paste and on blur) and lists logical changes by key/index path below the diff, ignoring formatting and key order.',
    ],
    know: [
      'Fold unchanged lines with the collapse toggle to jump straight to the changes; F7 / Shift+F7 jump between chunks from the keyboard.',
      'The +/− count in the toolbar reflects changed lines in the visual diff, not the structural JSON change list below it.',
    ],
    caveat: ['The structural JSON diff needs valid JSON on both sides (parse errors show inline) and skips itself on very large input — the line diff above still works regardless of size.'],
  }),

  qrcode: makeGuide({
    use: [
      'Generate: type text/URL, pick a frame, add a logo (text/emoji/upload), set colors or transparency, then copy or download the PNG.',
      'Read: drop, upload, or paste a QR image to decode it — and open the link if it’s a URL.',
    ],
    know: ['Error correction automatically rises to the highest level when a logo is present.'],
    caveat: ['A logo larger than ~22% of the code, or a transparent background, can hurt scannability; large payloads render slower.'],
  }),

  markdown: makeGuide({
    use: ['Type Markdown on the left; the rendered preview updates live on the right.'],
    know: ['Renders standard CommonMark.'],
    caveat: ['No editor syntax highlighting; no tables/footnotes/strikethrough (basic CommonMark); panes don’t sync-scroll.'],
  }),

  'text-editor': makeGuide({
    use: [
      <><strong className="text-fg">Open Folder…</strong> picks a folder in the system dialog; it shows in the Explorer as a tree. Add more folders the same way — a closed one stays under <strong className="text-fg">Recent</strong>.</>,
      'Click a file to open it in a tab. Right-click any row for New File / New Folder, Rename, Cut / Paste, Copy Path and Delete; drag a row onto a folder to move it.',
      <>New File accepts a path — <Tok>src/util/x.ts</Tok> creates the missing folders too. <Key>F2</Key> renames, <Key>Delete</Key> (or <Key>{mod}</Key>+<Key>⌫</Key>) deletes, arrow keys walk the tree.</>,
      <><Key>{mod}</Key>+<Key>N</Key> opens a new untitled tab — type anything, no folder or file name needed. Its text is kept automatically (also across restarts); <Key>{mod}</Key>+<Key>S</Key> on it asks where to save it as a file.</>,
      <>Closing an untitled tab never loses it: it goes to <strong className="text-fg">Recently Closed</strong> (the clock icon at the end of the tab strip, or the welcome screen). <Key>{mod}</Key>+<Key>⇧</Key>+<Key>T</Key> reopens the last closed tab.</>,
      <><strong className="text-fg">Search in files</strong> — <Key>{mod}</Key>+<Key>⇧</Key>+<Key>F</Key> or the magnifier at the left of the Explorer (<Key>{mod}</Key>+<Key>⇧</Key>+<Key>E</Key> goes back). Finds text or a regex in every open folder, with Match Case / Whole Word toggles and <strong className="text-fg">Filter files</strong> (<Tok>*.ts</Tok>, <Tok>src/**/*.sql</Tok>; <Tok>.gitignore</Tok> is respected). Click a line to jump there, ↑/↓ to walk the results; the arrow opens Replace, with Replace All or per file.</>,
      <><Key>{mod}</Key>+<Key>S</Key> saves, <Key>{mod}</Key>+<Key>⇧</Key>+<Key>S</Key> saves as, <Key>{mod}</Key>+<Key>P</Key> jumps to any file by name, <Key>{mod}</Key>+<Key>W</Key> closes the tab, <Key>Ctrl</Key>+<Key>Tab</Key> cycles tabs, <Key>{mod}</Key>+<Key>F</Key> finds/replaces in the file, <Key>Alt</Key>+<Key>Z</Key> toggles word wrap, <Key>{mod}</Key>+<Key>B</Key> hides the sidebar.</>,
    ],
    know: [
      <><strong className="text-fg">Aa</strong> in the status bar sets how code looks, for every tab: the <strong className="text-fg">IntelliJ</strong> colors (default — calm palette, grey comments, italic function names) or <strong className="text-fg">VS Code</strong> Light+ / Dark+ with bracket pairs colored by depth; the font (JetBrains Mono by default, IBM Plex Mono, Fira Code, or the app’s Code font) and its size — also <Key>{mod}</Key>+<Key>=</Key> / <Key>{mod}</Key>+<Key>−</Key> / <Key>{mod}</Key>+<Key>0</Key>; line height, letter spacing, weight, smoothing (Crisp or Full) and the padding around the text.</>,
      <>In SQL, <Tok>INSERT INTO t (a, b, c) SELECT …</Tok> and <Tok>… VALUES (…)</Tok> show each value’s column name as a small grey chip in front of it, as IntelliJ does (a value already named like its column gets none). Turn it off in the <strong className="text-fg">Aa</strong> menu.</>,
      'The language comes from the file name (~150 languages) or, for an untitled tab, from what you type; click the language in the status bar to change it.',
      <><strong className="text-fg">Format Document</strong> — <Key>⇧</Key>+<Key>Alt</Key>+<Key>F</Key>, the formatter name in the status bar, or right-click a tab: Prettier for JS/TS/JSX, JSON, CSS/SCSS/LESS, HTML, Vue, Markdown, YAML and XML (your project’s <Tok>.prettierrc</Tok> or <Tok>package.json</Tok> “prettier” is used), sql-formatter for SQL dialects, and re-indenting by the grammar for every other language. Turn on <strong className="text-fg">Format on Save</strong> from the same status-bar menu.</>,
      <><strong className="text-fg">Large files</strong> — up to 200 MB stay editable; above 10 MB highlighting, bracket colors, indent guides, formatting and Local History turn off to keep typing smooth. Bigger files (GB-size logs, CSV exports) open in a <strong className="text-fg">read-only viewer</strong> that reads from disk as you scroll: go to line, search the whole file (text or regex), and <strong className="text-fg">Follow</strong> to tail a growing log. Right-click any file → Open in Viewer to use it for smaller logs too.</>,
      <><strong className="text-fg">Local History</strong> — the switch in the <strong className="text-fg">Timeline</strong> at the bottom of the Explorer. While on, every save keeps a snapshot of the file (the first save also keeps the version from before it). Click a snapshot to compare it with the current text; restore it into the editor or delete it from there or from the row’s buttons.</>,
      'Indentation (spaces or tabs, and the size) is detected per file, as VS Code does; change it from “Spaces: N” in the status bar. Line endings (LF/CRLF) and a UTF-8 BOM are kept when you save.',
      'Unsaved edits survive switching to another tool, and each tab keeps its own undo history. Open folders and tabs come back after a restart.',
      'When you return to the window, open folders are re-listed and open files are compared with disk: an unchanged tab reloads on its own; one with unsaved edits asks first. Saving over a file another program changed asks before overwriting.',
      'The app can only reach folders you opened through the dialog, plus single files you picked in Open File… / Save As. Remove a folder from Recent to revoke that access.',
      'Recently Closed keeps the last 30 closed tabs; Discard (×) or the bin icon removes their text for good.',
      'Local History keeps the last 50 snapshots per file, follows a file when it is renamed or moved, and stays after the file is deleted — reopen the path to get it back. Turning the switch off stops recording; existing snapshots stay until you delete them.',
    ],
    caveat: [
      'Delete is permanent — files do not go to the Trash.',
      'Binary files are not opened in the editor. Symlinks that point outside the opened folder are listed but cannot be opened.',
    ],
  }),

  deduplicate: makeGuide({
    use: [
      'Paste one item per line on the left; unique items appear on the right.',
      'Choose Preserve order (keeps the first occurrence) or Sort (alphabetical).',
      'The stats bar shows original / unique / removed counts.',
    ],
    know: ['Processing runs in a background worker; undo/redo are supported.'],
    caveat: ['Matching is exact — case- and whitespace-sensitive (“Apple” ≠ “apple”, “a ” ≠ “a”).'],
  }),

  'sql-formatter': makeGuide({
    use: [
      'Pick SQL or MongoDB mode and an indent width; set SQL options (uppercase keywords, collapse spaces, line breaks).',
      'Paste into the editor and click Format; copy or clear from the action bar.',
      'MongoDB mode offers $-operator autocomplete.',
    ],
    know: ['Formatting is on-demand (the Format button), with syntax highlighting and bracket matching.'],
    caveat: ['SQL formatting is general / PostgreSQL-leaning and may not perfectly handle every dialect or deeply nested CTEs.'],
  }),

  generator: makeGuide({
    use: [
      <><strong className="text-fg">Random</strong> tab: pick UUID, Number, or Text, set the options (count; min/max/decimals; length + character sets), and click Generate. Copy one result or all.</>,
      <><strong className="text-fg">Test Data</strong> tab: define a field schema (40+ types across Identity, Internet, Location, Business, Finance, Content…), set a row count, and export as JSON, NDJSON, YAML, CSV, TSV, SQL inserts, or .properties.</>,
      <>Test Data output is deterministic for a given <strong className="text-fg">seed</strong> — edit the schema and it stays stable; hit the seed’s refresh button for fresh data.</>,
      'Great for seeding a database or pasting into a Mock Server stub / API Client body.',
    ],
    know: [
      'Random uses cryptographically secure randomness (crypto.getRandomValues); UUIDs are v4.',
      'Test Data is powered by the Faker dataset (bundled, lazy-loaded → fully offline). int/float take min/max; enum takes comma-separated values; Date/Birthdate take an output format (ISO, US/EU, Unix s/ms, readable…).',
    ],
    caveat: ['Fake data is realistic-looking but synthetic, and not guaranteed unique across rows (e.g. emails can repeat).'],
  }),

  network: makeGuide({
    use: [
      'Switch tabs: DNS Lookup, Propagation, DNSSEC, What’s My IP, Local Network, IP Lookup.',
      'Enter a domain/IP (or click detect) and run the query; results persist while you switch tabs.',
    ],
    know: ['DNS uses DNS-over-HTTPS; propagation compares Cloudflare, Google, Quad9 and AdGuard. Results clear on app restart.'],
    caveat: [
      'This tool makes REAL external requests: domains go to the chosen DoH provider and IPs go to a geolocation service (ipapi.co).',
      'Local Network info is desktop-only.',
    ],
  }),

  'claude-manager': makeGuide({
    use: [
      'Overview shows every Claude Code session open right now — working, waiting for you, or idle — and what the chosen range has used.',
      'Sessions lists everything on disk; click one to read the conversation, search titles or what was said, and copy the command that reopens a session in its own folder and account.',
      'Usage opens with every account side by side: plan limits as a dual-signal icon (5-hour solid bars on top, weekly striped bars below, switchable between used and left), reset times, tokens and cost; turn on the status line or API source with the ⚙ on a row. Below, it charts cost or tokens over time and breaks them down by account, model, project and day; set a daily / monthly budget to be notified at 80% and when it is exceeded, and export the range as CSV or JSON.',
      'Config shows one account’s settings.json, CLAUDE.md, MCP servers, agents, commands and skills; the first two can be edited or copied to another account.',
      'Accounts: config directories are found automatically, wherever another tool keeps them; add any other path by typing it or with Browse — a parent folder holding several accounts works too.',
    ],
    know: [
      'A second account is a second config directory: start Claude with CLAUDE_CONFIG_DIR=~/.claude-work and sign in there.',
      'Subagent usage is counted in the session that started it.',
    ],
    caveat: [
      'Local only: it reads Claude Code’s files and never opens the credentials file; it cannot start, stop or message a session. The only files it writes are settings.json and CLAUDE.md, when you save them (the old version is kept as .devtool-bak).',
      'Budget alerts fire only while this tool is open in a tab.',
      'The API plan-usage source reads the account’s sign-in token and calls an unpublished Anthropic endpoint; prefer the status line source.',
      'Deleting an account moves its whole config directory to the Trash; "stop tracking" only hides it here.',
      'Cost is an estimate at API list prices — subscription plans are not billed per token, and this is not your remaining plan limit.',
      'Desktop app only.',
    ],
  }),

  'lucky-wheel': makeGuide({
    use: [
      'Enter choices (one per line; duplicates raise the odds); optionally toggle “Unique only” and “Remove winner”.',
      'Pick a spin duration and hit Spin — or Auto-spin to draw several distinct winners.',
      'Review or clear the spin history.',
    ],
    know: ['Duplicated lines proportionally increase a choice’s chance; auto-spin won’t repeat a winner within one run.'],
    caveat: ['“Remove winner” edits your choice list (destructive) and can’t be undone.'],
  }),

  '2fa': makeGuide({
    use: [
      'Add an account: choose TOTP or HOTP, enter a name/issuer and the Base32 secret, and set algorithm/digits/period.',
      'TOTP codes refresh on a countdown (tap to copy); HOTP advances with “Generate next code”.',
      'Import from Google Authenticator exports, otpauth:// URIs, or QR screenshots; export all as otpauth:// URIs.',
    ],
    know: ['Implements RFC 6238 (TOTP) and RFC 4226 (HOTP): Base32 secrets, SHA-1/256/512, 6 or 8 digits.'],
    caveat: ['Secrets are stored UNENCRYPTED in local storage — convenient, but not a hardened vault. Keep an export backup; there’s no device sync.'],
  }),

  'data-converter': makeGuide({
    use: [
      <>Pick the <strong className="text-fg">From</strong> format, paste your data on the left, and choose the <strong className="text-fg">To</strong> format — the result updates live on the right.</>,
      <>Use the <Tok>⇄</Tok> button to swap directions; the current result becomes the new input, so you can round-trip a value.</>,
      <>Adjust indent, CSV delimiter, or XML pretty-printing in the toolbar; copy or download the result.</>,
    ],
    know: [
      <>Conversion runs entirely on your device (JSON, YAML, TOML, XML, .properties) — nothing is uploaded, so it works offline.</>,
      <>Parse errors show inline on the right with the reason; fix the source and they clear.</>,
    ],
    caveat: [
      <><strong className="text-fg">TOML</strong> output needs a top-level table (object); a bare array or scalar at the root can’t be represented.</>,
      <><strong className="text-fg">XML</strong> uses <Tok>@_</Tok>-prefixed keys for attributes; arrays/scalars are wrapped in a <Tok>&lt;root&gt;</Tok> element so the output stays valid.</>,
      <><strong className="text-fg">.properties</strong> has no nesting: dotted keys map to nested objects and <Tok>key[0]</Tok> to arrays, values are type-inferred, and comments are dropped. A literal dot in a key name isn’t supported.</>,
    ],
  }),

  'task-tracker': makeGuide({
    use: [
      <>Add a task (with a project), then Start/Stop the timer (<Key>{mod}</Key>+<Key>↵</Key> toggles); edit entry times inline.</>,
      <><strong className="text-fg">Tasks</strong> tab: type a to-do and press <Key>↵</Key>; click it to set status, priority, project, due date/time, a reminder and notes. List groups by due date; Board lets you drag cards between To do / In progress / Done; ▶ tracks time on the task.</>,
      <><strong className="text-fg">Connect Jira</strong> (Tasks tab): enter your Jira Cloud site, email and an API token; your open issues come in as tasks. Changing a task's status moves the issue in Jira, and <strong className="text-fg">Log … to Jira</strong> (task editor, or the toolbar for all tasks) sends the time you tracked as worklogs. Paste <code>PAY-123</code> or an issue link into Add a task to bring in one issue.</>,
      'Switch tabs: Timesheet grid (dates × projects), Calendar, and Meeting Notes; manage projects/colors and settings in the side panels.',
      <>In <strong className="text-fg">Meeting Notes</strong>, create a note and fill title, participants, agenda, decisions, and action items; a note with a start time also appears on the Calendar. Use the Markdown tab to copy exportable minutes.</>,
      'Export time entries as JSON or CSV.',
    ],
    know: [
      'The timer and all data persist locally; Pomodoro pauses and beeps after the configured interval; meeting notes and time entries share the same calendar.',
      'Task and meeting reminders ring from any tool while the app is open: a card with Done / Snooze / Open, plus a system notification when the window is in the background. Settings → Reminders sets the meeting lead time and sends a test notification.',
    ],
    caveat: ['Local only (no cloud sync); reminders need the app running (minimised is fine), and system notifications need OS permission — without it they stay in-app. Meeting-note Markdown is generated one-way from the form (no markdown-to-form editing).'],
  }),

  settings: makeGuide({
    use: [
      <><strong className="text-fg">Tools</strong> section: search, enable/disable individual tools, drag rows to reorder the sidebar, and star a tool to pin it near the top.</>,
      <><strong className="text-fg">Configuration</strong> section: tunable numbers (editor limits, generator defaults, Kafka/update timings) — changes save and apply immediately, no restart needed.</>,
      <><strong className="text-fg">Keyboard Shortcuts</strong> section: give any tool a combo (up to 3 keys, e.g. <Key>{mod}</Key>+<Key>⇧</Key>+<Key>J</Key>) that opens it from anywhere in the app; click Set and press the keys. Reserved combos are refused, and overlaps with a tool's own shortcut are flagged.</>,
      <><strong className="text-fg">Backup & restore</strong> section: export the whole app or chosen tools to a JSON file and import it back (Replace or Merge) — on this machine or another. Secrets (2FA, tokens, passwords) are never in the file. Each tool's <strong className="text-fg">⋯</strong> menu in the header does the same for that tool alone, plus Reset data; every import or reset can be undone.</>,
      <><strong className="text-fg">Data & Storage</strong> section: see where your local data lives on disk and reveal it in Finder/Explorer.</>,
      <><strong className="text-fg">About</strong> section: current version, auto-update toggle/schedule, and the “Xem lại” button to reopen the welcome tour.</>,
    ],
    know: ['Everything here is stored locally on your device — nothing syncs to a server.'],
  }),
};

// Manually-bumped content version per tool guide. Increment the number for a
// tool when its guide entry above changes because the tool's behavior or
// feature set changed — a user who already saw the guide will be shown it
// again once, the next time they open that tool. Tools not listed default to
// version 1 (their guide's initial version).
export const TOOL_GUIDE_VERSIONS: Record<string, number> = {
  // 2 — Pipeline JSON steps (minify, to/from string, sort keys, YAML).
  base64: 2,
  // 2 — assignable "open a tool" shortcuts.
  settings: 3,
  // 6 — request and response tabs laid out like Postman.
  'api-client': 6,
  // 2 — case modes work per line; PascalCase/CONSTANT/kebab/Title + "All cases" view.
  'text-transform': 2,
  // 2 — "Next runs" preview.
  'cron-generator': 2,
  // 2 — match count + jump, keyboard tree navigation.
  json: 2,
  // 5 — large files: 200 MB editable, read-only viewer with search and tail -f.
  'text-editor': 7,
  // 3 — Jira Cloud: issues as tasks, status push, worklogs.
  'task-tracker': 3,
  // 6 — plan limits as a dual-signal icon in Usage → By account; Compare removed.
  'claude-manager': 6,
};
