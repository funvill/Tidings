//! The commands the page calls: writing a PDF, making test photos, the
//! native pickers for a folder and for the printer's colour profile, and
//! handing a written file or a Blurb page to other programs.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tidings_core::api::{AddResult, FindResult, OpenRequest, OpenedBook, Problem};
use tidings_core::fixtures::write_test_photos;
use tidings_core::import::PhotoRecord;
use tidings_core::print::{
    Conformance, Flow, FontSet, OutputIntent, PrintJob, check_printer_profile, verify_pdf,
    write_pdf,
};
use tidings_core::thumbs;
use tidings_core::{ExportProblem, ExportProgress, PrintError};

use crate::print_photos::resolve_photos;
use crate::state::AppState;
use crate::{books, clipboard};

/// Set by `export_cancel`; the running export looks at it after each page.
static CANCEL: AtomicBool = AtomicBool::new(false);

/// The event the page listens to while a PDF is being written.
const PROGRESS_EVENT: &str = "export-progress";

/// Writes `job` to `out`, then re-opens the file and checks it: Blurb's
/// PDF/X-3 file with the profile at `icc_path`, or with none the plain PDF.
/// Calls `on_progress(done, total)` after each page and stops, leaving no
/// file, once `cancel` is set. The window-free core of `export_pdf`.
pub fn run_export(
    job: &PrintJob,
    fonts_dir: &Path,
    icc_path: Option<&Path>,
    out: &Path,
    cancel: &AtomicBool,
    on_progress: &mut dyn FnMut(usize, usize),
) -> Result<(), ExportProblem> {
    let conformance = if icc_path.is_some() {
        Conformance::PdfX3
    } else {
        Conformance::Plain
    };
    run_export_checked(
        job,
        fonts_dir,
        icc_path,
        out,
        cancel,
        on_progress,
        &|file| verify_pdf(file, job, conformance),
    )
}

/// The profile at `path`, or why it cannot be read.
fn read_profile(path: &Path) -> Result<Vec<u8>, ExportProblem> {
    std::fs::read(path).map_err(|e| ExportProblem {
        kind: "ProfileUnreadable".into(),
        detail: serde_json::json!({
            "path": path.display().to_string(),
            "reason": e.to_string(),
        })
        .to_string(),
    })
}

/// `run_export` with the check made by `verify`. The PDF is written to a
/// sibling temporary name and checked there; only a file that passes is
/// renamed to `out`. On any failure the temporary is removed and an
/// earlier `out` is left as it was.
pub fn run_export_checked(
    job: &PrintJob,
    fonts_dir: &Path,
    icc_path: Option<&Path>,
    out: &Path,
    cancel: &AtomicBool,
    on_progress: &mut dyn FnMut(usize, usize),
    verify: &dyn Fn(&Path) -> Result<(), PrintError>,
) -> Result<(), ExportProblem> {
    check_out_path(out)?;
    let mut name = out.as_os_str().to_owned();
    name.push(".new");
    let temp = PathBuf::from(name);
    // A run the process died in leaves its own temporaries beside `out`: only
    // these two exact names are ours, and nothing else in the folder is touched.
    sweep_leftovers(&temp);
    let fonts = FontSet::load(fonts_dir)?;
    let intent = match icc_path {
        Some(icc_path) => {
            let icc = read_profile(icc_path)?;
            // A profile given is Blurb's: always a whole CMYK printer profile.
            check_printer_profile(&icc)?;
            Some(OutputIntent {
                icc,
                condition: icc_path
                    .file_stem()
                    .map_or_else(String::new, |s| s.to_string_lossy().into_owned()),
            })
        }
        None => None,
    };
    // A cancel is also looked at after the pages, as the fonts, the check and
    // the rename can take seconds: a cancelled export never names its file.
    let still_wanted = || {
        if cancel.load(Ordering::SeqCst) {
            Err(PrintError::Cancelled)
        } else {
            Ok(())
        }
    };
    let result = write_pdf(job, &fonts, intent.as_ref(), &temp, &mut |done, total| {
        on_progress(done, total);
        if cancel.load(Ordering::SeqCst) {
            Flow::Cancel
        } else {
            Flow::Continue
        }
    })
    .and_then(|()| still_wanted())
    .and_then(|()| verify(&temp))
    .and_then(|()| still_wanted())
    .and_then(|()| {
        std::fs::rename(&temp, out).map_err(|e| PrintError::Write {
            path: out.display().to_string(),
            reason: rename_reason(&e, out),
        })
    });
    if result.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    result.map_err(Into::into)
}

