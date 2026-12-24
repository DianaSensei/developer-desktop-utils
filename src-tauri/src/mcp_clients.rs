// "Connect" buttons in Settings → MCP: adds DevTool's MCP server to the
// config file of an AI app on this machine, so nobody has to copy a command
// into a terminal or find the right JSON file.
//
// Only runs when the user presses the button. The rest of the file is kept as
// it is, the version before the change is saved next to it, and a file that
// cannot be read is never touched. An entry made earlier by hand, or with
// `claude mcp add`, is recognised by the program it starts whatever its name
// is, so a client never gets DevTool twice.

use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{json, Map, Value};
use tauri::AppHandle;
use toml_edit::DocumentMut;

use crate::claude_monitor::home_dir;

const ENTRY_NAME: &str = "devtool";
const SERVER: &str = "devtool-mcp-server";

#[derive(Clone, Copy)]
enum Format {
    /// Servers by name under this top-level key. `typed` clients want
    /// `"type": "stdio"` in the entry.
    Json { key: &'static str, typed: bool },
    /// `[mcp_servers.<name>]` tables.
    CodexToml,
}

struct Client {
    id: &'static str,
    name: &'static str,
    file: PathBuf,
    /// Exists once the app has been used on this machine.
    marker: PathBuf,
    format: Format,
}

#[derive(Debug, Serialize, PartialEq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum State {
    /// The app is not on this machine.
    Missing,
    None,
    Connected,
    /// Points at another copy of the server, e.g. from before DevTool moved.
    Outdated,
    /// The config file is there but cannot be read, or is not plain JSON/TOML.
    Unreadable,
}

#[derive(Debug, Serialize)]
pub struct ClientStatus {
    id: &'static str,
    name: &'static str,
    file: String,
    state: State,
}

/// Where each app keeps its user-wide MCP servers.
fn clients(home: &Path) -> Vec<Client> {
    #[cfg(target_os = "macos")]
    let app_config = home.join("Library/Application Support");
    #[cfg(target_os = "windows")]
    let app_config = std::env::var_os("APPDATA").map_or_else(|| home.join("AppData/Roaming"), PathBuf::from);
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let app_config = home.join(".config");

    let servers = |typed| Format::Json { key: "mcpServers", typed };
    let client = |id, name, dir: PathBuf, file: &str, format| Client { id, name, file: dir.join(file), marker: dir, format };
    vec![
        Client {
            id: "claude-code",
            name: "Claude Code",
            file: home.join(".claude.json"),
            marker: home.join(".claude"),
            format: servers(true),
        },
        client("claude-desktop", "Claude Desktop", app_config.join("Claude"), "claude_desktop_config.json", servers(false)),
        client("cursor", "Cursor", home.join(".cursor"), "mcp.json", servers(false)),
        client("vscode", "VS Code", app_config.join("Code/User"), "mcp.json", Format::Json { key: "servers", typed: true }),
        client("codex", "Codex", home.join(".codex"), "config.toml", Format::CodexToml),
        client("gemini-cli", "Gemini CLI", home.join(".gemini"), "settings.json", servers(false)),
        client("windsurf", "Windsurf", home.join(".codeium/windsurf"), "mcp_config.json", servers(false)),
    ]
}

fn starts_devtool(command: &str) -> bool {
    // By hand rather than with `Path`: a config may hold a Windows path.
    let program = command.rsplit(['/', '\\']).next().unwrap_or(command);
    program == SERVER || program.eq_ignore_ascii_case("devtool-mcp-server.exe")
}

/// The file's text, or `None` when there is no file yet.
fn read(file: &Path) -> Result<Option<String>, String> {
    match std::fs::read_to_string(file) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Could not read {}: {e}", file.display())),
    }
}

fn parse_json(text: &str) -> Result<Map<String, Value>, String> {
    if text.trim().is_empty() {
        return Ok(Map::new());
    }
    match serde_json::from_str(text) {
        Ok(Value::Object(map)) => Ok(map),
        Ok(_) => Err("it does not hold a JSON object".into()),
        // Comments, mostly: VS Code allows them, and rewriting would lose them.
        Err(e) => Err(format!("it is not plain JSON ({e})")),
    }
}

