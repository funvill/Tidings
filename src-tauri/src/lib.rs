//! Tidings' desktop shell.

use tauri::Manager;

pub mod theme;

/// Builds the window and runs the program until it is closed.
pub fn run() {
    tauri::Builder::default()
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
