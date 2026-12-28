# Changelog

All notable user-facing changes to DevTool are documented here. Internal/dev-facing
implementation notes live under `docs/changelog/`; this file is for people upgrading
the app.

## Unreleased

### Finding things takes fewer steps

- **Search works in Vietnamese**, with or without marks: `mã hoá`, `so sánh`, `đổi giờ`, `cài đặt` find their tool in the sidebar, in `⌘K` and in the shortcut settings.
- **`⌘K` finds settings** by name or by what is in them (`dark mode`, `ngôn ngữ`, `backup`) and opens that section. `⌘,` (`Ctrl+,`) opens Settings.
- **`⌘K` brings what you copied along.** Picking the suggestion for copied JSON, a token, a cron expression, a timestamp, a link, Base64 or hex opens the tool with it filled in. Before, you pasted it a second time.
- **Redis, Kafka, RabbitMQ and Docker** lead to Settings → Extensions while they are not installed, instead of "nothing found". The welcome screen mentions them.
- **A group in the sidebar opens the tool of it you used last,** not always its first.
- **Update all extensions at once.** Settings → Extensions opens on what has a new version, and one confirmation covers all of them, still showing what each one asks for.
- **Deleting a workspace with tabs asks first.**
- **Keyboard Shortcuts** lists the keys of the API Client and the Text Editor in full, in your language.
- **Errors from an extension say what went wrong,** without the technical words that DevTool put in front of them.
- **Fixed:** decoding hex without spaces, such as `68656c6c6f`, gave an error.

### AI clients: fewer mistakes, longer work, newer MCP

- **A call that is not right does not run.** A misspelt or missing argument is refused with what to change. Before, it was ignored, and a tool could act on the connection you had open instead of the one meant.
- **Secrets are harder to get out:** a client can no longer make a stored secret visible by taking its secret mark off.
- **Cancel works.** When you stop a call in the AI app, DevTool stops the request or the collection run too, and Recent calls shows it as cancelled.
- **Long work is possible.** Running a collection reports its progress and can go on for up to 25 minutes when the AI app waits that long. It no longer holds up other calls.
- **Long responses can be read to the end,** not only their first 20,000 characters.
- **New tools:** when a cron expression runs next, and DNS records of a public name.
- **MCP 2026-07-28** is supported beside the versions before it, so new clients learn about tools that you turn on or install without a restart.
- **Fixed:** the MCP server that an AI app starts could stay behind for minutes when that app closed during a call.

### AI clients can use DevTool as soon as it is open

- **Opening the app is all it takes.** Every tool answers Claude Code, Claude Desktop, Cursor and other MCP clients while DevTool is open, whatever is on screen. Before, most tools answered only while they were the one on screen, and with "Background MCP bridge" on the plugins did not answer at all. That setting is gone.
- **Connect with one press.** Settings → MCP finds Claude Code, Claude Desktop, Cursor, VS Code, Codex, Gemini CLI and Windsurf on this computer and adds DevTool to them. What you set up earlier keeps working. The command for Claude Code now covers every folder, not only the one you ran it in.
- **Plugins answer while closed**, once updated. Settings → MCP says which ones need it.
- **You decide what a client may do:** off, read only or full, per tool, and one switch for everything. A client can no longer turn a tool back on by itself.
- **See what was called** under Recent calls: when, by which client, and how it ended.
- **More to work with in the API Client:** search requests, send one without saving it, run a whole collection, import cURL, Postman, OpenAPI and Bruno, and read History. New tools convert data formats and times, and show who uses a port.
- **Secrets stay in the app.** Secret variables, and passwords and tokens typed into a request, reach a client as dots.
- **Fixed:** on a Mac, tools could stop answering some minutes after the window was closed; on Linux, the server's path in an AppImage changed on every launch.

### Arrange the work area for what you are doing