/// Removes `<out>.new` and `<out>.new.part`, the temporaries of an earlier
/// export to the same file that did not finish. Never anything else.
fn sweep_leftovers(temp: &Path) {
    let mut part = temp.as_os_str().to_owned();
    part.push(".part");
    for leftover in [temp.to_path_buf(), PathBuf::from(part)] {
        if leftover.is_file() {
            let _ = std::fs::remove_file(&leftover);
        }
    }
}

/// Refuses an output path whose name does not end in `.pdf` (in any case).
fn check_out_path(out: &Path) -> Result<(), ExportProblem> {
    let pdf = out
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
        && !out.as_os_str().to_string_lossy().ends_with(' ');
    if pdf {
        Ok(())
    } else {
        Err(PrintError::Write {
            path: out.display().to_string(),
            reason: "the file name must end in .pdf".into(),
        }
        .into())
    }
}

/// Why the finished file could not take the place of `out`, in words: a
/// target that is there but cannot be replaced is held open by another
/// program (a PDF reader, on Windows).
fn rename_reason(e: &std::io::Error, out: &Path) -> String {
    // Windows: 5 access denied, 32 sharing violation, 33 lock violation.
    // Elsewhere those numbers mean other things, so only the kind counts.
    let locked = cfg!(windows) && matches!(e.raw_os_error(), Some(5 | 32 | 33));
    let held = locked || e.kind() == std::io::ErrorKind::PermissionDenied;
    if held && out.is_file() {
        "it is open in another program. Close it and export again".into()
    } else {
        e.to_string()
    }
}

/// `run_export` for a job from the page's print list: its `photo:<id>`
/// paths are first resolved against the open book (pasted pictures become
/// temporary PNGs under `<data_dir>/temp`), then the PDF is written without
/// the book held. The temporary files are gone when this returns, however it
/// ends. The window-free core of `export_pdf`.
#[allow(clippy::too_many_arguments)]
pub fn export_book(
    state: &AppState,
    data_dir: &Path,
    mut job: PrintJob,
    fonts_dir: &Path,
    icc_path: Option<&Path>,
    out: &Path,
    cancel: &AtomicBool,
    on_progress: &mut dyn FnMut(usize, usize),
) -> Result<(), ExportProblem> {
    let _temp = resolve_photos(state, data_dir, &mut job)?;
    run_export(&job, fonts_dir, icc_path, out, cancel, on_progress)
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

/// Writes the job as a PDF at `out_path`: Blurb's, with the printer's
/// profile at `icc_path`, or with none the plain PDF. A photo path
/// `photo:<id>` names a photo of the open book. Emits `export-progress`
/// after each page. A file written is remembered for `show_in_folder`.
#[tauri::command]
pub async fn export_pdf(
    app: AppHandle,
    job: PrintJob,
    out_path: String,
    icc_path: Option<String>,
) -> Result<(), ExportProblem> {
    let fonts = fonts_dir(&app);
    let data = tidings_core::appdata::data_dir();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let out = PathBuf::from(&out_path);
        let state = app.state::<AppState>();
        // One at a time; a refused second one leaves the running one's cancel alone.
        let Some(_slot) = state.exporting.take() else {
            return Err(ExportProblem {
                kind: "ExportRunning".into(),
                detail: "{}".into(),
            });
        };
        let written = export_book(
            &state,
            &data,
            job,
            &fonts,
            icc_path.as_deref().map(Path::new),
            &out,
            &CANCEL,
            &mut |done, total| {
                let _ = app.emit(PROGRESS_EVENT, ExportProgress { done, total });
            },
        );
        // A cancel is spent by the export it stopped, while that export still
        // holds the slot. A cancel that arrives before an export starts is
        // kept, so it stops that one.
        CANCEL.store(false, Ordering::SeqCst);
        written?;
        state.written.note(&out);
        Ok(())
    })
    .await;
    result.map_err(other_problem)?
}

/// Checks that the file at `path` is a whole CMYK colour profile and, if it
/// is, remembers it as Blurb's in the settings in `data`. The window-free
/// core of `settings_set_blurb_profile`.
pub fn remember_blurb_profile(data: &Path, path: &Path) -> Result<(), ExportProblem> {
    check_printer_profile(&read_profile(path)?)?;
    tidings_core::appdata::set_blurb_profile_in(data, Some(&path.display().to_string()))
        .map_err(other_problem)
}

