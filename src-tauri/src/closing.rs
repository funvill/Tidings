//! Closing the window without losing the last edits. The first close
//! request is held and the page is asked to save; the page then closes the
//! window, or keeps it open when the save failed. A second request while the
//! page has not answered (it may have crashed) closes the window anyway.

use std::sync::Mutex;

/// What to do with a close request.
#[derive(Debug, PartialEq, Eq)]
pub enum CloseDecision {
    /// Hold the window open and ask the page to save first.
    AskPage,
    /// Let the window close.
    Close,
}

#[derive(Debug, Default, PartialEq, Eq, Clone, Copy)]
enum Gate {
    #[default]
    Idle,
    /// The page has been asked and has not answered.
    Asked,
    /// The page has saved, or did not answer twice: the window may go.
    Closing,
}

/// The state of closing, shared by the window event and the commands.
#[derive(Default)]
pub struct CloseGate {
    gate: Mutex<Gate>,
}

impl CloseGate {
    fn with<T>(&self, f: impl FnOnce(&mut Gate) -> T) -> T {
        f(&mut self.gate.lock().unwrap_or_else(|e| e.into_inner()))
    }

    /// The window was asked to close (its x, Alt+F4, the taskbar).
    pub fn request(&self) -> CloseDecision {
        self.with(|g| match *g {
            Gate::Idle => {
                *g = Gate::Asked;
                CloseDecision::AskPage
            }
            Gate::Asked | Gate::Closing => {
                *g = Gate::Closing;
                CloseDecision::Close
            }
        })
    }

    /// The page has saved: the window may close.
    pub fn page_closes(&self) {
        self.with(|g| *g = Gate::Closing);
    }

    /// The page could not save and keeps the window open; the next close
    /// request asks it again.
    pub fn page_keeps(&self) {
        self.with(|g| *g = Gate::Idle);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_request_asks_the_page() {
        let gate = CloseGate::default();
        assert_eq!(gate.request(), CloseDecision::AskPage);
    }

    #[test]
    fn a_second_request_with_no_answer_closes_anyway() {
        let gate = CloseGate::default();
        gate.request();
        assert_eq!(gate.request(), CloseDecision::Close);
    }

    #[test]
    fn after_the_page_saves_the_window_closes() {
        let gate = CloseGate::default();
        gate.request();
        gate.page_closes();
        assert_eq!(gate.request(), CloseDecision::Close);
    }

    #[test]
    fn after_the_page_keeps_the_window_the_next_request_asks_again() {
        let gate = CloseGate::default();
        gate.request();
        gate.page_keeps();
        assert_eq!(gate.request(), CloseDecision::AskPage);
        assert_eq!(gate.request(), CloseDecision::Close);
    }
}
