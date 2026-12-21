// Claude Manager — read-only monitor for Claude Code's local data.
//
// One "profile" is one Claude Code config directory (`~/.claude`, or
// whatever `CLAUDE_CONFIG_DIR` points at for a second account). For each
// profile this reads:
//
//   <dir>/projects/<project>/<session>.jsonl      session transcripts
//   <dir>/projects/<project>/<session>/subagents/ subagent transcripts
//   <dir>/sessions/<pid>.json                     live-process registry
//   <dir>/.claude.json  (or ~/.claude.json)       signed-in account
//
// and returns per-session metadata plus token usage in hourly buckets.
// Nothing is written, nothing leaves the machine, and `.credentials.json`
// is never opened. Message bodies are not returned either — only a short
// title per session.
//
// Transcripts are append-only and can be very large, so parsed state is
// cached per file and a growing file is read from where the last scan
// stopped.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::UNIX_EPOCH;

const TITLE_MAX_CHARS: usize = 140;
const MS_PER_HOUR: i64 = 3_600_000;

// ── Wire types ──────────────────────────────────────────────────────────

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    email: Option<String>,
    organization: Option<String>,
    display_name: Option<String>,
}

/// Token usage of one model within one clock hour (UTC), for one session.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageBucket {
    /// Hours since the Unix epoch. The frontend regroups by local day.
    hour: i64,
    model: String,
    input: u64,
    output: u64,
    cache_write_5m: u64,
    cache_write_1h: u64,
    cache_read: u64,
    requests: u64,
}

/// A running Claude Code process attached to a session.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LiveInfo {
    pid: u32,
    /// As Claude Code reports it ("busy", "idle", …); passed through.
    status: Option<String>,
    kind: Option<String>,
    name: Option<String>,
    entrypoint: Option<String>,
    updated_at: Option<i64>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    id: String,
    /// Folder name under `projects/` (the cwd with separators replaced).
    project: String,
    cwd: Option<String>,
    git_branch: Option<String>,
    title: Option<String>,
    version: Option<String>,
    started_at: Option<i64>,
    last_activity_at: Option<i64>,
    /// Prompts typed by the user (tool results excluded).
    prompts: u64,
    subagents: u64,
    /// "user" | "assistant" — who wrote the last conversation line.
    last_role: Option<String>,
    last_stop_reason: Option<String>,
    live: Option<LiveInfo>,
    buckets: Vec<UsageBucket>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProfileSnapshot {
    config_dir: String,
    exists: bool,
    account: Option<Account>,
    sessions: Vec<SessionInfo>,
    /// Sessions of this directory that an earlier directory in the same
    /// scan already listed, and that directory's `config_dir`. Tools that
    /// keep one directory per account often link or copy `projects/`
    /// between them, so the same transcripts show up under each.
    shared_sessions: u64,
    shares_data_with: Option<String>,
    /// Ids of the sessions an earlier directory lists that this one has too.
    shared_session_ids: Vec<String>,
    /// Sessions this account is known to have run, whichever directory lists
    /// them: the ones its own process registry shows running now, and the
    /// last session of each project in its `.claude.json`. Transcripts do not
    /// record the account, so this is what lets shared sessions be split.
    claimed_sessions: Vec<String>,
    /// Plan usage saved by DevTool's status line script, if installed.
    statusline_quota: Option<crate::claude_quota::QuotaReading>,
    quota_hook: bool,
    /// In a partial scan result: sessions sent before that are gone now.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    removed: Vec<String>,
}

/// What `claude_monitor_scan` returns. After the first call, `sessions`
/// holds only the sessions that are new or changed since the scan named by
/// `since`, and `removed` the ones that disappeared — a few kilobytes instead
/// of every session's history, which reached tens of megabytes on busy
/// machines and froze the window while it was parsed every few seconds.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    token: u64,
    /// The caller replaces what it has instead of merging.
    full: bool,
    /// More changed sessions are waiting: call again right away with this
    /// token. Sessions go out newest first, at most `SCAN_PAGE` per call, so
    /// no single answer is big enough to stall the window while it is read.
    more: bool,
    profiles: Vec<ProfileSnapshot>,
}

/// Sessions per scan answer. A session with its hourly usage is a few KB of
/// JSON, so this keeps each answer to a few MB.
const SCAN_PAGE: usize = 800;

// ── Transcript lines (only the fields we read) ──────────────────────────

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Line {
    #[serde(rename = "type")]
    kind: Option<String>,
    timestamp: Option<String>,
    cwd: Option<String>,
    git_branch: Option<String>,
    version: Option<String>,
    session_id: Option<String>,
    request_id: Option<String>,
    is_meta: Option<bool>,
    ai_title: Option<String>,
    custom_title: Option<String>,
    summary: Option<String>,
    message: Option<Message>,
}

#[derive(Deserialize)]
struct Message {
    id: Option<String>,
    model: Option<String>,
    stop_reason: Option<String>,
    usage: Option<Usage>,
    content: Option<Content>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Content {
    Text(String),
    Blocks(Vec<Block>),
    Other(serde::de::IgnoredAny),
}

#[derive(Deserialize)]
struct Block {
    #[serde(rename = "type")]
    kind: Option<String>,
    text: Option<String>,
}

#[derive(Deserialize, Default)]
struct Usage {
    #[serde(default)]
    input_tokens: u64,
    #[serde(default)]
    output_tokens: u64,
    #[serde(default)]
    cache_creation_input_tokens: u64,
    #[serde(default)]
    cache_read_input_tokens: u64,
    cache_creation: Option<CacheCreation>,
}

#[derive(Deserialize, Default)]
struct CacheCreation {
    #[serde(default)]
    ephemeral_5m_input_tokens: u64,
    #[serde(default)]
    ephemeral_1h_input_tokens: u64,
}

// ── Per-file parsed state ───────────────────────────────────────────────

#[derive(Clone, Debug, Default)]
struct MsgUsage {
    hour: i64,
    model: String,
    input: u64,
    output: u64,
    cache_write_5m: u64,
    cache_write_1h: u64,
    cache_read: u64,
}

#[derive(Clone, Debug, Default)]
struct FileState {
    /// Bytes consumed so far; always ends on a line boundary.
    offset: u64,
    mtime_ms: i64,
    /// `sessionId` from the lines; names the parent for old-style
    /// `agent-*.jsonl` files that sit beside their session.
    session_id: Option<String>,
    cwd: Option<String>,
    git_branch: Option<String>,
    version: Option<String>,
    custom_title: Option<String>,
    ai_title: Option<String>,
    summary: Option<String>,
    first_prompt: Option<String>,
    started_at: Option<i64>,
    last_activity_at: Option<i64>,
    prompts: u64,
    last_role: Option<String>,
    last_stop_reason: Option<String>,
    /// Keyed by API message id. One response is written as several lines
    /// (one per content block) that repeat the id, and a resumed session
    /// copies earlier messages into its new file — both must count once.
    messages: HashMap<String, MsgUsage>,
    anonymous: u64,
}

pub(crate) fn parse_ts(raw: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(raw)
        .ok()
        .map(|t| t.timestamp_millis())
}

fn truncate_title(text: &str) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= TITLE_MAX_CHARS {
        return flat;
    }
    let mut out: String = flat.chars().take(TITLE_MAX_CHARS).collect();
    out.push('…');
    out
}

/// The text of a prompt the user typed, or `None` for tool results and
/// harness-injected messages (those start with an XML-style tag).
fn prompt_text(content: &Content) -> Option<&str> {
    let text = match content {
        Content::Text(s) => Some(s.as_str()),
        Content::Blocks(blocks) => blocks
            .iter()
            .find(|b| b.kind.as_deref() == Some("text"))
            .and_then(|b| b.text.as_deref()),
        Content::Other(_) => None,
    }?;
    let trimmed = text.trim();
    (!trimmed.is_empty() && !trimmed.starts_with('<')).then_some(trimmed)
}

