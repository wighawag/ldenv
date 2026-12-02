//! `LDENV_CONTEXT`: what a run tells the runs it starts (spec 2.3).

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

pub const VAR: &str = "LDENV_CONTEXT";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Context {
    /// the mode of the run, if any
    pub mode: Option<String>,
    /// absolute folders the chain read at least one file from
    #[serde(default)]
    pub folders: Vec<PathBuf>,
    /// the absolute paths of the ENV_EXTRA_FILES value the run exported
    #[serde(default)]
    pub extra: Vec<PathBuf>,
}

impl Context {
    pub fn parse(s: &str) -> Option<Context> {
        serde_json::from_str(s).ok()
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(self).expect("context to json")
    }

    /// Inside a locked chain: the outer read files and had a mode.
    pub fn locked_mode(&self) -> Option<&str> {
        if self.folders.is_empty() {
            None
        } else {
            self.mode.as_deref()
        }
    }

    pub fn extra_joined(&self) -> String {
        self.extra
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join(",")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip() {
        let c = Context {
            mode: Some("sepolia".into()),
            folders: vec!["/a/b".into()],
            extra: vec![],
        };
        assert_eq!(Context::parse(&c.to_json()), Some(c.clone()));
        assert_eq!(c.locked_mode(), Some("sepolia"));
        assert_eq!(
            Context::parse("{\"mode\":null}").unwrap().locked_mode(),
            None
        );
        assert_eq!(Context::parse("nope"), None);
    }
}