- **Up to four tools on screen.** The arrow beside the split button offers two or three columns or rows, one large pane with two beside it, and four panes. You can also drag a tab onto the work area: near an edge it splits there. A pane without a tool offers the ones you use.
- **Each workspace keeps its own layout**, with its tools and sizes, and so does a restart. Before, changing workspace closed the split and a restart lost its left half. The split you have now is carried over.
- **It follows the window.** In a narrow window columns become rows, in a short one rows become columns, and when nothing fits one pane shows with the others a click away. Make the window larger and your layout and sizes are back as they were.
- **One pane at a time when you need the room:** `⌘⇧\` (`Ctrl+Shift+\`) shows only the focused pane and again shows all. `F6` moves between panes, and the split button brings your last layout back.
- **Inside a tool, input and result can go side by side or on top of each other, or one of them can fill the tool.** The buttons are in the Result header of JSON, Data Converter, Regex, Encode, Markdown, Text Transformer, Text Counter, Deduplicate, Test data and the Mock Server log. In the API Client the response can fill the tool.
- **Text Editor:** `⌘B` or the button at the left of the status bar hides the sidebar, so the file has the whole width.
- **API Client:** History and the layout button stay in sight in a narrow pane.
- **Dividers** can be moved with the arrow keys, work over an HTML preview, and a double-click goes back to the tool's own proportions. A small window no longer changes the size you had saved.
- **Moved:** JSON's "hide input" button is now in the Result header. In a divided work area, a group's other tools (Data Converter next to JSON) are in the pane's own bar.
- **Settings** opens over the panes and leaves them as they were.

### Tools: fewer rows, clearer buttons, motion that means something

- **The button of an input pane follows what you need:** Paste while it is empty, Clear when it has text, and Undo for a few seconds after a clear.
- **Every button with only an icon says what it does** when you point at it or reach it with Tab.
- **Options take less room.** Indent and quotes are small joined menus, Regex patterns are one menu with a line about each, and Generator has one toolbar row less. In a narrow pane, labels fold into their icons.
- **Actions on the same thing are joined:** copy and download a QR code, expand and collapse JSON, import and export 2FA accounts, From ⇄ To in Data Converter. JSON search shows the match count and the arrows inside the field.
- **New swaps:** Encode can take its result as the next input and flip direction, Date/Time swaps its two time zones, and QR swaps the code and background colors.
- **Icons show what happened:** they turn when you swap or generate again, change between start and stop or show and hide, and become a check when done. With "reduce motion" on in your system, nothing moves.
- **Mock Server:** Duplicate and Delete moved to a stub's `⋯` menu, so its name has more room.

### Your data is safer

- **Numbers are no longer rounded.** Long ids such as `12345678901234567890` and amounts such as `10000.00` stay exactly as written in API Client responses, the request body's Format button, GraphQL variables, Pipeline steps (so signatures match), the Mock Server's Format button and the JSON Formatter.
- **Text Editor keeps unsaved edits.** Quitting, updating or a crash no longer loses changes to open files: they come back unsaved in the same tab. If the file changed on disk meanwhile, saving asks first.
- **The app always opens.** When the secret vault can't be opened (the keychain is locked, or access was denied after an update), DevTool starts anyway, explains why and offers to try again. It never replaces the key of an existing vault, so allowing access later brings everything back.
- **Settings survive a crash.** The settings file is replaced in one step, with the last good copy kept as a backup.
- **Exported settings hold no credentials.** API Client cookies, history, and tokens or passwords typed straight into a request are now left out, as the export screen says.
- **Fixed:** Basic auth failed when the user name or password had characters such as `ậ`.
- **Security:** code in the app window can no longer reach the app's own data folder, including the list of folders the Text Editor may open.

### API Client: New, Import and the shortcuts you know from Postman

- **New and Import are buttons at the top of the sidebar.** New makes a request, a collection or an environment. Import takes a Postman collection or environment, an OpenAPI spec, a Bruno request or a cURL command, from a file or pasted text, and works out which it is.
- **A new request goes into the collection and folder you are working in** instead of the first collection, and the cursor is in the URL field.
- **Shortcuts:** `⌘T` or `⌘N` new request, `⌘D` duplicate, `⌘O` import, `⌘S` confirms that edits are already saved (`Ctrl` on Windows and Linux). `⌘B` and the other shortcuts still work.
- **The sidebar works from the keyboard:** arrows move, open and close, Enter opens, F2 renames, Delete deletes after asking. Collections and folders have a `+` to add a request.
- **Duplicate** puts the copy right after the original, names it "… copy" and opens it. It is also in a tab's right-click menu.
- **Collection settings** have a Variables tab and open on Authorization. A dot marks the tabs that have something in them.
- **The sidebar can be hidden** from the button at the bottom left.

### API Client: request and response laid out like Postman

- **Request tabs are now Params, Authorization, Headers, Body, Scripts and Settings.** Headers has a tab of its own, and the pre-request script, post-response script and tests (with the assertions) are together under Scripts. A dot marks the ones that have content.
- **Headers can show what is added automatically:** the auth header, Content-Type, headers set on the folder or collection, and User-Agent, each with where it comes from. Values taken from Authorization stay hidden.
- **Body types sit in a row above the editor:** none, form-data, x-www-form-urlencoded, raw (Text, JSON, XML, SPARQL), binary and GraphQL. JSON has a Beautify button (`⌘⌥B` / `Ctrl+Alt+B`).
- **Authorization says what "Inherit auth from parent" resolves to**, and a request added inside a collection starts with it. If the collection has no auth, nothing is sent, as before.
- **The collection and folders are shown before the request name.** Click them to find the request in the sidebar.
- **Response tabs are now Body, Cookies, Headers, Test Results, Timeline and Console.** Cookies lists what the response set.
- **The response opens below the request** unless you have picked a layout before. The button at the top right still switches it.
- **Script snippets are written with `pm.*`**, and there are more of them.

### API Client: Postman collections import whole

- **Variables, folder and collection scripts, and file fields now come along.** Before, `{{baseUrl}}` had no value after an import, scripts set on a folder or the collection were lost, and form-data files became empty text fields. Files themselves are not in a Postman export, so the field asks you to choose the file again.
- **The older v2.0 export format works**, and redirect settings are kept. Anything that can't be carried over is listed after the import.
- **Export keeps the same parts**, and a request set to No Auth no longer turns into "inherit from parent" in Postman.
- **`{{$guid}}`, `{{$timestamp}}`, `{{$randomInt}}` and other generated values** work in the URL, params, headers, body and auth.
- **More `pm.*` scripts run as they are:** `pm.variables`, `pm.request.headers` and `.body`, `clear()` / `toObject()` on variable scopes, and `postman.setEnvironmentVariable()`.
- **Fixed:** `pm.environment.set()` was dropped when only a Global environment was active, which is always the case for an environment imported from Postman.
- **Fixed:** a variable removed by a script (`pm.environment.unset()`, `dt.deleteEnvVar()`) stayed in the environment.

### API Client: tidier Runner results

- **Layout:** Export / Run again sit in the same row as the stats, the result lists have a Method / Request / Tests / Status / Time header with aligned columns, and Passed and Failed share one tile. Run time, Waiting and Data moved into the summary line.
- **Response time is one reading:** the average, with the min–max spread beside it (`312 ms (155–435 ms)`); hover for Min / Avg / Max.
- **Progress bars:** an overall bar with the percentage, plus a bar for the iteration that is running (in the iteration list and above its results).
- **Fixed:** an iteration with several requests only listed the first one until you switched away and back.
- **Timeline bar:** the run laid out along its own clock. It fills from the left as the run goes; each finished request is a block at the moment and for the length it actually took (green passed, red failed, pulsing blue in flight) and Delay pauses are faint hatched grey. Hover anywhere to see what was running at that moment; click a request to narrow the list below to exactly it (clear it with the chip). Very large runs are folded to a bounded number of blocks.
- **Fixed:** a timeline block started late, by however long the request's scripts took, so a one-request run left an empty strip at the left of the bar instead of lining up with the progress bar. A block now spans from when the Runner began the request to when it finished; the hover still shows the response time.

### API Client: "All" results in the Runner

- **A new "All" view lists every request the run made, in order, across all iterations.** Each line shows its iteration (`#3`), method, name, tests, status and time. The All / Passed / Failed filter works here too, and it stays fast on runs with 100k iterations. Click a line to open its details.