impl FileState {
    fn apply(&mut self, line: Line) {
        if self.session_id.is_none() {
            self.session_id = line.session_id;
        }
        if let Some(t) = line.custom_title {
            self.custom_title = Some(t);
        }
        if let Some(t) = line.ai_title {
            self.ai_title = Some(t);
        }
        if let Some(t) = line.summary {
            self.summary = Some(t);
        }
        if line.cwd.is_some() {
            self.cwd = line.cwd;
        }
        if line.git_branch.is_some() {
            self.git_branch = line.git_branch;
        }
        if line.version.is_some() {
            self.version = line.version;
        }

        let kind = line.kind.as_deref().unwrap_or("");
        if kind != "user" && kind != "assistant" {
            return;
        }
        let ts = line.timestamp.as_deref().and_then(parse_ts);
        if let Some(ts) = ts {
            self.started_at = Some(self.started_at.map_or(ts, |s| s.min(ts)));
            self.last_activity_at = Some(self.last_activity_at.map_or(ts, |s| s.max(ts)));
        }
        self.last_role = Some(kind.to_string());
        let Some(message) = line.message else { return };

        if kind == "user" {
            self.last_stop_reason = None;
            if line.is_meta == Some(true) {
                return;
            }
            if let Some(text) = message.content.as_ref().and_then(prompt_text) {
                self.prompts += 1;
                if self.first_prompt.is_none() {
                    self.first_prompt = Some(truncate_title(text));
                }
            }
            return;
        }

        self.last_stop_reason = message.stop_reason;
        let (Some(usage), Some(model)) = (message.usage, message.model) else { return };
        // Claude Code's own placeholder replies (errors, interrupts).
        if model.starts_with('<') {
            return;
        }
        let total_write = usage.cache_creation_input_tokens;
        let (w5, w1) = match usage.cache_creation {
            Some(c) if c.ephemeral_5m_input_tokens + c.ephemeral_1h_input_tokens > 0 => {
                (c.ephemeral_5m_input_tokens, c.ephemeral_1h_input_tokens)
            }
            // Older transcripts carry only the total; 5 minutes was the
            // only TTL Claude Code used then.
            _ => (total_write, 0),
        };
        let key = match (message.id, line.request_id) {
            (Some(id), _) => id,
            (None, Some(req)) => req,
            (None, None) => {
                self.anonymous += 1;
                format!("anon-{}", self.anonymous)
            }
        };
        // Later lines of the same response repeat or extend the usage.
        self.messages.insert(
            key,
            MsgUsage {
                hour: ts.unwrap_or(0).div_euclid(MS_PER_HOUR),
                model,
                input: usage.input_tokens,
                output: usage.output_tokens,
                cache_write_5m: w5,
                cache_write_1h: w1,
                cache_read: usage.cache_read_input_tokens,
            },
        );
    }

    fn title(&self) -> Option<String> {
        self.custom_title
            .clone()
            .or_else(|| self.ai_title.clone())
            .or_else(|| self.summary.clone())
            .map(|t| truncate_title(&t))
            .or_else(|| self.first_prompt.clone())
    }
}

pub(crate) fn mtime_ms(meta: &fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as i64)
}

/// Reads `path` into `state`, continuing from `state.offset`. A trailing
/// line without a newline is left for the next call (still being written).
fn read_into(path: &Path, state: &mut FileState) -> std::io::Result<()> {
    let mut file = File::open(path)?;
    file.seek(SeekFrom::Start(state.offset))?;
    let mut reader = BufReader::with_capacity(256 * 1024, file);
    let mut buf = Vec::new();
    loop {
        buf.clear();
        let n = reader.read_until(b'\n', &mut buf)?;
        if n == 0 || buf.last() != Some(&b'\n') {
            break;
        }
        state.offset += n as u64;
        if let Ok(line) = serde_json::from_slice::<Line>(&buf) {
            state.apply(line);
        }
    }
    Ok(())
}

type Cache = Mutex<HashMap<PathBuf, FileState>>;

fn cache() -> &'static Cache {
    static CACHE: OnceLock<Cache> = OnceLock::new();
    CACHE.get_or_init(Default::default)
}

/// Parsed state of `path`, re-reading only what changed since last time.
fn load_file(path: &Path, cache: &Cache) -> Option<FileState> {
    let meta = fs::metadata(path).ok()?;
    let (len, mtime) = (meta.len(), mtime_ms(&meta));
    let previous = cache.lock().ok()?.get(path).cloned();
    let mut state = match previous {
        Some(s) if s.offset == len && s.mtime_ms == mtime => return Some(s),
        // Grew: keep what we have and read the new tail.
        Some(s) if s.offset <= len => s,
        // Shrank (rewritten or truncated): start over.
        _ => FileState::default(),
    };
    read_into(path, &mut state).ok()?;
    state.mtime_ms = mtime;
    if let Ok(mut map) = cache.lock() {
        map.insert(path.to_path_buf(), state.clone());
    }
    Some(state)
}

// ── Directory walk ──────────────────────────────────────────────────────

fn jsonl_files(dir: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|e| e == "jsonl") && p.is_file())
        .collect();
    out.sort();
    out
}

fn file_stem(path: &Path) -> String {
    path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

struct SessionFiles {
    id: String,
    project: String,
    main: Option<FileState>,
    subagents: Vec<FileState>,
}

fn entry<'a>(out: &'a mut HashMap<String, SessionFiles>, id: String, project: &str) -> &'a mut SessionFiles {
    out.entry(id.clone()).or_insert_with(|| SessionFiles {
        id,
        project: project.to_string(),
        main: None,
        subagents: Vec::new(),
    })
}

fn collect_project(project_dir: &Path, cache: &Cache, out: &mut HashMap<String, SessionFiles>) {
    let project = project_dir
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    for path in jsonl_files(project_dir) {
        let Some(state) = load_file(&path, cache) else { continue };
        let stem = file_stem(&path);
        if stem.starts_with("agent-") {
            // Old layout: the subagent sits beside its session and names
            // the parent in `sessionId`.
            let parent = state.session_id.clone().unwrap_or(stem);
            entry(out, parent, &project).subagents.push(state);
        } else {
            entry(out, stem, &project).main = Some(state);
        }
    }
    // Current layout: <session>/subagents/agent-*.jsonl
    for sub in fs::read_dir(project_dir).into_iter().flatten().flatten() {
        let agents_dir = sub.path().join("subagents");
        if !agents_dir.is_dir() {
            continue;
        }
        let parent = sub.file_name().to_string_lossy().into_owned();
        for path in jsonl_files(&agents_dir) {
            if let Some(state) = load_file(&path, cache) {
                entry(out, parent.clone(), &project).subagents.push(state);
            }
        }
    }
}

