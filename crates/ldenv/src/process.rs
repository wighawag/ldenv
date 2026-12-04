//! Running commands: exec in the simple case, a parent for sequences (spec 7).

use std::ffi::{OsStr, OsString};
use std::io;
use std::process::{Command, ExitStatus};

pub type EnvList = Vec<(OsString, OsString)>;

/// How a command ended, as ldenv must report it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Code(i32),
    Signal(i32),
}

impl Outcome {
    pub fn success(self) -> bool {
        self == Outcome::Code(0)
    }

    pub fn from_status(status: ExitStatus) -> Outcome {
        #[cfg(unix)]
        {
            use std::os::unix::process::ExitStatusExt;
            if let Some(s) = status.signal() {
                return Outcome::Signal(s);
            }
        }
        Outcome::Code(status.code().unwrap_or(1))
    }
}

/// A command that could not be started: (message, exit code).
pub fn start_error(cmd: &OsStr, e: &io::Error) -> (String, i32) {
    let name = cmd.to_string_lossy();
    match e.kind() {
        io::ErrorKind::NotFound => (format!("{name}: command not found"), 127),
        _ => (format!("{name}: {e}"), 126),
    }
}

/// Ends ldenv with the given outcome (dying of the same signal).
pub fn exit_with(outcome: Outcome) -> ! {
    match outcome {
        Outcome::Code(c) => std::process::exit(c),
        Outcome::Signal(s) => {
            #[cfg(unix)]
            unsafe {
                libc::signal(s, libc::SIG_DFL);
                let mut set: libc::sigset_t = std::mem::zeroed();
                libc::sigemptyset(&mut set);
                libc::sigaddset(&mut set, s);
                libc::sigprocmask(libc::SIG_UNBLOCK, &set, std::ptr::null_mut());
                libc::raise(s);
            }
            std::process::exit(128 + s)
        }
    }
}

/// The command to run, resolved for the platform (on Windows: `.cmd` shims through cmd.exe).
pub fn command(program: &OsStr, args: &[OsString], env: &EnvList) -> Command {
    #[cfg(windows)]
    {
        windows::command(program, args, env)
    }
    #[cfg(not(windows))]
    {
        let mut c = Command::new(program);
        c.args(args)
            .env_clear()
            .envs(env.iter().map(|(k, v)| (k, v)));
        c
    }
}

/// Replaces ldenv with the command (Unix), or runs it and exits with its status (Windows).
pub fn exec(program: &OsStr, args: &[OsString], env: &EnvList, prog_name: &str) -> ! {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        let e = command(program, args, env).exec();
        let (msg, code) = start_error(program, &e);
        eprintln!("{prog_name}: {msg}");
        std::process::exit(code)
    }
    #[cfg(not(unix))]
    {
        windows::ignore_ctrl_c();
        match command(program, args, env).status() {
            Ok(s) => exit_with(Outcome::from_status(s)),
            Err(e) => {
                let (msg, code) = start_error(program, &e);
                eprintln!("{prog_name}: {msg}");
                std::process::exit(code)
            }
        }
    }
}

