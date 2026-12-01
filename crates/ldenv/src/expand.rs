//! `expand` of dotenv-expand 12.0.3, exactly (node_modules/dotenv-expand/lib/main.js):
//! progressive expansion of `$NAME` and `${EXPR}` with the operators `:-`, `-`, `:+`,
//! `+`, the JavaScript `split(null)` quirk, the self-reference guard, and
//! `String.prototype.replace` semantics for the substitution.
//!
//! One deliberate difference: a name that is an `Object.prototype` member
//! (`constructor`, `toString`, ...) is an ordinary name here, where JavaScript crashes
//! or inserts `[object ...]` (spec question Q28).

use crate::js;
use crate::jsobject::JsObject;
use std::collections::HashSet;

/// The environment references are resolved against (the process environment).
pub trait Env {
    fn get(&self, key: &str) -> Option<String>;
}

impl Env for JsObject {
    fn get(&self, key: &str) -> Option<String> {
        JsObject::get(self, key).map(str::to_string)
    }
}

impl<F: Fn(&str) -> Option<String>> Env for F {
    fn get(&self, key: &str) -> Option<String> {
        self(key)
    }
}

/// A reference found in a value: the whole matched text and the expression
/// (`${EXPR}` gives EXPR, `$NAME` gives NAME).
struct Reference<'a> {
    template: &'a str,
    expression: &'a str,
}

/// `/(?<!\\)\${([^{}]+)}|(?<!\\)\$([A-Za-z_][A-Za-z0-9_]*)/` : the first match.
fn find_reference(s: &str) -> Option<Reference<'_>> {
    let bytes = s.as_bytes();
    for (i, c) in s.char_indices() {
        if c != '$' || (i > 0 && bytes[i - 1] == b'\\') {
            continue;
        }
        let rest = &s[i + 1..];
        if let Some(inner) = rest.strip_prefix('{') {
            let len = inner.find(['{', '}']).unwrap_or(inner.len());
            if len > 0 && inner[len..].starts_with('}') {
                return Some(Reference {
                    template: &s[i..i + 2 + len + 1],
                    expression: &inner[..len],
                });
            }
        }
        let first = rest.chars().next();
        if first.is_some_and(|c| c.is_ascii_alphabetic() || c == '_') {
            let len = rest
                .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
                .unwrap_or(rest.len());
            return Some(Reference {
                template: &s[i..i + 1 + len],
                expression: &rest[..len],
            });
        }
    }
    None
}

/// `expression.match(/(:\+|\+|:-|-)/)`
fn operator(expression: &str) -> Option<&'static str> {
    for (i, _) in expression.char_indices() {
        let r = &expression[i..];
        for op in [":+", "+", ":-", "-"] {
            if r.starts_with(op) {
                return Some(op);
            }
        }
    }
    None
}

fn lookup(key: &str, process_env: &dyn Env, running: &JsObject) -> Option<String> {
    // env = {...runningParsed, ...processEnv}: process wins
    process_env
        .get(key)
        .or_else(|| running.get(key).map(str::to_string))
}

/// The expansion of a value did not terminate: dotenv-expand would loop forever
/// (until out of memory) on it. Happens when a substituted value holds an escaped
/// reference (`\${A}`) that `String.replace` hits before the real one (spec Q29).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Diverged {
    pub key: String,
}

impl std::fmt::Display for Diverged {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "the expansion of {} does not terminate", self.key)
    }
}

impl std::error::Error for Diverged {}

/// Replacements after which an expansion is declared non-terminating.
const MAX_STEPS: usize = 1_000;
/// Length after which an expansion is declared non-terminating.
const MAX_LEN: usize = 1 << 20;

fn expand_value(value: &str, process_env: &dyn Env, running: &JsObject) -> Option<String> {
    let mut result = value.to_string();
    let mut seen: HashSet<String> = HashSet::new();
    let mut steps = 0;
    while let Some(reference) = find_reference(&result) {
        steps += 1;
        if steps > MAX_STEPS || result.len() > MAX_LEN {
            return None;
        }
        seen.insert(result.clone());
        let template = reference.template.to_string();
        let expression = reference.expression;
        // expression.split(splitter), with split(null) splitting on "null"
        let splitter = operator(expression).unwrap_or("null");
        let mut parts = expression.split(splitter);
        let key = parts.next().unwrap_or("").to_string();
        let rest: Vec<&str> = parts.collect();
        let joined = rest.join(splitter);

        let current = lookup(&key, process_env, running);
        let (default_value, val) = if splitter == ":+" || splitter == "+" {
            (
                if current.as_deref().is_some_and(|v| !v.is_empty()) {
                    joined
                } else {
                    String::new()
                },
                None,
            )
        } else {
            (joined, current)
        };

        result = match val.filter(|v| !v.is_empty()) {
            Some(v) if seen.contains(&v) => js::replace_first(&result, &template, &default_value),
            Some(v) => js::replace_first(&result, &template, &v),
            None => js::replace_first(&result, &template, &default_value),
        };

        if running.get(&key) == Some(result.as_str()) {
            break;
        }
    }
    Some(result)
}

fn resolve_escape_sequences(value: &str) -> String {
    value.replace("\\$", "$")
}

/// Expands `parsed` in place, in its (JavaScript) key order, against `process_env`.
/// Unlike dotenv-expand, it does not write into the process environment: the caller
/// decides what to do with the result.
pub fn expand(parsed: &mut JsObject, process_env: &dyn Env) -> Result<(), Diverged> {
    let mut running = JsObject::new();
    for key in parsed.keys() {
        let value = parsed.get(&key).unwrap_or("").to_string();
        let value = match process_env.get(&key) {
            // short-circuit: process.env was already set prior to the file value
            Some(p) if !p.is_empty() && p != value => p,
            _ => expand_value(&value, process_env, &running)
                .ok_or_else(|| Diverged { key: key.clone() })?,
        };
        let resolved = resolve_escape_sequences(&value);
        parsed.set(key.clone(), resolved.clone());
        running.set(key, resolved);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(entries: &[(&str, &str)], env: &[(&str, &str)]) -> Vec<(String, String)> {
        let mut parsed = JsObject::from_entries(entries.iter().copied());
        let env = JsObject::from_entries(env.iter().copied());
        expand(&mut parsed, &env).unwrap();
        parsed.entries()
    }

    #[test]
    fn operators() {
        let r = run(
            &[
                ("S", "v"),
                ("A", "${S:-d}"),
                ("B", "${N:-d}"),
                ("C", "${S:+x}"),
                ("D", "${N+x}"),
                ("E", "${NnullZ}"),
            ],
            &[],
        );
        let v: Vec<&str> = r.iter().map(|(_, v)| v.as_str()).collect();
        assert_eq!(v, ["v", "v", "d", "x", "", "Z"]);
    }

    #[test]
    fn replace_quirks() {
        let r = run(&[("A", "x\\$\\$-y"), ("C", "${A}")], &[]);
        assert_eq!(r[1].1, "x$-y");
        let r = run(&[("A", "x\\$\\$y"), ("C", "${A}")], &[]);
        assert_eq!(r[1].1, "x");
    }

    #[test]
    fn diverges() {
        let mut parsed = JsObject::from_entries([("K", "${A}${A}")]);
        let env = JsObject::from_entries([("A", "\\${A}$")]);
        assert_eq!(expand(&mut parsed, &env), Err(Diverged { key: "K".into() }));
    }
}
