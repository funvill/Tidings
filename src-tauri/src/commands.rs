//! The commands the page calls: writing a PDF, making test photos, and the
//! native pickers for a folder and for the printer's colour profile.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use tidings_core::fixtures::write_test_photos;
use tidings_core::print::{Flow, FontSet, OutputIntent, PrintJob, verify_pdf, write_pdf};
use tidings_core::{ExportProblem, ExportProgress, PrintError};

/// Set by `export_cancel`; the running export looks at it after each page.
static CANCEL: AtomicBool = AtomicBool::new(false);

/// The event the page listens to while a PDF is being written.
const PROGRESS_EVENT: &str = "export-progress";

/// Writes `job` to `out` with the profile at `icc_path`, then re-opens the
/// file and checks it. Calls `on_progress(done, total)` after each page and
/// stops, leaving no file, once `cancel` is set. The window-free core of
/// `export_pdf`.
pub fn run_export(
    job: &PrintJob,
    fonts_dir: &Path,
    icc_path: &Path,
    out: &Path,
    cancel: &AtomicBool,
    on_progress: &mut dyn FnMut(usize, usize),
) -> Result<(), ExportProblem> {
    run_export_checked(
        job,
        fonts_dir,
        icc_path,
        out,
        cancel,
        on_progress,
        &|file| verify_pdf(file, job),
    )
}

/// `run_export` with the check made by `verify`. The PDF is written to a
/// sibling temporary name and checked there; only a file that passes is
/// renamed to `out`. On any failure the temporary is removed and an
/// earlier `out` is left as it was.
pub fn run_export_checked(
    job: &PrintJob,
    fonts_dir: &Path,
    icc_path: &Path,
    out: &Path,
    cancel: &AtomicBool,
    on_progress: &mut dyn FnMut(usize, usize),
    verify: &dyn Fn(&Path) -> Result<(), PrintError>,
) -> Result<(), ExportProblem> {
    let fonts = FontSet::load(fonts_dir)?;
    let icc = std::fs::read(icc_path).map_err(|e| ExportProblem {
        kind: "ProfileUnreadable".into(),
        detail: serde_json::json!({
            "path": icc_path.display().to_string(),
            "reason": e.to_string(),
        })
        .to_string(),
    })?;
    let condition = icc_path
        .file_stem()
        .map_or_else(String::new, |s| s.to_string_lossy().into_owned());
    let intent = OutputIntent { icc, condition };
    let mut name = out.as_os_str().to_owned();
    name.push(".new");
    let temp = PathBuf::from(name);
    let result = write_pdf(job, &fonts, &intent, &temp, &mut |done, total| {
        on_progress(done, total);
        if cancel.load(Ordering::SeqCst) {
            Flow::Cancel
        } else {
            Flow::Continue
        }
    })
    .and_then(|()| verify(&temp))
    .and_then(|()| {
        std::fs::rename(&temp, out).map_err(|e| PrintError::Write {
            path: out.display().to_string(),
            reason: e.to_string(),
        })
    });
    if result.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    result.map_err(Into::into)
}

/// Where the book fonts are: the app's bundled resources, or in `tauri dev`
/// the repository's `resources/fonts`.
fn fonts_dir(app: &AppHandle) -> PathBuf {
    let bundled = app.path().resource_dir().ok().map(|d| d.join("fonts"));
    match bundled {
        Some(dir) if dir.join("Inter-Regular.ttf").exists() => dir,
        // Only a development build may look in the repository.
        #[cfg(debug_assertions)]
        _ => Path::new(env!("CARGO_MANIFEST_DIR")).join("../resources/fonts"),
        #[cfg(not(debug_assertions))]
        Some(dir) => dir,
        #[cfg(not(debug_assertions))]
        None => PathBuf::from("fonts"),
    }
}

fn io_problem(path: &Path, e: impl std::fmt::Display) -> ExportProblem {
    PrintError::Write {
        path: path.display().to_string(),
        reason: e.to_string(),
    }
    .into()
}

