//! Order-independent expansion of `$NAME` and `${...}` in values from `.env` files
//! (spec section 4).
//!
//! A reference resolves to the FINAL value of the name (the mode variable, then the
//! environment, then the override result, then the highest file entry), whichever
//! file defines it; a reference to the key being defined resolves to that key's
//! value BELOW the defining entry; any other cycle is an error.

use std::collections::HashMap;
use std::fmt;

/// One assignment read from a file, in precedence order (later beats earlier).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub key: String,
    pub raw: String,
}

/// The layers above the file entries.
pub trait Above {
    /// The value of `key` from the layers above the files (mode variable, the
    /// environment, an override result), used as is (never expanded).
    fn get(&self, key: &str) -> Option<String>;
}

impl<F: Fn(&str) -> Option<String>> Above for F {
    fn get(&self, key: &str) -> Option<String> {
        self(key)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExpandError {
    Cycle(Vec<String>),
}

impl fmt::Display for ExpandError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ExpandError::Cycle(keys) => {
                write!(f, "cycle in the expansion of {}", keys.join(" -> "))
            }
        }
    }
}

impl std::error::Error for ExpandError {}

struct Ctx<'a> {
    entries: &'a [Entry],
    above: &'a dyn Above,
    /// highest entry index per key
    top: HashMap<&'a str, usize>,
    memo: HashMap<usize, String>,
    stack: Vec<usize>,
}

/// Expands the entries: returns the final value of each key defined by an entry
/// (keys in the order of their first appearance), where the layers above win.
pub fn expand(entries: &[Entry], above: &dyn Above) -> Result<Vec<(String, String)>, ExpandError> {
    let mut top = HashMap::new();
    let mut order: Vec<&str> = Vec::new();
    for (i, e) in entries.iter().enumerate() {
        if !top.contains_key(e.key.as_str()) {
            order.push(e.key.as_str());
        }
        top.insert(e.key.as_str(), i);
    }
    let mut ctx = Ctx {
        entries,
        above,
        top,
        memo: HashMap::new(),
        stack: Vec::new(),
    };
    let mut out = Vec::with_capacity(order.len());
    for key in order {
        let v = ctx.resolve(key)?.unwrap_or_default();
        out.push((key.to_string(), v));
    }
    Ok(out)
}

impl<'a> Ctx<'a> {
    /// The final value of `key`.
    fn resolve(&mut self, key: &str) -> Result<Option<String>, ExpandError> {
        if let Some(v) = self.above.get(key) {
            return Ok(Some(v));
        }
        match self.top.get(key).copied() {
            Some(i) => self.entry_value(i).map(Some),
            None => Ok(None),
        }
    }

    /// The value of `key` from the entries strictly below index `below`.
    fn resolve_below(&mut self, key: &str, below: usize) -> Result<Option<String>, ExpandError> {
        let found = self.entries[..below].iter().rposition(|e| e.key == key);
        match found {
            Some(j) => self.entry_value(j).map(Some),
            None => Ok(None),
        }
    }

    fn entry_value(&mut self, i: usize) -> Result<String, ExpandError> {
        if let Some(v) = self.memo.get(&i) {
            return Ok(v.clone());
        }
        if self.stack.contains(&i) {
            let start = self.stack.iter().position(|&j| j == i).unwrap();
            let mut keys: Vec<String> = self.stack[start..]
                .iter()
                .map(|&j| self.entries[j].key.clone())
                .collect();
            keys.push(self.entries[i].key.clone());
            return Err(ExpandError::Cycle(keys));
        }
        self.stack.push(i);
        let raw = self.entries[i].raw.clone();
        let result = self.expand_text(&raw, i);
        self.stack.pop();
        let v = result?;
        self.memo.insert(i, v.clone());
        Ok(v)
    }

    fn lookup(&mut self, name: &str, current: usize) -> Result<Option<String>, ExpandError> {
        if name == self.entries[current].key {
            self.resolve_below(name, current)
        } else {
            self.resolve(name)
        }
    }

    fn expand_text(&mut self, text: &str, current: usize) -> Result<String, ExpandError> {
        let mut out = String::with_capacity(text.len());
        let mut rest = text;
        while let Some(pos) = rest.find(['$', '\\']) {
            out.push_str(&rest[..pos]);
            let tail = &rest[pos..];
            if let Some(r) = tail.strip_prefix("\\$") {
                out.push('$');
                rest = r;
                continue;
            }
            if let Some(r) = tail.strip_prefix('\\') {
                out.push('\\');
                rest = r;
                continue;
            }
            // tail starts with '$'
            let after = &tail[1..];
            if let Some(inner_start) = after.strip_prefix('{') {
                if let Some(close) = matching_brace(inner_start) {
                    let expr = &inner_start[..close];
                    let consumed = 2 + close + 1;
                    match self.braced(expr, current)? {
                        Some(v) => out.push_str(&v),
                        None => out.push_str(&tail[..consumed]),
                    }
                    rest = &tail[consumed..];
                    continue;
                }
                out.push('$');
                rest = after;
                continue;
            }
            let name_len = name_len(after);
            if name_len > 0 {
                let name = &after[..name_len];
                if let Some(v) = self.lookup(name, current)? {
                    out.push_str(&v);
                }
                rest = &after[name_len..];
                continue;
            }
            out.push('$');
            rest = after;
        }
        out.push_str(rest);
        Ok(out)
    }

