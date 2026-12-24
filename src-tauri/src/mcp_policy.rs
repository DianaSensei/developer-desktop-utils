// What an MCP client may do to each DevTool tool, decided by the user in
// Settings → MCP and enforced here, in front of every call. The webview only
// passes the user's choices on (`mcp_set_policy`), so a tool's own bridge
// cannot forget to check, and an MCP client has no way to raise its access.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// Owner of the `devtool_mcp_*` tools (McpManageBridge.tsx). They report on
/// MCP itself and can only lower access, so they answer even when it is off.
pub const PLATFORM_ID: &str = "devtool-platform";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Access {
    Off,
    /// Only tools that change nothing.
    Read,
    Full,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Policy {
    /// The master switch: off means no tool answers any MCP client.
    pub enabled: bool,
    /// By plugin id. A plugin that is not listed has full access, which is
    /// what every tool starts with.
    #[serde(default)]
    pub access: HashMap<String, Access>,
}

impl Policy {
    fn access(&self, plugin_id: &str) -> Access {
        if plugin_id == PLATFORM_ID {
            return Access::Full;
        }
        if !self.enabled {
            return Access::Off;
        }
        self.access.get(plugin_id).copied().unwrap_or(Access::Full)
    }

    /// `Err` holds what the client is told, worded so that a model passes the
    /// decision back to the user instead of looking for a way around it.
    pub fn check(&self, plugin_id: &str, tool: &str, annotations: &Value) -> Result<(), String> {
        const ONLY_USER: &str = "Only the user can change this, in DevTool → Settings → MCP.";
        match self.access(plugin_id) {
            Access::Full => Ok(()),
            Access::Read if is_read_only(annotations) => Ok(()),
            Access::Read => Err(format!(
                "\"{tool}\" was not run: the user made {plugin_id} read-only for AI clients, and this tool changes something. {ONLY_USER}"
            )),
            Access::Off if !self.enabled => {
                Err(format!("\"{tool}\" was not run: the user has turned MCP off in DevTool. {ONLY_USER}"))
            }
            Access::Off => Err(format!(
                "\"{tool}\" was not run: the user has turned off MCP access to {plugin_id}. {ONLY_USER}"
            )),
        }
    }
}

fn is_read_only(annotations: &Value) -> bool {
    annotations.get("readOnlyHint").and_then(Value::as_bool).unwrap_or(false)
}

/// The tool's MCP annotations, with the two hints that matter always present:
/// clients show or skip their own confirmation based on them. A plugin
/// released before annotations existed gets them from its tool names; a name
/// that says nothing counts as changing and destructive, MCP's own default.
pub fn annotations(name: &str, given: Option<&Value>) -> Value {
    let mut out = given.and_then(Value::as_object).cloned().unwrap_or_default();
    let read = match out.get("readOnlyHint").and_then(Value::as_bool) {
        Some(read) => read,
        None => {
            let read = given.is_none() && name_says_read(name);
            out.insert("readOnlyHint".into(), json!(read));
            read
        }
    };
    if out.get("destructiveHint").and_then(Value::as_bool).is_none() {
        out.insert("destructiveHint".into(), json!(!read && !name_says_harmless_change(name)));
    }
    Value::Object(out)
}

fn words(name: &str) -> impl Iterator<Item = &str> {
    name.split('_')
}

fn name_says_read(name: &str) -> bool {
    const READS: &[&str] = &["list", "get", "status", "inspect", "logs", "stats", "test", "details"];
    const CHANGES: &[&str] = &[
        "add", "update", "set", "delete", "remove", "create", "start", "stop", "restart", "pause", "unpause", "connect",
        "disconnect", "clear", "publish", "produce", "send", "run", "rename", "move",
    ];
    words(name).any(|w| READS.contains(&w)) && !words(name).any(|w| CHANGES.contains(&w))
}

fn name_says_harmless_change(name: &str) -> bool {
    const HARMLESS: &[&str] = &["add", "create", "connect", "disconnect", "start", "unpause"];
    words(name).any(|w| HARMLESS.contains(&w))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn policy(enabled: bool, access: &[(&str, Access)]) -> Policy {
        Policy { enabled, access: access.iter().map(|(id, a)| (id.to_string(), *a)).collect() }
    }

    fn allowed(policy: &Policy, plugin: &str, tool: &str) -> bool {
        policy.check(plugin, tool, &annotations(tool, None)).is_ok()
    }

    #[test]
    fn a_tool_the_user_never_touched_has_full_access() {
        let p = policy(true, &[]);
        assert!(allowed(&p, "redis-client", "redis_list_connections"));
        assert!(allowed(&p, "redis-client", "redis_delete_connection"));
    }

    #[test]
    fn read_only_stops_every_change_and_nothing_else() {
        let p = policy(true, &[("container-manager", Access::Read)]);
        assert!(allowed(&p, "container-manager", "container_list"));
        assert!(allowed(&p, "container-manager", "container_logs"));
        assert!(!allowed(&p, "container-manager", "container_remove"));
        assert!(!allowed(&p, "container-manager", "container_stop"));
        assert!(!allowed(&p, "container-manager", "container_anything_new"));
        assert!(allowed(&p, "redis-client", "redis_delete_connection"), "other tools keep their own level");
    }

    #[test]
    fn off_and_the_master_switch_stop_everything_but_the_mcp_status() {
        let off = policy(true, &[("api-client", Access::Off)]);
        assert!(!allowed(&off, "api-client", "list_collections"));
        let all_off = policy(false, &[("api-client", Access::Full)]);
        assert!(!allowed(&all_off, "api-client", "list_collections"));
        assert!(allowed(&all_off, PLATFORM_ID, "devtool_mcp_status"));
    }

    #[test]
    fn refusals_say_that_the_choice_is_the_users() {
        for p in [policy(false, &[]), policy(true, &[("x", Access::Off)]), policy(true, &[("x", Access::Read)])] {
            let message = p.check("x", "x_delete", &annotations("x_delete", None)).unwrap_err();
            assert!(message.contains("Only the user can change this"), "{message}");
        }
    }

    #[test]
    fn annotations_given_by_a_plugin_win_over_its_tool_names() {
        let a = annotations("redis_get_and_delete", Some(&json!({ "readOnlyHint": false, "destructiveHint": true, "title": "T" })));
        assert_eq!(a, json!({ "readOnlyHint": false, "destructiveHint": true, "title": "T" }));
        // Given, but silent about reading: never assumed to be read-only.
        assert_eq!(annotations("redis_list_keys", Some(&json!({})))["readOnlyHint"], false);
    }

    #[test]
    fn older_plugins_get_annotations_from_their_tool_names() {
        for name in ["redis_list_connections", "kafka_connection_status", "rabbit_test_connection", "container_inspect", "container_image_details"] {
            assert_eq!(annotations(name, None)["readOnlyHint"], true, "{name}");
        }
        for name in ["container_remove_image", "redis_update_connection", "container_restart", "something_else"] {
            let a = annotations(name, None);
            assert_eq!((a["readOnlyHint"].as_bool(), a["destructiveHint"].as_bool()), (Some(false), Some(true)), "{name}");
        }
        assert_eq!(annotations("redis_connect", None)["destructiveHint"], false);
    }
}
