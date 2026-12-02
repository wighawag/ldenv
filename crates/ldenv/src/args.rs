//! The command line (spec section 1).

use std::ffi::{OsStr, OsString};
use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Ldenv,
    Ldrun,
}

impl Role {
    pub fn name(self) -> &'static str {
        match self {
            Role::Ldenv => "ldenv",
            Role::Ldrun => "ldrun",
        }
    }

    /// The role from the name the binary was called by.
    pub fn from_argv0(argv0: &OsStr) -> Role {
        let stem = std::path::Path::new(argv0)
            .file_stem()
            .map(|s| s.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        if stem == "ldrun" {
            Role::Ldrun
        } else {
            Role::Ldenv
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Cli {
    pub mode: Option<String>,
    pub default_mode: Option<String>,
    pub mode_var: Option<String>,
    pub git: bool,
    pub watch: bool,
    pub no_parse: bool,
    pub verbose: bool,
    /// `NAME=value` before the command (values not substituted yet)
    pub assignments: Vec<(String, OsString)>,
    /// a lone `@@` was given
    pub slot: bool,
    /// the mode given after the slot
    pub slot_mode: Option<String>,
    /// the commands, split on `~~`, each non-empty
    pub commands: Vec<Vec<OsString>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Action {
    Help,
    Version,
    Run(Cli),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ArgError {
    MissingValue(String),
    UnknownOption(String),
    NoCommand,
    WatchInLdrun,
    TwoSlots,
    SlotAfterSeparator,
    OptionAfterSeparator(String),
}

impl fmt::Display for ArgError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ArgError::MissingValue(o) => write!(f, "{o} needs a value"),
            ArgError::UnknownOption(o) => write!(f, "unknown option: {o} (see --help)"),
            ArgError::NoCommand => write!(f, "no command given (see --help)"),
            ArgError::WatchInLdrun => write!(f, "ldrun loads no files: -w is for ldenv"),
            ArgError::TwoSlots => write!(f, "more than one @@ slot"),
            ArgError::SlotAfterSeparator => {
                write!(f, "put @@ at the end of the last command, not after ~~")
            }
            ArgError::OptionAfterSeparator(a) => {
                write!(f, "a command was expected after ~~, got {a}")
            }
        }
    }
}

impl std::error::Error for ArgError {}

fn is_assignment(arg: &OsStr) -> Option<(String, OsString)> {
    let s = arg.to_str()?;
    let eq = s.find('=')?;
    let name = &s[..eq];
    let b = name.as_bytes();
    if b.is_empty()
        || !(b[0].is_ascii_alphabetic() || b[0] == b'_')
        || !b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'_')
    {
        return None;
    }
    Some((name.to_string(), OsString::from(&s[eq + 1..])))
}

pub fn parse(role: Role, args: Vec<OsString>) -> Result<Action, ArgError> {
    let mut cli = Cli::default();
    let mut i = 0;
    let mut options_done = false;

    // options
    while i < args.len() {
        let Some(arg) = args[i].to_str() else { break };
        if arg == "--" {
            i += 1;
            options_done = true;
            break;
        }
        if !arg.starts_with('-') {
            break;
        }
        let (flag, inline) = match arg.split_once('=') {
            Some((f, v)) if f.starts_with("--") || f.len() == 2 => (f, Some(v.to_string())),
            _ => (arg, None),
        };
        let value = |name: &str, i: &mut usize| -> Result<String, ArgError> {
            let v = match &inline {
                Some(v) => v.clone(),
                None => {
                    *i += 1;
                    args.get(*i)
                        .and_then(|a| a.to_str())
                        .unwrap_or("")
                        .to_string()
                }
            };
            if v.is_empty() {
                Err(ArgError::MissingValue(name.to_string()))
            } else {
                Ok(v)
            }
        };
        match flag {
            "-m" | "--mode" => cli.mode = Some(value(flag, &mut i)?),
            "-d" | "--default-mode" => cli.default_mode = Some(value(flag, &mut i)?),
            "-n" | "--mode-var" => cli.mode_var = Some(value(flag, &mut i)?),
            "--git" if inline.is_none() => cli.git = true,
            "-w" | "--watch" if inline.is_none() => cli.watch = true,
            "-P" | "--no-parse" if inline.is_none() => cli.no_parse = true,
            "--verbose" if inline.is_none() => cli.verbose = true,
            "-h" | "--help" if inline.is_none() => return Ok(Action::Help),
            "-V" | "--version" if inline.is_none() => return Ok(Action::Version),
            _ => return Err(ArgError::UnknownOption(arg.to_string())),
        }
        i += 1;
    }
    if cli.watch && role == Role::Ldrun {
        return Err(ArgError::WatchInLdrun);
    }

    // assignments
    if !options_done {
        while i < args.len() {
            if args[i] == "--" {
                i += 1;
                break;
            }
            match is_assignment(&args[i]) {
                Some(a) => {
                    cli.assignments.push(a);
                    i += 1;
                }
                None => break,
            }
        }
    }

    // the command line: the slot, then the sequence
    let mut rest: Vec<OsString> = args[i..].to_vec();
    let slots: Vec<usize> = rest
        .iter()
        .enumerate()
        .filter(|(_, a)| *a == "@@")
        .map(|(j, _)| j)
        .collect();
    if slots.len() > 1 {
        return Err(ArgError::TwoSlots);
    }
    if let Some(&j) = slots.first() {
        if j > 0 && rest[j - 1] == "~~" {
            return Err(ArgError::SlotAfterSeparator);
        }
        cli.slot = true;
        let mut remove = 1;
        if let Some(next) = rest.get(j + 1) {
            let s = next.to_string_lossy();
            if s == "--" || s.is_empty() {
                remove = 2;
            } else if s != "~~" && !s.starts_with('-') {
                cli.slot_mode = Some(s.into_owned());
                remove = 2;
            }
        }
        rest.drain(j..j + remove);
    }
    let mut current: Vec<OsString> = Vec::new();
    for a in rest {
        if a == "~~" {
            if !current.is_empty() {
                cli.commands.push(std::mem::take(&mut current));
            }
        } else {
            current.push(a);
        }
    }
    if !current.is_empty() {
        cli.commands.push(current);
    }
    for (n, c) in cli.commands.iter().enumerate() {
        let first = c[0].to_string_lossy();
        if n > 0 && first.starts_with('-') {
            return Err(ArgError::OptionAfterSeparator(first.into_owned()));
        }
    }
    if cli.commands.is_empty() {
        return Err(ArgError::NoCommand);
    }
    Ok(Action::Run(cli))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(args: &[&str]) -> Result<Cli, ArgError> {
        match parse(Role::Ldenv, args.iter().map(OsString::from).collect())? {
            Action::Run(c) => Ok(c),
            other => panic!("{other:?}"),
        }
    }

    fn cmds(c: &Cli) -> Vec<Vec<String>> {
        c.commands
            .iter()
            .map(|v| v.iter().map(|a| a.to_string_lossy().into_owned()).collect())
            .collect()
    }

    #[test]
    fn options() {
        let c = p(&[
            "-m",
            "x",
            "--default-mode=d",
            "-n",
            "NET",
            "--git",
            "-P",
            "--verbose",
            "cmd",
            "-m",
            "y",
        ])
        .unwrap();
        assert_eq!(c.mode.as_deref(), Some("x"));
        assert_eq!(c.default_mode.as_deref(), Some("d"));
        assert_eq!(c.mode_var.as_deref(), Some("NET"));
        assert!(c.git && c.no_parse && c.verbose);
        assert_eq!(cmds(&c), vec![vec!["cmd", "-m", "y"]]);
        assert_eq!(p(&["-m"]), Err(ArgError::MissingValue("-m".into())));
        assert_eq!(
            p(&["-m", "", "x"]),
            Err(ArgError::MissingValue("-m".into()))
        );
        assert_eq!(
            p(&["--nope", "x"]),
            Err(ArgError::UnknownOption("--nope".into()))
        );
        assert_eq!(p(&[]), Err(ArgError::NoCommand));
        assert_eq!(
            p(&["--", "-weird"]).map(|c| cmds(&c)),
            Ok(vec![vec!["-weird".to_string()]])
        );
        assert!(matches!(
            parse(Role::Ldenv, vec!["--help".into()]),
            Ok(Action::Help)
        ));
        assert_eq!(
            parse(Role::Ldrun, vec!["-w".into(), "x".into()]),
            Err(ArgError::WatchInLdrun)
        );
    }

    #[test]
    fn assignments() {
        let c = p(&["-m", "x", "A=1", "B=a=b", "cmd", "C=3"]).unwrap();
        assert_eq!(
            c.assignments,
            vec![("A".into(), "1".into()), ("B".into(), "a=b".into())]
        );
        assert_eq!(cmds(&c), vec![vec!["cmd", "C=3"]]);
        let c = p(&["A=1", "--", "X=y"]).unwrap();
        assert_eq!(cmds(&c), vec![vec!["X=y"]]);
    }

    #[test]
    fn slot() {
        let c = p(&["cmd", "a", "@@", "sepolia", "--tags", "x"]).unwrap();
        assert_eq!(c.slot_mode.as_deref(), Some("sepolia"));
        assert_eq!(cmds(&c), vec![vec!["cmd", "a", "--tags", "x"]]);
        let c = p(&["cmd", "@@", "--port", "3000"]).unwrap();
        assert!(c.slot && c.slot_mode.is_none());
        assert_eq!(cmds(&c), vec![vec!["cmd", "--port", "3000"]]);
        let c = p(&["cmd", "@@", "--", "x"]).unwrap();
        assert_eq!(cmds(&c), vec![vec!["cmd", "x"]]);
        let c = p(&["cmd", "@@", "", "x"]).unwrap();
        assert_eq!(cmds(&c), vec![vec!["cmd", "x"]]);
        // a sequence passed through the slot
        let c = p(&[
            "hardhat",
            "deploy",
            "@@",
            "localhost",
            "~~",
            "pnpm",
            "export",
            "~~",
        ])
        .unwrap();
        assert_eq!(c.slot_mode.as_deref(), Some("localhost"));
        assert_eq!(
            cmds(&c),
            vec![vec!["hardhat", "deploy"], vec!["pnpm", "export"]]
        );
        let c = p(&["cmd", "@@", "~~", "b"]).unwrap();
        assert!(c.slot_mode.is_none());
        assert_eq!(cmds(&c), vec![vec!["cmd"], vec!["b"]]);
        assert_eq!(
            p(&["a", "~~", "@@", "x"]),
            Err(ArgError::SlotAfterSeparator)
        );
        assert_eq!(p(&["a", "@@", "x", "@@"]), Err(ArgError::TwoSlots));
    }

    #[test]
    fn sequences() {
        assert_eq!(
            cmds(&p(&["a", "~~", "b"]).unwrap()),
            vec![vec!["a"], vec!["b"]]
        );
        assert_eq!(
            cmds(&p(&["a", "1", "~~", "b", "~~"]).unwrap()),
            vec![vec!["a", "1"], vec!["b"]]
        );
        assert_eq!(
            cmds(&p(&["a", "~~", "~~", "b", "~~", "~~"]).unwrap()),
            vec![vec!["a"], vec!["b"]]
        );
        assert_eq!(
            cmds(&p(&["a", "~~", "b", "@@", "m", "x"]).unwrap()),
            vec![vec!["a"], vec!["b", "x"]]
        );
        assert_eq!(
            p(&["a", "~~", "--foo"]),
            Err(ArgError::OptionAfterSeparator("--foo".into()))
        );
        assert_eq!(cmds(&p(&["a~~", "~~x"]).unwrap()), vec![vec!["a~~", "~~x"]]);
    }
}