### API Client: Runner shows when it is waiting on the Delay

- **The pause between requests is no longer shown as a request still running.** While the Delay counts down, the Runner now shows "Waiting 1.2 s before the next request / iteration" instead of the spinner on the request that already finished.
- **Time spent waiting has its own "Waiting (delay)" total**, so it can be told apart from the time the requests took.

### API Client: Runner speed and time left are more accurate

- **Rate and "~ left" no longer drift by up to one iteration.** They are now measured over whole iterations (delay included) instead of counting the half-finished one, so a steady 1 s/iter run reads 1.0 s/iter rather than 1.2 s/iter.

### API Client: Runner delay now throttles every run

- **The Delay setting also applies between iterations.** Before, it only paused between requests inside one iteration, so a single request looped many times was never slowed down. In a Parallel run, delay applies between iterations only.
- **Stop cuts a delay short.** It no longer waits out the full pause.

### API Client: English only

- **All API Client text is now English**, whatever language the app is set to. Times use `.` as the decimal separator (`1.24 s`).

### API Client: clearer times in the Runner, history and response

- **Times are rounded once and read the same everywhere.** `412 ms`, `1.24 s`, `12.3 s`, `2m 05s`, `1h 02m`. No more `412.857142 ms` or `1m 60s`, and the decimal separator follows the app language.
- **Runner:** the summary now reads "Run time" and "Avg response", the per-request table shows Avg / Min / Max, each row's tooltip splits the time into wait and download, and the speed and time left appear only once the run has lasted at least a second.

