//! ldenv: load `.env` files by mode and run a command with them.
//!
//! The parser ([`dotenv`]) and the expansion ([`expand`]) reproduce, exactly, the
//! JavaScript packages the TypeScript ldenv used (dotenv 16.0.3 `parse` and
//! dotenv-expand 12.0.3 `expand`), including the JavaScript object key order
//! ([`jsobject`]). The differential tests (`difftest/`) compare them on random input.

pub mod dotenv;
pub mod expand;
pub mod js;
pub mod jsobject;
