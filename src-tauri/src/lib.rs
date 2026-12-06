//! Tidings' desktop shell.

use tauri::Manager;

pub mod commands;
pub mod theme;

/// Builds the window and runs the program until it is closed.
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            commands::export_pdf,
            commands::export_begin,
            commands::export_cancel,
            commands::make_test_photos,
            commands::pick_folder,
            commands::pick_profile,
        ])
        .setup(|app| {
            // Until the page tells the shell otherwise, the window follows
            // the system: its title bar and its colour before the page draws.
            if let Some(window) = app.get_webview_window("main") {
                theme::apply(&window, theme::Theme::System);
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Tidings could not start");
}
