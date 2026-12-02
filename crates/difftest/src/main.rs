//! Reads JSON cases from stdin, one per line, and prints one JSON result per line:
//!
//! - `{"op":"parse","src":"..."}` gives `{"assignments":[[k,v],...],"ignored":[n,...]}`;
//! - `{"op":"load","dir":"/abs","mode":"m"|null,"env":{...}}` gives what ldenv computes
//!   for that folder (values, extra export, context, files) or `{"error":"..."}`.
//!
//! Driven by difftest/run.mjs, which runs the same cases through the JavaScript
//! library (dist/index.cjs) and compares.

use ldenv::context::{self, Context};
use ldenv::load::{self, EnvMap, LoadOptions};
use ldenv::mode::{self, ModeInputs};
use serde_json::{Value, json};
use std::io::{BufRead, Write};
use std::path::PathBuf;

fn load_case(case: &Value) -> Value {
    let dir = PathBuf::from(case["dir"].as_str().unwrap_or("."));
    let env: EnvMap = case["env"]
        .as_object()
        .map(|o| {
            o.iter()
                .map(|(k, v)| (k.clone(), v.as_str().unwrap_or("").to_string()))
                .collect()
        })
        .unwrap_or_default();
    let ctx = env.get(context::VAR).and_then(|s| Context::parse(s));
    let inputs = ModeInputs {
        mode: case["mode"].as_str().map(str::to_string),
        mode_vars: vec!["MODE".into()],
        ..Default::default()
    };
    let (mode, _) = match mode::resolve(&inputs, &env, ctx.as_ref(), &mut |_| {}) {
        Ok(m) => m,
        Err(e) => return json!({"error": e.to_string()}),
    };
    let opts = LoadOptions {
        folder: dir.clone(),
        cwd: dir,
        mode: mode.clone(),
        mode_vars: vec!["MODE".into()],
        env,
        context: ctx.clone(),
        default_env_file: None,
    };
    match load::load(&opts, mode.as_deref()) {
        Err(e) => json!({"error": e.to_string()}),
        Ok(l) => {
            let outer = ctx.unwrap_or_default();
            let mut c = Context {
                mode: mode.clone(),
                folders: outer.folders.clone(),
                extra: outer.extra.clone(),
            };
            for f in &l.folders_read {
                if !c.folders.contains(f) {
                    c.folders.push(f.clone());
                }
            }
            if let Some(x) = &l.extra_export {
                c.extra = x.clone();
            }
            let mut values = l.values.clone();
            values.sort();
            json!({
                "mode": mode,
                "values": values,
                "extra": l.extra_export.as_ref().map(|x| x.iter().map(|p| p.to_string_lossy().into_owned()).collect::<Vec<_>>().join(",")),
                "context": c.to_json(),
                "loadedFiles": l.loaded_files,
                "extraFiles": l.extra_files,
                "watch": l.watch,
            })
        }
    }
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
                let p = ldenv::dotenv::parse(case["src"].as_str().unwrap_or(""));
                json!({"assignments": p.assignments, "ignored": p.ignored_lines})
            }
            Some("load") => load_case(&case),
            other => json!({"error": format!("unknown op {other:?}")}),
        };
        serde_json::to_writer(&mut out, &result).unwrap();
        out.write_all(b"\n").unwrap();
    }
    out.flush().unwrap();
}
