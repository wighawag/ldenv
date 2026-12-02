//! `ldrun`: the `ldenv` command line without loading any file (spec/ldenv.md).

fn main() {
    ldenv::cli::main(Some(ldenv::args::Role::Ldrun));
}