    /// `${expr}`: None when expr is not one of the supported forms (kept literally).
    fn braced(&mut self, expr: &str, current: usize) -> Result<Option<String>, ExpandError> {
        let n = name_len(expr);
        if n == 0 {
            return Ok(None);
        }
        let name = &expr[..n];
        let rest = &expr[n..];
        if rest.is_empty() {
            return Ok(Some(self.lookup(name, current)?.unwrap_or_default()));
        }
        let (op, arg) = if let Some(a) = rest.strip_prefix(":-") {
            (":-", a)
        } else if let Some(a) = rest.strip_prefix(":+") {
            (":+", a)
        } else if let Some(a) = rest.strip_prefix('-') {
            ("-", a)
        } else if let Some(a) = rest.strip_prefix('+') {
            ("+", a)
        } else {
            return Ok(None);
        };
        let value = self.lookup(name, current)?;
        let v = match op {
            ":-" => match value {
                Some(v) if !v.is_empty() => v,
                _ => self.expand_text(arg, current)?,
            },
            "-" => match value {
                Some(v) => v,
                None => self.expand_text(arg, current)?,
            },
            ":+" => match value {
                Some(v) if !v.is_empty() => self.expand_text(arg, current)?,
                _ => String::new(),
            },
            _ => match value {
                Some(_) => self.expand_text(arg, current)?,
                None => String::new(),
            },
        };
        Ok(Some(v))
    }
}

/// Length of a `[A-Za-z_][A-Za-z0-9_]*` name at the start of `s`.
pub fn name_len(s: &str) -> usize {
    let b = s.as_bytes();
    if b.is_empty() || !(b[0].is_ascii_alphabetic() || b[0] == b'_') {
        return 0;
    }
    b.iter()
        .position(|c| !(c.is_ascii_alphanumeric() || *c == b'_'))
        .unwrap_or(b.len())
}

/// Index of the `}` closing a `${` whose content starts at `s[0]`, counting nested `${`.
fn matching_brace(s: &str) -> Option<usize> {
    let b = s.as_bytes();
    let mut depth = 0usize;
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'\\' => i += 1,
            b'$' if b.get(i + 1) == Some(&b'{') => {
                depth += 1;
                i += 1;
            }
            b'}' => {
                if depth == 0 {
                    return Some(i);
                }
                depth -= 1;
            }
            _ => {}
        }
        i += 1;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn e(list: &[(&str, &str)]) -> Vec<Entry> {
        list.iter()
            .map(|(k, v)| Entry {
                key: k.to_string(),
                raw: v.to_string(),
            })
            .collect()
    }

    fn run(
        list: &[(&str, &str)],
        env: &[(&str, &str)],
    ) -> Result<HashMap<String, String>, ExpandError> {
        let env: HashMap<String, String> = env
            .iter()
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .collect();
        let above = move |k: &str| env.get(k).cloned();
        expand(&e(list), &above).map(|v| v.into_iter().collect())
    }

    #[test]
    fn order_independent() {
        let r = run(
            &[("A", "${B:-none}"), ("B", "b"), ("C", "$D"), ("D", "d")],
            &[],
        )
        .unwrap();
        assert_eq!(r["A"], "b");
        assert_eq!(r["C"], "d");
    }

    #[test]
    fn final_value_wins() {
        // A referenced from an early entry sees the later override of B
        let r = run(&[("B", "env"), ("A", "${B}"), ("B", "local")], &[]).unwrap();
        assert_eq!(r["A"], "local");
    }

    #[test]
    fn operators() {
        let r = run(
            &[
                ("S", "v"),
                ("E", ""),
                ("a", "${S:-d}"),
                ("b", "${E:-d}"),
                ("c", "${N:-d}"),
                ("d", "${E-d}"),
                ("e", "${N-d}"),
                ("f", "${S:+x}"),
                ("g", "${E:+x}"),
                ("h", "${E+x}"),
                ("i", "${N+x}"),
                ("j", "${N:-${S}!}"),
                ("k", "\\$S $ ${} ${1} x${S}y"),
            ],
            &[],
        )
        .unwrap();
        let got: Vec<&str> = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k"]
            .iter()
            .map(|k| r[*k].as_str())
            .collect();
        assert_eq!(
            got,
            [
                "v",
                "d",
                "d",
                "",
                "d",
                "x",
                "",
                "x",
                "",
                "v!",
                "$S $ ${} ${1} xvy"
            ]
        );
    }

    #[test]
    fn environment_wins_and_is_not_expanded() {
        let r = run(&[("A", "file"), ("B", "${A}")], &[("A", "$X")]).unwrap();
        assert_eq!(r["A"], "$X");
        assert_eq!(r["B"], "$X");
    }

    #[test]
    fn self_reference_extends_the_lower_value() {
        let r = run(&[("P", "/a"), ("P", "${P}:/b"), ("P", "$P:/c")], &[]).unwrap();
        assert_eq!(r["P"], "/a:/b:/c");
        let r = run(&[("P", "${P}x")], &[]).unwrap();
        assert_eq!(r["P"], "x");
    }

    #[test]
    fn cycles() {
        assert_eq!(
            run(&[("A", "${B}"), ("B", "${A}")], &[]),
            Err(ExpandError::Cycle(vec!["A".into(), "B".into(), "A".into()]))
        );
        // through the environment there is no cycle
        assert!(run(&[("A", "${B}"), ("B", "${A}")], &[("A", "x")]).is_ok());
    }
}
