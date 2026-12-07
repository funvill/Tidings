//! Tidings' desktop shell.

use std::path::Path;

use tauri::{DragDropEvent, Emitter, Manager, WindowEvent};

pub mod about;
pub mod books;
pub mod clipboard;
pub mod closing;
pub mod commands;
pub mod launch;
pub mod outside;
pub mod print_photos;
pub mod protocol;
pub mod release_check;
pub mod state;
pub mod theme;
pub mod update;

/// Builds the window and runs the program until it is closed.
pub fn run() {
    tauri::Builder::default()
        // A second launch hands its files to the window that is open. This
        // plugin goes first, as its documentation asks.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let request = launch::request_from_args(&args[args.len().min(1)..], Path::new(&cwd));
            let _ = app.emit("open-request", request);
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(state::AppState::default())
        .register_asynchronous_uri_scheme_protocol("tidings", |ctx, request, responder| {
            // The decode runs on a blocking thread, never the UI thread.
            let app = ctx.app_handle().clone();
            let uri = request.uri().clone();
            tauri::async_runtime::spawn_blocking(move || {
                let route = protocol::route(uri.host(), uri.path());
                let served = protocol::serve(
                    &app.state::<state::AppState>(),
                    &tidings_core::appdata::data_dir(),
                    &route,
                );
                let response = tauri::http::Response::builder()
                    .status(served.status)
                    .header("Content-Type", "image/jpeg")
                    .header("Cache-Control", served.cache_control())
                    .body(served.body)
                    .unwrap_or_default();
                responder.respond(response);
            });
        })
        // Files dropped from outside report where they landed. Drags inside
        // the window are built with pointer events, not HTML5 drag and drop,
        // so the shell's drop handler can stay on (docs/print-facts.md).
        .on_window_event(|window, event| {
            // Closing: the page saves its last edits first (closing.rs), and
            // the process never ends while an export is writing its file.
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<state::AppState>();
                let exporting = state.exporting.held();
                match state.close.request(exporting) {
                    closing::CloseDecision::AskPage => {
                        api.prevent_close();
                        let _ = window.emit("close-requested", ());
                    }
                    closing::CloseDecision::Wait => {
                        // The page is already stopping it and closes after.
                        api.prevent_close();
                        commands::export_cancel();
                    }
                    closing::CloseDecision::Close => {}
                }
                return;
            }
            if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, position }) = event {
                let scale = window.scale_factor().unwrap_or(1.0);
                let _ = window.emit(
                    "files-dropped",
                    launch::files_dropped(paths, position.x, position.y, launch::drop_scale(scale)),
                );
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::export_pdf,
            commands::export_begin,
            commands::export_cancel,
            commands::make_test_photos,
            commands::pick_folder,
            commands::pick_profile,
            commands::settings_set_blurb_profile,
            commands::show_in_folder,
            commands::open_url,
            commands::settings_get,
            commands::settings_set_theme,
            commands::settings_set_columns,
            commands::settings_set_panels,
            commands::settings_forget_recent,
            commands::files_exist,
            commands::book_new,
            commands::book_open,
            commands::book_close,
            commands::book_current,
            commands::book_save_doc,
            commands::book_save_copy,
            commands::photos_add,
            commands::photos_paste,
            commands::photos_remove,
            commands::photos_find,
            commands::photos_check_missing,
            commands::photos_set_favourite,
            commands::photos_set_favourite_many,
            commands::window_close_now,
            commands::window_close_keep,
            commands::photos_read_info_again,
            commands::open_request_take,
            commands::font_coverage,
            commands::layouts_list,
            commands::layouts_save,
            commands::layouts_delete,
            commands::pick_photos,
            commands::pick_book,
            commands::pick_new_book,
            about::app_version,
            about::notices_text,
            update::update_check,
            update::update_install,
        ])
        .setup(|app| {
            // The updater, only in a release build with a real key (update.rs).
            update::set_up(app)?;
            // The command line of this launch, kept until the page asks.
            // A name that is not Unicode is kept as far as it goes, not a panic.
            let args: Vec<String> = std::env::args_os()
                .skip(1)
                .map(|a| a.to_string_lossy().into_owned())
                .collect();
            let cwd = std::env::current_dir().unwrap_or_default();
            *app.state::<state::AppState>()
                .pending_open
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = launch::request_from_args(&args, &cwd);
            let data = tidings_core::appdata::data_dir();
            // Thumbnails a crash left half-written are not kept, nor the
            // pasted pictures of an export the program died in.
            tauri::async_runtime::spawn_blocking(move || {
                tidings_core::thumbs::sweep_stale(&data);
                print_photos::sweep_export_temp(&data, std::time::SystemTime::now());
            });
            // The window is made here, not by the config, so it can carry
            // the saved theme into the page before the page runs.
            let saved = theme::Theme::parse(&tidings_core::appdata::load_settings().theme);
            for config in &app.config().app.windows {
                let window = tauri::WebviewWindowBuilder::from_config(app.handle(), config)?
                    .initialization_script(theme::init_script(saved))
                    .build()?;
                if config.label == "main" {
                    theme::apply(&window, saved);
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Tidings could not start");
}
