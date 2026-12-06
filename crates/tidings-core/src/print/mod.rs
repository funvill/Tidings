//! The print list: what the window sends, and how photos are made ready for it.

pub mod model;
pub mod photo;

pub use model::*;
pub use photo::{PreparedPhoto, prepare_photo};
