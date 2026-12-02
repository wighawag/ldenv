//! `ldenv`: load `.env` files by mode, then run the command (spec/ldenv.md).

fn main() {
    ldenv::cli::main(ldenv::args::Role::Ldenv);
}