### API Client: choose how a request is sent (Standard / Native / curl)

- **A request that works in your terminal but returns 403 in the tool can now be sent the
  way the terminal sends it.** A new switch under a request's Settings tab picks the engine.
  *Standard* is the existing one. *Native* sends from an in-app Rust client with exactly the
  headers you list (no `Origin` or `User-Agent` of its own, HTTP/2, your system's
  certificates). *curl* runs the `curl` installed on your machine, so TLS, proxy and HTTP
  version match what you get in a terminal.
- **Switching to curl checks your machine first**: curl present and runnable, recent enough,
  HTTPS and HTTP/2 support, a writable temp folder, and a real test request to a throwaway
  local server. If any check fails, the engine is left as it was and the list shows why.
- **The Console prints the command each send ran**, as a `curl` command you can paste into
  a terminal and compare with the one you started from: the final URL, every header in
  order (cookies, auth, anything a script changed), the body, and the redirect/TLS options.
  It is printed before the request goes out, so it is there even when the send fails. For the
  curl engine these are the options curl is actually started with. Vault and secret
  variables are masked, and it is not passed on to MCP clients.
- **Response times add up.** Waiting + download now always equal the total shown in the
  status bar (no more 1 ms rounding gaps), and for Native and curl they come from the
  engine's own clock, so they measure the network only. The Timeline tab also shows which
  engine sent the request and the HTTP version it used.
- **Cookie, Origin, Referer and `Sec-*` headers are no longer silently dropped** by the
  Standard engine, and a request without an `Origin` no longer gets `tauri://localhost`
  added — the usual cause of 403s on requests copied from the browser.
- **Import cURL understands Windows cmd format** ("Copy as cURL (cmd)": `^` escapes,
  `^\^"` quotes, `More?` prompts from a terminal copy).

### Claude Manager: clicking another tool works again with shared accounts

- **With Claude Manager open, clicking a tool in the sidebar did nothing** (Ctrl+click
  worked, but reloaded the whole window). When two tracked accounts claim the same
  session — Orca-style profiles that share a process registry or `.claude.json` — the
  record of who ran each session flipped between them on every pass and was saved
  again and again, so the app never finished switching tools. Each session now keeps one
  owner: the current one while it still claims the session, otherwise the first account.

### Claude Manager: no more freezes while it refreshes

- **The window no longer locks up every few seconds with Claude Manager open** — or every
  30 seconds while another tool is in front, since Claude Manager keeps refreshing in the
  background. Each refresh used to send the full history of every session of every
  account (tens of megabytes on a busy machine) and rebuild everything from it. Now a
  refresh sends just the sessions that changed, and when nothing changed nothing is
  redrawn. Opening the tool no longer stalls either: the first scan arrives in pages of
  800 sessions, newest first, with a pause between pages so clicks keep working while
  older history fills in.

