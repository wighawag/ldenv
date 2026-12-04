//! Watch mode, `ldenv -w` (spec section 6).
//!
//! Files are polled (every 250 ms, by content): a handful of small files, so polling is
//! cheap, and it follows files and folders that do not exist yet, or are replaced,
//! without any platform-specific watcher.

use crate::args::{Cli, Role};
use crate::process::{self, EnvList, Outcome};
use crate::run::{self, Fail, Prepared};
use std::collections::hash_map::DefaultHasher;
use std::ffi::OsString;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::Child;
use std::time::{Duration, Instant};

const POLL: Duration = Duration::from_millis(250);
const DEBOUNCE: Duration = Duration::from_millis(200);
const GRACE: Duration = Duration::from_secs(5);

fn signature(path: &Path) -> Option<u64> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    let mut h = DefaultHasher::new();
    bytes.hash(&mut h);
    Some(h.finish())
}

struct Watched {
    paths: Vec<PathBuf>,
    sigs: Vec<Option<u64>>,
}

impl Watched {
    fn new(paths: Vec<PathBuf>) -> Watched {
        let sigs = paths.iter().map(|p| signature(p)).collect();
        Watched { paths, sigs }
    }

    /// The first path whose content changed since the last call.
    fn changed(&mut self) -> Option<PathBuf> {
        let mut first = None;
        for (i, p) in self.paths.iter().enumerate() {
            let s = signature(p);
            if s != self.sigs[i] {
                self.sigs[i] = s;
                if first.is_none() {
                    first = Some(p.clone());
                }
            }
        }
        first
    }
}

