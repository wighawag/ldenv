//! `LDENV_CONTEXT`: what a run tells the runs it starts (spec 2.3).

use serde::{Deserialize, Serialize};
use std::path::Path;

pub const VAR: &str = "LDENV_CONTEXT";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Context {
    /// the mode of the run, if any
    pub mode: Option<String>,
    /// absolute folders the chain read at least one file from
    #[serde(default)]
    pub folders: Vec<String>,
}

/// The form a folder takes in the context (lossy for a non-UTF-8 path).
pub fn folder_key(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

impl Context {
    pub fn parse(s: &str) -> Option<Context> {
        serde_json::from_str(s).ok()
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_else(|_| "{}".to_string())
    }

    pub fn contains(&self, folder: &Path) -> bool {
        self.folders.iter().any(|f| Path::new(f) == folder)
    }

    /// Inside a locked chain: the outer read files and had a mode.
    pub fn locked_mode(&self) -> Option<&str> {
        if self.folders.is_empty() {
            None
        } else {
            self.mode.as_deref()
        }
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
        };
        assert_eq!(Context::parse(&c.to_json()), Some(c.clone()));
        assert_eq!(c.locked_mode(), Some("sepolia"));
        assert!(c.contains(Path::new("/a/b")));
        assert_eq!(
            Context::parse("{\"mode\":null}").unwrap().locked_mode(),
            None
        );
        assert_eq!(Context::parse("nope"), None);
        assert_eq!(Context::parse("{\"mode\":\"m\",\"folders\":\"x\"}"), None);
    }
}
