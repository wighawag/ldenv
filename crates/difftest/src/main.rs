//! Reads JSON cases from stdin, one per line, and prints one JSON result per line:
//!
//! - `{"op":"parse","src":"..."}` gives `{"entries":[[key,value],...]}` (ldenv's
//!   `dotenv::parse`, entries in JavaScript object order);
//! - `{"op":"expand","parsed":[[key,value],...],"env":[[key,value],...]}` gives
//!   `{"entries":[...]}` (ldenv's `expand::expand` of `parsed`, as a JavaScript object
//!   built from the entries, against `env`), or `{"diverged":key}` when the expansion
//!   does not terminate (dotenv-expand would loop until out of memory).
//!
//! Driven by difftest/run.mjs, which runs the same cases through the JavaScript
//! packages and compares.

use ldenv::jsobject::JsObject;
use serde_json::{Value, json};
use std::io::{BufRead, Write};

fn pairs(v: &Value) -> Vec<(String, String)> {
    v.as_array()
        .map(|a| {
            a.iter()
                .map(|p| {
                    (
                        p[0].as_str().unwrap_or("").to_string(),
                        p[1].as_str().unwrap_or("").to_string(),
                    )
                })
                .collect()
        })
        .unwrap_or_default()
}

fn main() {
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut out = std::io::BufWriter::new(stdout.lock());
    for line in stdin.lock().lines() {
        let line = line.expect("stdin");
        if line.is_empty() {
            continue;
        }
        let case: Value = serde_json::from_str(&line).expect("a JSON case");
        let result = match case["op"].as_str() {
            Some("parse") => {
                let obj = ldenv::dotenv::parse(case["src"].as_str().unwrap_or(""));
                json!({"entries": obj.entries()})
            }
            Some("expand") => {
                let mut parsed = JsObject::from_entries(pairs(&case["parsed"]));
                let env = JsObject::from_entries(pairs(&case["env"]));
                match ldenv::expand::expand(&mut parsed, &env) {
                    Ok(()) => json!({"entries": parsed.entries()}),
                    Err(d) => json!({"diverged": d.key}),
                }
            }
            other => json!({"error": format!("unknown op {other:?}")}),
        };
        serde_json::to_writer(&mut out, &result).unwrap();
        out.write_all(b"\n").unwrap();
    }
    out.flush().unwrap();
}