### Extensions: update checks follow the market, and plugins can update themselves

- **"Check for update" finds new versions of market installs.** It compared a
  plugin with the manifest URL it was installed from — but a release's URL
  names its version and never changes, so it always said "up to date". It now
  compares with the market's catalog (same channel for betas) and installs
  the new build from there; plugins pasted by URL keep checking their URL.
- **Plugins can offer their own update while open** (SDK 1.3, `sdk.updates`):
  a plugin can see that a newer version exists and open the usual install
  dialog for it (new version, permissions and hosts shown, then restart). It
  cannot install anything by itself.

### Extensions: every installed plugin says whether it is running

- **Settings → Extensions shows each installed plugin's state**: running; installed but
  not loaded yet (extensions load when the app starts — with a Restart button, and a note
  that on macOS closing the window only hides the app, so use Cmd+Q); running an older
  version until restart; or rejected, with the reason. Before, a plugin that failed to
  load simply never appeared in the tool list, with no explanation anywhere.
- **Installed plugins without a sidecar load again.** The install index stores
  `service: null` for them, which was read as "declares a service without the
  service permission" and rejected the plugin at startup (e.g. Village RPG).
- **One broken installed plugin no longer stops the others from loading**, and an
  unreadable list of installed extensions no longer risks blocking startup.

### Claude Manager: plan limits join the Usage tab's account table, and read more reliably

- **The Compare tab is gone; plan limits are part of Usage → By account**, one compact row
  per account so ten fit on screen. Each row has a small dual-signal icon — 5-hour on top
  with solid bars, weekly below with striped bars, a bar per quarter of the limit — then
  5-hour and weekly percentages with reset times, other limits, tokens, cost and source.
  The email, the stale explanation and any error are in tooltips. Bars turn amber from 60% and red from 85%. A
  Used / Left switch makes the bars (and numbers) count what is left instead. Every
  tracked account is listed, even with no local usage. The "most room" hint is removed.
- **Status line readings no longer mix accounts.** When accounts share one settings.json
  (common with account managers), every account ran the same script, which saved its
  reading next to itself — so one account's numbers could show up under another. The
  script now saves the reading in the folder of the account that is running, and
  accounts that turned it on earlier get the new script automatically.
- **Compact source line**: one line per account — a status dot, the source and how old
  the reading is ("API · vừa xong"), plus an "old" badge when stale. Details (which
  sign-in answered, errors) are in the tooltip; turning sources on/off and refreshing
  moved into a ⚙ menu on each row.
- **Out-of-date numbers are marked.** A reading older than 15 minutes says so, and for the
  status line explains that it only moves while that account has a session open. The
  API source refreshes when the tab opens and can be refreshed for all accounts at once.
- **The API source shows which sign-in answered** (the Keychain item or
  `.credentials.json`), so numbers fetched with the wrong account's sign-in can be spotted.

### Text Editor: large files (read-only viewer, over 200 MB)

- **Fast search, with a total and next/previous.** Searching a 300 MB log takes about
  0.1 s. The first match shows as soon as it is found, the total is counted in the
  background ("5 / 28,572 results"), and **Enter / F3** go to the next match,
  **Shift+Enter / Shift+F3** to the previous one — no more clicking "Find more" while a
  slow search crawls through the file. Lines are searched up to 4 MB (was 256 KB).
- **Word wrap works** (Alt+Z or the status bar button). It used to do nothing for files
  too large to edit. Long wrapped lines scroll smoothly to their end, and Follow
  (tail -f) keeps the newest lines whole at the bottom.
- **Long lines can be shown whole.** Lines over 8 KB are cut as before, but clicking the
  "…" at the end shows all of it (up to 4 MB), and a search match past the cut opens its
  line by itself.
- **Smooth scrolling** in very large files: a mouse-wheel notch or arrow key moves a few
  rows instead of jumping dozens of lines.
- **Font, size and line height** follow the editor's Appearance settings (⌘= / ⌘−).

### Claude Manager: compare accounts

