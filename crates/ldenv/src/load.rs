//! Which files are read, in which order, and the values they give (spec sections 3
//! and 4).

use crate::context::Context;
use crate::dotenv;
use crate::expand::{self, Entry};
use crate::js;
use std::collections::HashMap;
use std::fmt;
use std::path::{Component, Path, PathBuf};

pub const OVERRIDE_VAR: &str = "LDENV_OVERRIDE_FOLDER";
pub const BASE_VAR: &str = "LDENV_BASE_FOLDER";
pub const EXTRA_VAR: &str = "LDENV_EXTRA_FILES";
pub const ROOT_VAR: &str = "ENV_ROOT_FOLDER";
/// the 0.7 name of LDENV_EXTRA_FILES
pub const OLD_EXTRA_VAR: &str = "ENV_EXTRA_FILES";

/// Keys that are ldenv's own: never values.
fn is_control_key(key: &str) -> bool {
    matches!(
        key,
        OVERRIDE_VAR | BASE_VAR | EXTRA_VAR | ROOT_VAR | OLD_EXTRA_VAR | crate::context::VAR
    )
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LoadError {
    Read(PathBuf, String),
    RootFolder(PathBuf),
    OldExtraFiles(PathBuf),
    MissingFolder {
        var: &'static str,
        declared_in: PathBuf,
        folder: PathBuf,
    },
    Cycle(Vec<PathBuf>),
    BothDeclarations(PathBuf),
    BaseWithOverride(PathBuf),
    BaseAlreadyLoaded {
        base: PathBuf,
    },
    ModelessOuter {
        file: PathBuf,
    },
    Expand(expand::ExpandError),
}

impl fmt::Display for LoadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            LoadError::Read(p, e) => write!(f, "cannot read {}: {}", p.display(), e),
            LoadError::OldExtraFiles(p) => write!(
                f,
                "{}: ENV_EXTRA_FILES is renamed LDENV_EXTRA_FILES",
                p.display()
            ),
            LoadError::RootFolder(p) => write!(
                f,
                "{}: ENV_ROOT_FOLDER is replaced by LDENV_OVERRIDE_FOLDER (that folder decides) or LDENV_BASE_FOLDER (that folder fills in)",
                p.display()
            ),
            LoadError::MissingFolder {
                var,
                declared_in,
                folder,
            } => write!(
                f,
                "{} declared in {} is not a folder: {}",
                var,
                declared_in.display(),
                folder.display()
            ),
            LoadError::Cycle(folders) => write!(
                f,
                "cycle in folder declarations: {}",
                folders
                    .iter()
                    .map(|p| p.display().to_string())
                    .collect::<Vec<_>>()
                    .join(" -> ")
            ),
            LoadError::BothDeclarations(p) => write!(
                f,
                "{} is declared both as LDENV_OVERRIDE_FOLDER and LDENV_BASE_FOLDER",
                p.display()
            ),
            LoadError::BaseWithOverride(p) => write!(
                f,
                "{} is a base folder but declares an LDENV_OVERRIDE_FOLDER",
                p.display()
            ),
            LoadError::BaseAlreadyLoaded { base } => write!(
                f,
                "{} is this folder's LDENV_BASE_FOLDER, but an outer ldenv already loaded it; run the outer command with ldrun",
                base.display()
            ),
            LoadError::ModelessOuter { file } => write!(
                f,
                "the outer ldenv ran without a mode, so {} was not loaded; give the mode to the outer command",
                file.display()
            ),
            LoadError::Expand(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for LoadError {}

impl From<expand::ExpandError> for LoadError {
    fn from(e: expand::ExpandError) -> Self {
        LoadError::Expand(e)
    }
}

/// The environment the run started with.
pub type EnvMap = HashMap<String, String>;

#[derive(Debug, Clone)]
pub struct LoadOptions {
    /// the folder to load (normally the current directory)
    pub folder: PathBuf,
    /// the current directory (relative environment declarations are relative to it)
    pub cwd: PathBuf,
    pub mode: Option<String>,
    /// the variable that carries the mode (the first is written; all are written by the library)
    pub mode_vars: Vec<String>,
    pub env: EnvMap,
    pub context: Option<Context>,
    /// library only: a file below `.env`
    pub default_env_file: Option<PathBuf>,
}

#[derive(Debug, Clone, Default)]
pub struct Loaded {
    /// final values of every key a file defines (environment values where present),
    /// keys in the order of their first appearance
    pub values: Vec<(String, String)>,
    /// the context to pass to the commands
    pub context: Context,
    /// files read (each folder's files in precedence order, the override folder's first)
    pub loaded_files: Vec<PathBuf>,
    /// every extra file declared (existing or not), in precedence order
    pub extra_files: Vec<PathBuf>,
    /// folders at least one file was read from (canonical)
    pub folders_read: Vec<PathBuf>,
    /// paths to watch in watch mode
    pub watch: Vec<PathBuf>,
    /// folders not watched because an outer ldenv loaded them
    pub not_watched: Vec<PathBuf>,
    /// lines of files that match no assignment
    pub ignored_lines: Vec<(PathBuf, usize)>,
}

/// Lexical normalisation (`a/b/../c` gives `a/c`), without touching the disk.
pub fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::ParentDir => {
                if !out.pop() {
                    out.push("..");
                }
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn absolute(base: &Path, p: &str) -> PathBuf {
    normalize(&base.join(p))
}

fn canonical_folder(p: &Path) -> Option<PathBuf> {
    match std::fs::canonicalize(p) {
        Ok(c) if c.is_dir() => Some(simplify(c)),
        _ => None,
    }
}

/// On Windows, `canonicalize` gives `\\?\C:\...`: back to `C:\...` (as Node's realpath).
fn simplify(p: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let s = p.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{rest}"));
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    p
}

/// Reads a file if it is a regular file: Ok(None) when absent (or not a file).
fn read_file(path: &Path) -> Result<Option<String>, LoadError> {
    match std::fs::metadata(path) {
        Ok(m) if m.is_file() => {}
        _ => return Ok(None),
    }
    match std::fs::read(path) {
        Ok(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
        Err(e) => Err(LoadError::Read(path.to_path_buf(), e.to_string())),
    }
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
enum Kind {
    Default,
    Env,
    Extra,
    Local,
    Mode,
    ModeLocal,
}

/// The parsed files of one folder.
#[derive(Default)]
struct FolderFiles {
    folder: PathBuf,
    /// (kind, path, parsed) for each existing file
    files: Vec<(Kind, PathBuf, dotenv::Parsed)>,
    /// declared extra files (absolute), existing or not
    extras: Vec<PathBuf>,
    override_folder: Option<PathBuf>,
    base_folder: Option<PathBuf>,
    candidates: Vec<PathBuf>,
}

fn mode_files(mode: Option<&str>) -> Vec<(Kind, String)> {
    let mut v = vec![
        (Kind::Env, ".env".to_string()),
        (Kind::Local, ".env.local".to_string()),
    ];
    if let Some(m) = mode
        && m != "local"
    {
        v.push((Kind::Mode, format!(".env.{m}")));
        v.push((Kind::ModeLocal, format!(".env.{m}.local")));
    }
    v
}

struct Loader<'a> {
    opts: &'a LoadOptions,
    mode: Option<&'a str>,
    out: Loaded,
}

/// A folder's computed result: final values of its file keys.
struct FolderResult {
    values: Vec<(String, String)>,
}

impl<'a> Loader<'a> {
    fn in_outer(&self, folder: &Path) -> bool {
        self.opts
            .context
            .as_ref()
            .is_some_and(|c| c.contains(folder))
    }

    fn read_folder(
        &mut self,
        folder: &Path,
        starting: bool,
        with_default: bool,
    ) -> Result<FolderFiles, LoadError> {
        let mut ff = FolderFiles {
            folder: folder.to_path_buf(),
            ..Default::default()
        };
        let mut names: Vec<(Kind, PathBuf)> = Vec::new();
        if with_default && let Some(d) = &self.opts.default_env_file {
            names.push((Kind::Default, d.clone()));
        }
        for (k, n) in mode_files(self.mode) {
            names.push((k, folder.join(n)));
        }
        for (kind, path) in names {
            if kind != Kind::Default {
                ff.candidates.push(path.clone());
            }
            if let Some(content) = read_file(&path)? {
                let parsed = dotenv::parse(&content);
                for &l in &parsed.ignored_lines {
                    self.out.ignored_lines.push((path.clone(), l));
                }
                ff.files.push((kind, path, parsed));
            }
        }
        // declarations: .env then .env.local, the later wins
        let mut extra_decl: Option<(String, PathBuf)> = None;
        for (kind, path, parsed) in &ff.files {
            if !matches!(kind, Kind::Env | Kind::Local) {
                continue;
            }
            let dir = path.parent().unwrap_or(folder).to_path_buf();
            if parsed.get(ROOT_VAR).is_some() {
                return Err(LoadError::RootFolder(path.clone()));
            }
            if parsed.get(OLD_EXTRA_VAR).is_some() {
                return Err(LoadError::OldExtraFiles(path.clone()));
            }
            // an empty value is no declaration (.env.local can cancel the one of .env)
            if let Some(v) = parsed.get(OVERRIDE_VAR) {
                ff.override_folder = self.declared_folder(OVERRIDE_VAR, path, &dir, v)?;
            }
            if let Some(v) = parsed.get(BASE_VAR) {
                ff.base_folder = self.declared_folder(BASE_VAR, path, &dir, v)?;
            }
            if let Some(v) = parsed.get(EXTRA_VAR) {
                extra_decl = Some((v.to_string(), dir.clone()));
            }
        }
        // in the environment it is a declaration for a run outside a chain only
        if starting
            && self.opts.context.is_none()
            && let Some(v) = self.opts.env.get(EXTRA_VAR)
        {
            extra_decl = Some((v.clone(), self.opts.cwd.clone()));
        }
        if let Some((value, dir)) = extra_decl {
            ff.extras = value
                .split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| absolute(&dir, s))
                .collect();
            for p in ff.extras.clone() {
                if let Some(content) = read_file(&p)? {
                    let parsed = dotenv::parse(&content);
                    for &l in &parsed.ignored_lines {
                        self.out.ignored_lines.push((p.clone(), l));
                    }
                    ff.files.push((Kind::Extra, p, parsed));
                }
            }
        }
        ff.files.sort_by_key(|(k, _, _)| *k); // stable: extras keep list order
        if if_any_standard(&ff) && !self.out.folders_read.contains(&ff.folder) {
            self.out.folders_read.push(ff.folder.clone());
        }
        if !self.in_outer(&ff.folder) {
            self.out.watch.extend(ff.candidates.iter().cloned());
            self.out.watch.extend(ff.extras.iter().cloned());
        } else if !self.out.not_watched.contains(&ff.folder) {
            self.out.not_watched.push(ff.folder.clone());
        }
        self.check_modeless_outer(&ff.folder)?;
        Ok(ff)
    }

    fn declared_folder(
        &self,
        var: &'static str,
        file: &Path,
        dir: &Path,
        value: &str,
    ) -> Result<Option<PathBuf>, LoadError> {
        let value = js::trim(value);
        if value.is_empty() {
            return Ok(None);
        }
        let p = absolute(dir, value);
        match canonical_folder(&p) {
            Some(c) => Ok(Some(c)),
            None => Err(LoadError::MissingFolder {
                var,
                declared_in: file.to_path_buf(),
                folder: p,
            }),
        }
    }

    /// The result of `folder`: its merged files (with its base chain) below its
    /// override result, below the environment and the mode variable.
    fn result(
        &mut self,
        folder: &Path,
        stack: &mut Vec<PathBuf>,
        starting: bool,
    ) -> Result<FolderResult, LoadError> {
        if stack.iter().any(|f| f == folder) {
            let mut c = stack.clone();
            c.push(folder.to_path_buf());
            return Err(LoadError::Cycle(c));
        }
        stack.push(folder.to_path_buf());

        let own = self.read_folder(folder, starting, starting)?;
        if let (Some(o), Some(b)) = (&own.override_folder, &own.base_folder)
            && o == b
        {
            return Err(LoadError::BothDeclarations(o.clone()));
        }

        // base chain, nearest first
        let mut chain: Vec<FolderFiles> = Vec::new();
        let mut base = own.base_folder.clone();
        let mut owner = folder.to_path_buf();
        while let Some(b) = base {
            if self.in_outer(&b) && !self.in_outer(&owner) {
                return Err(LoadError::BaseAlreadyLoaded { base: b });
            }
            if stack.iter().any(|f| f == &b) || chain.iter().any(|c| c.folder == b) {
                let mut c = stack.clone();
                c.extend(chain.iter().map(|c| c.folder.clone()));
                c.push(b);
                return Err(LoadError::Cycle(c));
            }
            let bf = self.read_folder(&b, false, false)?;
            if bf.override_folder.is_some() {
                return Err(LoadError::BaseWithOverride(b));
            }
            base = bf.base_folder.clone();
            owner = b;
            chain.push(bf);
        }

        // the override result
        let over = match &own.override_folder {
            Some(o) => Some(self.result(o, stack, false)?),
            None => None,
        };

        // merged entries: kind first, farthest base first
        let mut layers: Vec<&FolderFiles> = chain.iter().rev().collect();
        layers.push(&own);
        let mut tagged: Vec<(Kind, usize, usize, &PathBuf, &dotenv::Parsed)> = Vec::new();
        for (li, ff) in layers.iter().enumerate() {
            for (fi, (kind, path, parsed)) in ff.files.iter().enumerate() {
                tagged.push((*kind, li, fi, path, parsed));
            }
        }
        tagged.sort_by_key(|(k, li, fi, _, _)| (*k, *li, *fi));
        let mut entries = Vec::new();
        for (_, _, _, path, parsed) in &tagged {
            self.out.loaded_files.push((*path).clone());
            for (k, v) in &parsed.assignments {
                if is_control_key(k) {
                    continue;
                }
                entries.push(Entry {
                    key: k.clone(),
                    raw: v.clone(),
                });
            }
        }
        for ff in layers.iter() {
            self.out.extra_files.extend(ff.extras.iter().cloned());
        }

        let over_map: HashMap<String, String> = over
            .as_ref()
            .map(|o| o.values.iter().cloned().collect())
            .unwrap_or_default();
        let mode = self.mode.map(str::to_string);
        let mode_vars = self.opts.mode_vars.clone();
        let env = &self.opts.env;
        let above = |k: &str| -> Option<String> {
            if let Some(m) = &mode
                && mode_vars.iter().any(|v| v == k)
            {
                return Some(m.clone());
            }
            env.get(k).cloned().or_else(|| over_map.get(k).cloned())
        };
        let mut values = expand::expand(&entries, &above)?;
        if let Some(o) = over {
            for (k, v) in o.values {
                if !values.iter().any(|(vk, _)| vk == &k) {
                    values.push((k, v));
                }
            }
        }
        stack.pop();
        Ok(FolderResult { values })
    }

    /// An outer run without a mode read this folder: it did not load the folder's
    /// `.env.<mode>` files this run needs, and its values would hide them.
    fn check_modeless_outer(&self, folder: &Path) -> Result<(), LoadError> {
        let Some(ctx) = &self.opts.context else {
            return Ok(());
        };
        let Some(m) = self.mode else { return Ok(()) };
        if ctx.mode.is_some() || m == "local" || !self.in_outer(folder) {
            return Ok(());
        }
        for name in [format!(".env.{m}"), format!(".env.{m}.local")] {
            let p = folder.join(name);
            if p.is_file() {
                return Err(LoadError::ModelessOuter { file: p });
            }
        }
        Ok(())
    }
}

fn if_any_standard(ff: &FolderFiles) -> bool {
    ff.files
        .iter()
        .any(|(k, _, _)| matches!(k, Kind::Env | Kind::Local | Kind::Mode | Kind::ModeLocal))
}

/// Loads the files of `opts.folder` with the resolved mode `mode`.
pub fn load(opts: &LoadOptions, mode: Option<&str>) -> Result<Loaded, LoadError> {
    load_watching(opts, mode).0
}

/// [`load`], plus the paths to watch, collected even when loading fails (so that
/// watch mode reloads when the faulty file is fixed).
pub fn load_watching(
    opts: &LoadOptions,
    mode: Option<&str>,
) -> (Result<Loaded, LoadError>, Vec<PathBuf>) {
    let folder = canonical_folder(&opts.folder).unwrap_or_else(|| normalize(&opts.folder));
    let mut loader = Loader {
        opts,
        mode,
        out: Loaded::default(),
    };
    let mut stack = Vec::new();
    let r = loader.result(&folder, &mut stack, true);
    let mut out = loader.out;
    let watch = out.watch.clone();
    let r = r.map(|r| {
        out.values = r.values;
        let mut context = Context {
            mode: mode.map(str::to_string),
            folders: opts
                .context
                .as_ref()
                .map(|c| c.folders.clone())
                .unwrap_or_default(),
        };
        for f in &out.folders_read {
            let k = crate::context::folder_key(f);
            if !context.folders.contains(&k) {
                context.folders.push(k);
            }
        }
        out.context = context;
        out
    });
    (r, watch)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    struct T {
        dir: tempfile::TempDir,
    }

    impl T {
        fn new() -> T {
            T {
                dir: tempfile::tempdir().unwrap(),
            }
        }
        fn p(&self, rel: &str) -> PathBuf {
            canonical_folder(self.dir.path()).unwrap().join(rel)
        }
        fn w(&self, rel: &str, content: &str) {
            let p = self.p(rel);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, content).unwrap();
        }
        fn load(
            &self,
            rel: &str,
            mode: Option<&str>,
            env: &[(&str, &str)],
        ) -> Result<HashMap<String, String>, LoadError> {
            self.load_ctx(rel, mode, env, None)
        }
        fn load_ctx(
            &self,
            rel: &str,
            mode: Option<&str>,
            env: &[(&str, &str)],
            context: Option<Context>,
        ) -> Result<HashMap<String, String>, LoadError> {
            let folder = self.p(rel);
            fs::create_dir_all(&folder).unwrap();
            let opts = LoadOptions {
                folder: folder.clone(),
                cwd: folder,
                mode: mode.map(str::to_string),
                mode_vars: vec!["MODE".into()],
                env: env
                    .iter()
                    .map(|(a, b)| (a.to_string(), b.to_string()))
                    .collect(),
                context,
                default_env_file: None,
            };
            load(&opts, mode).map(|l| l.values.into_iter().collect())
        }
    }

    #[test]
    fn own_files_order() {
        let t = T::new();
        t.w(".env", "A=env\nB=env\nC=env\nD=env");
        t.w(".env.local", "B=local\nC=local\nD=local");
        t.w(".env.m", "C=m\nD=m");
        t.w(".env.m.local", "D=ml");
        let v = t.load("", Some("m"), &[]).unwrap();
        assert_eq!(
            (&v["A"][..], &v["B"][..], &v["C"][..], &v["D"][..]),
            ("env", "local", "m", "ml")
        );
        let v = t.load("", None, &[("A", "")]).unwrap();
        assert_eq!(v["A"], "");
        assert_eq!(v["D"], "local");
    }

    #[test]
    fn override_folder_decides() {
        let t = T::new();
        t.w(".env", "K=root\nR=${K}");
        t.w("pkg/.env", "LDENV_OVERRIDE_FOLDER=..\nK=pkg\nP=${K}");
        t.w("pkg/.env.m", "K=pkg-m\nONLY=pkg-m");
        let v = t.load("pkg", Some("m"), &[]).unwrap();
        assert_eq!(v["K"], "root"); // the root's .env beats the package's .env.m
        assert_eq!(v["ONLY"], "pkg-m");
        assert_eq!(v["P"], "root"); // a package reference sees the final value
        assert_eq!(v["R"], "root"); // a root reference never sees the package
        assert!(!v.contains_key(OVERRIDE_VAR));
    }

    #[test]
    fn base_folder_kind_first() {
        let t = T::new();
        t.w(".env", "K=root\nG=root");
        t.w(".env.m", "K=root-m");
        t.w("pkg/.env", "LDENV_BASE_FOLDER=..\nK=pkg\nG=pkg");
        let v = t.load("pkg", Some("m"), &[]).unwrap();
        assert_eq!(v["K"], "root-m"); // a mode file beats a generic one
        assert_eq!(v["G"], "pkg"); // same kind: the package wins
    }

    #[test]
    fn extra_files() {
        let t = T::new();
        t.w("dev/ports.env", "PORT=1\nQ=x");
        t.w(
            "pkg/.env",
            "LDENV_EXTRA_FILES=../dev/ports.env,../missing.env\nURL=h:${PORT}\nPORT=0",
        );
        t.w("pkg/.env.local", "PORT=2");
        let v = t.load("pkg", None, &[]).unwrap();
        assert_eq!(v["PORT"], "2");
        assert_eq!(v["URL"], "h:2");
        assert_eq!(v["Q"], "x");
    }

    #[test]
    fn errors() {
        let t = T::new();
        t.w("a/.env", "ENV_ROOT_FOLDER=..");
        assert!(matches!(
            t.load("a", None, &[]),
            Err(LoadError::RootFolder(_))
        ));
        t.w("b/.env", "LDENV_OVERRIDE_FOLDER=../nope");
        assert!(matches!(
            t.load("b", None, &[]),
            Err(LoadError::MissingFolder { .. })
        ));
        t.w("c/.env", "LDENV_OVERRIDE_FOLDER=../d");
        t.w("d/.env", "LDENV_OVERRIDE_FOLDER=../c");
        assert!(matches!(t.load("c", None, &[]), Err(LoadError::Cycle(_))));
        t.w("e/.env", "LDENV_OVERRIDE_FOLDER=..\nLDENV_BASE_FOLDER=..");
        assert!(matches!(
            t.load("e", None, &[]),
            Err(LoadError::BothDeclarations(_))
        ));
    }

    #[test]
    fn base_already_loaded_by_an_outer_run() {
        let t = T::new();
        t.w(".env", "K=root");
        t.w("pkg/.env", "LDENV_BASE_FOLDER=..");
        let outer_root = Context {
            mode: None,
            folders: vec![t.p("").to_string_lossy().into_owned()],
        };
        assert!(matches!(
            t.load_ctx("pkg", None, &[], Some(outer_root)),
            Err(LoadError::BaseAlreadyLoaded { .. })
        ));
        let outer_same = Context {
            mode: None,
            folders: vec![
                t.p("").to_string_lossy().into_owned(),
                t.p("pkg").to_string_lossy().into_owned(),
            ],
        };
        assert!(t.load_ctx("pkg", None, &[], Some(outer_same)).is_ok());
    }

    #[test]
    fn modeless_outer() {
        let t = T::new();
        t.w(".env", "K=root");
        t.w(".env.localhost", "K=root-l");
        t.w("pkg/.env", "LDENV_OVERRIDE_FOLDER=..");
        let ctx = Context {
            mode: None,
            folders: vec![t.p("").to_string_lossy().into_owned()],
        };
        assert!(matches!(
            t.load_ctx("pkg", Some("localhost"), &[], Some(ctx.clone())),
            Err(LoadError::ModelessOuter { .. })
        ));
        assert!(t.load_ctx("pkg", Some("other"), &[], Some(ctx)).is_ok());
    }
}
