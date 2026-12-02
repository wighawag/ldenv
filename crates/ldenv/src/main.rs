//! `ldenv`: load `.env` files by mode, then run the command (spec/ldenv.md). Called
//! by another name (a symlink named `ldrun`), it takes that role.

fn main() {
    ldenv::cli::main(None);
}
