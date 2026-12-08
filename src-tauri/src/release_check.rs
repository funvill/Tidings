//! The release check (docs/releasing.md). A release bundle carries the
//! updater: its signed artefacts and the public key that installed copies
//! check every update against. The key lives in `tauri.release.conf.json`,
//! which holds a placeholder until the owner makes the signing key.
//!
//! `build.rs` runs [`check_build`] on the configuration Tauri's command line
//! hands the build (`TAURI_CONFIG`, the `--config` files merged), so a
//! release build stops before anything is compiled while the placeholder is
//! there. The shell uses [`updater_key`] to decide whether to register the
//! updater at all: a normal build has none.

use serde_json::Value;

/// What `tauri.release.conf.json` holds until the owner makes the key.
pub const PLACEHOLDER_KEY: &str = "REPLACE_WITH_UPDATER_PUBLIC_KEY";

/// The update feed: `latest.json` of the newest published release.
pub const FEED: &str = "https://github.com/funvill/Tidings/releases/latest/download/latest.json";

/// The updater's public key in `plugins.updater`, when it is a real one:
/// not missing, not empty, not the placeholder, and a minisign public key
/// as `tauri signer generate` writes it (base64 of its two lines).
pub fn updater_key(updater: Option<&Value>) -> Option<&str> {
    let key = updater?.get("pubkey")?.as_str()?.trim();
    if key.is_empty() || key == PLACEHOLDER_KEY {
        return None;
    }
    let text = String::from_utf8(base64_decode(key)?).ok()?;
    text.starts_with("untrusted comment:")
        .then_some(())
        .filter(|()| text.contains("minisign public key"))
        .map(|()| key)
}

/// Whether a configuration asks for a release bundle: one with updater
/// artefacts, or one that sets the updater up.
pub fn is_release(config: &Value) -> bool {
    config.pointer("/bundle/createUpdaterArtifacts") == Some(&Value::Bool(true))
        || config.pointer("/plugins/updater").is_some()
}

/// Refuses a release configuration that could not update itself: no real
/// public key, or a feed other than Tidings' own.
pub fn check_release(config: &Value) -> Result<(), String> {
    let updater = config.pointer("/plugins/updater");
    let key = updater
        .and_then(|u| u.get("pubkey"))
        .and_then(Value::as_str);
    if key.map(str::trim) == Some(PLACEHOLDER_KEY) {
        return Err(format!(
            "The updater's public key in src-tauri/tauri.release.conf.json is still the placeholder {PLACEHOLDER_KEY}. Make the signing key and put its public key there first (docs/releasing.md)."
        ));
    }
    if updater_key(updater).is_none() {
        return Err("The release configuration has no updater public key that Tidings can use (plugins.updater.pubkey, docs/releasing.md).".to_owned());
    }
    let endpoints = updater
        .and_then(|u| u.get("endpoints"))
        .and_then(Value::as_array);
    let only_feed = endpoints.is_some_and(|e| e.len() == 1 && e[0].as_str() == Some(FEED));
    if !only_feed {
        return Err(format!(
            "The updater's endpoints must be exactly [\"{FEED}\"]."
        ));
    }
    Ok(())
}

/// The check `build.rs` runs on `TAURI_CONFIG`: nothing to say for a
/// normal build, the release check for a release one.
pub fn check_build(tauri_config: Option<&str>) -> Result<(), String> {
    let Some(text) = tauri_config.filter(|t| !t.trim().is_empty()) else {
        return Ok(());
    };
    let config: Value =
        serde_json::from_str(text).map_err(|e| format!("TAURI_CONFIG is not JSON: {e}"))?;
    if is_release(&config) {
        check_release(&config)
    } else {
        Ok(())
    }
}

/// Standard base64, with or without padding; `None` for anything else.
fn base64_decode(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    let mut buffer = 0u32;
    let mut bits = 0;
    for c in text.trim_end_matches('=').bytes() {
        let value = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        buffer = (buffer << 6) | u32::from(value);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(u8::try_from((buffer >> bits) & 0xff).ok()?);
        }
    }
    Some(out)
}

/// A made-up key in the shape `tauri signer generate` writes. It is not a
/// real key and nothing can be signed for it.
#[cfg(test)]
pub const SHAPED_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDAwMDAwMDAwMDAwMDAwMDAKUldRQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBCg==";

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::Path;

    fn read(name: &str) -> Value {
        let file = Path::new(env!("CARGO_MANIFEST_DIR")).join(name);
        serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap()
    }

    fn release(pubkey: &str) -> Value {
        json!({
            "bundle": { "createUpdaterArtifacts": true },
            "plugins": { "updater": { "pubkey": pubkey, "endpoints": [FEED] } }
        })
    }

    #[test]
    fn the_committed_release_config_is_refused_while_it_holds_the_placeholder() {
        let config = read("tauri.release.conf.json");
        assert!(is_release(&config));
        let key = config
            .pointer("/plugins/updater/pubkey")
            .and_then(Value::as_str);
        if key == Some(PLACEHOLDER_KEY) {
            let error = check_release(&config).unwrap_err();
            assert!(error.contains(PLACEHOLDER_KEY), "{error}");
            let text = serde_json::to_string(&config).unwrap();
            assert!(check_build(Some(&text)).is_err());
        } else {
            // Once the owner has put the real key there, it must pass.
            check_release(&config).unwrap();
        }
    }

    #[test]
    fn a_release_only_accepts_an_update_signed_for_the_version_it_announces() {
        // The signatures carry `version:` in their trusted comment (seen in
        // v0.1.0's), so an older genuine installer can't pass as a newer one.
        let config = read("tauri.release.conf.json");
        assert_eq!(
            config.pointer("/plugins/updater/requireSignedVersion"),
            Some(&Value::Bool(true))
        );
    }

    #[test]
    fn the_placeholder_an_empty_or_a_malformed_key_is_refused() {
        for key in [PLACEHOLDER_KEY, "", "   ", "not a key", "aGVsbG8="] {
            assert!(check_release(&release(key)).is_err(), "{key:?}");
            assert!(updater_key(release(key).pointer("/plugins/updater")).is_none());
        }
        assert!(check_release(&json!({ "bundle": { "createUpdaterArtifacts": true } })).is_err());
    }

    #[test]
    fn a_key_in_the_right_shape_with_tidings_feed_passes() {
        check_release(&release(SHAPED_KEY)).unwrap();
        let mut other_feed = release(SHAPED_KEY);
        other_feed["plugins"]["updater"]["endpoints"] = json!(["https://example.com/latest.json"]);
        assert!(check_release(&other_feed).is_err());
    }

    #[test]
    fn a_normal_build_is_not_a_release_and_has_no_updater() {
        let config = read("tauri.conf.json");
        assert!(!is_release(&config));
        assert!(updater_key(config.pointer("/plugins/updater")).is_none());
        assert_eq!(check_build(None), Ok(()));
        assert_eq!(check_build(Some("")), Ok(()));
        let bundle = serde_json::to_string(&read("tauri.bundle.conf.json")).unwrap();
        assert_eq!(check_build(Some(&bundle)), Ok(()));
    }
}