- **Plan usage for every account at a glance.** The Compare tab opens with one card per
  account showing how much of the 5-hour and weekly limits (and per-model limits, when
  Anthropic reports them) is used and when each resets, coloured green / amber / red,
  and names the account with the most room left. Two sources, each turned on per
  account:
  - **Status line** — DevTool adds a small script as the account's Claude Code status
    line (your existing status line keeps working; turning it off restores it). Claude
    Code hands it the plan usage; no token is read and nothing goes over the network.
    The numbers update while that account has a session open.
  - **API** — DevTool reads the account's sign-in token and asks Anthropic, at most every
    5 minutes while the Compare tab is open. Always current, but the endpoint is not
    published by Anthropic and may change or refuse, and using a personal plan's token
    from another tool may not fit its terms. The token is never stored or shown.
- **A Compare tab puts every account side by side** — usage in the last 5 hours, today,
  7 and 30 days (tokens or cost), running sessions, last activity, main model and a
  7-day cost chart — and points out the account that used the least in the last 5
  hours, so picking the account for your next session is one look.
- **Shared sessions are split by who ran them.** When several accounts share one
  sessions folder (account managers such as Orca do this), a session is now credited to
  the account seen running it, or whose `.claude.json` names it as a project's last
  session. What cannot be attributed shows in its own "Shared (unknown)" column instead
  of being added to the first account.

### Claude Manager: rename accounts

- **Give an account any name.** Hover an account in the Accounts tab and click the pencil
  to rename it — handy for profiles that other tools create with names like `home` or a
  long folder path. Enter saves, Escape cancels; only the name shown in DevTool changes,
  never the folder.
- The **Add account** button is gone from the toolbar; adding an account stays at the
  top of the Accounts tab.

### Fixes

- **In-app updates no longer fail with "403 Forbidden".** The update manifest pointed
  each download at GitHub's API, which refuses unauthenticated requests after 60 an hour
  per IP address — so on a shared office or VPN connection, **Install** failed. Updates
  now download from the release's public download link, which has no such limit.

### Claude Manager: delete an account, and accounts that share sessions

- **Delete an account from this computer.** Next to "stop tracking" (which only hides an
  account in DevTool), each account can now be deleted: its config directory — sessions,
  settings and stored sign-in — is moved to the Trash / Recycle Bin, so it can be
  restored. It is refused while a session of that account is running.
- **Accounts that share their sessions are no longer counted twice.** Account managers
  often link the sessions folder between profiles, which made two accounts show the same
  sessions, tokens and cost — and doubled the totals. Shared sessions are now counted
  once, and the other account says which one it shares with.

### Fixes

- **Claude Manager:** adding an account is easier to find and no longer waits for the
  scan. There is an **Add account** button in the toolbar, the path field and **Browse…**
  are at the top of the Accounts tab, and the Accounts and Config tabs open even while
  the first scan is still running or when it fails — which is when you most need them.

### New tool: Claude Manager

- **See every Claude Code session on this machine in one place** — which ones are
  working, which are waiting for you, which are idle — with the project, branch, model,
  subagent count and process id of each.
- **Usage:** tokens and an estimated cost for today, 7 days, 30 days or all time, broken
  down by account, model, project and day, plus the last five hours at a glance. Cost is
  an estimate at API list prices; it is not your remaining plan limit.
- **Several accounts, wherever they live:** each account is a Claude Code config
  directory. They are found automatically — in the standard locations, from Claude
  processes started by other tools (account switchers, agent orchestrators), and by a
  search of your home folder — and you can add any other path by typing it or browsing
  to it; a parent folder holding several accounts works too. See who is signed in to
  each, and copy the command that starts Claude with that account or reopens a session
  in it.
- **Read and search conversations:** click a session to read it (tool calls on request),
  or search what you and Claude wrote across every session and jump to the match.
- **Chart, budgets, export:** cost or tokens over time; a daily and a monthly budget with
  a system notification at 80% and when exceeded (while the tool is open in a tab); the
  selected range as CSV or JSON.
- **Config per account:** see an account's `settings.json`, `CLAUDE.md`, hooks, MCP
  servers, agents, commands and skills. `settings.json` and `CLAUDE.md` can be edited or
  copied to another account — the previous version is kept as `.devtool-bak`.
- Local only: it never opens the credentials file and sends nothing anywhere. The only
  files it changes are `settings.json` and `CLAUDE.md`, when you save them. Desktop app
  only.

