//! From a parsed command line to the environment of the commands (spec 1 to 5).

use crate::args::{Cli, Role};
use crate::context::{self, Context};
use crate::load::{self, EnvMap, LoadOptions, Loaded};
use crate::mode::{self, ModeInputs};
use crate::process::EnvList;
use crate::subst;
use std::collections::HashMap;
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

/// An error of ldenv itself (exit 2), with the files to watch for a fix (watch mode).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fail(pub String, pub Vec<PathBuf>);

impl Fail {
    pub fn new(msg: impl Into<String>) -> Fail {
        Fail(msg.into(), Vec::new())
    }

    pub fn watching(msg: impl Into<String>, watch: Vec<PathBuf>) -> Fail {
        Fail(msg.into(), watch)
    }
}

impl<E: std::fmt::Display> From<E> for Fail {
    fn from(e: E) -> Self {
        Fail::new(e.to_string())
    }
}

/// The environment the commands get.
#[derive(Debug, Clone)]
pub struct Prepared {
    pub env: EnvList,
    pub mode: Option<String>,
    pub loaded: Loaded,
}

impl Prepared {
    /// The UTF-8 view used for `@@` lookups.
    pub fn lookup_map(&self) -> HashMap<String, String> {
        self.env
            .iter()
            .filter_map(|(k, v)| Some((k.to_str()?.to_string(), v.to_str()?.to_string())))
            .collect()
    }

    pub fn set(&mut self, key: &str, value: OsString) {
        set(&mut self.env, OsStr::new(key), value);
    }
}

pub fn set(env: &mut EnvList, key: &OsStr, value: OsString) {
    let same = |k: &OsString| {
        if cfg!(windows) {
            k.to_string_lossy()
                .eq_ignore_ascii_case(&key.to_string_lossy())
        } else {
            k.as_os_str() == key
        }
    };
    match env.iter_mut().find(|(k, _)| same(k)) {
        Some(e) => e.1 = value,
        None => env.push((key.to_os_string(), value)),
    }
}

pub fn env_map(env: &EnvList) -> EnvMap {
    env.iter()
        .filter_map(|(k, v)| Some((k.to_str()?.to_string(), v.to_str()?.to_string())))
        .collect()
}

pub fn mode_vars(cli: &Cli) -> Vec<String> {
    vec![cli.mode_var.clone().unwrap_or_else(|| "MODE".to_string())]
}

/// Resolves the mode, loads the files (ldenv) and computes the commands' environment.
pub fn prepare(
    role: Role,
    cli: &Cli,
    base_env: &EnvList,
    cwd: &Path,
    verbose: &mut dyn FnMut(String),
) -> Result<Prepared, Fail> {
    let env = env_map(base_env);
    let context = env.get(context::VAR).and_then(|s| {
        let c = Context::parse(s);
        if c.is_none() {
            verbose(format!("ignoring an unreadable {}", context::VAR));
        }
        c
    });
    let mode_vars = mode_vars(cli);
    let inputs = ModeInputs {
        slot: cli.slot_mode.clone(),
        mode: cli.mode.clone(),
        default_mode: cli.default_mode.clone(),
        git: cli.git,
        mode_vars: mode_vars.clone(),
    };
    let (mode, source) = mode::resolve(&inputs, &env, context.as_ref(), verbose)?;
    if cli.slot && mode.is_none() {
        return Err(Fail::new("no mode given (after @@) and no default mode"));
    }
    match &mode {
        Some(m) => verbose(format!("mode {m} (from {source})")),
        None => verbose("no mode".into()),
    }

    let loaded = match role {
        Role::Ldenv => {
            let opts = LoadOptions {
                folder: cwd.to_path_buf(),
                cwd: cwd.to_path_buf(),
                mode: mode.clone(),
                mode_vars: mode_vars.clone(),
                env: env.clone(),
                context: context.clone(),
                default_env_file: None,
            };
            let (result, watch) = load::load_watching(&opts, mode.as_deref());
            let l = match result {
                Ok(l) => l,
                Err(e) => return Err(Fail::watching(e.to_string(), watch)),
            };
            for f in &l.loaded_files {
                verbose(format!("loaded {}", f.display()));
            }
            for (f, n) in &l.ignored_lines {
                verbose(format!("{}:{}: not an assignment, ignored", f.display(), n));
            }
            l
        }
        Role::Ldrun => Loaded {
            // ldrun reads nothing: the context keeps the outer's folders
            context: Context {
                mode: mode.clone(),
                folders: context
                    .as_ref()
                    .map(|c| c.folders.clone())
                    .unwrap_or_default(),
            },
            ..Default::default()
        },
    };

    let mut out = Prepared {
        env: base_env.clone(),
        mode: mode.clone(),
        loaded,
    };
    let values = out.loaded.values.clone();
    for (k, v) in values {
        out.set(&k, v.into());
    }
    if let Some(m) = &mode {
        for v in &mode_vars {
            out.set(v, m.clone().into());
        }
    }
    let ctx_json = out.loaded.context.to_json();
    out.set(context::VAR, ctx_json.into());

    // assignments
    for (name, value) in &cli.assignments {
        let reserved = mode_vars.iter().any(|v| v == name)
            || [load::OVERRIDE_VAR, load::BASE_VAR, load::EXTRA_VAR].contains(&name.as_str())
            || name.starts_with("LDENV_");
        if reserved {
            return Err(Fail::new(format!("{name} cannot be set by an assignment")));
        }
        let v = if cli.no_parse {
            value.clone()
        } else {
            substitute_value(value, &out.lookup_map())?
        };
        out.set(name, v);
    }
    Ok(out)
}

/// Substitutes an assignment value (left as is when it is not UTF-8).
pub fn substitute_value(arg: &OsStr, map: &HashMap<String, String>) -> Result<OsString, Fail> {
    match arg.to_str() {
        Some(s) => Ok(subst::substitute(s, &|k| map.get(k).cloned())?.into()),
        None => Ok(arg.to_os_string()),
    }
}

/// Substitutes one command argument into zero, one or several arguments
/// (`@@~` drops, `@@...` splits); left as is when it is not UTF-8.
pub fn substitute_arg(arg: &OsStr, map: &HashMap<String, String>) -> Result<Vec<OsString>, Fail> {
    match arg.to_str() {
        Some(s) => Ok(subst::substitute_arg(s, &|k| map.get(k).cloned())?
            .into_iter()
            .map(OsString::from)
            .collect()),
        None => Ok(vec![arg.to_os_string()]),
    }
}

/// The program and its substituted arguments.
pub fn command_line(
    cmd: &[OsString],
    prepared: &Prepared,
    no_parse: bool,
) -> Result<(OsString, Vec<OsString>), Fail> {
    let map = prepared.lookup_map();
    let mut out = Vec::with_capacity(cmd.len());
    for (i, a) in cmd.iter().enumerate() {
        // the command name itself is not substituted
        if i == 0 || no_parse {
            out.push(a.clone());
        } else {
            out.extend(substitute_arg(a, &map)?);
        }
    }
    let program = out.remove(0);
    Ok((program, out))
}

pub fn current_dir() -> PathBuf {
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}
