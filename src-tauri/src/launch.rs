//! What reaches the window from outside: files dropped on it, and a launch
//! (the first, or a second handed to the running one) that names files.

use std::path::{Path, PathBuf};

use tidings_core::api::{FilesDropped, OpenRequest, split_args};

/// The event for files dropped on the window. The shell reports the position
/// in device pixels; the page works in CSS pixels, so it is divided by the
/// window's scale factor.
pub fn files_dropped(paths: &[PathBuf], x: f64, y: f64, scale: f64) -> FilesDropped {
    let scale = if scale > 0.0 { scale } else { 1.0 };
    FilesDropped {
        paths: paths.iter().map(|p| p.display().to_string()).collect(),
        x: x / scale,
        y: y / scale,
    }
}

/// The scale to divide a drop position by. Windows reports device pixels.
/// On Linux wry passes GTK's logical pixels, already in CSS pixels, so
/// dividing again would halve the position at a scale of 2 (unverified on a
/// HiDPI Linux machine; see docs/print-facts.md).
pub fn drop_scale(window_scale: f64) -> f64 {
    if cfg!(target_os = "linux") {
        1.0
    } else {
        window_scale
    }
}

/// What a launch asks to open. `args` are the command line without the
/// program name; a relative path is taken from `cwd`, where that launch ran.
pub fn request_from_args(args: &[String], cwd: &Path) -> OpenRequest {
    let absolute: Vec<String> = args
        .iter()
        .map(|a| {
            let p = Path::new(a);
            if a.starts_with('-') || a.is_empty() || p.is_absolute() {
                a.clone()
            } else {
                cwd.join(p).display().to_string()
            }
        })
        .collect();
    split_args(&absolute)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_drop_position_is_given_in_css_pixels() {
        let e = files_dropped(&[PathBuf::from("a.jpg")], 300.0, 150.0, 1.5);
        assert_eq!((e.x, e.y), (200.0, 100.0));
        assert_eq!(e.paths, ["a.jpg"]);
    }

    #[test]
    fn a_drop_is_scaled_on_windows_but_not_on_linux() {
        let want = if cfg!(target_os = "linux") { 1.0 } else { 2.0 };
        assert_eq!(drop_scale(2.0), want);
    }

    #[test]
    fn a_scale_of_nothing_is_taken_as_one() {
        assert_eq!(files_dropped(&[], 10.0, 20.0, 0.0).x, 10.0);
    }

    #[test]
    fn a_second_launch_resolves_relative_paths_from_where_it_ran() {
        let cwd = Path::new("work");
        let r = request_from_args(
            &["trip.tidings".into(), "--x".into(), "pics/a.jpg".into()],
            cwd,
        );
        assert_eq!(r.books, [cwd.join("trip.tidings").display().to_string()]);
        assert_eq!(r.photos, [cwd.join("pics/a.jpg").display().to_string()]);
    }
}
