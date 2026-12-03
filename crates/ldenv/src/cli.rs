//! The `ldenv` and `ldrun` commands (spec section 1).

use crate::args::{self, Action, Role};
use crate::process::{self, EnvList, Outcome};
use crate::run::{self, Fail};
use std::ffi::OsString;

fn usage(role: Role) -> String {
    let name = role.name();
    let what = match role {
        Role::Ldenv => "Load .env files by mode, then run the command(s) with them.",
        Role::Ldrun => "Resolve the mode and run the command(s), without loading any file.",
    };
    format!(
        "{what}

Usage: {name} [options] [NAME=value ...] [--] <command> [args...] [~~ <command> [args...]]...

Options:
  -m, --mode <mode>          the mode, unless the caller gives one
  -d, --default-mode <mode>  the mode, unless the caller or the environment gives one
  -n, --mode-var <name>      the variable that carries the mode (default MODE)
      --git                  the current git branch as default mode
  -w, --watch                restart the command when an env file changes (ldenv only)
  -P, --no-parse             no @@ substitution
      --verbose              diagnostics on stderr
  -h, --help                 this help
  -V, --version              the version
  --                         end of options and assignments

Arguments:
  NAME=value   set a variable for the command(s) (after the files)
  ~~           runs the next command if the previous one succeeded
  @@           (a lone @@, ending a package.json script) the next argument is the mode
  @@NAME       the value of NAME; @@{{NAME:-default}}, @@{{A/B}}, @@{{X_@@MODE}}
  @@{{X:+text}}  text when X is set; @@{{MODE!=localhost:+text}}, @@{{MODE==a/b:+text}}
  @@~X         drop the argument when empty; @@~{{MODE!=localhost:+--flag}}
  @@...X       split the value on whitespace into arguments (none when empty)

Files, in increasing precedence: .env, LDENV_EXTRA_FILES, .env.local, .env.<mode>,
.env.<mode>.local, then the environment. LDENV_OVERRIDE_FOLDER / LDENV_BASE_FOLDER in .env
relate a package to another folder. See https://github.com/wighawag/ldenv#readme
"
    )
}

/// Runs the command line in the given role (`ldenv` or `ldrun`, two binaries).
pub fn main(role: Role) {
    let mut argv = std::env::args_os();
    argv.next();
    let name = role.name();
    let fail = |msg: String| -> ! {
        eprintln!("{name}: {msg}");
        std::process::exit(2)
    };

    let cli = match args::parse(role, argv.collect()) {
        Ok(Action::Help) => {
            print!("{}", usage(role));
            return;
        }
        Ok(Action::Version) => {
            println!("{name} {}", env!("CARGO_PKG_VERSION"));
            return;
        }
        Ok(Action::Run(cli)) => cli,
        Err(e) => fail(e.to_string()),
    };
    // a package.json script whose sh may have split a @@{...} (spec 5.2)
    if let Some(script) = std::env::var_os("npm_lifecycle_script")
        && let Some(word) = crate::script::unquoted_comma(&script.to_string_lossy())
    {
        fail(format!(
            "the package.json script has a comma inside @@{{...}} in {word:?}: \
             sh splits that argument where sh is bash (macOS, NixOS); \
             quote it, or separate names and values with /"
        ));
    }
    let verbose_on = cli.verbose;
    let mut verbose = move |msg: String| {
        if verbose_on {
            eprintln!("{name}: {msg}");
        }
    };

    let base_env: EnvList = std::env::vars_os().collect();
    let cwd = run::current_dir();

    if cli.watch {
        crate::watch::run(role, &cli, &base_env, &cwd);
    }

    let prepared = match run::prepare(role, &cli, &base_env, &cwd, &mut verbose) {
        Ok(p) => p,
        Err(Fail(m, _)) => fail(m),
    };

    if cli.commands.len() == 1 {
        let (program, args) = match run::command_line(&cli.commands[0], &prepared, cli.no_parse) {
            Ok(c) => c,
            Err(Fail(m, _)) => fail(m),
        };
        verbose(format!("running {}", show(&program, &args)));
        process::exec(&program, &args, &prepared.env, name);
    }

    // a sequence: each command is substituted just before it runs
    let total = cli.commands.len();
    let provide = |n: usize| -> Result<(OsString, Vec<OsString>), Outcome> {
        match run::command_line(&cli.commands[n], &prepared, cli.no_parse) {
            Ok((program, args)) => {
                if verbose_on {
                    eprintln!(
                        "{name}: running ({}/{}) {}",
                        n + 1,
                        total,
                        show(&program, &args)
                    );
                }
                Ok((program, args))
            }
            Err(Fail(m, _)) => {
                eprintln!("{name}: {m}");
                Err(Outcome::Code(2))
            }
        }
    };
    #[cfg(unix)]
    let outcome = process::unix::sequence(total, provide, &prepared.env, name);
    #[cfg(windows)]
    let outcome = process::windows::sequence(total, provide, &prepared.env, name);
    process::exit_with(outcome);
}

fn show(program: &OsString, args: &[OsString]) -> String {
    let mut s = program.to_string_lossy().into_owned();
    for a in args {
        s.push(' ');
        s.push_str(&a.to_string_lossy());
    }
    s
}
