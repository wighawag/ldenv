//! `@@` substitution in arguments (spec section 5).

use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SubstError {
    /// `@@NAME` or `@@{A,B}` with no value and no default
    Missing { names: Vec<String> },
    /// `@@` followed by neither `{` nor a name
    Bare { arg: String },
    /// `@@{` without its `}`, or a malformed template
    Template { arg: String, reason: &'static str },
}

impl fmt::Display for SubstError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SubstError::Missing { names } if names.len() == 1 => write!(
                f,
                "@@{0} is not set (or empty); give a default with @@{{{0}:-default}}",
                names[0]
            ),
            SubstError::Missing { names } => write!(
                f,
                "none of {} is set (or non-empty); give a default with @@{{{}:-default}}",
                names.join(", "),
                names.join(",")
            ),
            SubstError::Bare { arg } => write!(
                f,
                "in {arg:?}: @@ must be followed by a name or {{...}} (use -P to pass @@ literally)"
            ),
            SubstError::Template { arg, reason } => write!(f, "in {arg:?}: {reason}"),
        }
    }
}

impl std::error::Error for SubstError {}

/// A parsed piece of an argument.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Piece {
    Text(String),
    Name(String),
    Template(Template),
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Op {
    /// `:-`: unset or empty
    Empty,
    /// `-`: unset
    Unset,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Template {
    /// each name is a list of pieces (literal name characters and nested references)
    names: Vec<Vec<Piece>>,
    default: Option<(Op, Vec<Piece>)>,
}

fn is_name_start(c: u8) -> bool {
    c.is_ascii_alphabetic() || c == b'_'
}

fn is_name_char(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_'
}

struct Parser<'a> {
    s: &'a str,
    b: &'a [u8],
    i: usize,
    arg: &'a str,
}

impl<'a> Parser<'a> {
    fn err(&self, reason: &'static str) -> SubstError {
        SubstError::Template {
            arg: self.arg.to_string(),
            reason,
        }
    }

    /// Parses pieces until `stop` says so (at depth 0) or the end.
    fn pieces(&mut self, stop: &dyn Fn(&Parser) -> bool) -> Result<Vec<Piece>, SubstError> {
        let mut out = Vec::new();
        let mut text = String::new();
        while self.i < self.b.len() {
            if stop(self) {
                break;
            }
            if self.b[self.i..].starts_with(b"@@") {
                if !text.is_empty() {
                    out.push(Piece::Text(std::mem::take(&mut text)));
                }
                out.push(self.reference()?);
                continue;
            }
            let c = self.s[self.i..].chars().next().unwrap();
            text.push(c);
            self.i += c.len_utf8();
        }
        if !text.is_empty() {
            out.push(Piece::Text(text));
        }
        Ok(out)
    }

    /// At `@@`: a bare name or a template.
    fn reference(&mut self) -> Result<Piece, SubstError> {
        self.i += 2;
        match self.b.get(self.i) {
            Some(b'{') => {
                self.i += 1;
                Ok(Piece::Template(self.template()?))
            }
            Some(&c) if is_name_start(c) => {
                let start = self.i;
                while self.i < self.b.len() && is_name_char(self.b[self.i]) {
                    self.i += 1;
                }
                Ok(Piece::Name(self.s[start..self.i].to_string()))
            }
            _ => Err(SubstError::Bare {
                arg: self.arg.to_string(),
            }),
        }
    }

    /// After `@@{`, up to and including the matching `}`.
    fn template(&mut self) -> Result<Template, SubstError> {
        let mut names = Vec::new();
        loop {
            // one name: literal name characters and nested references
            let mut name = Vec::new();
            let mut text = String::new();
            while self.i < self.b.len() {
                let c = self.b[self.i];
                if self.b[self.i..].starts_with(b"@@") {
                    if !text.is_empty() {
                        name.push(Piece::Text(std::mem::take(&mut text)));
                    }
                    name.push(self.reference()?);
                } else if is_name_char(c) {
                    text.push(c as char);
                    self.i += 1;
                } else {
                    break;
                }
            }
            if !text.is_empty() {
                name.push(Piece::Text(text));
            }
            if name.is_empty() {
                return Err(self.err("@@{...} needs a name"));
            }
            names.push(name);
            match self.b.get(self.i) {
                Some(b',') => {
                    self.i += 1;
                    continue;
                }
                Some(b'}') => {
                    self.i += 1;
                    return Ok(Template {
                        names,
                        default: None,
                    });
                }
                Some(b':') if self.b.get(self.i + 1) == Some(&b'-') => {
                    self.i += 2;
                    let d = self.default_pieces()?;
                    return Ok(Template {
                        names,
                        default: Some((Op::Empty, d)),
                    });
                }
                Some(b'-') => {
                    self.i += 1;
                    let d = self.default_pieces()?;
                    return Ok(Template {
                        names,
                        default: Some((Op::Unset, d)),
                    });
                }
                None => return Err(self.err("@@{ without its closing }")),
                _ => {
                    return Err(self.err(
                        "unexpected character in @@{...}: expected a name, ',', ':-', '-' or '}'",
                    ));
                }
            }
        }
    }

