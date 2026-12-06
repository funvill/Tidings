//! Tidings' desktop shell.

use tauri::Manager;

pub mod commands;
pub mod protocol;
pub mod state;
pub mod theme;

/// Builds the window and runs the program until it is closed.
pub fn run() {
    tauri::Builder::default()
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
                    .header("Cache-Control", protocol::CACHE_CONTROL)
                    .body(served.body)
                    .unwrap_or_default();
                responder.respond(response);
            });
        })
        .invoke_handler(tauri::generate_handler![
            commands::export_pdf,
            commands::export_begin,
            commands::export_cancel,
            commands::make_test_photos,
            commands::pick_folder,
            commands::pick_profile,
            commands::settings_get,
            commands::settings_set,
        ])
        .setup(|app| {
            // The saved theme gives the window its title bar and its colour
            // before the page draws.
            if let Some(window) = app.get_webview_window("main") {
                let saved = tidings_core::appdata::load_settings();
                theme::apply(&window, theme::Theme::parse(&saved.theme));
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Tidings could not start");
}
