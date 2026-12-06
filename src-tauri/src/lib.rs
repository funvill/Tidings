//! Tidings' desktop shell.

/// Builds the window and runs the program until it is closed.
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("Tidings could not start");
}
