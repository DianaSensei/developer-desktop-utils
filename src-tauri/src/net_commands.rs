// Tauri command wrappers for the API Client's alternative transports. All
// the logic (and its tests) lives in `net_transport.rs`, which has no Tauri
// dependency. Commands are allowed to the `api-client` plugin through the
// `http_` prefix in its manifest.

use crate::net_transport::{self, CommandSpec, CurlReport, NetRequest, NetResponse};

/// Sends a request from an in-process reqwest client.
#[tauri::command]
pub async fn http_native_send(req: NetRequest) -> Result<NetResponse, String> {
    net_transport::send_native(req).await
}

/// Sends a request by running the machine's own `curl`.
#[tauri::command]
pub async fn http_curl_send(req: NetRequest) -> Result<NetResponse, String> {
    net_transport::send_curl(req).await
}

/// The curl options a send would use, as `[flag, value?]` groups, so the
/// Console can print the command that actually runs.
#[tauri::command]
pub async fn http_curl_command(spec: CommandSpec) -> Result<Vec<Vec<String>>, String> {
    net_transport::curl_command_for(spec).await
}

/// Checks whether the curl engine can run on this machine.
#[tauri::command]
pub async fn http_curl_check() -> CurlReport {
    net_transport::curl_report().await
}

/// Aborts an in-flight native/curl request by its id.
#[tauri::command]
pub fn http_cancel(id: String) -> bool {
    net_transport::cancel(&id)
}