/// Remembers Blurb's colour profile once it is found to be a CMYK profile,
/// or with none forgets it. Rejects with the problem that stops it.
#[tauri::command]
pub async fn settings_set_blurb_profile(path: Option<String>) -> Result<(), ExportProblem> {
    tauri::async_runtime::spawn_blocking(move || {
        let data = tidings_core::appdata::data_dir();
        match path {
            Some(path) => remember_blurb_profile(&data, Path::new(&path)),
            None => tidings_core::appdata::set_blurb_profile_in(&data, None).map_err(other_problem),
        }
    })
    .await
    .map_err(other_problem)?
}

/// Shows a PDF the export wrote in its folder. Any other path is refused.
#[tauri::command]
pub async fn show_in_folder(app: AppHandle, path: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    if !app.state::<AppState>().written.wrote(&path) {
        return Err("Tidings shows only the files it has just written.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        tauri_plugin_opener::reveal_item_in_dir(&path).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Opens one of Blurb's own pages in the browser. Any other address is
/// refused (`outside::blurb_url`).
#[tauri::command]
pub async fn open_url(url: String) -> Result<(), String> {
    let url = crate::outside::blurb_url(&url).ok_or("Tidings opens only Blurb's own pages.")?;
    tauri::async_runtime::spawn_blocking(move || {
        tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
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

/// Runs a small settings read or write on a blocking thread: each one reads
/// the file, and a write also flushes it to the disk.
async fn settings_io<T: Send + 'static>(
    job: impl FnOnce() -> std::io::Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r.map_err(|e| e.to_string()))
        .map_err(|e| format!("The settings could not be saved ({e})."))
}

/// The saved settings, or the defaults when there are none yet.
#[tauri::command]
pub async fn settings_get() -> tidings_core::appdata::Settings {
    tauri::async_runtime::spawn_blocking(tidings_core::appdata::load_settings)
        .await
        .unwrap_or_default()
}

/// Changes only the theme, so a recent-books update made at the same moment
/// is not lost, and gives the window the theme at once.
#[tauri::command]
pub async fn settings_set_theme(app: AppHandle, theme: String) -> Result<(), String> {
    let saved = theme.clone();
    settings_io(move || tidings_core::appdata::set_theme(&saved)).await?;
    if let Some(window) = app.get_webview_window("main") {
        crate::theme::apply(&window, crate::theme::Theme::parse(&theme));
    }
    Ok(())
}

/// Remembers the book window's column widths, changing nothing else.
#[tauri::command]
pub async fn settings_set_columns(library: u32, side: u32) -> Result<(), String> {
    settings_io(move || tidings_core::appdata::set_columns(library, side)).await
}

/// Remembers the side panel's layout (JSON text), changing nothing else.
#[tauri::command]
pub async fn settings_set_panels(panels: String) -> Result<(), String> {
    settings_io(move || tidings_core::appdata::set_panels(&panels)).await
}

/// Takes a book off the recent list, changing nothing else.
#[tauri::command]
pub async fn settings_forget_recent(path: String) -> Result<(), String> {
    settings_io(move || tidings_core::appdata::forget_recent(&path)).await
}

/// Whether each path names a file that is there, for the recent books list.
#[tauri::command]
pub async fn files_exist(paths: Vec<String>) -> Vec<bool> {
    tauri::async_runtime::spawn_blocking(move || {
        paths.iter().map(|p| Path::new(p).is_file()).collect()
    })
    .await
    .unwrap_or_default()
}

/// Runs slow work off the UI thread.
async fn blocking<T: Send + 'static>(
    app: AppHandle,
    job: impl FnOnce(&AppState) -> Result<T, Problem> + Send + 'static,
) -> Result<T, Problem> {
    tauri::async_runtime::spawn_blocking(move || job(&app.state::<AppState>()))
        .await
        .map_err(Problem::other)?
}

/// Makes a new book at `path` holding `doc_json`, and opens it.
#[tauri::command]
pub async fn book_new(
    app: AppHandle,
    path: String,
    doc_json: String,
    overwrite: bool,
) -> Result<(), Problem> {
    blocking(app, move |state| {
        let data = tidings_core::appdata::data_dir();
        books::new_book(state, &data, Path::new(&path), &doc_json, overwrite)
            .inspect(|()| thumbs::warmer().stop())
    })
    .await
}

/// Opens the book at `path`, closing any that is open.
#[tauri::command]
pub async fn book_open(app: AppHandle, path: String) -> Result<OpenedBook, Problem> {
    blocking(app, move |state| {
        let data = tidings_core::appdata::data_dir();
        books::open_book(state, &data, Path::new(&path)).inspect(|opened| {
            // The library's thumbnails, made ahead in the background.
            thumbs::warmer().stop();
            thumbs::warmer().add(&data, thumbs::warm_jobs(&opened.photos));
        })
    })
    .await
}

/// Closes the open book, off the main thread (closing a file can wait).
#[tauri::command]
pub async fn book_close(app: AppHandle) {
    let _ = blocking(app, |state| {
        thumbs::warmer().stop();
        books::close_book(state);
        Ok(())
    })
    .await;
}

/// The path of the open book, or none. After any failed `book_open` or
/// `book_new` the page asks this, because a failed reopen of the open book
/// itself leaves none open while a failed open of another leaves the old one.
/// Off the main thread: Save a copy holds the book for as long as it writes.
#[tauri::command]
pub async fn book_current(app: AppHandle) -> Option<String> {
    blocking(app, |state| Ok(books::book_current(state)))
        .await
        .ok()
        .flatten()
}

/// Saves the book's document.
#[tauri::command]
pub async fn book_save_doc(app: AppHandle, doc_json: String) -> Result<(), Problem> {
    blocking(app, move |state| books::save_doc(state, &doc_json)).await
}

/// Writes a copy of the open book to `to`.
#[tauri::command]
pub async fn book_save_copy(app: AppHandle, to: String) -> Result<(), Problem> {
    blocking(app, move |state| books::save_copy(state, Path::new(&to))).await
}

/// Adds photos, files or folders, to the open book.
#[tauri::command]
pub async fn photos_add(app: AppHandle, paths: Vec<String>) -> Result<AddResult, Problem> {
    let paths: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
    blocking(app, move |state| {
        books::add_photos(state, &paths).inspect(warm_added)
    })
    .await
}

/// Adds what the clipboard holds.
#[tauri::command]
pub async fn photos_paste(app: AppHandle) -> Result<AddResult, Problem> {
    blocking(app, |state| clipboard::paste(state).inspect(warm_added)).await
}

/// Makes the small thumbnails of newly added photo files in the background.
fn warm_added(added: &AddResult) {
    let data = tidings_core::appdata::data_dir();
    thumbs::warmer().add(&data, thumbs::warm_jobs(&added.added));
}

/// Removes photos from the library. The files themselves are never touched.
#[tauri::command]
pub async fn photos_remove(app: AppHandle, ids: Vec<String>) -> Result<(), Problem> {
    blocking(app, move |state| books::remove_photos(state, &ids)).await
}

/// Stars or un-stars a photo.
#[tauri::command]
pub async fn photos_set_favourite(
    app: AppHandle,
    id: String,
    favourite: bool,
) -> Result<(), Problem> {
    blocking(app, move |state| {
        books::set_favourite(state, &id, favourite)
    })
    .await
}

/// Stars or un-stars several photos at once, all or none.
#[tauri::command]
pub async fn photos_set_favourite_many(
    app: AppHandle,
    ids: Vec<String>,
    favourite: bool,
) -> Result<(), Problem> {
    blocking(app, move |state| {
        books::set_favourite_many(state, &ids, favourite)
    })
    .await
}

/// Looks for the missing photos under `folder` and its subfolders.
#[tauri::command]
pub async fn photos_find(app: AppHandle, folder: String) -> Result<FindResult, Problem> {
    blocking(app, move |state| {
        books::find_photos(state, Path::new(&folder))
    })
    .await
}

/// The ids of the photos whose file is not there now.
#[tauri::command]
pub async fn photos_check_missing(app: AppHandle) -> Result<Vec<String>, Problem> {
    blocking(app, books::check_missing).await
}

/// The page has saved its edits: the window closes now.
#[tauri::command]
pub fn window_close_now(app: AppHandle) {
    app.state::<AppState>().close.page_closes();
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.destroy();
    }
}

/// The page could not save its edits: the window stays open, and the next
/// close request asks the page again.
#[tauri::command]
pub fn window_close_keep(state: State<'_, AppState>) {
    state.close.page_keeps();
}

/// Reads the XMP info of photos again, for when it was edited elsewhere.
#[tauri::command]
pub async fn photos_read_info_again(
    app: AppHandle,
    ids: Vec<String>,
) -> Result<Vec<PhotoRecord>, Problem> {
    blocking(app, move |state| books::read_info_again(state, &ids)).await
}

/// The characters each book font can draw, so the page can warn about text
/// that cannot be printed. Empty if the fonts cannot be read.
#[tauri::command]
pub async fn font_coverage(app: AppHandle) -> Vec<tidings_core::print::FontCoverage> {
    let dir = fonts_dir(&app);
    tauri::async_runtime::spawn_blocking(move || {
        FontSet::load(&dir)
            .map(|fonts| fonts.coverage())
            .unwrap_or_default()
    })
    .await
    .unwrap_or_default()
}

/// The saved page layouts, each as its JSON text.
#[tauri::command]
pub async fn layouts_list() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(|| {
        tidings_core::layouts_store::list_in(&tidings_core::appdata::data_dir())
    })
    .await
    .unwrap_or_default()
}

/// Saves a page layout as `<data>/layouts/<id>.json`.
#[tauri::command]
pub async fn layouts_save(id: String, json: String) -> Result<(), Problem> {
    tauri::async_runtime::spawn_blocking(move || {
        tidings_core::layouts_store::save_in(&tidings_core::appdata::data_dir(), &id, &json)
    })
    .await
    .map_err(Problem::other)?
}

/// Deletes a saved page layout.
#[tauri::command]
pub async fn layouts_delete(id: String) -> Result<(), Problem> {
    tauri::async_runtime::spawn_blocking(move || {
        tidings_core::layouts_store::delete_in(&tidings_core::appdata::data_dir(), &id)
    })
    .await
    .map_err(Problem::other)?
}

/// What the first launch's command line asked to open; the page asks once,
/// after it is listening for `open-request`.
#[tauri::command]
pub fn open_request_take(state: State<'_, AppState>) -> OpenRequest {
    std::mem::take(&mut *state.pending_open.lock().unwrap_or_else(|e| e.into_inner()))
}

/// The start folder for a pick: the last one used, if it is still there.
fn start_folder() -> Option<PathBuf> {
    tidings_core::appdata::load_settings()
        .last_folder
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
}

/// Remembers the folder of `picked` for the next dialog.
fn remember_folder(picked: &Path) {
    if let Some(folder) = picked.parent() {
        // Not being able to remember a folder is not worth a message.
        let _ = tidings_core::appdata::set_last_folder(&folder.display().to_string());
    }
}

/// Asks for photos. Empty when the person closes the dialog.
#[tauri::command]
pub async fn pick_photos(app: AppHandle) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app.dialog().file().set_title("Add photos").add_filter(
            "Pictures",
            &[
                "jpg", "jpeg", "png", "webp", "tif", "tiff", "heic", "heif", "avif",
            ],
        );
        if let Some(start) = start_folder() {
            dialog = dialog.set_directory(start);
        }
        if let Some(window) = app.get_webview_window("main") {
            dialog = dialog.set_parent(&window);
        }
        let picked: Vec<PathBuf> = dialog
            .blocking_pick_files()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|p| p.into_path().ok())
            .collect();
        if let Some(first) = picked.first() {
            remember_folder(first);
        }
        picked.iter().map(|p| p.display().to_string()).collect()
    })
    .await
    .unwrap_or_default()
}