    /// A default: pieces up to the matching `}` (nested `@@{` are parsed as references).
    fn default_pieces(&mut self) -> Result<Vec<Piece>, SubstError> {
        let d = self.pieces(&|p: &Parser| p.b[p.i] == b'}')?;
        if self.i >= self.b.len() {
            return Err(self.err("@@{ without its closing }"));
        }
        self.i += 1; // the closing }
        Ok(d)
    }
}

fn parse(arg: &str) -> Result<Vec<Piece>, SubstError> {
    let mut p = Parser {
        s: arg,
        b: arg.as_bytes(),
        i: 0,
        arg,
    };
    p.pieces(&|_| false)
}

fn eval(pieces: &[Piece], lookup: &dyn Fn(&str) -> Option<String>) -> Result<String, SubstError> {
    let mut out = String::new();
    for piece in pieces {
        match piece {
            Piece::Text(t) => out.push_str(t),
            Piece::Name(n) => match lookup(n).filter(|v| !v.is_empty()) {
                Some(v) => out.push_str(&v),
                None => {
                    return Err(SubstError::Missing {
                        names: vec![n.clone()],
                    });
                }
            },
            Piece::Template(t) => out.push_str(&eval_template(t, lookup)?),
        }
    }
    Ok(out)
}

fn eval_template(
    t: &Template,
    lookup: &dyn Fn(&str) -> Option<String>,
) -> Result<String, SubstError> {
    let mut names = Vec::new();
    for parts in &t.names {
        names.push(eval(parts, lookup)?);
    }
    let accept_empty = matches!(t.default, Some((Op::Unset, _)));
    for n in &names {
        if let Some(v) = lookup(n)
            && (accept_empty || !v.is_empty())
        {
            return Ok(v);
        }
    }
    match &t.default {
        Some((_, d)) => eval(d, lookup),
        None => Err(SubstError::Missing { names }),
    }
}

/// Substitutes every `@@` reference of `arg`.
pub fn substitute(
    arg: &str,
    lookup: &dyn Fn(&str) -> Option<String>,
) -> Result<String, SubstError> {
    if !arg.contains("@@") {
        return Ok(arg.to_string());
    }
    eval(&parse(arg)?, lookup)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn s(arg: &str, env: &[(&str, &str)]) -> Result<String, SubstError> {
        let env: HashMap<String, String> = env
            .iter()
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .collect();
        substitute(arg, &|k| env.get(k).cloned())
    }

    #[test]
    fn bare() {
        assert_eq!(s("@@MODE.json", &[("MODE", "x")]).unwrap(), "x.json");
        assert_eq!(
            s("http://@@H:@@P/", &[("H", "h"), ("P", "1")]).unwrap(),
            "http://h:1/"
        );
        assert_eq!(s("a@@A@@B", &[("A", "1"), ("B", "2")]).unwrap(), "a12");
        assert!(matches!(
            s("@@N", &[("N", "")]),
            Err(SubstError::Missing { .. })
        ));
        assert!(matches!(s("@@N", &[]), Err(SubstError::Missing { .. })));
        assert!(matches!(s("a@@", &[]), Err(SubstError::Bare { .. })));
        assert!(matches!(s("@@1", &[]), Err(SubstError::Bare { .. })));
        assert_eq!(s("no refs @ here", &[]).unwrap(), "no refs @ here");
    }

    #[test]
    fn templates() {
        let env = [
            ("M", "celo-sepolia"),
            ("U_celo-sepolia", "u"),
            ("E", ""),
            ("X", "x"),
        ];
        assert_eq!(s("@@{M}_s", &env).unwrap(), "celo-sepolia_s");
        assert_eq!(s("@@{U_@@M}", &env).unwrap(), "u");
        assert_eq!(s("@@{U_@@{M},X}", &env).unwrap(), "u");
        assert_eq!(s("@@{NOPE,X}", &env).unwrap(), "x");
        assert_eq!(s("@@{E,X}", &env).unwrap(), "x");
        assert_eq!(s("@@{NOPE:-d,e}", &env).unwrap(), "d,e");
        assert_eq!(s("@@{E:-d}", &env).unwrap(), "d");
        assert_eq!(s("@@{E-d}", &env).unwrap(), "");
        assert_eq!(s("@@{NOPE-}", &env).unwrap(), "");
        assert_eq!(s("@@{NOPE:-@@X/@@{NOPE2:-y}}", &env).unwrap(), "x/y");
        assert_eq!(s("@@{NOPE:-}", &env).unwrap(), "");
        assert!(matches!(
            s("@@{NOPE,E}", &env),
            Err(SubstError::Missing { .. })
        ));
        assert!(matches!(s("@@{X", &env), Err(SubstError::Template { .. })));
        assert!(matches!(s("@@{}", &env), Err(SubstError::Template { .. })));
        assert!(matches!(
            s("@@{X:a}", &env),
            Err(SubstError::Template { .. })
        ));
    }
}