fn build_session(files: SessionFiles, seen: &mut HashSet<String>) -> SessionInfo {
    let mut buckets: HashMap<(i64, String), UsageBucket> = HashMap::new();
    let mut add = |state: &FileState| {
        for (id, m) in &state.messages {
            if !seen.insert(id.clone()) {
                continue;
            }
            let b = buckets.entry((m.hour, m.model.clone())).or_insert_with(|| UsageBucket {
                hour: m.hour,
                model: m.model.clone(),
                ..Default::default()
            });
            b.input += m.input;
            b.output += m.output;
            b.cache_write_5m += m.cache_write_5m;
            b.cache_write_1h += m.cache_write_1h;
            b.cache_read += m.cache_read;
            b.requests += 1;
        }
    };
    if let Some(main) = &files.main {
        add(main);
    }
    for sub in &files.subagents {
        add(sub);
    }
    let mut buckets: Vec<UsageBucket> = buckets.into_values().collect();
    buckets.sort_by(|a, b| a.hour.cmp(&b.hour).then_with(|| a.model.cmp(&b.model)));

    // A session known only through its subagents still gets a row.
    let main = files.main.unwrap_or_default();
    let latest_sub = files.subagents.iter().filter_map(|s| s.last_activity_at).max();
    SessionInfo {
        id: files.id,
        project: files.project,
        title: main.title(),
        cwd: main.cwd.or_else(|| files.subagents.iter().find_map(|s| s.cwd.clone())),
        git_branch: main.git_branch,
        version: main.version,
        started_at: main
            .started_at
            .or_else(|| files.subagents.iter().filter_map(|s| s.started_at).min()),
        last_activity_at: main.last_activity_at.max(latest_sub),
        prompts: main.prompts,
        subagents: files.subagents.len() as u64,
        last_role: main.last_role,
        last_stop_reason: main.last_stop_reason,
        live: None,
        buckets,
    }
}

// ── Live-process registry ───────────────────────────────────────────────

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegistryEntry {
    pid: u32,
    session_id: String,
    cwd: Option<String>,
    started_at: Option<i64>,
    version: Option<String>,
    kind: Option<String>,
    entrypoint: Option<String>,
    name: Option<String>,
    status: Option<String>,
    updated_at: Option<i64>,
}

fn read_registry(config_dir: &Path) -> Vec<RegistryEntry> {
    fs::read_dir(config_dir.join("sessions"))
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|e| e == "json"))
        .filter_map(|p| serde_json::from_slice(&fs::read(p).ok()?).ok())
        .collect()
}

fn alive_pids(pids: &[u32]) -> HashSet<u32> {
    if pids.is_empty() {
        return HashSet::new();
    }
    let wanted: Vec<sysinfo::Pid> = pids.iter().map(|p| sysinfo::Pid::from_u32(*p)).collect();
    let mut sys = sysinfo::System::new();
    sys.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::Some(&wanted),
        true,
        sysinfo::ProcessRefreshKind::nothing(),
    );
    pids.iter()
        .copied()
        .filter(|p| sys.process(sysinfo::Pid::from_u32(*p)).is_some())
        .collect()
}