### Fixes

- **Pasting very large text no longer freezes the app.** Pasting a few megabytes of
  single-line text (a minified JSON, a long Base64 string) into Text Counter, Text
  Transformer, Encode · Hash · Encrypt or Regex Tester while the cursor was in the field
  could hang the window for 15–45 seconds, and again each time you switched back to that
  tool. It now takes about a second.
- **Cron Generator:** the suggestions button next to each field shows its icon again
  (it was a blank square).
- **Text Editor:** the Timeline heading no longer overlaps the Local History switch in
  a narrow side bar. The switch's name is in its tooltip.
- **API Client:** the environment pickers show the full environment name on wide
  windows instead of cutting it to "No E…".

### Encode · Hash · Encrypt: JWT tab, key generator, a real pipeline

- **JWT Debugger is now the JWT tab** of Encode · Hash · Encrypt. Your token, keys and
  settings move over on first launch; old `/jwt` links and the ⌘K suggestion for a
  copied token open the tab. If you had JWT Debugger on or starred, Encode · Hash ·
  Encrypt is now.
- **Keys tab:** generate Ed25519, RSA 2048/3072/4096, EC P-256/384/521 and X25519 key
  pairs, or HMAC / AES / random secrets. Copy them as PEM, JWK / JWK Set, OpenSSH
  (`authorized_keys` line + private key + fingerprint) or WireGuard keys. Generated keys
  are never saved.
- **Pipeline:** every codec, hash, HMAC (hex / Base64 output, text / base64 / hex keys),
  encrypt / decrypt, JWT and JWS decode / sign / verify (including detached payloads),
  JSON path, regex and split extraction, regex replace and JSON pretty / minify.
  Save pipelines as **templates** (keys stay in the encrypted vault, never in the
  template or its export), or start from the built-in Apple Advanced Commerce,
  App Store Server Notification and payment-HMAC examples.
- **Apple signed payloads:** JWS verify can take the key from the token's `x5c` and
  checks the whole chain up to the pinned Apple Root CA - G3 (Apple's marker OIDs,
  validity at `signedDate`). Revocation is not checked.

### Diff shows exactly what changed

Long texts with a few edits no longer light up every line in between: the exact
characters that differ are highlighted, and Text mode lists every change with its
line:column on both sides — click one to select it in both panes.

### Workspaces: keep the tools you're working with one keystroke away

The tools you open now become tabs in the titlebar, and those tabs survive restarting
the app. Group them into named workspaces (up to 9 — e.g. "Backend debugging" with
API Client, JSON and JWT; "Daily" with Time Tracker and Date / Time) and switch between
them from the workspace menu, ⌘K, or ⌘⌥1–9. ⌘1–9 jumps to a tab, ⌘⇧[ / ⌘⇧] cycles
(Ctrl on Windows/Linux). The previous "open tools" strip only ever appeared in the web
build — on the desktop app it never showed. See `docs/decisions/ui/workspaces.md`.

### Every tool in Vietnamese and English

Choosing Tiếng Việt in Settings now translates every built-in tool, not just the
sidebar and Settings. Technical terms developers use as-is (token, header, payload…)
stay in English, as do raw engine errors (JSON parser, Web Crypto) so they can be
searched verbatim.

### Fixes from a UI/UX audit of every built-in tool

- **2FA:** removing an account now asks first — a deleted TOTP secret can't be
  recovered. **Export** opens the system Save dialog; on the desktop app it previously
  produced no file. Color Picker's **Download palette** had the same problem.
- **Markdown** and **Meeting Notes:** the preview is styled again (headings, lists,
  code, tables, task lists), and clicking a link opens it in your browser instead of
  replacing the whole app window with the web page.
- **Text Transformer:** camelCase / snake_case / … convert each line on its own (a
  list of identifiers used to be merged into one), plus PascalCase, CONSTANT_CASE,
  kebab-case, Title Case and an "all cases at once" view.
- **Cron Generator:** shows the next five run times; Quartz mode no longer flags its
  own 6-field default and presets as invalid.