#[cfg(unix)]
pub mod unix {
    use super::*;
    use std::os::unix::process::CommandExt;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicI32, Ordering};

    pub const FORWARDED: [i32; 4] = [libc::SIGINT, libc::SIGTERM, libc::SIGHUP, libc::SIGQUIT];

    /// Whether ldenv's process group is the terminal's foreground group.
    pub fn foreground_tty() -> Option<i32> {
        for fd in [0, 1, 2] {
            unsafe {
                if libc::isatty(fd) == 1 {
                    let fg = libc::tcgetpgrp(fd);
                    if fg >= 0 && fg == libc::getpgrp() {
                        return Some(fd);
                    }
                    return None;
                }
            }
        }
        None
    }

    /// Hands the terminal to `pgid` (ignoring SIGTTOU while doing it).
    pub fn give_terminal(fd: i32, pgid: i32) {
        unsafe {
            let old = libc::signal(libc::SIGTTOU, libc::SIG_IGN);
            libc::tcsetpgrp(fd, pgid);
            libc::signal(libc::SIGTTOU, old);
        }
    }

    /// Prepares a child: its own process group when asked (and the terminal's
    /// foreground group when `tty` is given, set before exec so the command never
    /// touches the terminal from a background group), and on Linux death with ldenv.
    /// Signal handlers are reset by exec itself; signals ignored by ldenv's caller
    /// (nohup) stay ignored.
    pub fn configure(cmd: &mut Command, own_group: bool, tty: Option<i32>) {
        unsafe {
            cmd.pre_exec(move || {
                if own_group {
                    libc::setpgid(0, 0);
                    if let Some(fd) = tty {
                        let old = libc::signal(libc::SIGTTOU, libc::SIG_IGN);
                        libc::tcsetpgrp(fd, libc::getpid());
                        libc::signal(libc::SIGTTOU, old);
                    }
                }
                #[cfg(target_os = "linux")]
                {
                    libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL);
                }
                Ok(())
            });
        }
    }

    pub fn ignored_at_start(sig: i32) -> bool {
        unsafe {
            let mut old: libc::sigaction = std::mem::zeroed();
            libc::sigaction(sig, std::ptr::null(), &mut old) == 0
                && old.sa_sigaction == libc::SIG_IGN
        }
    }

    /// Signals received by ldenv, delivered to a callback on a thread.
    pub struct SignalWatch {
        pub received: Arc<AtomicI32>,
        handle: signal_hook::iterator::Handle,
    }

    impl SignalWatch {
        /// Installs handlers for the forwarded signals (except those ignored when ldenv
        /// started); `on_signal` runs on a thread, and the signal is recorded in
        /// `received` when it returns true.
        pub fn start(on_signal: impl Fn(i32) -> bool + Send + 'static) -> io::Result<SignalWatch> {
            let wanted: Vec<i32> = FORWARDED
                .into_iter()
                .filter(|s| !ignored_at_start(*s))
                .collect();
            let mut signals = signal_hook::iterator::Signals::new(wanted)?;
            let handle = signals.handle();
            let received = Arc::new(AtomicI32::new(0));
            let r = received.clone();
            std::thread::spawn(move || {
                for s in signals.forever() {
                    if on_signal(s) {
                        r.store(s, Ordering::SeqCst);
                    }
                }
            });
            Ok(SignalWatch { received, handle })
        }

        pub fn stop(self) {
            self.handle.close();
        }
    }

    /// Runs the commands of a sequence one after the other; returns the outcome of
    /// the last one run (the first that failed, or the last).
    pub fn sequence(
        count: usize,
        mut provide: impl FnMut(usize) -> Result<(OsString, Vec<OsString>), Outcome>,
        env: &EnvList,
        prog_name: &str,
    ) -> Outcome {
        let current = Arc::new(AtomicI32::new(0));
        let fg = foreground_tty().is_some();
        let c2 = current.clone();
        let watch = SignalWatch::start(move |s| {
            // with ldenv in the terminal's foreground group, the terminal already sent
            // SIGINT / SIGQUIT to the command (same group): the command decides, and
            // ldenv neither sends it twice nor stops the sequence for it
            if fg && (s == libc::SIGINT || s == libc::SIGQUIT) {
                return false;
            }
            let pid = c2.load(Ordering::SeqCst);
            if pid > 0 {
                unsafe {
                    libc::kill(pid, s);
                }
            }
            true
        })
        .ok();
        let mut outcome = Outcome::Code(0);
        for n in 0..count {
            let (program, args) = match provide(n) {
                Ok(c) => c,
                Err(o) => {
                    outcome = o;
                    break;
                }
            };
            let mut cmd = command(&program, &args, env);
            configure(&mut cmd, false, None);
            let mut child = match cmd.spawn() {
                Ok(c) => c,
                Err(e) => {
                    let (msg, code) = start_error(&program, &e);
                    eprintln!("{prog_name}: {msg}");
                    outcome = Outcome::Code(code);
                    break;
                }
            };
            current.store(child.id() as i32, Ordering::SeqCst);
            // a signal that came between two commands: pass it on to this one
            if let Some(w) = &watch {
                let s = w.received.load(Ordering::SeqCst);
                if s != 0 {
                    unsafe {
                        libc::kill(child.id() as i32, s);
                    }
                }
            }
            let status = child.wait();
            current.store(0, Ordering::SeqCst);
            outcome = match status {
                Ok(s) => Outcome::from_status(s),
                Err(_) => Outcome::Code(1),
            };
            if !outcome.success() {
                break;
            }
            if let Some(w) = &watch {
                let s = w.received.load(Ordering::SeqCst);
                if s != 0 {
                    // ldenv was asked to stop between two commands
                    outcome = Outcome::Signal(s);
                    break;
                }
            }
        }
        if let Some(w) = watch {
            w.stop();
        }
        outcome
    }
}

#[cfg(windows)]
pub mod windows {
    use super::*;
    use std::os::windows::process::CommandExt;
    use std::path::{Path, PathBuf};

    unsafe extern "system" fn ignore(_ctrl_type: u32) -> i32 {
        1
    }

    /// ldenv ignores Ctrl+C (the console delivers it to the command too). A handler
    /// function, not `SetConsoleCtrlHandler(None, TRUE)`, whose effect children inherit.
    pub fn ignore_ctrl_c() {
        unsafe {
            windows_sys::Win32::System::Console::SetConsoleCtrlHandler(Some(ignore), 1);
        }
    }

