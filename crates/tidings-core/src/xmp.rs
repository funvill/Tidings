//! Reading XMP packets: what a photo's sidecar file or its own XMP says
//! about it. Tidings never writes XMP.
//!
//! Adapted from Owlbum's `xmp.rs` (MIT, notices/owlbum.txt), reader parts
//! only.

use std::collections::BTreeMap;

use quick_xml::NsReader;
use quick_xml::escape::unescape;
use quick_xml::events::Event;
use quick_xml::name::{QName, ResolveResult};

const RDF: &str = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const DC: &str = "http://purl.org/dc/elements/1.1/";
const XMP: &str = "http://ns.adobe.com/xap/1.0/";
const PHOTOSHOP: &str = "http://ns.adobe.com/photoshop/1.0/";
const IPTC_CORE: &str = "http://iptc.org/std/Iptc4xmpCore/1.0/xmlns/";
const IPTC_EXT: &str = "http://iptc.org/std/Iptc4xmpExt/2008-02-29/";
const XML: &str = "http://www.w3.org/XML/1998/namespace";

/// The largest packet read: anything larger is taken to be damaged.
pub const MAX_PACKET: usize = 4 * 1024 * 1024;

/// The deepest nesting read: a deeper tree is taken to be damaged (and
/// could overflow the stack when dropped).
const MAX_DEPTH: usize = 64;

/// A property Tidings reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Prop {
    /// `dc:title`.
    Title,
    /// `dc:description`.
    Description,
    /// `dc:subject`: keywords.
    Subject,
    /// `Iptc4xmpCore:Location`.
    Location,
    /// `photoshop:City`.
    City,
    /// `photoshop:State`.
    State,
    /// `photoshop:Country`.
    Country,
    /// `Iptc4xmpCore:AltTextAccessibility`.
    AltText,
    /// `Iptc4xmpExt:PersonInImage`.
    People,
    /// `xmp:Rating`.
    Rating,
}

/// How a property holds its value.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Form {
    Text,
    /// A language alternative with one `x-default` item.
    Alt,
    Bag,
}

impl Prop {
    const ALL: [Prop; 10] = [
        Prop::Title,
        Prop::Description,
        Prop::Subject,
        Prop::Location,
        Prop::City,
        Prop::State,
        Prop::Country,
        Prop::AltText,
        Prop::People,
        Prop::Rating,
    ];

    fn spec(self) -> (&'static str, &'static str, Form) {
        match self {
            Prop::Title => (DC, "title", Form::Alt),
            Prop::Description => (DC, "description", Form::Alt),
            Prop::Subject => (DC, "subject", Form::Bag),
            Prop::Location => (IPTC_CORE, "Location", Form::Text),
            Prop::City => (PHOTOSHOP, "City", Form::Text),
            Prop::State => (PHOTOSHOP, "State", Form::Text),
            Prop::Country => (PHOTOSHOP, "Country", Form::Text),
            Prop::AltText => (IPTC_CORE, "AltTextAccessibility", Form::Alt),
            Prop::People => (IPTC_EXT, "PersonInImage", Form::Bag),
            Prop::Rating => (XMP, "Rating", Form::Text),
        }
    }

    fn named(ns: &str, local: &str) -> Option<Prop> {
        Prop::ALL.into_iter().find(|p| {
            let (n, l, _) = p.spec();
            n == ns && l == local
        })
    }
}

/// The values of a packet that Tidings knows.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Info {
    /// A text property has one value; a list property has each item.
    pub props: BTreeMap<Prop, Vec<String>>,
}

impl Info {
    /// The first value of `prop`.
    pub fn text(&self, prop: Prop) -> Option<&str> {
        self.props.get(&prop)?.first().map(String::as_str)
    }

    /// Every value of `prop`.
    pub fn list(&self, prop: Prop) -> &[String] {
        self.props.get(&prop).map_or(&[], Vec::as_slice)
    }

    fn add(&mut self, prop: Prop, value: &str) {
        let v = clean(value);
        if v.is_empty() {
            return;
        }
        let list = self.props.entry(prop).or_default();
        if !list.contains(&v) {
            list.push(v);
        }
    }
}

/// A value without the characters XML 1.0 cannot hold, trimmed.
fn clean(value: &str) -> String {
    value
        .chars()
        .filter(|&c| c == '\n' || c == '\t' || (c >= ' ' && c != '\u{fffe}' && c != '\u{ffff}'))
        .collect::<String>()
        .trim()
        .to_string()
}

#[derive(Debug, Default)]
struct Node {
    ns: String,
    local: String,
    attrs: Vec<Attr>,
    kids: Vec<Node>,
    /// What is between its start and end tags.
    inner: (usize, usize),
}

#[derive(Debug)]
struct Attr {
    ns: String,
    local: String,
    value: String,
}

impl Node {
    fn is(&self, ns: &str, local: &str) -> bool {
        self.ns == ns && self.local == local
    }

    fn kid(&self, ns: &str, local: &str) -> Option<&Node> {
        self.kids.iter().find(|k| k.is(ns, local))
    }

    fn attr(&self, ns: &str, local: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|a| a.ns == ns && a.local == local)
            .map(|a| a.value.as_str())
    }

    /// The text of an element with no child elements.
    fn text(&self, src: &str) -> Option<String> {
        if !self.kids.is_empty() {
            return None;
        }
        let raw = src.get(self.inner.0..self.inner.1)?;
        let v = clean(&unescape(raw).ok()?);
        (!v.is_empty()).then_some(v)
    }
}

