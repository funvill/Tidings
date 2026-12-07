//! The updater (design section 12, docs/releasing.md), set up as Owlbum's
//! is: `tauri-plugin-updater` reads `latest.json` from the newest GitHub
//! release and checks the installer's signature against the public key
//! compiled into the program.
//!
//! It is on only in a release build whose configuration carries a real
//! public key (`tauri.release.conf.json`). Anywhere else the plugin is not
//! even registered, a check answers `Off`, and nothing reaches the network.
//! The page checks once at start and from **Check for updates**; it is the
//! one network use Tidings has.

use std::sync::{Mutex, PoisonError};

use tauri::{App, AppHandle, Manager, State};
use tauri_plugin_updater::UpdaterExt;
use tidings_core::api::UpdateCheck;

use crate::release_check;

/// The updater's state, managed by [`set_up`].
#[derive(Default)]
pub struct Updates {
    enabled: bool,
    /// The update the last check found, until it is installed.
    offered: Mutex<Option<tauri_plugin_updater::Update>>,
}

/// Whether the updater is on: a release build with a real public key.
pub fn enabled(development: bool, config: &tauri::Config) -> bool {
    !development && release_check::updater_key(config.plugins.0.get("updater")).is_some()
}

/// Registers the updater when it is on, and its state either way.
pub fn set_up(app: &mut App) -> tauri::Result<()> {
    let on = enabled(cfg!(debug_assertions), app.config());
    if on {
        app.handle()
            .plugin(tauri_plugin_updater::Builder::new().build())?;
    }
    app.manage(Updates {
        enabled: on,
        offered: Mutex::new(None),
    });
    Ok(())
}

/// Asks the feed for a newer version.
#[tauri::command]
pub async fn update_check(
    app: AppHandle,
    updates: State<'_, Updates>,
) -> Result<UpdateCheck, String> {
    if !updates.enabled {
        return Ok(UpdateCheck::Off);
    }
    let updater = app.updater().map_err(|e| e.to_string())?;
    match updater.check().await {
        Ok(Some(update)) => {
            let version = update.version.clone();
            *updates
                .offered
                .lock()
                .unwrap_or_else(PoisonError::into_inner) = Some(update);
            Ok(UpdateCheck::Found { version })
        }
        Ok(None) => Ok(UpdateCheck::UpToDate),
        Err(e) => check_failed(e),
    }
}

/// What a check that got no release means. The plugin says
/// `ReleaseNotFound` for any answer from the feed that is not a success:
/// GitHub's 404 before the first release is published, and a broken feed
/// alike. Owlbum asks the feed again to tell them apart; Tidings reports
/// them as one outcome, `NotPublished`, never as "up to date"
/// (docs/releasing.md). Anything else is a failed check.
pub fn check_failed(error: tauri_plugin_updater::Error) -> Result<UpdateCheck, String> {
    match error {
        tauri_plugin_updater::Error::ReleaseNotFound => Ok(UpdateCheck::NotPublished),
        e => Err(e.to_string()),
    }
}

/// Downloads the update the last check found, checks its signature,
/// installs it and starts Tidings again. The page saves the book first.
/// On Windows the installer ends this process and starts the new version.
#[tauri::command]
pub async fn update_install(app: AppHandle, updates: State<'_, Updates>) -> Result<(), String> {
    // A restart now would end an export part-way through writing its file.
    if app.state::<crate::state::AppState>().exporting.held() {
        return Err(
            "An export is still being written. Wait for it to finish, then try again.".into(),
        );
    }
    let update = updates
        .offered
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone()
        .ok_or("No update is waiting to be installed.")?;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::release_check::SHAPED_KEY;
    use serde_json::json;

    fn config(updater: Option<serde_json::Value>) -> tauri::Config {
        let mut config: tauri::Config = serde_json::from_value(json!({
            "identifier": "com.example.test",
        }))
        .unwrap();
        if let Some(updater) = updater {
            config.plugins.0.insert("updater".into(), updater);
        }
        config
    }

    #[test]
    fn the_updater_is_on_only_in_a_release_build_with_a_real_key() {
        let keyed = config(Some(json!({ "pubkey": SHAPED_KEY })));
        assert!(enabled(false, &keyed));
        assert!(!enabled(true, &keyed));
        assert!(!enabled(false, &config(None)));
        let placeholder = config(Some(json!({ "pubkey": release_check::PLACEHOLDER_KEY })));
        assert!(!enabled(false, &placeholder));
    }

    #[test]
    fn a_feed_with_no_release_is_its_own_outcome_and_other_errors_fail() {
        use tauri_plugin_updater::Error;
        assert_eq!(
            check_failed(Error::ReleaseNotFound),
            Ok(UpdateCheck::NotPublished)
        );
        assert!(check_failed(Error::EmptyEndpoints).is_err());
        assert!(check_failed(Error::UnsupportedOs).is_err());
    }
}