// ── Account ─────────────────────────────────────────────────────────────

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GlobalConfig {
    oauth_account: Option<OauthAccount>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProjectHistory {
    #[serde(default)]
    projects: HashMap<String, ProjectEntry>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProjectEntry {
    last_session_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OauthAccount {
    email_address: Option<String>,
    organization_name: Option<String>,
    display_name: Option<String>,
}

pub(crate) fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

/// Claude Code keeps its global config inside the directory when
/// `CLAUDE_CONFIG_DIR` is set, and beside it (`~/.claude.json`) for the
/// default directory.
fn global_config_candidates(config_dir: &Path, home: Option<&Path>) -> Vec<PathBuf> {
    let mut candidates = vec![config_dir.join(".claude.json")];
    if let Some(home) = home {
        if config_dir == home.join(".claude") {
            candidates.push(home.join(".claude.json"));
        }
    }
    candidates
}

/// `lastSessionId` of every project in the account's `.claude.json`.
fn read_last_session_ids(config_dir: &Path, home: Option<&Path>) -> Vec<String> {
    global_config_candidates(config_dir, home)
        .into_iter()
        .find_map(|path| serde_json::from_slice::<ProjectHistory>(&fs::read(path).ok()?).ok())
        .map(|history| history.projects.into_values().filter_map(|p| p.last_session_id).collect())
        .unwrap_or_default()
}

fn read_account(config_dir: &Path, home: Option<&Path>) -> Option<Account> {
    global_config_candidates(config_dir, home).into_iter().find_map(|path| {
        let config: GlobalConfig = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
        let a = config.oauth_account?;
        Some(Account {
            email: a.email_address,
            organization: a.organization_name,
            display_name: a.display_name,
        })
    })
}

// ── Scan ────────────────────────────────────────────────────────────────

pub(crate) fn expand_home(raw: &str, home: Option<&Path>) -> PathBuf {
    let trimmed = raw.trim();
    match (trimmed.strip_prefix('~'), home) {
        (Some(rest), Some(home)) if rest.is_empty() || rest.starts_with(['/', '\\']) => {
            home.join(rest.trim_start_matches(['/', '\\']))
        }
        _ => PathBuf::from(trimmed),
    }
}

fn scan_profile(
    raw_dir: &str,
    home: Option<&Path>,
    cache: &Cache,
    is_alive: &dyn Fn(&[u32]) -> HashSet<u32>,
    // API message ids already counted, shared across the directories of one
    // scan so a transcript reachable from two of them is counted once.
    seen: &mut HashSet<String>,
) -> ProfileSnapshot {
    let dir = expand_home(raw_dir, home);
    let mut snapshot = ProfileSnapshot { config_dir: raw_dir.to_string(), ..Default::default() };
    if !dir.is_dir() {
        return snapshot;
    }
    snapshot.exists = true;
    snapshot.account = read_account(&dir, home);
    snapshot.statusline_quota = crate::claude_quota::read_statusline_quota(&dir);
    snapshot.quota_hook = crate::claude_quota::hook_installed(&dir);
    crate::claude_quota::refresh_script(&dir);

    let mut by_id: HashMap<String, SessionFiles> = HashMap::new();
    for project in fs::read_dir(dir.join("projects")).into_iter().flatten().flatten() {
        if project.path().is_dir() {
            collect_project(&project.path(), cache, &mut by_id);
        }
    }

    // Oldest first, so a message copied into a resumed session stays with
    // the session that originally paid for it.
    let mut files: Vec<SessionFiles> = by_id.into_values().collect();
    files.sort_by_key(|f| (f.main.as_ref().and_then(|m| m.started_at).unwrap_or(i64::MAX), f.id.clone()));
    let mut sessions: Vec<SessionInfo> = files.into_iter().map(|f| build_session(f, seen)).collect();

    let registry = read_registry(&dir);
    let alive = is_alive(&registry.iter().map(|r| r.pid).collect::<Vec<_>>());
    let mut claims: Vec<String> = read_last_session_ids(&dir, home);
    claims.extend(registry.iter().filter(|r| alive.contains(&r.pid)).map(|r| r.session_id.clone()));
    claims.sort();
    claims.dedup();
    snapshot.claimed_sessions = claims;
    for entry in registry.into_iter().filter(|r| alive.contains(&r.pid)) {
        let live = LiveInfo {
            pid: entry.pid,
            status: entry.status,
            kind: entry.kind,
            name: entry.name,
            entrypoint: entry.entrypoint,
            updated_at: entry.updated_at,
        };
        match sessions.iter_mut().find(|s| s.id == entry.session_id) {
            Some(session) => session.live = Some(live),
            // Started but nothing written to the transcript yet.
            None => sessions.push(SessionInfo {
                id: entry.session_id,
                cwd: entry.cwd,
                version: entry.version,
                started_at: entry.started_at,
                last_activity_at: entry.updated_at.or(entry.started_at),
                live: Some(live),
                ..Default::default()
            }),
        }
    }

    sessions.sort_by_key(|s| std::cmp::Reverse(s.last_activity_at));
    snapshot.sessions = sessions;
    snapshot
}

/// Scans the directories in order. A session id is globally unique, so one
/// that an earlier directory already listed is the same session reached
/// again (a linked or copied `projects/`): it stays with the first
/// directory, and the later one only reports how many it shares.
fn scan_all(
    dirs: &[String],
    home: Option<&Path>,
    cache: &Cache,
    is_alive: &dyn Fn(&[u32]) -> HashSet<u32>,
) -> Vec<ProfileSnapshot> {
    let mut out: Vec<ProfileSnapshot> = Vec::new();
    let mut owner: HashMap<String, usize> = HashMap::new();
    let mut seen = HashSet::new();
    for raw in dirs {
        let mut snapshot = scan_profile(raw, home, cache, is_alive, &mut seen);
        let mut own = Vec::new();
        let mut shared_per_owner: HashMap<usize, u64> = HashMap::new();
        for session in std::mem::take(&mut snapshot.sessions) {
            match owner.get(&session.id) {
                Some(&index) => {
                    *shared_per_owner.entry(index).or_default() += 1;
                    snapshot.shared_session_ids.push(session.id.clone());
                    // Each directory has its own process registry: a session
                    // running under this account is still running.
                    if let Some(first) = out[index].sessions.iter_mut().find(|s| s.id == session.id) {
                        if first.live.is_none() {
                            first.live = session.live;
                        }
                    }
                }
                None => {
                    owner.insert(session.id.clone(), out.len());
                    own.push(session);
                }
            }
        }
        snapshot.shared_sessions = shared_per_owner.values().sum();
        snapshot.shares_data_with = shared_per_owner
            .into_iter()
            .max_by_key(|(index, count)| (*count, std::cmp::Reverse(*index)))
            .map(|(index, _)| out[index].config_dir.clone());
        snapshot.sessions = own;
        out.push(snapshot);
    }
    out
}

/// What the last scan sent: a fingerprint of each session, per directory.
struct Sent {
    token: u64,
    dirs: Vec<String>,
    sessions: Vec<HashMap<String, u64>>,
}

fn sent() -> &'static Mutex<Option<Sent>> {
    static SENT: OnceLock<Mutex<Option<Sent>>> = OnceLock::new();
    SENT.get_or_init(Default::default)
}

fn fingerprint(session: &SessionInfo) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    serde_json::to_vec(session).unwrap_or_default().hash(&mut hasher);
    hasher.finish()
}

/// Cuts a full scan down to what the caller does not have yet. With `since`
/// naming the last answer (for the same directories) it gets the sessions
/// that are new or changed since; otherwise it starts over (`full`). Either
/// way at most `page` sessions go out, newest first, and `more` says to call
/// again; what was not sent stays pending for the next call.
fn diff_scan(
    prev: Option<&Sent>,
    since: Option<u64>,
    dirs: Vec<String>,
    mut profiles: Vec<ProfileSnapshot>,
    page: usize,
) -> (ScanResult, Sent) {
    let token = prev.map_or(1, |p| p.token.wrapping_add(1));
    let base = prev.filter(|p| since == Some(p.token) && p.dirs == dirs);
    let full = base.is_none();
    let mut delivered: Vec<HashMap<String, u64>> = match base {
        Some(b) => b.sessions.clone(),
        None => vec![HashMap::new(); profiles.len()],
    };

    // Everything the caller lacks, newest first.
    let mut pending: Vec<(Option<i64>, usize, usize, u64)> = Vec::new();
    for (p, profile) in profiles.iter().enumerate() {
        for (i, session) in profile.sessions.iter().enumerate() {
            let print = fingerprint(session);
            if delivered[p].get(&session.id) != Some(&print) {
                pending.push((session.last_activity_at, p, i, print));
            }
        }
    }
    pending.sort_by_key(|(last, ..)| std::cmp::Reverse(*last));
    let more = pending.len() > page;
    let mut send: Vec<HashSet<usize>> = vec![HashSet::new(); profiles.len()];
    for &(_, p, i, print) in pending.iter().take(page) {
        send[p].insert(i);
        delivered[p].insert(profiles[p].sessions[i].id.clone(), print);
    }

    for (p, profile) in profiles.iter_mut().enumerate() {
        let current: HashSet<&str> = profile.sessions.iter().map(|s| s.id.as_str()).collect();
        let mut removed: Vec<String> = delivered[p].keys().filter(|id| !current.contains(id.as_str())).cloned().collect();
        removed.sort();
        for id in &removed {
            delivered[p].remove(id);
        }
        let keep = &send[p];
        let mut index = 0;
        profile.sessions.retain(|_| {
            index += 1;
            keep.contains(&(index - 1))
        });
        profile.removed = removed;
    }
    (ScanResult { token, full, more, profiles }, Sent { token, dirs, sessions: delivered })
}

/// Scans each config directory. `~` expands to the home directory. Pass the
/// `token` of the previous result as `since` to get only what changed.
#[tauri::command]
pub async fn claude_monitor_scan(dirs: Vec<String>, since: Option<u64>) -> Result<ScanResult, String> {
    tokio::task::spawn_blocking(move || {
        let home = home_dir();
        let profiles = scan_all(&dirs, home.as_deref(), cache(), &alive_pids);
        let mut last = sent().lock().unwrap_or_else(|e| e.into_inner());
        let (result, now_sent) = diff_scan(last.as_ref(), since, dirs, profiles, SCAN_PAGE);
        *last = Some(now_sent);
        result
    })
    .await
    .map_err(|e| e.to_string())
}

// ── Detection ───────────────────────────────────────────────────────────
//
// Account switchers and agent orchestrators keep one config directory per
// account wherever they like, and point Claude Code at it through
// `CLAUDE_CONFIG_DIR`. Detection therefore does not rely on a list of known
// tools. It recognises a config directory by its contents, and looks in
// three places: the standard locations, the environment of running
// processes, and a bounded walk of the home folder.

/// How deep below the home folder the walk goes (`~/.tool/accounts/work`
/// is depth 3).
const HOME_SCAN_DEPTH: usize = 4;
/// How deep below a folder the user picked.
const CUSTOM_SCAN_DEPTH: usize = 3;
/// Directories read per walk, so a huge home folder cannot stall a scan.
const SCAN_BUDGET: usize = 20_000;

/// Never hold a config directory; large enough to be worth not entering.
const SKIP_DIRS: &[&str] = &[
    "node_modules", ".git", "target", ".cache", "Caches", ".npm", ".cargo", ".rustup", ".gradle",
    ".m2", ".Trash", "Trash", ".venv", "venv", "__pycache__", ".nvm", ".pyenv", "DerivedData", "Pods",
];

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Detected {
    /// `~`-shortened when under the home folder.
    config_dir: String,
    /// "default" | "env" | "process" | "scan" | "custom"
    source: &'static str,
    /// Looks like a Claude Code config directory. Only `false` for a folder
    /// the user named in which nothing was found.
    valid: bool,
    email: Option<String>,
    sessions: u64,
}

/// Transcripts are named after the session's UUID, or `agent-<id>`.
fn is_transcript_name(name: &str) -> bool {
    let Some(stem) = name.strip_suffix(".jsonl") else { return false };
    stem.starts_with("agent-")
        || (stem.len() == 36 && stem.bytes().filter(|b| *b == b'-').count() == 4)
}

fn count_transcripts(config_dir: &Path) -> u64 {
    fs::read_dir(config_dir.join("projects"))
        .into_iter()
        .flatten()
        .flatten()
        .flat_map(|project| fs::read_dir(project.path()).into_iter().flatten().flatten())
        .filter(|e| is_transcript_name(&e.file_name().to_string_lossy()))
        .count() as u64
}

/// A `projects` folder alone is too common a name, so it must come with
/// transcripts or with Claude Code's own config / credential file. The
/// credential file is only checked for existence, never opened.
fn looks_like_config_dir(dir: &Path) -> bool {
    dir.join("projects").is_dir()
        && (dir.join(".claude.json").is_file()
            || dir.join(".credentials.json").is_file()
            || count_transcripts(dir) > 0)
}

fn shorten(path: &Path, home: Option<&Path>) -> String {
    match home.and_then(|h| path.strip_prefix(h).ok()) {
        Some(rest) if rest.as_os_str().is_empty() => "~".to_string(),
        Some(rest) => format!("~/{}", rest.to_string_lossy().replace('\\', "/")),
        None => path.to_string_lossy().into_owned(),
    }
}

/// Breadth-first, so the shallow, likely places are covered before the
/// budget runs out. Does not enter a config directory it has found.
fn find_config_dirs(root: &Path, max_depth: usize) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let mut queue = std::collections::VecDeque::from([(root.to_path_buf(), 0usize)]);
    let mut budget = SCAN_BUDGET;
    while let Some((dir, depth)) = queue.pop_front() {
        if looks_like_config_dir(&dir) {
            found.push(dir);
            continue;
        }
        if depth == max_depth || budget == 0 {
            continue;
        }
        budget -= 1;
        let mut children: Vec<PathBuf> = fs::read_dir(&dir)
            .into_iter()
            .flatten()
            .flatten()
            // `file_type` does not follow symlinks, so links are not entered.
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
            .filter(|e| !SKIP_DIRS.contains(&e.file_name().to_string_lossy().as_ref()))
            .map(|e| e.path())
            .collect();
        children.sort();
        queue.extend(children.into_iter().map(|c| (c, depth + 1)));
    }
    found
}