/// A failure with no file to name, such as a task that did not finish.
fn other_problem(e: impl std::fmt::Display) -> ExportProblem {
    ExportProblem {
        kind: "Other".into(),
        detail: serde_json::json!({ "reason": e.to_string() }).to_string(),
    }
}

/// Writes the job as a PDF at `out_path`, with the printer's profile at
/// `icc_path`. Emits `export-progress` after each page.
#[tauri::command]
pub async fn export_pdf(
    app: AppHandle,
    job: PrintJob,
    out_path: String,
    icc_path: String,
) -> Result<(), ExportProblem> {
    let fonts = fonts_dir(&app);
    let result = tauri::async_runtime::spawn_blocking(move || {
        run_export(
            &job,
            &fonts,
            Path::new(&icc_path),
            Path::new(&out_path),
            &CANCEL,
            &mut |done, total| {
                let _ = app.emit(PROGRESS_EVENT, ExportProgress { done, total });
            },
        )
    })
    .await;
    // A cancel is spent by the export it stopped, whether or not the task
    // finished. A cancel that arrives before an export starts is kept, so
    // it stops that one.
    CANCEL.store(false, Ordering::SeqCst);
    result.map_err(other_problem)?
}

/// Clears an earlier cancel. The page calls it once at the start of a run,
/// before anything that a cancel could be meant for.
#[tauri::command]
pub fn export_begin() {
    CANCEL.store(false, Ordering::SeqCst);
}

/// Stops the export that is running, if any.
#[tauri::command]
pub fn export_cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

/// Writes `count` test photos into the app's data folder and returns their paths.
#[tauri::command]
pub async fn make_test_photos(app: AppHandle, count: usize) -> Result<Vec<String>, ExportProblem> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(other_problem)?
        .join("test-photos");
    tauri::async_runtime::spawn_blocking(move || {
        write_test_photos(&dir, count)
            .map(|paths| paths.iter().map(|p| p.display().to_string()).collect())
            .map_err(|e| io_problem(&dir, e))
    })
    .await
    .map_err(other_problem)?
}

/// Asks for a folder. None when the person closes the dialog.
#[tauri::command]
pub async fn pick_folder(app: AppHandle, title: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app.dialog().file().set_title(title);
        if let Some(window) = app.get_webview_window("main") {
            dialog = dialog.set_parent(&window);
        }
        dialog.blocking_pick_folder()?.into_path().ok()
    })
    .await
    .ok()
    .flatten()
    .map(|p| p.display().to_string())
}

/// Asks for a colour profile file (.icc or .icm). None when the person closes the dialog.
#[tauri::command]
pub async fn pick_profile(app: AppHandle, title: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app
            .dialog()
            .file()
            .set_title(title)
            .add_filter("Colour profile", &["icc", "icm"]);
        if let Some(window) = app.get_webview_window("main") {
            dialog = dialog.set_parent(&window);
        }
        dialog.blocking_pick_file()?.into_path().ok()
    })
    .await
    .ok()
    .flatten()
    .map(|p| p.display().to_string())
}

/// The saved settings, or the defaults when there are none yet.
#[tauri::command]
pub async fn settings_get() -> tidings_core::appdata::Settings {
    tidings_core::appdata::load_settings()
}

/// Saves the settings and, so the title bar and the window colour follow at
/// once, gives the window the theme they name.
#[tauri::command]
pub async fn settings_set(
    app: AppHandle,
    settings: tidings_core::appdata::Settings,
) -> Result<(), String> {
    tidings_core::appdata::save_settings(&settings)
        .map_err(|e| format!("The settings could not be saved ({e})."))?;
    if let Some(window) = app.get_webview_window("main") {
        crate::theme::apply(&window, crate::theme::Theme::parse(&settings.theme));
    }
    Ok(())
}