- **JSON Formatter:** large documents stay fast, the tree works from the keyboard, and
  search shows a match count with Enter / ⇧Enter to jump between matches.
- **Mock Server** stubs, **meeting notes** and **calendar entries** ask before deleting.
- **Lucky Wheel** draws with a cryptographically secure random source.

### For plugin authors: the app's UI kit (SDK 1.1.0)

URL-installed plugins can use DevTool's own components, UX hooks (⌘V quick paste, ⌘Z
history) and translation helpers via `window.__DEVTOOL_VENDOR__.ui` instead of bundling
their own copies. Declare `sdk: '^1.1.0'`. See `docs/plugin-sdk/05-external-install.md`.

### Plugins with a native helper no longer need a new app release

A plugin that ships a native helper program (a "sidecar") used to work only if its
name was hard-coded into the app. Now, the first time such a plugin runs its helper,
DevTool shows a native confirmation dialog with the program's path and SHA-256 and
asks whether to allow it. Your answer is remembered in the OS keychain for that exact
file — a different build of the helper asks again, and uninstalling the plugin forgets
the decision. Helpers bundled with DevTool itself (Redis, RabbitMQ, Container Manager,
Kafka Explorer) run without asking, as before. See
`docs/plugin-sdk/01-architecture.md`.

### ⚠️ Breaking: Redis, RabbitMQ, Container Manager, and Kafka Explorer are now optional plugins

These four tools used to ship built into the app. As of this release they've been
extracted into a separate, optional-install repo
([`developer-desktop-miniapp`](https://github.com/DianaSensei/developer-desktop-miniapp)),
so the base app installer stays small and you only download what you actually use.

**If you used any of these tools before upgrading:**

- After updating, they will no longer appear in the sidebar — this is expected, not a bug.
- Install the ones you need from **Settings → Extensions**, or from the plugins page:
  **https://dianasensei.github.io/starlight-site/plugins**
- Saved connections for these tools are **not migrated automatically** — Tier A
  data for each tool now lives in its own isolated plugin storage location
  instead of the app's shared store. You'll need to re-enter your connection
  details once after installing the plugin. See
  `docs/decisions/architecture/platform-plugin-architecture.md` for why this
  isolation was worth the one-time re-entry cost.
- Nothing else about the app changed — every other tool (API Client, Mock
  Server, Port Scanner, JWT/Base64/Hash utilities, etc.) is still built in as
  before.

Relevant commits: `1b59500` (Redis/RabbitMQ/Container Manager), `5ad6ba2` (Kafka
Explorer), and the Rust-side sidecar cutovers `9a76337`/`d777bb0`/`8566311`.

### JWT Debugger now verifies and signs

The tool decoded a token and stopped there. It now answers the two questions
people actually open it with — is this signature real, and can I mint one like
it — across every algorithm the app's webview can perform: **HS256/384/512,
RS256/384/512, PS256/384/512, ES256/384/512, EdDSA**, plus unsigned `none` for
testing how a server reacts to one.

- **Verify** takes the shared secret for `HS*`, or a PEM public key, an X.509
  certificate, a JWK, or a whole JWK Set (the right key is picked by the
  token's own `kid`).
- **Sign** takes a PKCS#8 private key or private JWK, an expiry like `1h` /
  `7d`, and an optional `kid`. **Generate pair** creates a fresh key pair and
  fills the public half in for the Verify side.
- **Decode** gained a claims table: `exp` / `nbf` / `iat` as real times with
  "in 3 minutes" / "12 days ago", and an expired token says so.
- HMAC secrets carry an explicit encoding (plain text / base64 / base64url /
  hex), because a secret from `openssl rand -base64 32` is *bytes* — signing
  with its printed characters instead produces a token the real service
  rejects.
- Verification never takes the algorithm from the token's own `alg` header
  (that is the algorithm-confusion attack): you pick the algorithm you expect,
  and a token that disagrees is reported as a mismatch. Expired or
  wrong-audience results are shown as such rather than as a bad signature.

Everything runs locally through the OS webview's own Web Crypto — no token,
key or claim leaves the machine — and tokens and keys are held in the OS
secret store rather than ordinary app storage. Over MCP, `jwt_sign` and
`jwt_verify` join `jwt_decode`.