/// The program DevTool's entry starts, if the file has such an entry.
fn configured_command(format: Format, text: &str) -> Result<Option<String>, String> {
    match format {
        Format::Json { key, .. } => {
            let root = parse_json(text)?;
            Ok(root
                .get(key)
                .and_then(Value::as_object)
                .and_then(|servers| servers.values().find_map(|s| s.get("command")?.as_str().filter(|c| starts_devtool(c))))
                .map(str::to_string))
        }
        Format::CodexToml => {
            let doc: DocumentMut = text.parse().map_err(|e| format!("it is not valid TOML ({e})"))?;
            Ok(doc
                .get("mcp_servers")
                .and_then(|s| s.as_table_like())
                .and_then(|servers| servers.iter().find_map(|(_, s)| s.get("command")?.as_str().filter(|c| starts_devtool(c))))
                .map(str::to_string))
        }
    }
}

/// `text` with DevTool's entry starting `command`: the entry that is there is
/// pointed at it, otherwise one is added.
fn with_entry(format: Format, text: &str, command: &str) -> Result<String, String> {
    match format {
        Format::Json { key, typed } => {
            let mut root = parse_json(text)?;
            let servers = root
                .entry(key)
                .or_insert_with(|| json!({}))
                .as_object_mut()
                .ok_or_else(|| format!("its \"{key}\" is not an object"))?;
            let existing = servers
                .values_mut()
                .filter_map(Value::as_object_mut)
                .find(|s| s.get("command").and_then(Value::as_str).is_some_and(starts_devtool));
            if let Some(entry) = existing {
                entry.insert("command".into(), json!(command));
            } else {
                let mut entry = Map::new();
                if typed {
                    entry.insert("type".into(), json!("stdio"));
                }
                entry.insert("command".into(), json!(command));
                entry.insert("args".into(), json!([]));
                let name = free_name(|n| servers.contains_key(n));
                servers.insert(name, Value::Object(entry));
            }
            to_json(&root)
        }
        Format::CodexToml => {
            let mut doc: DocumentMut = text.parse().map_err(|e| format!("it is not valid TOML ({e})"))?;
            let servers = doc
                .entry("mcp_servers")
                .or_insert_with(|| {
                    let mut table = toml_edit::Table::new();
                    table.set_implicit(true);
                    toml_edit::Item::Table(table)
                })
                .as_table_like_mut()
                .ok_or("its \"mcp_servers\" is not a table")?;
            let existing = servers
                .iter()
                .find(|(_, s)| s.get("command").and_then(|c| c.as_str()).is_some_and(starts_devtool))
                .map(|(name, _)| name.to_string());
            match existing.and_then(|name| servers.get_mut(&name)) {
                Some(entry) => entry["command"] = toml_edit::value(command),
                None => {
                    let mut table = toml_edit::Table::new();
                    table["command"] = toml_edit::value(command);
                    let name = free_name(|n| servers.contains_key(n));
                    servers.insert(&name, toml_edit::Item::Table(table));
                }
            }
            Ok(doc.to_string())
        }
    }
}

fn without_entry(format: Format, text: &str) -> Result<String, String> {
    match format {
        Format::Json { key, .. } => {
            let mut root = parse_json(text)?;
            if let Some(servers) = root.get_mut(key).and_then(Value::as_object_mut) {
                servers.retain(|_, s| !s.get("command").and_then(Value::as_str).is_some_and(starts_devtool));
            }
            to_json(&root)
        }
        Format::CodexToml => {
            let mut doc: DocumentMut = text.parse().map_err(|e| format!("it is not valid TOML ({e})"))?;
            if let Some(servers) = doc.get_mut("mcp_servers").and_then(|s| s.as_table_like_mut()) {
                let ours: Vec<String> = servers
                    .iter()
                    .filter(|(_, s)| s.get("command").and_then(|c| c.as_str()).is_some_and(starts_devtool))
                    .map(|(name, _)| name.to_string())
                    .collect();
                for name in ours {
                    servers.remove(&name);
                }
            }
            Ok(doc.to_string())
        }
    }
}

/// "devtool", or the next free variation when another server has that name.
fn free_name(taken: impl Fn(&str) -> bool) -> String {
    if !taken(ENTRY_NAME) {
        return ENTRY_NAME.into();
    }
    (2..).map(|n| format!("{ENTRY_NAME}-{n}")).find(|n| !taken(n)).expect("an unused name")
}

fn to_json(root: &Map<String, Value>) -> Result<String, String> {
    serde_json::to_string_pretty(root).map(|s| s + "\n").map_err(|e| e.to_string())
}

