//! An ordered string map with the key order of a JavaScript object: keys that are
//! canonical array indexes (`0`, `1`, `42`, not `01`, below 2^32 - 1) come first in
//! ascending numeric order, then the other keys in insertion order. Re-assigning a key
//! keeps its position.

use indexmap::IndexMap;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct JsObject {
    indexes: BTreeMap<u32, String>,
    strings: IndexMap<String, String>,
}

/// The array index a key denotes, if it is a canonical one.
pub fn array_index(key: &str) -> Option<u32> {
    if key.is_empty() || key.len() > 10 || (key.len() > 1 && key.starts_with('0')) {
        return None;
    }
    if !key.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let n: u64 = key.parse().ok()?;
    if n < u32::MAX as u64 {
        Some(n as u32)
    } else {
        None
    }
}

impl JsObject {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn from_entries<I, K, V>(entries: I) -> Self
    where
        I: IntoIterator<Item = (K, V)>,
        K: Into<String>,
        V: Into<String>,
    {
        let mut o = Self::new();
        for (k, v) in entries {
            o.set(k.into(), v.into());
        }
        o
    }

    pub fn set(&mut self, key: String, value: String) {
        match array_index(&key) {
            Some(i) => {
                self.indexes.insert(i, value);
            }
            None => {
                self.strings.insert(key, value);
            }
        }
    }

    pub fn get(&self, key: &str) -> Option<&str> {
        match array_index(key) {
            Some(i) => self.indexes.get(&i).map(String::as_str),
            None => self.strings.get(key).map(String::as_str),
        }
    }

    pub fn contains(&self, key: &str) -> bool {
        self.get(key).is_some()
    }

    pub fn len(&self) -> usize {
        self.indexes.len() + self.strings.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Keys in JavaScript order.
    pub fn keys(&self) -> Vec<String> {
        self.entries().into_iter().map(|(k, _)| k).collect()
    }

    /// Entries in JavaScript order.
    pub fn entries(&self) -> Vec<(String, String)> {
        let mut out = Vec::with_capacity(self.len());
        for (i, v) in &self.indexes {
            out.push((i.to_string(), v.clone()));
        }
        for (k, v) in &self.strings {
            out.push((k.clone(), v.clone()));
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn order() {
        let o = JsObject::from_entries([
            ("b", "1"),
            ("10", "2"),
            ("a", "3"),
            ("2", "4"),
            ("01", "5"),
            ("b", "6"),
        ]);
        assert_eq!(o.keys(), ["2", "10", "b", "a", "01"]);
        assert_eq!(o.get("b"), Some("6"));
        assert_eq!(array_index("4294967294"), Some(4294967294));
        assert_eq!(array_index("4294967295"), None);
    }
}