fn bound(r: ResolveResult) -> String {
    match r {
        ResolveResult::Bound(ns) => ns.0.to_string(),
        _ => String::new(),
    }
}

/// The attributes of a start tag's text: key and raw value.
fn raw_attrs(tag: &str) -> Vec<(&str, &str)> {
    let b = tag.as_bytes();
    let mut out = Vec::new();
    let mut i = 1;
    while i < b.len() && !b[i].is_ascii_whitespace() && b[i] != b'/' && b[i] != b'>' {
        i += 1;
    }
    loop {
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        let key_at = i;
        while i < b.len() && !b[i].is_ascii_whitespace() && !matches!(b[i], b'=' | b'/' | b'>') {
            i += 1;
        }
        let key_end = i;
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        if key_end == key_at || i >= b.len() || b[i] != b'=' {
            return out;
        }
        i += 1;
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        let Some(&quote) = b.get(i).filter(|q| matches!(q, b'"' | b'\'')) else {
            return out;
        };
        let value_at = i + 1;
        let Some(len) = b[value_at..].iter().position(|&c| c == quote) else {
            return out;
        };
        i = value_at + len + 1;
        out.push((&tag[key_at..key_end], &tag[value_at..value_at + len]));
    }
}

fn node_of(r: &NsReader<&[u8]>, name: QName, src: &str, at: usize, end: usize) -> Node {
    let (ns, local) = r.resolver().resolve_element(name);
    let local = local.as_ref().to_string();
    let ns = bound(ns);
    let attrs = raw_attrs(&src[at..end])
        .into_iter()
        .map(|(key, raw)| {
            let (ns, local) = r.resolver().resolve_attribute(QName(key));
            Attr {
                ns: bound(ns),
                local: local.as_ref().to_string(),
                value: unescape(raw).map(|v| clean(&v)).unwrap_or_default(),
            }
        })
        .collect();
    Node {
        ns,
        local,
        attrs,
        kids: Vec::new(),
        inner: (end, end),
    }
}

/// The packet's elements. None for text that is not well-formed XML.
fn parse(src: &str) -> Option<Node> {
    let mut r = NsReader::from_str(src);
    let mut stack = vec![Node::default()];
    loop {
        let at = usize::try_from(r.buffer_position()).ok()?;
        let event = r.read_event().ok()?;
        let end = usize::try_from(r.buffer_position()).ok()?;
        match event {
            Event::Start(e) => {
                if stack.len() > MAX_DEPTH {
                    return None;
                }
                stack.push(node_of(&r, e.name(), src, at, end));
            }
            Event::Empty(e) => {
                let node = node_of(&r, e.name(), src, at, end);
                stack.last_mut()?.kids.push(node);
            }
            Event::End(_) => {
                let mut node = stack.pop()?;
                node.inner.1 = at;
                stack.last_mut()?.kids.push(node);
            }
            Event::Eof => break,
            _ => {}
        }
    }
    (stack.len() == 1).then(|| stack.remove(0))
}

/// The `rdf:RDF` element: the root, or inside `x:xmpmeta`.
fn rdf_of(root: &Node) -> Option<&Node> {
    root.kids
        .iter()
        .find(|k| k.is(RDF, "RDF"))
        .or_else(|| root.kids.iter().find_map(|k| k.kid(RDF, "RDF")))
}

/// The items of a property's `rdf:Alt`, `rdf:Bag` or `rdf:Seq`, or its own
/// text.
fn values_of(node: &Node, form: Form, src: &str) -> Vec<String> {
    let list = ["Alt", "Bag", "Seq"]
        .iter()
        .find_map(|kind| node.kid(RDF, kind));
    let Some(list) = list else {
        return node.text(src).into_iter().collect();
    };
    let items = list.kids.iter().filter(|k| k.is(RDF, "li"));
    if form != Form::Bag {
        // One value: the default language's, or the first.
        let items: Vec<&Node> = items.collect();
        let pick = items
            .iter()
            .find(|k| k.attr(XML, "lang") == Some("x-default"))
            .or(items.first());
        return pick.and_then(|k| k.text(src)).into_iter().collect();
    }
    items.filter_map(|k| k.text(src)).collect()
}

/// What `packet` holds of the properties Tidings knows. A packet that cannot
/// be read holds nothing.
pub fn read(packet: &[u8]) -> Info {
    let mut info = Info::default();
    if packet.len() > MAX_PACKET {
        return info;
    }
    let packet = packet.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(packet);
    let Ok(src) = std::str::from_utf8(packet) else {
        return info;
    };
    let Some(root) = parse(src) else {
        return info;
    };
    let Some(rdf) = rdf_of(&root) else {
        return info;
    };
    for d in rdf.kids.iter().filter(|k| k.is(RDF, "Description")) {
        for a in &d.attrs {
            if let Some(p) = Prop::named(&a.ns, &a.local) {
                info.add(p, &a.value);
            }
        }
        for k in &d.kids {
            if let Some(p) = Prop::named(&k.ns, &k.local) {
                for v in values_of(k, p.spec().2, src) {
                    info.add(p, &v);
                }
            }
        }
    }
    info
}