fn state_of(client: &Client, command: &str) -> State {
    if !client.marker.exists() && !client.file.exists() {
        return State::Missing;
    }
    match read(&client.file).and_then(|text| configured_command(client.format, &text.unwrap_or_default())) {
        Ok(Some(found)) if found == command => State::Connected,
        Ok(Some(_)) => State::Outdated,
        Ok(None) => State::None,
        Err(_) => State::Unreadable,
    }
}

/// Applies `edit` to the client's file. Keeps the previous version in
/// `<file>.devtool-backup`, readable by this user only, since these files can
/// hold other servers' keys.
fn change(client: &Client, edit: impl Fn(&str) -> Result<String, String>) -> Result<(), String> {
    // Through a symlink (dotfiles repositories): replace the file it points
    // to, not the link.
    let file = std::fs::canonicalize(&client.file).unwrap_or_else(|_| client.file.clone());
    let before = read(&file)?;
    let after = edit(before.as_deref().unwrap_or_default())
        .map_err(|e| format!("{} was left as it is: {e}. Add DevTool to it by hand with the text below.", file.display()))?;
    let failed = |e: std::io::Error| format!("Could not write {}: {e}", file.display());
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(failed)?;
    }
    if let Some(before) = before {
        if before == after {
            return Ok(());
        }
        let mut backup = file.as_os_str().to_owned();
        backup.push(".devtool-backup");
        crate::private_file::replace(Path::new(&backup), before).map_err(failed)?;
    }
    crate::private_file::replace(&file, after).map_err(failed)
}

fn with_client<T>(id: &str, run: impl FnOnce(&Client) -> Result<T, String>) -> Result<T, String> {
    let home = home_dir().ok_or("Could not find your home folder")?;
    let list = clients(&home);
    let client = list.iter().find(|c| c.id == id).ok_or_else(|| format!("Unknown app \"{id}\""))?;
    run(client)
}

fn command(app: &AppHandle) -> Result<String, String> {
    crate::mcp_bridge::mcp_sidecar_path(app.clone())
}

#[tauri::command(async)]
pub fn mcp_clients(app: AppHandle) -> Result<Vec<ClientStatus>, String> {
    let command = command(&app)?;
    let home = home_dir().ok_or("Could not find your home folder")?;
    Ok(clients(&home)
        .iter()
        .map(|c| ClientStatus { id: c.id, name: c.name, file: c.file.to_string_lossy().into_owned(), state: state_of(c, &command) })
        .collect())
}

#[tauri::command(async)]
pub fn mcp_client_connect(app: AppHandle, id: String) -> Result<(), String> {
    let command = command(&app)?;
    with_client(&id, |c| change(c, |text| with_entry(c.format, text, &command)))
}

#[tauri::command(async)]
pub fn mcp_client_disconnect(id: String) -> Result<(), String> {
    with_client(&id, |c| change(c, |text| without_entry(c.format, text)))
}

#[cfg(test)]
mod tests {
    use super::*;

    const NEW: &str = "/Applications/DevTool.app/Contents/MacOS/devtool-mcp-server";
    const CLAUDE: Format = Format::Json { key: "mcpServers", typed: true };

    struct Home(PathBuf);
    impl Home {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("devtool-mcp-clients-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn client(&self, id: &str) -> Client {
            clients(&self.0).into_iter().find(|c| c.id == id).unwrap()
        }
        fn write(&self, client: &Client, text: &str) {
            std::fs::create_dir_all(client.file.parent().unwrap()).unwrap();
            std::fs::write(&client.file, text).unwrap();
        }
    }
    impl Drop for Home {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn connecting_keeps_everything_else_in_the_file_and_its_order() {
        let before = r#"{ "zeta": 1, "mcpServers": { "github": { "command": "npx", "env": { "T": "x" } } }, "alpha": [1, 2.50] }"#;
        let after = with_entry(CLAUDE, before, NEW).unwrap();
        let root: Value = serde_json::from_str(&after).unwrap();
        assert_eq!(root.as_object().unwrap().keys().collect::<Vec<_>>(), ["zeta", "mcpServers", "alpha"]);
        assert_eq!(root["mcpServers"]["github"]["env"]["T"], "x");
        assert_eq!(root["mcpServers"]["devtool"], json!({ "type": "stdio", "command": NEW, "args": [] }));
        // Connecting twice changes nothing more.
        assert_eq!(with_entry(CLAUDE, &after, NEW).unwrap(), after);
    }