/// `CLAUDE_CONFIG_DIR` of every process whose environment the OS lets us
/// read — how a directory used by another tool is found while that tool
/// has Claude running. Only that one variable is looked at.
fn process_config_dirs() -> Vec<PathBuf> {
    let mut sys = sysinfo::System::new();
    sys.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::All,
        true,
        sysinfo::ProcessRefreshKind::nothing().with_environ(sysinfo::UpdateKind::Always),
    );
    sys.processes()
        .values()
        .flat_map(|p| p.environ())
        .filter_map(|kv| kv.to_str()?.strip_prefix("CLAUDE_CONFIG_DIR=").map(PathBuf::from))
        .collect()
}

struct Collector<'a> {
    home: Option<&'a Path>,
    seen: HashSet<PathBuf>,
    out: Vec<Detected>,
}

impl Collector<'_> {
    /// First source to name a directory wins; later ones are duplicates.
    fn add(&mut self, dir: &Path, source: &'static str, valid: bool) {
        let canonical = fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
        if !self.seen.insert(canonical) {
            return;
        }
        self.out.push(Detected {
            config_dir: shorten(dir, self.home),
            source,
            valid,
            email: read_account(dir, self.home).and_then(|a| a.email),
            sessions: count_transcripts(dir),
        });
    }
}

