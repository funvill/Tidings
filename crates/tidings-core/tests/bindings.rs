//! Fails when the committed TypeScript bindings (ui/src/api/bindings) do not
//! match the Rust types. With `TIDINGS_WRITE_BINDINGS=1` it rewrites them
//! instead; `scripts/bindings.sh` does that.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

fn bindings_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../ui/src/api/bindings")
}

#[test]
fn typescript_bindings_are_current() {
    let want = tidings_core::bindings::render();
    let dir = bindings_dir();

    if std::env::var_os("TIDINGS_WRITE_BINDINGS").is_some_and(|v| !v.is_empty()) {
        if dir.exists() {
            fs::remove_dir_all(&dir).unwrap();
        }
        for (path, text) in &want {
            let file = dir.join(path);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(&file, text).unwrap();
        }
        return;
    }

    let mut have = BTreeMap::new();
    if let Ok(entries) = fs::read_dir(&dir) {
        for e in entries.flatten() {
            let text = fs::read_to_string(e.path()).unwrap_or_default();
            have.insert(
                e.file_name().to_string_lossy().into_owned(),
                text.replace("\r\n", "\n"),
            );
        }
    }
    let mut stale: Vec<String> = Vec::new();
    for (path, text) in &want {
        match have.get(path) {
            None => stale.push(format!("{path} is missing")),
            Some(t) if t != text => stale.push(format!("{path} differs")),
            Some(_) => {}
        }
    }
    for path in have.keys().filter(|p| !want.contains_key(*p)) {
        stale.push(format!("{path} should not exist"));
    }
    assert!(
        stale.is_empty(),
        "The TypeScript bindings in ui/src/api/bindings are stale:\n  {}\nRun scripts/bindings.sh and commit the result.",
        stale.join("\n  ")
    );
}