/// Asks for a book to open. None when the person closes the dialog.
#[tauri::command]
pub async fn pick_book(app: AppHandle) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app
            .dialog()
            .file()
            .set_title("Open a book")
            .add_filter("Tidings book", &["tidings"]);
        if let Some(start) = start_folder() {
            dialog = dialog.set_directory(start);
        }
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

/// Where a new book is first offered: the last folder used, else
/// `Documents\Tidings`, made on first use.
pub fn default_save_folder(last: Option<&str>, documents: Option<PathBuf>) -> Option<PathBuf> {
    if let Some(dir) = last.map(PathBuf::from).filter(|p| p.is_dir()) {
        return Some(dir);
    }
    let dir = documents?.join("Tidings");
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

/// Asks where to save a new book. None when the person closes the dialog.
#[tauri::command]
pub async fn pick_new_book(app: AppHandle, suggested_name: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let last = tidings_core::appdata::load_settings().last_folder;
        let folder = default_save_folder(last.as_deref(), app.path().document_dir().ok());
        let name = if suggested_name.to_lowercase().ends_with(".tidings") {
            suggested_name
        } else {
            format!("{suggested_name}.tidings")
        };
        let mut dialog = app
            .dialog()
            .file()
            .set_title("Save the new book")
            .set_file_name(name)
            .add_filter("Tidings book", &["tidings"]);
        if let Some(folder) = folder {
            dialog = dialog.set_directory(folder);
        }
        if let Some(window) = app.get_webview_window("main") {
            dialog = dialog.set_parent(&window);
        }
        let mut path = dialog.blocking_save_file()?.into_path().ok()?;
        if path
            .extension()
            .is_none_or(|e| !e.eq_ignore_ascii_case("tidings"))
        {
            let mut name = path.into_os_string();
            name.push(".tidings");
            path = PathBuf::from(name);
        }
        remember_folder(&path);
        Some(path)
    })
    .await
    .ok()
    .flatten()
    .map(|p| p.display().to_string())
}
