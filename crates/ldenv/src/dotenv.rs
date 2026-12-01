//! `parse` of dotenv 16.0.3, exactly:
//!
//! ```js
//! const LINE = /(?:^|^)\s*(?:export\s+)?([\w.-]+)(?:\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?(?:$|$)/mg
//! lines = src.replace(/\r\n?/mg, '\n')
//! while ((match = LINE.exec(lines)) != null) {
//!   let value = (match[2] || '').trim()
//!   const maybeQuote = value[0]
//!   value = value.replace(/^(['"`])([\s\S]*)\1$/mg, '$2')
//!   if (maybeQuote === '"') value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r')
//!   obj[match[1]] = value
//! }
//! ```
//!
//! The regex crate has no lookaround and treats only `\n` as a line end, so `^` is
//! handled by trying the match at each line start, and `$` by consuming the line
//! terminator (then giving it back). The regex crate reports the same match as a
//! backtracking engine (leftmost-first), so the result is the JavaScript one.

use crate::js::{self, WHITESPACE_CLASS};
use crate::jsobject::JsObject;
use regex::Regex;
use std::sync::OnceLock;

fn line_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        let s = WHITESPACE_CLASS;
        let pattern = format!(
            concat!(
                r"{s}*(?:export{s}+)?([A-Za-z0-9_.\-]+)(?:{s}*={s}*?|:{s}+?)",
                r#"({s}*'(?:\\'|[^'])*'|{s}*"(?:\\"|[^"])*"|{s}*`(?:\\`|[^`])*`|[^#\r\n]+)?"#,
                r"{s}*(?:#[^\n\r\u{{2028}}\u{{2029}}]*)?(?:\z|[\n\r\u{{2028}}\u{{2029}}])"
            ),
            s = s
        );
        Regex::new(&pattern).expect("dotenv LINE regex")
    })
}

/// Parses the content of a `.env` file into its entries, in JavaScript object order.
pub fn parse(src: &str) -> JsObject {
    let mut obj = JsObject::new();
    for (key, value) in parse_lines(src) {
        // `obj['__proto__'] = string` does not create a property
        if key == "__proto__" {
            continue;
        }
        obj.set(key, value);
    }
    obj
}

/// The successive (key, value) assignments, in file order, duplicates included.
pub fn parse_lines(src: &str) -> Vec<(String, String)> {
    let lines = src.replace("\r\n", "\n").replace('\r', "\n");
    let re = line_regex();
    let mut out = Vec::new();
    let mut p = 0;
    while p <= lines.len() {
        let at_line_start = p == 0
            || lines[..p]
                .chars()
                .next_back()
                .is_some_and(js::is_line_terminator);
        if at_line_start {
            let Some(caps) = re.captures_at(&lines, p) else {
                break; // no match anywhere after p
            };
            let m = caps.get(0).unwrap();
            // the leftmost match: it starts at p iff a match starts at p
            if m.start() == p {
                let key = caps.get(1).unwrap().as_str().to_string();
                let raw = caps.get(2).map_or("", |v| v.as_str());
                out.push((key, value_of(raw)));
                // `$` does not consume the line terminator: give it back
                let mut end = m.end();
                if let Some(c) = m.as_str().chars().next_back()
                    && js::is_line_terminator(c)
                {
                    end -= c.len_utf8();
                }
                p = end;
                continue;
            }
        }
        match lines[p..].chars().next() {
            Some(c) => p += c.len_utf8(),
            None => break,
        }
    }
    out
}

fn value_of(raw: &str) -> String {
    let value = js::trim(raw);
    let maybe_quote = value.chars().next();
    let mut value = strip_quotes(value);
    if maybe_quote == Some('"') {
        value = value.replace("\\n", "\n").replace("\\r", "\r");
    }
    value
}

/// `value.replace(/^(['"`])([\s\S]*)\1$/mg, '$2')`
fn strip_quotes(value: &str) -> String {
    let chars: Vec<(usize, char)> = value.char_indices().collect();
    let mut out = String::with_capacity(value.len());
    let mut copied = 0; // byte offset copied so far
    let mut i = 0; // index in chars
    while i < chars.len() {
        let (pos, q) = chars[i];
        let line_start = i == 0 || js::is_line_terminator(chars[i - 1].1);
        if line_start && matches!(q, '\'' | '"' | '`') {
            // greedy [\s\S]*: the LAST closing quote followed by a line end
            let close = (i + 1..chars.len()).rev().find(|&j| {
                chars[j].1 == q && (j + 1 == chars.len() || js::is_line_terminator(chars[j + 1].1))
            });
            if let Some(j) = close {
                out.push_str(&value[copied..pos]);
                out.push_str(&value[pos + q.len_utf8()..chars[j].0]);
                copied = chars[j].0 + q.len_utf8();
                i = j + 1;
                continue;
            }
        }
        i += 1;
    }
    out.push_str(&value[copied..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(src: &str) -> Vec<(String, String)> {
        parse(src).entries()
    }

    #[test]
    fn basics() {
        assert_eq!(
            p("A=1\nexport B=2\nC: 3\n  D = 4  \nE=\nG=x=y\n"),
            [
                ("A", "1"),
                ("B", "2"),
                ("C", "3"),
                ("D", "4"),
                ("E", ""),
                ("G", "x=y")
            ]
            .map(|(a, b)| (a.to_string(), b.to_string()))
        );
        assert_eq!(p("M=\"l1\nl2\"\nD=\"a\\nb\"\nS='a\\nb'")[1].1, "a\nb");
        assert_eq!(p("M=\"l1\nl2\"")[0].1, "l1\nl2");
        assert_eq!(p("A=x\n1=y")[0].0, "1");
        assert!(p("__proto__=x").is_empty());
    }
}
