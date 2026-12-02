//! The line syntax of dotenv 16.0.3's `parse`, exactly:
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
//!
//! Unlike dotenv, the result is not a JavaScript object: keys stay in file order
//! and no key is special (`__proto__`, `constructor`, `1` are ordinary keys).

use crate::js::{self, WHITESPACE_CLASS};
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

/// The parsed content of a `.env` file.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Parsed {
    /// Every assignment in file order, duplicates included (a later one wins).
    pub assignments: Vec<(String, String)>,
    /// 1-based numbers of the non-blank, non-comment lines that match nothing.
    pub ignored_lines: Vec<usize>,
}

impl Parsed {
    /// The final value of each key, keys in the order of their first appearance.
    pub fn entries(&self) -> Vec<(String, String)> {
        let mut out: Vec<(String, String)> = Vec::new();
        for (k, v) in &self.assignments {
            match out.iter_mut().find(|(ok, _)| ok == k) {
                Some(e) => e.1 = v.clone(),
                None => out.push((k.clone(), v.clone())),
            }
        }
        out
    }

    pub fn get(&self, key: &str) -> Option<&str> {
        self.assignments
            .iter()
            .rev()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
    }
}

/// Parses the content of a `.env` file.
pub fn parse(src: &str) -> Parsed {
    let lines = src.replace("\r\n", "\n").replace('\r', "\n");
    let (assignments, spans) = scan(&lines);
    // lines with content that no match covers
    let mut ignored_lines = Vec::new();
    let mut offset = 0;
    for (n, line) in lines.split('\n').enumerate() {
        let start = offset;
        let end = offset + line.len();
        offset = end + 1;
        let t = js::trim(line);
        if t.is_empty() || t.starts_with('#') {
            continue;
        }
        let covered = spans
            .iter()
            .any(|&(a, b)| a < end.max(start + 1) && b > start);
        if !covered {
            ignored_lines.push(n + 1);
        }
    }
    Parsed {
        assignments,
        ignored_lines,
    }
}

/// The successive (key, value) assignments, in file order, duplicates included.
pub fn parse_lines(src: &str) -> Vec<(String, String)> {
    parse(src).assignments
}

/// (assignments, match spans)
type Scan = (Vec<(String, String)>, Vec<(usize, usize)>);

fn scan(lines: &str) -> Scan {
    let re = line_regex();
    let mut out = Vec::new();
    let mut spans = Vec::new();
    let mut p = 0;
    while p <= lines.len() {
        let at_line_start = p == 0
            || lines[..p]
                .chars()
                .next_back()
                .is_some_and(js::is_line_terminator);
        if at_line_start {
            let Some(caps) = re.captures_at(lines, p) else {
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
                spans.push((m.start(), end.max(m.start() + 1)));
                p = end;
                continue;
            }
        }
        match lines[p..].chars().next() {
            Some(c) => p += c.len_utf8(),
            None => break,
        }
    }
    (out, spans)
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

    fn pairs(v: &[(&str, &str)]) -> Vec<(String, String)> {
        v.iter()
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .collect()
    }

    #[test]
    fn basics() {
        assert_eq!(
            p("A=1\nexport B=2\nC: 3\n  D = 4  \nE=\nG=x=y\n"),
            pairs(&[
                ("A", "1"),
                ("B", "2"),
                ("C", "3"),
                ("D", "4"),
                ("E", ""),
                ("G", "x=y")
            ])
        );
        assert_eq!(p("M=\"l1\nl2\"\nD=\"a\\nb\"\nS='a\\nb'")[1].1, "a\nb");
        assert_eq!(p("M=\"l1\nl2\"")[0].1, "l1\nl2");
    }

    #[test]
    fn no_js_artefacts() {
        assert_eq!(p("A=x\n1=y"), pairs(&[("A", "x"), ("1", "y")]));
        assert_eq!(
            p("__proto__=x\nconstructor=y"),
            pairs(&[("__proto__", "x"), ("constructor", "y")])
        );
        assert_eq!(p("A=1\nB=2\nA=3"), pairs(&[("A", "3"), ("B", "2")]));
    }

    #[test]
    fn ignored_lines() {
        assert_eq!(parse("A=1\n!!!\n# c\n\nB=2\n=x").ignored_lines, vec![2, 6]);
        assert!(parse("M=\"a\nb\"\nC=1").ignored_lines.is_empty());
    }
}
