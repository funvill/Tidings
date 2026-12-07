//! The print list. Coordinates are points (1/72 in), origin at the top left
//! of the page, y down.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// A rectangle in points.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
pub struct RectPt {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// A crop, as fractions (0..1) of the upright photo.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
pub struct CropFrac {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// A colour to print.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
pub enum Color {
    Srgb { r: u8, g: u8, b: u8 },
    BlackInk,
    RichBlack,
}

/// Where a text line sits against its x.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
pub enum Align {
    Left,
    Centre,
    Right,
}

/// How a text line is turned on the page, about its anchor (`x`,
/// `baseline`).
#[derive(Serialize, Deserialize, TS, Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Rotation {
    /// Upright.
    #[default]
    None,
    /// A quarter turn clockwise: the line reads top to bottom (spine text).
    Clockwise90,
}

/// A font, by family and weight.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
pub struct FontKey {
    pub family: String,
    pub bold: bool,
}

/// One thing to draw on a page.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
pub enum PrintItem {
    Fill {
        rect: RectPt,
        color: Color,
    },
    Photo {
        path: String,
        crop: CropFrac,
        rect: RectPt,
    },
    TextLine {
        text: String,
        font: FontKey,
        size: f64,
        color: Color,
        x: f64,
        baseline: f64,
        align: Align,
        /// Absent in a list made before rotation existed: upright.
        #[serde(default)]
        rotate: Rotation,
    },
}

/// One page: its size, the trim box inside it, and what to draw.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
pub struct PrintPage {
    pub width: f64,
    pub height: f64,
    pub trim: RectPt,
    pub items: Vec<PrintItem>,
}

/// A whole book, ready to turn into a PDF.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
pub struct PrintJob {
    pub title: String,
    pub pages: Vec<PrintPage>,
}

/// The part of a placed photo that falls on the page, with the crop narrowed
/// to match. None when the photo is entirely off the page.
pub fn visible_part(
    rect: &RectPt,
    crop: &CropFrac,
    page_w: f64,
    page_h: f64,
) -> Option<(RectPt, CropFrac)> {
    if rect.w <= 0.0 || rect.h <= 0.0 {
        return None;
    }
    let x0 = rect.x.max(0.0);
    let y0 = rect.y.max(0.0);
    let x1 = (rect.x + rect.w).min(page_w);
    let y1 = (rect.y + rect.h).min(page_h);
    if x1 <= x0 || y1 <= y0 {
        return None;
    }
    if x0 == rect.x && y0 == rect.y && x1 == rect.x + rect.w && y1 == rect.y + rect.h {
        return Some((rect.clone(), crop.clone()));
    }
    let visible = RectPt {
        x: x0,
        y: y0,
        w: x1 - x0,
        h: y1 - y0,
    };
    let narrowed = CropFrac {
        x: crop.x + crop.w * (x0 - rect.x) / rect.w,
        y: crop.y + crop.h * (y0 - rect.y) / rect.h,
        w: crop.w * visible.w / rect.w,
        h: crop.h * visible.h / rect.h,
    };
    Some((visible, narrowed))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn full() -> CropFrac {
        CropFrac {
            x: 0.0,
            y: 0.0,
            w: 1.0,
            h: 1.0,
        }
    }

    #[test]
    fn a_photo_inside_the_page_is_unchanged() {
        let r = RectPt {
            x: 10.0,
            y: 10.0,
            w: 100.0,
            h: 50.0,
        };
        let c = full();
        assert_eq!(
            visible_part(&r, &c, 855.0, 864.0),
            Some((r.clone(), c.clone()))
        );
    }

    #[test]
    fn a_photo_crossing_the_right_edge_keeps_its_left_part() {
        // 200 pt wide, half of it past the right edge of an 855 pt page
        let r = RectPt {
            x: 755.0,
            y: 0.0,
            w: 200.0,
            h: 100.0,
        };
        let (vr, vc) = visible_part(&r, &full(), 855.0, 864.0).unwrap();
        assert_eq!(
            vr,
            RectPt {
                x: 755.0,
                y: 0.0,
                w: 100.0,
                h: 100.0
            }
        );
        assert_eq!(
            vc,
            CropFrac {
                x: 0.0,
                y: 0.0,
                w: 0.5,
                h: 1.0
            }
        );
    }

    #[test]
    fn a_photo_crossing_the_left_edge_keeps_its_right_part() {
        let r = RectPt {
            x: -100.0,
            y: 0.0,
            w: 400.0,
            h: 100.0,
        };
        let c = CropFrac {
            x: 0.2,
            y: 0.0,
            w: 0.4,
            h: 1.0,
        };
        let (vr, vc) = visible_part(&r, &c, 855.0, 864.0).unwrap();
        assert_eq!((vr.x, vr.w), (0.0, 300.0));
        assert!((vc.x - 0.3).abs() < 1e-12 && (vc.w - 0.3).abs() < 1e-12);
    }

    #[test]
    fn a_photo_off_the_page_is_none() {
        let r = RectPt {
            x: 900.0,
            y: 0.0,
            w: 50.0,
            h: 50.0,
        };
        assert_eq!(visible_part(&r, &full(), 855.0, 864.0), None);
    }
}