    fn env_get<'a>(env: &'a EnvList, name: &str) -> Option<&'a OsString> {
        env.iter()
            .find(|(k, _)| k.to_string_lossy().eq_ignore_ascii_case(name))
            .map(|(_, v)| v)
    }

    /// Finds the program like cmd.exe: PATH and PATHEXT.
    fn resolve(program: &OsStr, env: &EnvList) -> Option<PathBuf> {
        let p = Path::new(program);
        let exts: Vec<String> = env_get(env, "PATHEXT")
            .map(|v| {
                v.to_string_lossy()
                    .split(';')
                    .map(|s| s.to_lowercase())
                    .filter(|s| !s.is_empty())
                    .collect()
            })
            .unwrap_or_else(|| vec![".com".into(), ".exe".into(), ".bat".into(), ".cmd".into()]);
        let candidates = |base: &Path| -> Option<PathBuf> {
            if base.extension().is_some() && base.is_file() {
                return Some(base.to_path_buf());
            }
            for e in &exts {
                let mut s = base.as_os_str().to_os_string();
                s.push(e);
                let c = PathBuf::from(s);
                if c.is_file() {
                    return Some(c);
                }
            }
            None
        };
        if p.components().count() > 1 || p.is_absolute() {
            return candidates(p);
        }
        let path = env_get(env, "PATH")?;
        for dir in std::env::split_paths(path) {
            if let Some(c) = candidates(&dir.join(p)) {
                return Some(c);
            }
        }
        None
    }

    const META: &str = "()][%!^\"`<>&|;, *?";

    fn escape_meta(s: &str) -> String {
        s.chars()
            .map(|c| {
                if META.contains(c) {
                    format!("^{c}")
                } else {
                    c.to_string()
                }
            })
            .collect()
    }

    /// cross-spawn's escaping of an argument for cmd.exe.
    fn escape_arg(arg: &str, double: bool) -> String {
        let mut s = String::new();
        let mut backslashes = 0;
        for c in arg.chars() {
            if c == '\\' {
                backslashes += 1;
                continue;
            }
            if c == '"' {
                s.push_str(&"\\".repeat(backslashes * 2 + 1));
            } else {
                s.push_str(&"\\".repeat(backslashes));
            }
            backslashes = 0;
            s.push(c);
        }
        s.push_str(&"\\".repeat(backslashes * 2));
        let mut quoted = escape_meta(&format!("\"{s}\""));
        if double {
            quoted = escape_meta(&quoted);
        }
        quoted
    }

    pub fn command(program: &OsStr, args: &[OsString], env: &EnvList) -> Command {
        let resolved = resolve(program, env);
        let script = resolved.as_ref().filter(|p| {
            p.extension()
                .map(|e| e.to_string_lossy().to_lowercase())
                .is_some_and(|e| e == "cmd" || e == "bat")
        });
        let mut c = if let Some(target) = script {
            // as cross-spawn: the command name meta-escaped, the arguments quoted, and
            // escaped twice for npm's .cmd shims (node_modules/.bin)
            let t = target.to_string_lossy().to_lowercase().replace('/', "\\");
            let double = t.contains("node_modules\\.bin\\") && t.ends_with(".cmd");
            let name = std::path::Path::new(program)
                .to_string_lossy()
                .replace('/', "\\");
            let mut line = escape_meta(&name);
            for a in args {
                line.push(' ');
                line.push_str(&escape_arg(&a.to_string_lossy(), double));
            }
            let comspec = env_get(env, "COMSPEC")
                .cloned()
                .unwrap_or_else(|| "cmd.exe".into());
            let mut c = Command::new(comspec);
            c.raw_arg("/d /s /c").raw_arg(format!("\"{line}\""));
            c
        } else {
            let mut c = Command::new(
                resolved
                    .map(|p| p.into_os_string())
                    .unwrap_or_else(|| program.to_os_string()),
            );
            c.args(args);
            c
        };
        c.env_clear().envs(env.iter().map(|(k, v)| (k, v)));
        c
    }

    pub fn sequence(
        count: usize,
        mut provide: impl FnMut(usize) -> Result<(OsString, Vec<OsString>), Outcome>,
        env: &EnvList,
        prog_name: &str,
    ) -> Outcome {
        ignore_ctrl_c();
        let mut outcome = Outcome::Code(0);
        for n in 0..count {
            let (program, args) = match provide(n) {
                Ok(c) => c,
                Err(o) => {
                    outcome = o;
                    break;
                }
            };
            match command(&program, &args, env).status() {
                Ok(s) => outcome = Outcome::from_status(s),
                Err(e) => {
                    let (msg, code) = start_error(&program, &e);
                    eprintln!("{prog_name}: {msg}");
                    outcome = Outcome::Code(code);
                }
            }
            if !outcome.success() {
                break;
            }
        }
        outcome
    }

    /// Kills a process and its descendants.
    pub fn kill_tree(pid: u32) {
        let _ = Command::new("taskkill")
            .args(["/T", "/F", "/PID", &pid.to_string()])
            .status();
    }
}