#[cfg(unix)]
mod plat {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicI32, Ordering};

    pub struct Plat {
        pub tty: Option<i32>,
        /// SIGHUP was ignored when ldenv started (nohup): a lost terminal ends nothing
        hup_ignored: bool,
        pub pending: Arc<AtomicI32>,
        _signals: Option<process::unix::SignalWatch>,
    }

    impl Plat {
        pub fn new() -> Plat {
            let hup_ignored = process::unix::ignored_at_start(libc::SIGHUP);
            let pending = Arc::new(AtomicI32::new(0));
            let p = pending.clone();
            let signals = process::unix::SignalWatch::start(move |s| {
                p.store(s, Ordering::SeqCst);
                true
            })
            .ok();
            Plat {
                tty: process::unix::foreground_tty(),
                hup_ignored,
                pending,
                _signals: signals,
            }
        }

        pub fn signal(&self) -> Option<i32> {
            let s = self.pending.load(Ordering::SeqCst);
            (s != 0).then_some(s)
        }

        /// SIGHUP when the terminal ldenv handed to the command hung up (or is no
        /// longer ldenv's controlling terminal). ldenv took itself out of the foreground
        /// group, so the SIGHUP it would have got went to the command alone, and a
        /// command that handles it and exits with a code (vite) would leave ldenv waiting
        /// for a file change on a dead terminal, with every parent waiting for ldenv.
        pub fn hangup(&self) -> Option<i32> {
            match self.tty {
                Some(fd) if !self.hup_ignored && unsafe { libc::tcgetpgrp(fd) } < 0 => {
                    Some(libc::SIGHUP)
                }
                _ => None,
            }
        }

        pub fn spawn(
            &self,
            program: &OsString,
            args: &[OsString],
            env: &EnvList,
        ) -> std::io::Result<Child> {
            let mut cmd = process::command(program, args, env);
            // its own group, made the terminal's foreground group before it runs
            process::unix::configure(&mut cmd, true, self.tty);
            cmd.spawn()
        }

        pub fn take_terminal_back(&self) {
            if let Some(fd) = self.tty {
                process::unix::give_terminal(fd, unsafe { libc::getpgrp() });
            }
        }

        pub fn terminate(&self, child: &mut Child) {
            let pid = child.id() as i32;
            unsafe {
                libc::kill(-pid, libc::SIGTERM);
            }
            // the whole group gets the grace period, not just its leader (a pnpm that
            // exits at once while its vite shuts down)
            let start = Instant::now();
            loop {
                let _ = child.try_wait();
                let group_alive = unsafe { libc::kill(-pid, 0) } == 0;
                if !group_alive || start.elapsed() >= GRACE {
                    break;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            unsafe {
                libc::kill(-pid, libc::SIGKILL);
            }
            let _ = child.wait();
            self.take_terminal_back();
        }

        /// The command died of Ctrl+C (or Ctrl+\): ldenv ends too.
        ///
        /// A hangup too: it reaches only the terminal's foreground group (the command's,
        /// which ldenv made it) and the session leader, so under a parent without job
        /// control (a zellij pane running pnpm) ldenv itself gets no signal, and waiting
        /// for a file change would leave it, and every parent waiting for it, behind.
        pub fn interrupted(outcome: Outcome) -> bool {
            matches!(outcome, Outcome::Signal(s)
                if s == libc::SIGINT || s == libc::SIGQUIT || s == libc::SIGHUP)
        }

        /// The command died of a hangup: the terminal is gone, so ldenv ends even when a
        /// reload is pending (a restarted command would run on a dead terminal).
        pub fn hung_up(outcome: Outcome) -> bool {
            matches!(outcome, Outcome::Signal(s) if s == libc::SIGHUP)
        }
    }
}

#[cfg(windows)]
mod plat {
    use super::*;

    pub struct Plat;

    impl Plat {
        pub fn new() -> Plat {
            process::windows::ignore_ctrl_c();
            Plat
        }

        pub fn signal(&self) -> Option<i32> {
            None
        }

        pub fn hangup(&self) -> Option<i32> {
            None
        }

        pub fn spawn(
            &self,
            program: &OsString,
            args: &[OsString],
            env: &EnvList,
        ) -> std::io::Result<Child> {
            process::command(program, args, env).spawn()
        }

        pub fn take_terminal_back(&self) {}

        pub fn terminate(&self, child: &mut Child) {
            process::windows::kill_tree(child.id());
            let _ = child.wait();
        }

        pub fn interrupted(outcome: Outcome) -> bool {
            // STATUS_CONTROL_C_EXIT
            matches!(outcome, Outcome::Code(c) if c as u32 == 0xC000013A)
        }

        pub fn hung_up(_outcome: Outcome) -> bool {
            false
        }
    }
}

use plat::Plat;

pub fn run(role: Role, cli: &Cli, base_env: &EnvList, cwd: &Path) -> ! {
    let name = role.name();
    let verbose_on = cli.verbose;
    let mut verbose = move |msg: String| {
        if verbose_on {
            eprintln!("{name}: {msg}");
        }
    };
    let plat = Plat::new();
    let mut watched = Watched::new(vec![cwd.join(".env"), cwd.join(".env.local")]);
    let mut noticed: Vec<PathBuf> = Vec::new();

    'reload: loop {
        // load
        let prepared: Option<Prepared> = match run::prepare(role, cli, base_env, cwd, &mut verbose)
        {
            Ok(p) => {
                for folder in &p.loaded.not_watched {
                    if !noticed.contains(folder) {
                        noticed.push(folder.clone());
                        eprintln!(
                            "{name}: {} was loaded by an outer ldenv: a change to its files needs a restart of the outer command (run it with ldrun to have them watched here)",
                            folder.display()
                        );
                    }
                }
                let mut paths = p.loaded.watch.clone();
                paths.dedup();
                for path in &paths {
                    verbose(format!("watching {}", path.display()));
                }
                watched = Watched::new(paths);
                Some(p)
            }
            Err(Fail(m, paths)) => {
                eprintln!("{name}: {m}");
                eprintln!("{name}: waiting for a change");
                // the files the failed load reached (so a fix reloads), else the last set
                let paths = if paths.is_empty() {
                    watched.paths.clone()
                } else {
                    paths
                };
                watched = Watched::new(paths);
                None
            }
        };

        let mut next = 0usize;
        let mut running: Option<Child> = None;
        let mut change_at: Option<(Instant, PathBuf)> = None;
        let mut last_poll = Instant::now();
        loop {
            // start the next command of the sequence
            if running.is_none()
                && let Some(p) = &prepared
                && next < cli.commands.len()
            {
                match run::command_line(&cli.commands[next], p, cli.no_parse) {
                    Ok((program, args)) => {
                        verbose(format!(
                            "running ({}/{}) {:?} {:?}",
                            next + 1,
                            cli.commands.len(),
                            program,
                            args
                        ));
                        match plat.spawn(&program, &args, &p.env) {
                            Ok(child) => running = Some(child),
                            Err(e) => {
                                let (msg, _) = process::start_error(&program, &e);
                                eprintln!("{name}: {msg}");
                                next = cli.commands.len();
                            }
                        }
                    }
                    Err(Fail(m, _)) => {
                        eprintln!("{name}: {m}");
                        eprintln!("{name}: waiting for a change");
                        next = cli.commands.len();
                    }
                }
                next += 1;
            }

            // a signal for ldenv (a hangup of its terminal counts as one)
            let polling = last_poll.elapsed() >= POLL;
            let signal = plat
                .signal()
                .or_else(|| if polling { plat.hangup() } else { None });
            if let Some(s) = signal {
                if let Some(mut child) = running.take() {
                    plat.terminate(&mut child);
                }
                process::exit_with(Outcome::Signal(s));
            }

            // the command ended
            if let Some(child) = &mut running
                && let Ok(Some(status)) = child.try_wait()
            {
                running = None;
                plat.take_terminal_back();
                let outcome = Outcome::from_status(status);
                if Plat::interrupted(outcome) && (change_at.is_none() || Plat::hung_up(outcome)) {
                    process::exit_with(outcome);
                }
                if !outcome.success() {
                    next = cli.commands.len(); // the sequence stops
                }
            }

            // files
            if last_poll.elapsed() >= POLL {
                last_poll = Instant::now();
                if let Some(path) = watched.changed() {
                    change_at = Some((Instant::now(), path));
                }
            }
            if let Some((at, path)) = &change_at
                && at.elapsed() >= DEBOUNCE
            {
                // settle: no further change since
                if let Some(p2) = watched.changed() {
                    change_at = Some((Instant::now(), p2));
                } else {
                    eprintln!("{name}: {} changed, restarting", path.display());
                    if let Some(mut child) = running.take() {
                        plat.terminate(&mut child);
                    }
                    continue 'reload;
                }
            }
            std::thread::sleep(Duration::from_millis(25));
        }
    }
}
