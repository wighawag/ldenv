//! Mode resolution (spec section 2).

use crate::context::Context;
use crate::load::EnvMap;
use std::fmt;

#[derive(Debug, Clone, Default)]
pub struct ModeInputs {
    /// the mode given after the `@@` slot
    pub slot: Option<String>,
    /// `-m`
    pub mode: Option<String>,
    /// `-d`
    pub default_mode: Option<String>,
    /// `--git`
    pub git: bool,
    /// the mode variables (`MODE`, or the `-n` name)
    pub mode_vars: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Source {
    Slot,
    Flag,
    Chain,
    Env(String),
    Git,
    Default,
    None,
}

impl fmt::Display for Source {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Source::Slot => write!(f, "the argument after @@"),
            Source::Flag => write!(f, "-m"),
            Source::Chain => write!(f, "the outer ldenv"),
            Source::Env(v) => write!(f, "${v}"),
            Source::Git => write!(f, "the git branch"),
            Source::Default => write!(f, "-d"),
            Source::None => write!(f, "nothing"),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Conflict {
    pub mode: String,
    pub outer: String,
    pub folder: String,
}

impl fmt::Display for Conflict {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "mode {} conflicts with the mode {} of the outer ldenv (which read files from {}); run it outside, or unset LDENV_CONTEXT",
            self.mode, self.outer, self.folder
        )
    }
}

impl std::error::Error for Conflict {}

/// The git branch for `--git`: VERCEL_GIT_COMMIT_REF, BRANCH, else `git rev-parse`.
pub fn git_branch(env: &EnvMap, verbose: &mut dyn FnMut(String)) -> Option<String> {
    for var in ["VERCEL_GIT_COMMIT_REF", "BRANCH"] {
        if let Some(v) = env.get(var).filter(|v| !v.is_empty()) {
            return Some(v.clone());
        }
    }
    match std::process::Command::new("git")
        .args(["rev-parse", "--abbrev-ref", "HEAD"])
        .stderr(std::process::Stdio::null())
        .output()
    {
        Ok(o) if o.status.success() => {
            let s = String::from_utf8_lossy(&o.stdout).trim().to_string();
            if s.is_empty() {
                return None;
            }
            Some(s.rsplit('/').next().unwrap_or(&s).to_string())
        }
        Ok(o) => {
            verbose(format!("--git: git rev-parse failed ({})", o.status));
            None
        }
        Err(e) => {
            verbose(format!("--git: cannot run git: {e}"));
            None
        }
    }
}

/// Resolves the mode: (mode, where it came from).
pub fn resolve(
    inputs: &ModeInputs,
    env: &EnvMap,
    context: Option<&Context>,
    verbose: &mut dyn FnMut(String),
) -> Result<(Option<String>, Source), Conflict> {
    let explicit = inputs
        .slot
        .clone()
        .map(|m| (m, Source::Slot))
        .or_else(|| inputs.mode.clone().map(|m| (m, Source::Flag)));
    if let Some((m, source)) = explicit {
        if let Some(ctx) = context
            && let Some(outer) = ctx.locked_mode()
            && outer != m
        {
            return Err(Conflict {
                mode: m,
                outer: outer.to_string(),
                folder: ctx
                    .folders
                    .first()
                    .map(|p| p.display().to_string())
                    .unwrap_or_default(),
            });
        }
        return Ok((Some(m), source));
    }
    if let Some(ctx) = context
        && let Some(m) = &ctx.mode
    {
        return Ok((Some(m.clone()), Source::Chain));
    }
    for var in &inputs.mode_vars {
        if let Some(v) = env.get(var).filter(|v| !v.is_empty()) {
            return Ok((Some(v.clone()), Source::Env(var.clone())));
        }
    }
    if inputs.git
        && let Some(b) = git_branch(env, verbose)
    {
        return Ok((Some(b), Source::Git));
    }
    if let Some(d) = &inputs.default_mode {
        return Ok((Some(d.clone()), Source::Default));
    }
    Ok((None, Source::None))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(
        inputs: ModeInputs,
        env: &[(&str, &str)],
        ctx: Option<Context>,
    ) -> Result<(Option<String>, Source), Conflict> {
        let env: EnvMap = env
            .iter()
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .collect();
        resolve(&inputs, &env, ctx.as_ref(), &mut |_| {})
    }

    fn inputs() -> ModeInputs {
        ModeInputs {
            mode_vars: vec!["MODE".into()],
            ..Default::default()
        }
    }

    #[test]
    fn order() {
        let mut i = inputs();
        i.default_mode = Some("d".into());
        assert_eq!(r(i.clone(), &[], None).unwrap().0.as_deref(), Some("d"));
        assert_eq!(
            r(i.clone(), &[("MODE", "e")], None).unwrap().0.as_deref(),
            Some("e")
        );
        assert_eq!(
            r(i.clone(), &[("MODE", "")], None).unwrap().0.as_deref(),
            Some("d")
        );
        i.mode = Some("m".into());
        assert_eq!(
            r(i.clone(), &[("MODE", "e")], None).unwrap().0.as_deref(),
            Some("m")
        );
        i.slot = Some("s".into());
        assert_eq!(r(i, &[], None).unwrap().0.as_deref(), Some("s"));
    }

    #[test]
    fn chain() {
        let locked = Context {
            mode: Some("sepolia".into()),
            folders: vec!["/r".into()],
            extra: vec![],
        };
        let mut i = inputs();
        i.default_mode = Some("localhost".into());
        assert_eq!(
            r(i.clone(), &[("MODE", "x")], Some(locked.clone()))
                .unwrap()
                .0
                .as_deref(),
            Some("sepolia")
        );
        i.mode = Some("localhost".into());
        assert!(r(i.clone(), &[], Some(locked.clone())).is_err());
        i.mode = Some("sepolia".into());
        assert!(r(i.clone(), &[], Some(locked)).is_ok());
        let free = Context {
            mode: Some("sepolia".into()),
            folders: vec![],
            extra: vec![],
        };
        i.mode = Some("localhost".into());
        assert_eq!(
            r(i, &[], Some(free)).unwrap().0.as_deref(),
            Some("localhost")
        );
    }
}
