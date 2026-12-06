//! The commands the page calls: writing a PDF, making test photos, and the
//! native pickers for a folder and for the printer's colour profile.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use tidings_core::fixtures::write_test_photos;
use tidings_core::print::{Flow, FontSet, OutputIntent, PrintJob, verify_pdf, write_pdf};
use tidings_core::{ExportProblem, PrintError};

/// Set by `export_cancel`; the running export looks at it after each page.
static CANCEL: AtomicBool = AtomicBool::new(false);

/// The event the page listens to while a PDF is being written.
const PROGRESS_EVENT: &str = "export-progress";

/// What the page is told after each finished page.
#[derive(Serialize, Clone)]
struct Progress {
    done: usize,
    total: usize,
}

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
    let fonts = FontSet::load(fonts_dir)?;
    let icc = std::fs::read(icc_path).map_err(|e| PrintError::Write {
        path: icc_path.display().to_string(),
        reason: e.to_string(),
    })?;
    let condition = icc_path
        .file_stem()
        .map_or_else(String::new, |s| s.to_string_lossy().into_owned());
    let intent = OutputIntent { icc, condition };
    write_pdf(job, &fonts, &intent, out, &mut |done, total| {
        on_progress(done, total);
        if cancel.load(Ordering::SeqCst) {
            Flow::Cancel
        } else {
            Flow::Continue
        }
    })?;
    if let Err(e) = verify_pdf(out, job) {
        // A file that failed its check is not left to be uploaded by mistake.
        let _ = std::fs::remove_file(out);
        return Err(e.into());
    }
    Ok(())
}

/// Where the book fonts are: the app's bundled resources, or in `tauri dev`
/// the repository's `resources/fonts`.
fn fonts_dir(app: &AppHandle) -> PathBuf {
    let bundled = app.path().resource_dir().ok().map(|d| d.join("fonts"));
    match bundled {
        Some(dir) if dir.join("Inter-Regular.ttf").exists() => dir,
        _ => Path::new(env!("CARGO_MANIFEST_DIR")).join("../resources/fonts"),
    }
}

fn io_problem(path: &Path, e: impl std::fmt::Display) -> ExportProblem {
    PrintError::Write {
        path: path.display().to_string(),
        reason: e.to_string(),
    }
    .into()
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
    CANCEL.store(false, Ordering::SeqCst);
    let fonts = fonts_dir(&app);
    tauri::async_runtime::spawn_blocking(move || {
        run_export(
            &job,
            &fonts,
            Path::new(&icc_path),
            Path::new(&out_path),
            &CANCEL,
            &mut |done, total| {
                let _ = app.emit(PROGRESS_EVENT, Progress { done, total });
            },
        )
    })
    .await
    .map_err(|e| io_problem(Path::new(""), e))?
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
        .map_err(|e| io_problem(Path::new(""), e))?
        .join("test-photos");
    tauri::async_runtime::spawn_blocking(move || {
        write_test_photos(&dir, count)
            .map(|paths| paths.iter().map(|p| p.display().to_string()).collect())
            .map_err(|e| io_problem(&dir, e))
    })
    .await
    .map_err(|e| io_problem(Path::new(""), e))?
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