    #[test]
    fn an_entry_added_by_hand_is_updated_in_place_not_doubled() {
        let before = r#"{"mcpServers":{"devtool-api-client":{"command":"C:\\Old\\devtool-mcp-server.exe","args":["-x"]}}}"#;
        assert_eq!(configured_command(CLAUDE, before).unwrap().as_deref(), Some("C:\\Old\\devtool-mcp-server.exe"));
        let root: Value = serde_json::from_str(&with_entry(CLAUDE, before, NEW).unwrap()).unwrap();
        assert_eq!(root["mcpServers"], json!({ "devtool-api-client": { "command": NEW, "args": ["-x"] } }));
    }

    #[test]
    fn another_server_called_devtool_is_left_alone() {
        let before = r#"{"mcpServers":{"devtool":{"command":"chrome-devtools-mcp"}}}"#;
        let after = with_entry(CLAUDE, before, NEW).unwrap();
        let root: Value = serde_json::from_str(&after).unwrap();
        assert_eq!(root["mcpServers"]["devtool"]["command"], "chrome-devtools-mcp");
        assert_eq!(root["mcpServers"]["devtool-2"]["command"], NEW);
        let removed: Value = serde_json::from_str(&without_entry(CLAUDE, &after).unwrap()).unwrap();
        assert_eq!(removed, serde_json::from_str::<Value>(before).unwrap());
    }

    #[test]
    fn codex_toml_keeps_its_comments() {
        let before = "# mine\nmodel = \"x\" # fast\n\n[mcp_servers.other]\ncommand = \"other\"\n";
        let after = with_entry(Format::CodexToml, before, NEW).unwrap();
        assert!(after.starts_with(before), "{after}");
        assert!(after.contains(&format!("[mcp_servers.devtool]\ncommand = \"{NEW}\"")), "{after}");
        assert_eq!(configured_command(Format::CodexToml, &after).unwrap().as_deref(), Some(NEW));
        assert_eq!(without_entry(Format::CodexToml, &after).unwrap().trim(), before.trim());
        // A new file gets just the entry.
        assert_eq!(with_entry(Format::CodexToml, "", NEW).unwrap(), format!("[mcp_servers.devtool]\ncommand = \"{NEW}\"\n"));
    }

    #[test]
    fn the_state_follows_the_file() {
        let home = Home::new();
        let cursor = home.client("cursor");
        assert_eq!(state_of(&cursor, NEW), State::Missing);
        std::fs::create_dir_all(&cursor.marker).unwrap();
        assert_eq!(state_of(&cursor, NEW), State::None);
        change(&cursor, |t| with_entry(cursor.format, t, NEW)).unwrap();
        assert_eq!(state_of(&cursor, NEW), State::Connected);
        assert_eq!(state_of(&cursor, "/elsewhere/devtool-mcp-server"), State::Outdated);
        change(&cursor, |t| without_entry(cursor.format, t)).unwrap();
        assert_eq!(state_of(&cursor, NEW), State::None);
    }

    #[test]
    fn a_file_with_comments_is_not_touched() {
        let home = Home::new();
        let vscode = home.client("vscode");
        let text = "{\n  // my servers\n  \"servers\": {}\n}";
        home.write(&vscode, text);
        assert_eq!(state_of(&vscode, NEW), State::Unreadable);
        let error = change(&vscode, |t| with_entry(vscode.format, t, NEW)).unwrap_err();
        assert!(error.contains("was left as it is"), "{error}");
        assert_eq!(std::fs::read_to_string(&vscode.file).unwrap(), text);
        assert_eq!(std::fs::read_dir(vscode.file.parent().unwrap()).unwrap().count(), 1);
    }

    #[test]
    fn the_version_before_the_change_is_kept() {
        let home = Home::new();
        let code = home.client("claude-code");
        home.write(&code, "{\"a\":1}");
        change(&code, |t| with_entry(code.format, t, NEW)).unwrap();
        assert_eq!(std::fs::read_to_string(home.0.join(".claude.json.devtool-backup")).unwrap(), "{\"a\":1}");
    }

    #[cfg(unix)]
    #[test]
    fn a_symlinked_config_stays_a_symlink() {
        let home = Home::new();
        let code = home.client("claude-code");
        let real = home.0.join("dotfiles-claude.json");
        std::fs::write(&real, "{}").unwrap();
        std::os::unix::fs::symlink(&real, &code.file).unwrap();
        change(&code, |t| with_entry(code.format, t, NEW)).unwrap();
        assert!(std::fs::symlink_metadata(&code.file).unwrap().is_symlink());
        assert!(std::fs::read_to_string(&real).unwrap().contains(NEW));
    }
}
