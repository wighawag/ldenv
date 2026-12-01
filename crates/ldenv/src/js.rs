//! JavaScript string semantics the ported packages rely on.

/// `\s` in a JavaScript regex, and what `String.prototype.trim` removes.
pub fn is_whitespace(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
    )
}

/// The character class `\s` as regex-crate syntax.
pub const WHITESPACE_CLASS: &str = r"[\t\n\x0B\x0C\r \u{A0}\u{1680}\u{2000}-\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}]";

/// A line terminator for `^`, `$` (multiline) and `.` in a JavaScript regex.
pub fn is_line_terminator(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

/// `String.prototype.trim`.
pub fn trim(s: &str) -> &str {
    s.trim_matches(is_whitespace)
}

/// `s.replace(pattern, replacement)` with a STRING pattern: replaces the first
/// occurrence of `pattern`, the replacement understanding `$$`, `$&`, `` $` `` and `$'`.
pub fn replace_first(s: &str, pattern: &str, replacement: &str) -> String {
    let Some(pos) = s.find(pattern) else {
        return s.to_string();
    };
    let mut out = String::with_capacity(s.len() + replacement.len());
    out.push_str(&s[..pos]);
    let mut chars = replacement.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '$' {
            out.push(c);
            continue;
        }
        match chars.peek() {
            Some('$') => {
                out.push('$');
                chars.next();
            }
            Some('&') => {
                out.push_str(pattern);
                chars.next();
            }
            Some('`') => {
                out.push_str(&s[..pos]);
                chars.next();
            }
            Some('\'') => {
                out.push_str(&s[pos + pattern.len()..]);
                chars.next();
            }
            _ => out.push('$'),
        }
    }
    out.push_str(&s[pos + pattern.len()..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replace_patterns() {
        assert_eq!(
            replace_first("a${X}b${X}", "${X}", "[$$|$&|$`|$'|$1|$]"),
            "a[$|${X}|a|b${X}|$1|$]b${X}"
        );
        assert_eq!(replace_first("abc", "z", "y"), "abc");
        assert_eq!(trim("\u{FEFF} a \u{2028}"), "a");
    }
}
