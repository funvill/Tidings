//! The colour theme on the native side: the window's own theme, which
//! colours its title bar and tells the webview which scheme the system
//! prefers, and the colour the window is filled with before the page draws.

use tauri::window::Color;
use tauri::{Runtime, WebviewWindow};

/// The theme setting: follow the system, or always dark or light.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Theme {
    #[default]
    System,
    Dark,
    Light,
}

impl Theme {
    /// The theme a setting's text names; anything unknown follows the system.
    pub fn parse(text: &str) -> Theme {
        match text {
            "dark" => Theme::Dark,
            "light" => Theme::Light,
            _ => Theme::System,
        }
    }
}

/// The script that is run in the window before the page: it sets
/// `data-theme` from the saved setting, resolving "system" at once, so the
/// first paint has the right colours. Kept in `theme-init.js`, which the
/// page's tests also run.
pub fn init_script(theme: Theme) -> String {
    let setting = match theme {
        Theme::System => "\"system\"",
        Theme::Dark => "\"dark\"",
        Theme::Light => "\"light\"",
    };
    include_str!("theme-init.js").replace("__SETTING__", setting)
}

/// `--bg` of the dark theme, which is also `backgroundColor` in
/// `tauri.conf.json` (the colour before any setting is read).
pub const DARK_BACKGROUND: &str = "#161618";
/// `--bg` of the light theme.
pub const LIGHT_BACKGROUND: &str = "#f4f3f0";

/// The window theme a setting asks for; `None` follows the system.
pub fn native(theme: Theme) -> Option<tauri::Theme> {
    match theme {
        Theme::System => None,
        Theme::Dark => Some(tauri::Theme::Dark),
        Theme::Light => Some(tauri::Theme::Light),
    }
}

/// The window colour (`--bg`) for the theme in use.
pub fn background(shown: tauri::Theme) -> Color {
    let hex = match shown {
        tauri::Theme::Light => LIGHT_BACKGROUND,
        _ => DARK_BACKGROUND,
    };
    let channel = |i: usize| u8::from_str_radix(&hex[1 + 2 * i..3 + 2 * i], 16).unwrap_or(0);
    Color(channel(0), channel(1), channel(2), 255)
}

/// Gives the window the theme and fills it with that theme's background.
/// With `system`, the system's current choice decides the colour.
pub fn apply<R: Runtime>(window: &WebviewWindow<R>, theme: Theme) {
    if let Err(e) = window.set_theme(native(theme)) {
        eprintln!("could not set the window theme: {e}");
    }
    let shown = window.theme().unwrap_or(tauri::Theme::Dark);
    if let Err(e) = window.set_background_color(Some(background(shown))) {
        eprintln!("could not set the window colour: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `--bg` in the token file's block for a theme.
    fn token_bg(theme: &str) -> String {
        let tokens = include_str!("../../ui/src/styles/tokens.css");
        let start = tokens
            .find(&format!(":root[data-theme=\"{theme}\"] {{"))
            .unwrap_or_else(|| panic!("tokens.css has a {theme} block"));
        let block = &tokens[start..];
        let block = &block[..block.find('}').unwrap()];
        block
            .lines()
            .find_map(|l| l.trim().strip_prefix("--bg:"))
            .expect("the block sets --bg")
            .trim()
            .trim_end_matches(';')
            .to_owned()
    }

    /// The window is filled with the theme's window colour (`--bg`) before
    /// the page draws, so there is no flash. The config holds the dark one,
    /// used before the setting is read.
    #[test]
    fn the_window_colours_are_the_theme_colours() {
        assert_eq!(token_bg("dark"), DARK_BACKGROUND);
        assert_eq!(token_bg("light"), LIGHT_BACKGROUND);
        let conf = include_str!("../tauri.conf.json");
        assert!(conf.contains(&format!("\"backgroundColor\": \"{DARK_BACKGROUND}\"")));
        assert!(conf.contains("\"label\": \"main\""));
    }

    #[test]
    fn the_start_script_names_the_saved_theme() {
        let dark = init_script(Theme::Dark);
        assert!(dark.contains("\"dark\"") && !dark.contains("__SETTING__"));
        assert!(init_script(Theme::Light).contains("\"light\""));
        let system = init_script(Theme::System);
        assert!(system.contains("\"system\"") && system.contains("matchMedia"));
    }

    #[test]
    fn the_window_is_made_by_the_shell_so_it_can_carry_the_script() {
        let conf = include_str!("../tauri.conf.json");
        assert!(conf.contains("\"create\": false"));
    }

    #[test]
    fn each_theme_has_its_colour() {
        assert_eq!(background(tauri::Theme::Dark), Color(0x16, 0x16, 0x18, 255));
        assert_eq!(
            background(tauri::Theme::Light),
            Color(0xf4, 0xf3, 0xf0, 255)
        );
    }

    #[test]
    fn the_setting_text_names_a_theme() {
        assert_eq!(Theme::parse("dark"), Theme::Dark);
        assert_eq!(Theme::parse("light"), Theme::Light);
        assert_eq!(Theme::parse("system"), Theme::System);
        assert_eq!(Theme::parse("purple"), Theme::System);
    }

    #[test]
    fn system_leaves_the_window_theme_to_the_system() {
        assert_eq!(native(Theme::System), None);
        assert_eq!(native(Theme::Dark), Some(tauri::Theme::Dark));
        assert_eq!(native(Theme::Light), Some(tauri::Theme::Light));
    }
}
