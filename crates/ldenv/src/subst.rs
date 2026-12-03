//! `@@` substitution in arguments (spec section 5).

use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SubstError {
    /// `@@NAME` or `@@{A/B}` with no value and no default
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
                names.join("/")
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

const NESTED_MARKER: &str = "@@~ and @@... cannot be nested in another reference";
const SPLIT_ALONE: &str = "@@... must be the whole argument";
const MARKER_IN_ASSIGNMENT: &str = "@@~ and @@... are for command arguments, not assignments";
const OLD_DROP: &str = "@@? is now @@~ (drop the argument when empty)";
const OLD_SPLIT: &str = "@@* is now @@... (split the value into arguments)";
const NAMES_COMMA: &str = "names are separated by /, not , (sh splits a comma inside {...})";
const VALUES_COMMA: &str = "values are separated by /, not , (sh splits a comma inside {...})";
const COMPARISON_TEXT: &str = "a comparison needs :+text (@@{X==a:+text})";
const UNCLOSED: &str = "@@{ without its closing }";

/// A marker right after `@@`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Marker {
    /// `@@~`: the argument is dropped when the reference is empty
    Drop,
    /// `@@...`: the value is split on whitespace into arguments
    Split,
}

/// A parsed piece of an argument.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Piece {
    Text(String),
    Name(String),
    Template(Template),
    /// a top-level reference with a marker (never nested)
    Marked(Marker, Box<Piece>),
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Tail {
    /// `:-text` (`empty_too`) or `-text`: the text when no name has a value
    Default { empty_too: bool, text: Vec<Piece> },
    /// `:+text` (`non_empty`) or `+text`: the text when some name has a value, else empty
    Alt { non_empty: bool, text: Vec<Piece> },
    /// `==v1/v2:+text` or `!=...`: the text when the tested value is (not) one of the values
    Compare {
        negate: bool,
        values: Vec<Vec<Piece>>,
        text: Vec<Piece>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Template {
    /// each name is a list of pieces (literal name characters and nested references)
    names: Vec<Vec<Piece>>,
    tail: Option<Tail>,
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
    /// how many `@@{` are open
    depth: usize,
}

impl<'a> Parser<'a> {
    fn err(&self, reason: &'static str) -> SubstError {
        SubstError::Template {
            arg: self.arg.to_string(),
            reason,
        }
    }

    fn at(&self, s: &[u8]) -> bool {
        self.b[self.i..].starts_with(s)
    }

    /// Parses pieces until `stop` says so (at depth 0) or the end.
    fn pieces(&mut self, stop: &dyn Fn(&Parser) -> bool) -> Result<Vec<Piece>, SubstError> {
        let mut out = Vec::new();
        let mut text = String::new();
        while self.i < self.b.len() {
            if stop(self) {
                break;
            }
            if self.at(b"@@") {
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

    /// At `@@`: an optional marker, then a bare name or a template.
    fn reference(&mut self) -> Result<Piece, SubstError> {
        self.i += 2;
        // the 0.9 markers, glob characters for the shells
        match self.b.get(self.i) {
            Some(b'?') => return Err(self.err(OLD_DROP)),
            Some(b'*') => return Err(self.err(OLD_SPLIT)),
            _ => {}
        }
        let marker = if self.at(b"~") {
            self.i += 1;
            Some(Marker::Drop)
        } else if self.at(b"...") {
            self.i += 3;
            Some(Marker::Split)
        } else {
            None
        };
        let piece = match self.b.get(self.i) {
            Some(b'{') => {
                if marker.is_some() && self.depth > 0 {
                    return Err(self.err(NESTED_MARKER));
                }
                self.i += 1;
                self.depth += 1;
                let t = self.template();
                self.depth -= 1;
                Piece::Template(t?)
            }
            Some(&c) if is_name_start(c) => {
                if marker.is_some() && self.depth > 0 {
                    return Err(self.err(NESTED_MARKER));
                }
                let start = self.i;
                while self.i < self.b.len() && is_name_char(self.b[self.i]) {
                    self.i += 1;
                }
                Piece::Name(self.s[start..self.i].to_string())
            }
            _ => {
                return Err(SubstError::Bare {
                    arg: self.arg.to_string(),
                });
            }
        };
        Ok(match marker {
            Some(m) => Piece::Marked(m, Box::new(piece)),
            None => piece,
        })
    }

    /// One built name (or comparison value): pieces while `accept` takes the
    /// character, nested references included.
    fn built(&mut self, accept: &dyn Fn(u8) -> bool) -> Result<Vec<Piece>, SubstError> {
        let mut out = Vec::new();
        let mut text = String::new();
        while self.i < self.b.len() {
            if self.at(b"@@") {
                if !text.is_empty() {
                    out.push(Piece::Text(std::mem::take(&mut text)));
                }
                out.push(self.reference()?);
            } else if accept(self.b[self.i]) {
                let c = self.s[self.i..].chars().next().unwrap();
                text.push(c);
                self.i += c.len_utf8();
            } else {
                break;
            }
        }
        if !text.is_empty() {
            out.push(Piece::Text(text));
        }
        Ok(out)
    }

    /// After `@@{`, up to and including the matching `}`.
    fn template(&mut self) -> Result<Template, SubstError> {
        let mut names = Vec::new();
        loop {
            let name = self.built(&is_name_char)?;
            if name.is_empty() {
                return Err(self.err("@@{...} needs a name"));
            }
            names.push(name);
            let tail = if self.at(b"/") {
                self.i += 1;
                continue;
            } else if self.at(b",") {
                return Err(self.err(NAMES_COMMA));
            } else if self.at(b"}") {
                self.i += 1;
                None
            } else if self.at(b":-") || self.at(b"-") {
                let empty_too = self.at(b":");
                self.i += if empty_too { 2 } else { 1 };
                Some(Tail::Default {
                    empty_too,
                    text: self.text()?,
                })
            } else if self.at(b":+") || self.at(b"+") {
                let non_empty = self.at(b":");
                self.i += if non_empty { 2 } else { 1 };
                Some(Tail::Alt {
                    non_empty,
                    text: self.text()?,
                })
            } else if self.at(b"==") || self.at(b"!=") {
                let negate = self.at(b"!");
                self.i += 2;
                Some(self.comparison(negate)?)
            } else if self.i >= self.b.len() {
                return Err(self.err(UNCLOSED));
            } else {
                return Err(self.err(
                    "unexpected character in @@{...}: expected a name, '/', ':-', '-', ':+', '+', '==', '!=' or '}'",
                ));
            };
            return Ok(Template { names, tail });
        }
    }

    /// After `==` or `!=`: the values, `:+`, the text and the closing `}`.
    fn comparison(&mut self, negate: bool) -> Result<Tail, SubstError> {
        let mut values = Vec::new();
        loop {
            values.push(self.built(&|c| c != b'/' && c != b',' && c != b':' && c != b'}')?);
            if self.at(b"/") {
                self.i += 1;
            } else if self.at(b",") {
                return Err(self.err(VALUES_COMMA));
            } else if self.at(b":+") {
                self.i += 2;
                return Ok(Tail::Compare {
                    negate,
                    values,
                    text: self.text()?,
                });
            } else if self.i >= self.b.len() {
                return Err(self.err(UNCLOSED));
            } else {
                return Err(self.err(COMPARISON_TEXT));
            }
        }
    }

    /// A default or alt text: pieces up to the matching `}` (nested `@@{` are parsed as references).
    fn text(&mut self) -> Result<Vec<Piece>, SubstError> {
        let d = self.pieces(&|p: &Parser| p.b[p.i] == b'}')?;
        if self.i >= self.b.len() {
            return Err(self.err(UNCLOSED));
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
        depth: 0,
    };
    p.pieces(&|_| false)
}

type Lookup<'a> = &'a dyn Fn(&str) -> Option<String>;

/// The value of a reference, or the names it found without a value.
enum Resolved {
    Value(String),
    Missing(Vec<String>),
}

fn eval(pieces: &[Piece], lookup: Lookup) -> Result<String, SubstError> {
    let mut out = String::new();
    for piece in pieces {
        match resolve(piece, lookup)? {
            Resolved::Value(v) => out.push_str(&v),
            Resolved::Missing(names) => return Err(SubstError::Missing { names }),
        }
    }
    Ok(out)
}

fn resolve(piece: &Piece, lookup: Lookup) -> Result<Resolved, SubstError> {
    Ok(match piece {
        Piece::Text(t) => Resolved::Value(t.clone()),
        Piece::Name(n) => match lookup(n).filter(|v| !v.is_empty()) {
            Some(v) => Resolved::Value(v),
            None => Resolved::Missing(vec![n.clone()]),
        },
        Piece::Template(t) => resolve_template(t, lookup)?,
        Piece::Marked(_, inner) => resolve(inner, lookup)?,
    })
}

fn resolve_template(t: &Template, lookup: Lookup) -> Result<Resolved, SubstError> {
    let mut names = Vec::new();
    for parts in &t.names {
        names.push(eval(parts, lookup)?);
    }
    // the first name with a value (`-` and `+` accept a set but empty one)
    let accept_empty = matches!(
        t.tail,
        Some(Tail::Default {
            empty_too: false,
            ..
        }) | Some(Tail::Alt {
            non_empty: false,
            ..
        })
    );
    let found = names
        .iter()
        .find_map(|n| lookup(n).filter(|v| accept_empty || !v.is_empty()));
    Ok(match &t.tail {
        None => match found {
            Some(v) => Resolved::Value(v),
            None => Resolved::Missing(names),
        },
        Some(Tail::Default { text, .. }) => match found {
            Some(v) => Resolved::Value(v),
            None => Resolved::Value(eval(text, lookup)?),
        },
        Some(Tail::Alt { text, .. }) => match found {
            Some(_) => Resolved::Value(eval(text, lookup)?),
            None => Resolved::Value(String::new()),
        },
        Some(Tail::Compare {
            negate,
            values,
            text,
        }) => {
            let tested = found.unwrap_or_default();
            let mut matched = false;
            for v in values {
                if eval(v, lookup)? == tested {
                    matched = true;
                    break;
                }
            }
            if matched != *negate {
                Resolved::Value(eval(text, lookup)?)
            } else {
                Resolved::Value(String::new())
            }
        }
    })
}

/// Substitutes every `@@` reference of an assignment value (one value, no marker).
pub fn substitute(arg: &str, lookup: Lookup) -> Result<String, SubstError> {
    if !arg.contains("@@") {
        return Ok(arg.to_string());
    }
    let pieces = parse(arg)?;
    if pieces.iter().any(|p| matches!(p, Piece::Marked(..))) {
        return Err(SubstError::Template {
            arg: arg.to_string(),
            reason: MARKER_IN_ASSIGNMENT,
        });
    }
    eval(&pieces, lookup)
}

/// Substitutes every `@@` reference of a command argument: no argument when
/// a `@@~` reference is empty, the words of the value for `@@...`, else one.
pub fn substitute_arg(arg: &str, lookup: Lookup) -> Result<Vec<String>, SubstError> {
    if !arg.contains("@@") {
        return Ok(vec![arg.to_string()]);
    }
    let pieces = parse(arg)?;
    let splits = pieces
        .iter()
        .filter(|p| matches!(p, Piece::Marked(Marker::Split, _)))
        .count();
    if splits > 0 {
        if pieces.len() != 1 {
            return Err(SubstError::Template {
                arg: arg.to_string(),
                reason: SPLIT_ALONE,
            });
        }
        return Ok(match resolve(&pieces[0], lookup)? {
            Resolved::Value(v) => v.split_ascii_whitespace().map(String::from).collect(),
            Resolved::Missing(_) => Vec::new(),
        });
    }
    let mut out = String::new();
    let mut dropped = false;
    for piece in &pieces {
        match (piece, resolve(piece, lookup)?) {
            (Piece::Marked(..), Resolved::Value(v)) if v.is_empty() => dropped = true,
            (Piece::Marked(..), Resolved::Missing(_)) => dropped = true,
            (_, Resolved::Value(v)) => out.push_str(&v),
            (_, Resolved::Missing(names)) => return Err(SubstError::Missing { names }),
        }
    }
    Ok(if dropped { Vec::new() } else { vec![out] })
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
        assert_eq!(s("@@{U_@@{M}/X}", &env).unwrap(), "u");
        assert_eq!(s("@@{NOPE/X}", &env).unwrap(), "x");
        assert_eq!(s("@@{E/X}", &env).unwrap(), "x");
        assert_eq!(s("@@{NOPE:-d,e}", &env).unwrap(), "d,e");
        assert_eq!(s("@@{E:-d}", &env).unwrap(), "d");
        assert_eq!(s("@@{E-d}", &env).unwrap(), "");
        assert_eq!(s("@@{NOPE-}", &env).unwrap(), "");
        assert_eq!(s("@@{NOPE:-@@X/@@{NOPE2:-y}}", &env).unwrap(), "x/y");
        assert_eq!(s("@@{NOPE:-}", &env).unwrap(), "");
        assert!(matches!(
            s("@@{NOPE/E}", &env),
            Err(SubstError::Missing { .. })
        ));
        assert!(matches!(s("@@{X", &env), Err(SubstError::Template { .. })));
        assert!(matches!(s("@@{}", &env), Err(SubstError::Template { .. })));
        assert!(matches!(
            s("@@{X:a}", &env),
            Err(SubstError::Template { .. })
        ));
    }

    fn a(arg: &str, env: &[(&str, &str)]) -> Result<Vec<String>, SubstError> {
        let env: HashMap<String, String> = env
            .iter()
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .collect();
        substitute_arg(arg, &|k| env.get(k).cloned())
    }

    fn reason(r: Result<impl std::fmt::Debug, SubstError>) -> &'static str {
        match r {
            Err(SubstError::Template { reason, .. }) => reason,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn alt() {
        let env = [("X", "x"), ("E", "")];
        assert_eq!(s("@@{X:+alt}", &env).unwrap(), "alt");
        assert_eq!(s("@@{E:+alt}", &env).unwrap(), "");
        assert_eq!(s("@@{NOPE:+alt}", &env).unwrap(), "");
        assert_eq!(s("@@{X+alt}", &env).unwrap(), "alt");
        assert_eq!(s("@@{E+alt}", &env).unwrap(), "alt");
        assert_eq!(s("@@{NOPE+alt}", &env).unwrap(), "");
        assert_eq!(s("@@{NOPE/X:+a,b}", &env).unwrap(), "a,b");
        assert_eq!(s("@@{NOPE/E:+a}", &env).unwrap(), "");
        assert_eq!(s("@@{NOPE/E+a}", &env).unwrap(), "a");
        // the alt text is substituted only when used
        assert_eq!(s("@@{X:+@@X/@@{NOPE:-d}}", &env).unwrap(), "x/d");
        assert_eq!(s("@@{E:+@@NOPE}", &env).unwrap(), "");
        assert!(matches!(
            s("@@{X:+@@NOPE}", &env),
            Err(SubstError::Missing { .. })
        ));
        assert_eq!(s("pre-@@{X:+a}-post", &env).unwrap(), "pre-a-post");
    }

    #[test]
    fn comparisons() {
        let env = [
            ("MODE", "localhost"),
            ("L", "localhost"),
            ("E", ""),
            ("N", "celo-sepolia"),
        ];
        assert_eq!(s("@@{MODE==localhost:+yes}", &env).unwrap(), "yes");
        assert_eq!(s("@@{MODE!=localhost:+yes}", &env).unwrap(), "");
        assert_eq!(s("@@{MODE==sepolia:+yes}", &env).unwrap(), "");
        assert_eq!(s("@@{MODE!=sepolia:+yes}", &env).unwrap(), "yes");
        assert_eq!(s("@@{MODE==memory/localhost:+yes}", &env).unwrap(), "yes");
        assert_eq!(s("@@{MODE!=memory/localhost:+yes}", &env).unwrap(), "");
        assert_eq!(s("@@{N==celo-sepolia:+c}", &env).unwrap(), "c");
        // case-sensitive, exact
        assert_eq!(s("@@{MODE==Localhost:+yes}", &env).unwrap(), "");
        assert_eq!(s("@@{MODE==local:+yes}", &env).unwrap(), "");
        // unset or empty compares as empty, never an error
        assert_eq!(s("@@{NOPE!=localhost:+yes}", &env).unwrap(), "yes");
        assert_eq!(s("@@{NOPE==:+empty}", &env).unwrap(), "empty");
        assert_eq!(s("@@{E==:+empty}", &env).unwrap(), "empty");
        assert_eq!(s("@@{MODE==:+empty}", &env).unwrap(), "");
        // the tested value of a list: the first set and non-empty
        assert_eq!(s("@@{E/NOPE/MODE==localhost:+yes}", &env).unwrap(), "yes");
        // values with references
        assert_eq!(s("@@{MODE==@@L:+yes}", &env).unwrap(), "yes");
        assert_eq!(
            s("@@{MODE==x/@@{NOPE:-localhost}:+yes}", &env).unwrap(),
            "yes"
        );
        // the text may contain spaces and references
        assert_eq!(
            s("@@{MODE==localhost:+@@N x}", &env).unwrap(),
            "celo-sepolia x"
        );
        // errors
        assert_eq!(
            reason(s("@@{MODE==localhost}", &env)),
            "a comparison needs :+text (@@{X==a:+text})"
        );
        assert_eq!(
            reason(s("@@{MODE==localhost:-x}", &env)),
            "a comparison needs :+text (@@{X==a:+text})"
        );
        assert_eq!(
            reason(s("@@{MODE==localhost", &env)),
            "@@{ without its closing }"
        );
        assert_eq!(
            reason(s("@@{MODE==a:+x", &env)),
            "@@{ without its closing }"
        );
        assert_eq!(
            reason(s("@@{MODE=a:+x}", &env)),
            "unexpected character in @@{...}: expected a name, '/', ':-', '-', ':+', '+', '==', '!=' or '}'"
        );
    }

    #[test]
    fn drop_marker() {
        let env = [("X", "x"), ("E", ""), ("MODE", "sepolia")];
        assert_eq!(a("@@~X", &env).unwrap(), vec!["x"]);
        assert_eq!(a("@@~E", &env).unwrap(), Vec::<String>::new());
        assert_eq!(a("@@~NOPE", &env).unwrap(), Vec::<String>::new());
        assert_eq!(a("--fork-url=@@~NOPE", &env).unwrap(), Vec::<String>::new());
        assert_eq!(a("--fork-url=@@~X", &env).unwrap(), vec!["--fork-url=x"]);
        assert_eq!(a("@@~{NOPE}", &env).unwrap(), Vec::<String>::new());
        assert_eq!(a("@@~{NOPE:-d}", &env).unwrap(), vec!["d"]);
        assert_eq!(a("@@~{NOPE-}", &env).unwrap(), Vec::<String>::new());
        assert_eq!(
            a("@@~{MODE!=localhost:+--skip-simulation}", &env).unwrap(),
            vec!["--skip-simulation"]
        );
        assert_eq!(
            a("@@~{MODE==localhost:+--skip-simulation}", &env).unwrap(),
            Vec::<String>::new()
        );
        // any empty marked reference drops the argument
        assert_eq!(a("@@~X:@@~E", &env).unwrap(), Vec::<String>::new());
        // nested references keep their rules
        assert!(matches!(
            a("@@~{U_@@NOPE}", &env),
            Err(SubstError::Missing { .. })
        ));
        // plain references in the same argument keep their rules
        assert!(matches!(
            a("@@~E/@@NOPE", &env),
            Err(SubstError::Missing { .. })
        ));
        // unmarked forms keep their empty argument
        assert_eq!(a("@@{NOPE-}", &env).unwrap(), vec![""]);
        assert_eq!(a("@@{MODE==localhost:+x}", &env).unwrap(), vec![""]);
        assert_eq!(a("", &env).unwrap(), vec![""]);
        assert!(matches!(a("@@~", &env), Err(SubstError::Bare { .. })));
        assert!(matches!(a("@@~1", &env), Err(SubstError::Bare { .. })));
    }

    #[test]
    fn split_marker() {
        let env = [
            ("F", "--skip-simulation --slow"),
            ("W", " \t a\n b\r\n  c  "),
            ("E", ""),
            ("S", "   "),
            ("MODE", "sepolia"),
            ("F_sepolia", "--x"),
        ];
        assert_eq!(
            a("@@...F", &env).unwrap(),
            vec!["--skip-simulation", "--slow"]
        );
        assert_eq!(a("@@...W", &env).unwrap(), vec!["a", "b", "c"]);
        assert_eq!(a("@@...E", &env).unwrap(), Vec::<String>::new());
        assert_eq!(a("@@...S", &env).unwrap(), Vec::<String>::new());
        assert_eq!(a("@@...NOPE", &env).unwrap(), Vec::<String>::new());
        assert_eq!(a("@@...{F_@@MODE/F}", &env).unwrap(), vec!["--x"]);
        assert_eq!(
            a("@@...{F_x/F}", &env).unwrap(),
            vec!["--skip-simulation", "--slow"]
        );
        assert_eq!(
            a("@@...{MODE!=localhost:+--skip-simulation --slow}", &env).unwrap(),
            vec!["--skip-simulation", "--slow"]
        );
        // a produced ~~ or @@ is an ordinary argument
        assert_eq!(
            a("@@...X", &[("X", "~~ @@ \"a b\"")]).unwrap(),
            vec!["~~", "@@", "\"a", "b\""]
        );
        assert_eq!(
            reason(a("x@@...F", &env)),
            "@@... must be the whole argument"
        );
        assert_eq!(
            reason(a("@@...F/", &env)),
            "@@... must be the whole argument"
        );
        assert_eq!(
            reason(a("@@...F@@...F", &env)),
            "@@... must be the whole argument"
        );
        assert_eq!(
            reason(a("@@{NOPE:-@@...F}", &env)),
            "@@~ and @@... cannot be nested in another reference"
        );
        assert_eq!(
            reason(a("@@{X_@@~F}", &env)),
            "@@~ and @@... cannot be nested in another reference"
        );
        assert!(matches!(a("@@...", &env), Err(SubstError::Bare { .. })));
    }

    #[test]
    fn shell_safe_forms_only() {
        // a comma in a list: sh (bash) would have split it
        assert_eq!(
            reason(s("@@{A,B}", &[])),
            "names are separated by /, not , (sh splits a comma inside {...})"
        );
        assert_eq!(
            reason(s("@@{X_@@M,X:-d}", &[])),
            "names are separated by /, not , (sh splits a comma inside {...})"
        );
        assert_eq!(
            reason(s("@@{M==a,b:+t}", &[])),
            "values are separated by /, not , (sh splits a comma inside {...})"
        );
        // the 0.9 markers (glob characters) name their replacements
        assert_eq!(
            reason(a("@@?X", &[])),
            "@@? is now @@~ (drop the argument when empty)"
        );
        assert_eq!(
            reason(a("--f=@@?{X:-d}", &[])),
            "@@? is now @@~ (drop the argument when empty)"
        );
        assert_eq!(
            reason(a("@@*X", &[])),
            "@@* is now @@... (split the value into arguments)"
        );
        assert_eq!(
            reason(s("@@{A:-@@?X}", &[])),
            "@@? is now @@~ (drop the argument when empty)"
        );
        // a comma or a slash in a default or text is data
        assert_eq!(s("@@{NOPE:-a,b/c}", &[]).unwrap(), "a,b/c");
        // a missing list names the / form in its hint
        assert_eq!(
            s("@@{A/B}", &[]).unwrap_err().to_string(),
            "none of A, B is set (or non-empty); give a default with @@{A/B:-default}"
        );
        // .. is not a marker
        assert!(matches!(a("@@..X", &[]), Err(SubstError::Bare { .. })));
    }

    #[test]
    fn markers_not_in_assignments() {
        assert_eq!(
            reason(s("@@~X", &[("X", "x")])),
            "@@~ and @@... are for command arguments, not assignments"
        );
        assert_eq!(
            reason(s("a@@...X", &[])),
            "@@~ and @@... are for command arguments, not assignments"
        );
    }
}
