//! The package.json script check (spec section 5.2).
//!
//! pnpm and npm run a script with `sh -c` and put its text in
//! `npm_lifecycle_script`. Where `sh` is bash (macOS, NixOS), an unquoted
//! `{a,b}` is brace-expanded before ldenv sees it, so `@@{A:-a,b}` arrives as
//! two arguments; where `sh` is dash (Debian) it arrives whole. ldenv cannot
//! tell from its arguments, so it reads the script text instead.

/// The first shell word of `script` that has an unquoted `,` inside an
/// unquoted `@@{...}` (markers included: `@@~{`, `@@...{`, and the 0.9
/// `@@?{`, `@@*{`), as written in the script.
pub fn unquoted_comma(script: &str) -> Option<&str> {
    #[derive(PartialEq)]
    enum Quote {
        None,
        Single,
        Double,
    }
    let b = script.as_bytes();
    let mut quote = Quote::None;
    let mut word: Option<usize> = None;
    // open braces of the current @@{ (0: outside one)
    let mut depth = 0usize;
    let mut found = false;
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        match quote {
            Quote::Single => {
                if c == b'\'' {
                    quote = Quote::None;
                }
                i += 1;
                continue;
            }
            Quote::Double => {
                if c == b'\\' {
                    i += 2;
                    continue;
                }
                if c == b'"' {
                    quote = Quote::None;
                }
                i += 1;
                continue;
            }
            Quote::None => {}
        }
        if b" \t\n;&|()<>".contains(&c) {
            if let (true, Some(start)) = (found, word) {
                return Some(&script[start..i]);
            }
            word = None;
            depth = 0;
            i += 1;
            continue;
        }
        if word.is_none() {
            if c == b'#' {
                // a comment, to the end of the line
                while i < b.len() && b[i] != b'\n' {
                    i += 1;
                }
                continue;
            }
            word = Some(i);
        }
        match c {
            b'\\' => {
                i += 2;
                continue;
            }
            b'\'' => quote = Quote::Single,
            b'"' => quote = Quote::Double,
            b'@' if b[i..].starts_with(b"@@") => {
                let mut j = i + 2;
                for marker in [&b"..."[..], b"~", b"?", b"*"] {
                    if b[j..].starts_with(marker) {
                        j += marker.len();
                        break;
                    }
                }
                if b.get(j) == Some(&b'{') {
                    depth += 1;
                    i = j + 1;
                    continue;
                }
                i += 2;
                continue;
            }
            b'{' if depth > 0 => depth += 1,
            b'}' if depth > 0 => depth -= 1,
            b',' if depth > 0 => found = true,
            _ => {}
        }
        i += 1;
    }
    match (found, word) {
        (true, Some(start)) => Some(&script[start..]),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::unquoted_comma as u;

    #[test]
    fn found() {
        assert_eq!(u("ldenv probe @@{A,B} x"), Some("@@{A,B}"));
        assert_eq!(u("ldenv probe @@{NOPE:-a,b}"), Some("@@{NOPE:-a,b}"));
        assert_eq!(u("ldenv p --n=@@{X_@@MODE,X}"), Some("--n=@@{X_@@MODE,X}"));
        assert_eq!(
            u("a && ldenv p @@~{M:+@@{Y:-1,2}}"),
            Some("@@~{M:+@@{Y:-1,2}}")
        );
        assert_eq!(u("ldenv p @@...{A,B}"), Some("@@...{A,B}"));
        assert_eq!(u("ldenv p @@?{M==a,b:+t};x"), Some("@@?{M==a,b:+t}"));
        assert_eq!(u("ldenv p @@*{A,B}"), Some("@@*{A,B}"));
        // a quoted part elsewhere in the word does not protect the comma
        assert_eq!(u("ldenv p \"x\"@@{A,B}"), Some("\"x\"@@{A,B}"));
        assert_eq!(u("ldenv p @@{A:-\"q\",b}"), Some("@@{A:-\"q\",b}"));
    }

    #[test]
    fn not_found() {
        assert_eq!(u("ldenv probe @@{A/B} @@{M==a/b:+t} @@~X @@...F"), None);
        assert_eq!(u("ldenv p \"@@{A,B}\" '@@{A,B}' x\"@@{A,B}\"y"), None);
        assert_eq!(u("ldenv p @@{A:-a\\,b} @@{A:-\"a,b\"} @@{A:-'a,b'}"), None);
        assert_eq!(u("cp a.{js,map} dist && ldenv p @@MODE,x {a,b}"), None);
        assert_eq!(u("echo ${A,B} @@A,B"), None);
        assert_eq!(u("ldenv p @@{A} ,"), None);
        assert_eq!(u("# @@{A,B}\nldenv p"), None);
        assert_eq!(u("ldenv p 'it''s' \"a\\\"@@{A,B}\""), None);
        assert_eq!(u(""), None);
    }
}