/// Everything detection can find without being told where to look.
/// `env_dirs` are `CLAUDE_CONFIG_DIR` values, with where each was seen.
fn detect_auto(home: Option<&Path>, env_dirs: &[(PathBuf, &'static str)]) -> Vec<Detected> {
    let mut c = Collector { home, seen: HashSet::new(), out: Vec::new() };
    if let Some(home) = home {
        // The two places Claude Code itself uses.
        for dir in [home.join(".claude"), home.join(".config").join("claude")] {
            if dir.join("projects").is_dir() {
                c.add(&dir, "default", true);
            }
        }
    }
    for (dir, source) in env_dirs {
        // A directory Claude was started with is one even before it has data.
        if dir.is_dir() {
            c.add(dir, source, true);
        }
    }
    if let Some(home) = home {
        for dir in find_config_dirs(home, HOME_SCAN_DEPTH) {
            c.add(&dir, "scan", true);
        }
    }
    c.out
}

/// Checks folders the user named: each one itself, then the folders below
/// it. A folder with nothing in it comes back once, marked not valid.
fn detect_in_roots(roots: &[String], home: Option<&Path>) -> Vec<Detected> {
    let mut c = Collector { home, seen: HashSet::new(), out: Vec::new() };
    for raw in roots {
        let root = expand_home(raw, home);
        if looks_like_config_dir(&root) {
            c.add(&root, "custom", true);
            continue;
        }
        let inside = find_config_dirs(&root, CUSTOM_SCAN_DEPTH);
        if inside.is_empty() {
            c.add(&root, "custom", false);
        }
        for dir in inside {
            c.add(&dir, "scan", true);
        }
    }
    c.out
}

/// Finds Claude Code config directories. With no `roots`: the standard
/// locations, `CLAUDE_CONFIG_DIR` of this app and of running processes,
/// and a bounded walk of the home folder. With `roots`: those folders and
/// what is below them.
#[tauri::command]
pub async fn claude_monitor_detect(roots: Option<Vec<String>>) -> Result<Vec<Detected>, String> {
    tokio::task::spawn_blocking(move || {
        let home = home_dir();
        match roots.filter(|r| !r.is_empty()) {
            Some(roots) => detect_in_roots(&roots, home.as_deref()),
            None => {
                let mut env_dirs: Vec<(PathBuf, &'static str)> = std::env::var_os("CLAUDE_CONFIG_DIR")
                    .map(|d| (PathBuf::from(d), "env"))
                    .into_iter()
                    .collect();
                env_dirs.extend(process_config_dirs().into_iter().map(|d| (d, "process")));
                detect_auto(home.as_deref(), &env_dirs)
            }
        }
    })
    .await
    .map_err(|e| e.to_string())
}

// ── Removing an account ─────────────────────────────────────────────────

const ERR_NOT_CONFIG_DIR: &str = "not-config-dir";
const ERR_IN_USE: &str = "in-use";

/// What `remove_account` will move to the trash for one config directory:
/// the directory, plus `~/.claude.json` for the default `~/.claude` (that
/// file is the default account's sign-in record and project history).
fn account_paths(config_dir: &Path, home: Option<&Path>) -> Vec<PathBuf> {
    let mut paths = vec![config_dir.to_path_buf()];
    if let Some(home) = home {
        let beside = home.join(".claude.json");
        if config_dir == home.join(".claude") && beside.is_file() {
            paths.push(beside);
        }
    }
    paths
}

/// Moves an account's config directory to the OS trash. Refuses anything
/// that is not a Claude Code config directory, the home folder or a
/// filesystem root, and an account that has a session running.
fn remove_account(
    raw_dir: &str,
    home: Option<&Path>,
    is_alive: &dyn Fn(&[u32]) -> HashSet<u32>,
    trash: &dyn Fn(&Path) -> Result<(), String>,
) -> Result<Vec<String>, String> {
    let dir = expand_home(raw_dir, home);
    let is_home = home.is_some_and(|h| fs::canonicalize(h).ok() == fs::canonicalize(&dir).ok());
    if is_home || dir.parent().is_none() || !dir.join("projects").is_dir() {
        return Err(ERR_NOT_CONFIG_DIR.into());
    }
    let pids: Vec<u32> = read_registry(&dir).iter().map(|r| r.pid).collect();
    if !is_alive(&pids).is_empty() {
        return Err(ERR_IN_USE.into());
    }
    let paths = account_paths(&dir, home);
    for path in &paths {
        trash(path)?;
    }
    Ok(paths.iter().map(|p| shorten(p, home)).collect())
}

/// Moves one account's config directory to the trash / recycle bin and
/// returns what was moved. Fails with "in-use" while a Claude Code session
/// of that account is running, and "not-config-dir" for any other folder.
#[tauri::command]
pub async fn claude_monitor_remove_account(dir: String) -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(move || {
        remove_account(&dir, home_dir().as_deref(), &alive_pids, &|path| {
            trash::delete(path).map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn snap(sessions: &[(&str, u64)]) -> ProfileSnapshot {
        ProfileSnapshot {
            exists: true,
            sessions: sessions
                .iter()
                .map(|(id, prompts)| SessionInfo { id: id.to_string(), prompts: *prompts, ..Default::default() })
                .collect(),
            ..Default::default()
        }
    }

    fn ids(p: &ProfileSnapshot) -> Vec<&str> {
        p.sessions.iter().map(|s| s.id.as_str()).collect()
    }

    #[test]
    fn scan_sends_only_what_changed_since_the_callers_token() {
        let dirs = vec!["~/a".to_string(), "~/b".to_string()];
        let (first, sent1) = diff_scan(None, None, dirs.clone(), vec![snap(&[("x", 1), ("y", 2)]), snap(&[("z", 3)])], 100);
        assert!(first.full);
        assert_eq!(ids(&first.profiles[0]), ["x", "y"]);

        // Nothing changed: no sessions sent.
        let (same, sent2) = diff_scan(Some(&sent1), Some(first.token), dirs.clone(), vec![snap(&[("x", 1), ("y", 2)]), snap(&[("z", 3)])], 100);
        assert!(!same.full);
        assert!(same.profiles.iter().all(|p| p.sessions.is_empty() && p.removed.is_empty()));

        // y changed, w is new, x is gone.
        let (delta, sent3) = diff_scan(Some(&sent2), Some(same.token), dirs.clone(), vec![snap(&[("y", 5), ("w", 1)]), snap(&[("z", 3)])], 100);
        assert_eq!(ids(&delta.profiles[0]), ["y", "w"]);
        assert_eq!(delta.profiles[0].removed, ["x"]);
        assert!(delta.profiles[1].sessions.is_empty());

        // A caller with an old token, or other directories, gets everything.
        let (stale, _) = diff_scan(Some(&sent3), Some(first.token), dirs.clone(), vec![snap(&[("y", 5)]), snap(&[])], 100);
        assert!(stale.full);
        assert_eq!(ids(&stale.profiles[0]), ["y"]);
        let (other, _) = diff_scan(Some(&sent3), Some(delta.token), vec!["~/a".to_string()], vec![snap(&[("y", 5)])], 100);
        assert!(other.full);
    }

    #[test]
    fn a_big_scan_goes_out_in_pages_newest_first() {
        let dirs = vec!["~/a".to_string(), "~/b".to_string()];
        let dated = |id: &str, last: i64| SessionInfo { id: id.to_string(), last_activity_at: Some(last), ..Default::default() };
        let profiles = || {
            vec![
                ProfileSnapshot { sessions: vec![dated("a1", 1), dated("a5", 5), dated("a3", 3)], ..Default::default() },
                ProfileSnapshot { sessions: vec![dated("b4", 4), dated("b2", 2)], ..Default::default() },
            ]
        };
        let (p1, s1) = diff_scan(None, None, dirs.clone(), profiles(), 2);
        assert!(p1.full && p1.more);
        assert_eq!((ids(&p1.profiles[0]), ids(&p1.profiles[1])), (vec!["a5"], vec!["b4"]));
        let (p2, s2) = diff_scan(Some(&s1), Some(p1.token), dirs.clone(), profiles(), 2);
        assert!(!p2.full && p2.more);
        assert_eq!((ids(&p2.profiles[0]), ids(&p2.profiles[1])), (vec!["a3"], vec!["b2"]));
        let (p3, s3) = diff_scan(Some(&s2), Some(p2.token), dirs.clone(), profiles(), 2);
        assert!(!p3.more);
        assert_eq!(ids(&p3.profiles[0]), ["a1"]);
        // All delivered: the next call sends nothing.
        let (p4, _) = diff_scan(Some(&s3), Some(p3.token), dirs, profiles(), 2);
        assert!(!p4.more && p4.profiles.iter().all(|p| p.sessions.is_empty() && p.removed.is_empty()));
    }

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(tag: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("claude-monitor-{tag}-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn write(&self, rel: &str, body: &str) -> PathBuf {
            let path = self.0.join(rel);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, body).unwrap();
            path
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn user(ts: &str, text: &str) -> String {
        format!(
            r#"{{"type":"user","timestamp":"{ts}","sessionId":"s1","cwd":"/work/app","gitBranch":"main","version":"2.1.0","message":{{"role":"user","content":"{text}"}}}}"#
        ) + "\n"
    }

    fn assistant(ts: &str, id: &str, model: &str, input: u64, output: u64, stop: &str) -> String {
        format!(
            r#"{{"type":"assistant","timestamp":"{ts}","sessionId":"s1","requestId":"req-{id}","message":{{"id":"{id}","model":"{model}","stop_reason":"{stop}","content":[{{"type":"text","text":"ok"}}],"usage":{{"input_tokens":{input},"output_tokens":{output},"cache_creation_input_tokens":30,"cache_read_input_tokens":40,"cache_creation":{{"ephemeral_5m_input_tokens":10,"ephemeral_1h_input_tokens":20}}}}}}}}"#
        ) + "\n"
    }

    fn scan(dir: &TempDir, cache: &Cache, alive: &[u32]) -> ProfileSnapshot {
        let alive: HashSet<u32> = alive.iter().copied().collect();
        scan_profile(
            &dir.0.to_string_lossy(),
            None,
            cache,
            &|pids| pids.iter().copied().filter(|p| alive.contains(p)).collect(),
            &mut HashSet::new(),
        )
    }

    #[test]
    fn missing_directory_is_reported_not_an_error() {
        let snap = scan_profile("/definitely/not/here", None, &Cache::default(), &|_| HashSet::new(), &mut HashSet::new());
        assert!(!snap.exists);
        assert!(snap.sessions.is_empty());
    }

    #[test]
    fn counts_each_response_once_and_buckets_by_hour_and_model() {
        let dir = TempDir::new("usage");
        let body = [
            user("2026-11-01T10:00:00Z", "fix the login bug"),
            // One response written as two lines: the later line wins.
            assistant("2026-11-01T10:00:05Z", "m1", "claude-opus-5-5", 100, 5, "tool_use"),
            assistant("2026-11-01T10:00:06Z", "m1", "claude-opus-5-5", 100, 50, "tool_use"),
            assistant("2026-11-01T11:30:00Z", "m2", "claude-haiku-5-5", 7, 3, "end_turn"),
            r#"{"type":"ai-title","aiTitle":"Fix login bug","sessionId":"s1"}"#.to_string() + "\n",
        ]
        .concat();
        dir.write("projects/-work-app/s1.jsonl", &body);

        let snap = scan(&dir, &Cache::default(), &[]);
        assert!(snap.exists);
        let s = &snap.sessions[0];
        assert_eq!(s.id, "s1");
        assert_eq!(s.project, "-work-app");
        assert_eq!(s.title.as_deref(), Some("Fix login bug"));
        assert_eq!(s.cwd.as_deref(), Some("/work/app"));
        assert_eq!(s.git_branch.as_deref(), Some("main"));
        assert_eq!(s.prompts, 1);
        assert_eq!(s.last_role.as_deref(), Some("assistant"));
        assert_eq!(s.last_stop_reason.as_deref(), Some("end_turn"));
        assert_eq!(s.buckets.len(), 2);
        let opus = &s.buckets[0];
        assert_eq!((opus.model.as_str(), opus.requests), ("claude-opus-5-5", 1));
        assert_eq!((opus.input, opus.output), (100, 50));
        assert_eq!((opus.cache_write_5m, opus.cache_write_1h, opus.cache_read), (10, 20, 40));
        assert_eq!(s.buckets[1].hour, opus.hour + 1);
    }

    #[test]
    fn title_falls_back_to_the_first_typed_prompt() {
        let dir = TempDir::new("title");
        let body = [
            user("2026-11-01T10:00:00Z", "<command-name>/clear</command-name>"),
            user("2026-11-01T10:00:01Z", "add   dark\\nmode"),
        ]
        .concat();
        dir.write("projects/p/s1.jsonl", &body);
        let snap = scan(&dir, &Cache::default(), &[]);
        assert_eq!(snap.sessions[0].title.as_deref(), Some("add dark mode"));
        assert_eq!(snap.sessions[0].prompts, 1);
    }

    #[test]
    fn appended_lines_are_read_incrementally() {
        let dir = TempDir::new("append");
        let cache = Cache::default();
        let path = dir.write(
            "projects/p/s1.jsonl",
            &assistant("2026-11-01T10:00:00Z", "m1", "claude-opus-5-5", 1, 1, "end_turn"),
        );
        assert_eq!(scan(&dir, &cache, &[]).sessions[0].buckets[0].requests, 1);
        let first_offset = cache.lock().unwrap()[&path].offset;

        // A complete line plus one still being written.
        let mut file = fs::OpenOptions::new().append(true).open(&path).unwrap();
        file.write_all(assistant("2026-11-01T10:01:00Z", "m2", "claude-opus-5-5", 2, 2, "end_turn").as_bytes())
            .unwrap();
        file.write_all(br#"{"type":"assistant","timest"#).unwrap();
        drop(file);

        let snap = scan(&dir, &cache, &[]);
        assert_eq!(snap.sessions[0].buckets[0].requests, 2);
        assert_eq!(snap.sessions[0].buckets[0].input, 3);
        let state = cache.lock().unwrap()[&path].clone();
        assert!(state.offset > first_offset);
        assert!(state.offset < fs::metadata(&path).unwrap().len(), "partial line must not be consumed");
    }

    #[test]
    fn subagents_roll_up_and_resumed_copies_are_not_double_counted() {
        let dir = TempDir::new("agents");
        let original = assistant("2026-11-01T10:00:00Z", "m1", "claude-opus-5-5", 100, 10, "end_turn");
        dir.write("projects/p/s1.jsonl", &[user("2026-11-01T09:59:00Z", "start"), original.clone()].concat());
        dir.write(
            "projects/p/s1/subagents/agent-a.jsonl",
            &assistant("2026-11-01T10:05:00Z", "m-sub", "claude-haiku-5-5", 9, 9, "end_turn"),
        );
        // A resumed session starts with a copy of the earlier response.
        dir.write(
            "projects/p/s2.jsonl",
            &[
                original,
                user("2026-11-02T08:00:00Z", "continue"),
                assistant("2026-11-02T08:00:05Z", "m3", "claude-opus-5-5", 5, 5, "end_turn"),
            ]
            .concat(),
        );

        let snap = scan(&dir, &Cache::default(), &[]);
        let by_id = |id: &str| snap.sessions.iter().find(|s| s.id == id).unwrap();
        let s1 = by_id("s1");
        assert_eq!(s1.subagents, 1);
        assert_eq!(s1.buckets.iter().map(|b| b.requests).sum::<u64>(), 2);
        assert!(s1.buckets.iter().any(|b| b.model == "claude-haiku-5-5"));
        let s2 = by_id("s2");
        assert_eq!(s2.buckets.iter().map(|b| b.requests).sum::<u64>(), 1, "m1 belongs to s1");
        // Most recently active first.
        assert_eq!(snap.sessions[0].id, "s2");
    }

    #[test]
    fn live_registry_marks_running_sessions_and_ignores_dead_pids() {
        let dir = TempDir::new("live");
        dir.write("projects/p/s1.jsonl", &user("2026-11-01T10:00:00Z", "hello"));
        dir.write("sessions/11.json", r#"{"pid":11,"sessionId":"s1","status":"busy","kind":"interactive","name":"app"}"#);
        dir.write("sessions/12.json", r#"{"pid":12,"sessionId":"gone","status":"idle"}"#);
        dir.write("sessions/13.json", r#"{"pid":13,"sessionId":"fresh","cwd":"/work/new","startedAt":5,"status":"idle"}"#);

        let snap = scan(&dir, &Cache::default(), &[11, 13]);
        let live = |id: &str| snap.sessions.iter().find(|s| s.id == id).and_then(|s| s.live.clone());
        assert_eq!(live("s1").unwrap().status.as_deref(), Some("busy"));
        assert!(snap.sessions.iter().all(|s| s.id != "gone"));
        let fresh = snap.sessions.iter().find(|s| s.id == "fresh").unwrap();
        assert_eq!(fresh.cwd.as_deref(), Some("/work/new"));
        assert_eq!(fresh.live.as_ref().unwrap().pid, 13);
    }

    #[test]
    fn account_comes_from_the_config_beside_or_inside_the_directory() {
        let home = TempDir::new("home");
        home.write(".claude/projects/p/s.jsonl", "");
        home.write(".claude.json", r#"{"oauthAccount":{"emailAddress":"a@example.com","organizationName":"Acme"},"projects":{}}"#);
        home.write(".claude-work/projects/p/s.jsonl", "");
        home.write(".claude-work/.claude.json", r#"{"oauthAccount":{"emailAddress":"b@example.com"}}"#);
        home.write(".claude-empty/readme.txt", "");


        let scan_home = |dir: &str| scan_profile(dir, Some(&home.0), &Cache::default(), &|_| HashSet::new(), &mut HashSet::new());
        let default = scan_home("~/.claude");
        assert_eq!(default.config_dir, "~/.claude");
        let account = default.account.unwrap();
        assert_eq!(account.email.as_deref(), Some("a@example.com"));
        assert_eq!(account.organization.as_deref(), Some("Acme"));
        assert_eq!(scan_home("~/.claude-work").account.unwrap().email.as_deref(), Some("b@example.com"));
    }

    const UUID_A: &str = "0a0a0a0a-1111-2222-3333-444444444444.jsonl";

    fn dirs(found: &[Detected]) -> Vec<(&str, &str)> {
        found.iter().map(|d| (d.config_dir.as_str(), d.source)).collect()
    }

    #[test]
    fn detects_directories_wherever_other_tools_keep_them() {
        let home = TempDir::new("detect");
        home.write(&format!(".claude/projects/p/{UUID_A}"), "");
        home.write(".claude.json", r#"{"oauthAccount":{"emailAddress":"a@example.com"}}"#);
        // A switcher's per-account directories, three levels down.
        home.write(&format!(".switcher/instances/work/projects/p/{UUID_A}"), "");
        home.write(".switcher/instances/work/.claude.json", r#"{"oauthAccount":{"emailAddress":"w@example.com"}}"#);
        // Signed in but never used: no transcripts yet.
        home.write(".switcher/instances/fresh/.credentials.json", "{}");
        fs::create_dir_all(home.0.join(".switcher/instances/fresh/projects")).unwrap();
        // Named by a running process, still empty.
        fs::create_dir_all(home.0.join("agents/acct-b")).unwrap();
        // Not config directories: a plain `projects` folder, and one that
        // only sits inside a skipped folder.
        home.write("code/projects/site/data.jsonl", "");
        home.write(&format!("node_modules/x/projects/p/{UUID_A}"), "");

        let env = [(home.0.join("agents/acct-b"), "process"), (home.0.join(".claude"), "env")];
        let found = detect_auto(Some(&home.0), &env);
        assert_eq!(
            dirs(&found),
            vec![
                ("~/.claude", "default"),
                ("~/agents/acct-b", "process"),
                ("~/.switcher/instances/fresh", "scan"),
                ("~/.switcher/instances/work", "scan"),
            ]
        );
        assert!(found.iter().all(|d| d.valid));
        assert_eq!(found[0].email.as_deref(), Some("a@example.com"));
        assert_eq!(found[0].sessions, 1);
        assert_eq!(found[3].email.as_deref(), Some("w@example.com"));
    }

    #[test]
    fn a_named_folder_is_checked_itself_then_searched() {
        let home = TempDir::new("roots");
        home.write(&format!("acct/one/projects/p/{UUID_A}"), "");
        home.write(&format!("acct/two/projects/p/{UUID_A}"), "");
        fs::create_dir_all(home.0.join("empty")).unwrap();

        let roots = |list: &[&str]| -> Vec<String> { list.iter().map(|s| s.to_string()).collect() };
        let exact = detect_in_roots(&roots(&["~/acct/one"]), Some(&home.0));
        assert_eq!(dirs(&exact), vec![("~/acct/one", "custom")]);

        let parent = detect_in_roots(&roots(&["~/acct", "~/acct/one"]), Some(&home.0));
        assert_eq!(dirs(&parent), vec![("~/acct/one", "scan"), ("~/acct/two", "scan")]);

        let nothing = detect_in_roots(&roots(&["~/empty", "/definitely/not/here"]), Some(&home.0));
        assert_eq!(nothing.len(), 2);
        assert!(nothing.iter().all(|d| !d.valid && d.source == "custom"));
    }

    #[test]
    fn the_walk_stops_at_its_depth_limit() {
        let home = TempDir::new("depth");
        home.write(&format!("a/b/c/d/e/projects/p/{UUID_A}"), "");
        assert!(find_config_dirs(&home.0, HOME_SCAN_DEPTH).is_empty());
        assert_eq!(find_config_dirs(&home.0, 5).len(), 1);
    }

    fn scan_many(dirs: &[&TempDir], alive: &[u32]) -> Vec<ProfileSnapshot> {
        let alive: HashSet<u32> = alive.iter().copied().collect();
        let dirs: Vec<String> = dirs.iter().map(|d| d.0.to_string_lossy().into_owned()).collect();
        scan_all(&dirs, None, &Cache::default(), &|pids| {
            pids.iter().copied().filter(|p| alive.contains(p)).collect()
        })
    }

    #[test]
    fn directories_that_share_transcripts_are_counted_once() {
        let first = TempDir::new("share-a");
        let second = TempDir::new("share-b");
        let body = [
            user("2026-11-01T10:00:00Z", "start"),
            assistant("2026-11-01T10:00:05Z", "m1", "claude-opus-5-5", 100, 10, "end_turn"),
        ]
        .concat();
        // The second account's directory holds a copy of the same session
        // (what a linked `projects/` looks like to a reader), plus the
        // registry entry of the process running it there.
        first.write("projects/p/s1.jsonl", &body);
        second.write("projects/p/s1.jsonl", &body);
        second.write("sessions/7.json", r#"{"pid":7,"sessionId":"s1","status":"busy"}"#);

        let snaps = scan_many(&[&first, &second], &[7]);
        assert_eq!(snaps[0].sessions.len(), 1);
        assert_eq!(snaps[0].sessions[0].buckets[0].requests, 1);
        assert_eq!(snaps[0].sessions[0].live.as_ref().unwrap().pid, 7, "live state follows the session");
        assert_eq!((snaps[0].shared_sessions, snaps[0].shares_data_with.clone()), (0, None));

        assert!(snaps[1].exists);
        assert!(snaps[1].sessions.is_empty());
        assert_eq!(snaps[1].shared_sessions, 1);
        assert_eq!(snaps[1].shares_data_with.as_deref(), Some(snaps[0].config_dir.as_str()));
    }

    #[test]
    fn a_directory_keeps_the_sessions_only_it_has() {
        let first = TempDir::new("partial-a");
        let second = TempDir::new("partial-b");
        let turn = |id: &str| assistant("2026-11-01T10:00:05Z", id, "claude-opus-5-5", 1, 1, "end_turn");
        first.write("projects/p/s1.jsonl", &turn("m1"));
        second.write("projects/p/s1.jsonl", &turn("m1"));
        second.write("projects/p/s2.jsonl", &turn("m2"));

        let snaps = scan_many(&[&first, &second], &[]);
        assert_eq!(snaps[1].sessions.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), vec!["s2"]);
        assert_eq!(snaps[1].sessions[0].buckets[0].requests, 1);
        assert_eq!(snaps[1].shared_sessions, 1);
    }

    #[test]
    fn removing_an_account_trashes_its_directory_and_nothing_else() {
        let home = TempDir::new("remove");
        home.write(".claude/projects/p/s.jsonl", "");
        home.write(".claude.json", "{}");
        home.write(".claude-work/projects/p/s.jsonl", "");
        home.write("documents/notes.txt", "");

        let trashed = std::cell::RefCell::new(Vec::new());
        let trash = |path: &Path| {
            trashed.borrow_mut().push(path.to_path_buf());
            Ok(())
        };
        let none_alive = |_: &[u32]| HashSet::new();

        let moved = remove_account("~/.claude-work", Some(&home.0), &none_alive, &trash).unwrap();
        assert_eq!(moved, vec!["~/.claude-work"]);
        // The default account also owns the config file beside its directory.
        let moved = remove_account("~/.claude", Some(&home.0), &none_alive, &trash).unwrap();
        assert_eq!(moved, vec!["~/.claude", "~/.claude.json"]);
        assert_eq!(trashed.borrow().len(), 3);

        for folder in ["~", "~/documents", "~/missing", "/"] {
            let err = remove_account(folder, Some(&home.0), &none_alive, &trash).unwrap_err();
            assert_eq!(err, ERR_NOT_CONFIG_DIR, "{folder}");
        }
        assert_eq!(trashed.borrow().len(), 3, "nothing else was touched");
    }

    #[test]
    fn an_account_with_a_running_session_is_not_removed() {
        let home = TempDir::new("remove-live");
        home.write(".claude-work/projects/p/s.jsonl", "");
        home.write(".claude-work/sessions/9.json", r#"{"pid":9,"sessionId":"s"}"#);
        let trash = |_: &Path| -> Result<(), String> { panic!("must not trash") };
        let alive = |pids: &[u32]| pids.iter().copied().collect::<HashSet<u32>>();
        assert_eq!(remove_account("~/.claude-work", Some(&home.0), &alive, &trash).unwrap_err(), ERR_IN_USE);
    }

    #[test]
    fn a_failing_trash_is_reported() {
        let home = TempDir::new("remove-fail");
        home.write(".claude-work/projects/p/s.jsonl", "");
        let trash = |_: &Path| Err("trash unavailable".to_string());
        let err = remove_account("~/.claude-work", Some(&home.0), &|_| HashSet::new(), &trash).unwrap_err();
        assert_eq!(err, "trash unavailable");
    }

    #[test]
    fn accounts_claim_the_sessions_they_ran() {
        let first = TempDir::new("claim-a");
        let second = TempDir::new("claim-b");
        let turn = assistant("2026-11-01T10:00:05Z", "m1", "claude-opus-5-5", 1, 1, "end_turn");
        for dir in [&first, &second] {
            dir.write("projects/p/s1.jsonl", &turn);
            dir.write("projects/p/s2.jsonl", &turn.replace("m1", "m2"));
        }
        // The second account's history names s1 as a project's last session,
        // and its process registry shows s2 running.
        second.write(
            ".claude.json",
            r#"{"projects":{"/work/app":{"lastSessionId":"s1"},"/work/other":{}}}"#,
        );
        second.write("sessions/5.json", r#"{"pid":5,"sessionId":"s2","status":"busy"}"#);

        let snaps = scan_many(&[&first, &second], &[5]);
        assert!(snaps[0].claimed_sessions.is_empty());
        assert_eq!(snaps[1].claimed_sessions, vec!["s1", "s2"]);
        let mut shared = snaps[1].shared_session_ids.clone();
        shared.sort();
        assert_eq!(shared, vec!["s1", "s2"]);
    }
}
