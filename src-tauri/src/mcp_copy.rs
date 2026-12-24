// Keeps a copy of the MCP server in the app data directory. Shared by the app
// and by bin/devtool-mcp-server.rs (which includes this file by path).
//
// Two places need it: macOS, where a server running from the app bundle
// counts as DevTool itself, and a Linux AppImage, whose own files sit in a
// mount point that has a new path on every launch, so no MCP client could be
// pointed at them.

use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

const NAME: &str = "devtool-mcp-server";

/// Copies `exe` into `dir` unless an identical copy is already there, and
/// returns the copy's path. Writes to a temporary file and renames it, so a
/// server starting at the same moment never runs a half-written copy, and a
/// copy already running keeps its own file. Bytes are copied by hand rather
/// than with `fs::copy`, which would carry the bundle's quarantine attribute.
pub fn refresh(exe: &Path, dir: &Path) -> std::io::Result<PathBuf> {
    let target = dir.join(NAME);
    let bytes = std::fs::read(exe)?;
    if std::fs::read(&target).is_ok_and(|existing| existing == bytes) {
        return Ok(target);
    }
    std::fs::create_dir_all(dir)?;
    let tmp = dir.join(format!(".{NAME}.{}", std::process::id()));
    std::fs::write(&tmp, &bytes)?;
    // Owner only: the copy lives in this user's app data and only this user
    // (their MCP client) runs it.
    std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o700))?;
    std::fs::rename(&tmp, &target).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })?;
    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_copy_is_refreshed_only_when_it_differs() {
        let root = std::env::temp_dir().join(format!("devtool-mcp-copy-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let exe = root.join("DevTool.app/Contents/MacOS/devtool-mcp-server");
        std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
        std::fs::write(&exe, b"v1").unwrap();
        let dir = root.join("data/mcp");

        let copy = refresh(&exe, &dir).unwrap();
        assert_eq!(std::fs::read(&copy).unwrap(), b"v1");
        assert_eq!(std::fs::metadata(&copy).unwrap().permissions().mode() & 0o777, 0o700);
        let first_written = std::fs::metadata(&copy).unwrap().modified().unwrap();

        // Same binary: the copy is reused, not rewritten.
        std::thread::sleep(std::time::Duration::from_millis(20));
        refresh(&exe, &dir).unwrap();
        assert_eq!(std::fs::metadata(&copy).unwrap().modified().unwrap(), first_written);

        // The app was updated: the copy follows.
        std::fs::write(&exe, b"v2").unwrap();
        refresh(&exe, &dir).unwrap();
        assert_eq!(std::fs::read(&copy).unwrap(), b"v2");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "no temporary file left behind");
        let _ = std::fs::remove_dir_all(&root);
    }
}
