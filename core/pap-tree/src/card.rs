//! Card numbers are never read (Task 44f, design 6.5): in any text value a
//! mirror holds, a number that passes the card number check is written as
//! `*`s. Every mirror does it as a node comes in, so the helper never sends
//! one and agentd never keeps one, whatever app or page it came from.

use std::borrow::Cow;

/// What a hidden digit becomes: one code point and one byte, as the digit
/// was, so caret, selection and line offsets (code points) and a value's
/// size stay as the app sent them, and later text edits still land.
const HIDDEN: char = '*';

/// Characters that may stand between the digit groups of one number
/// ("4111 1111 1111 1111", "4111-1111-1111-1111").
fn separator(c: char) -> bool {
    matches!(c, ' ' | '-' | '.' | '\u{a0}' | '\u{2009}' | '\u{202f}')
}

/// At most this many separators in a row inside one number.
const MAX_GAP: usize = 3;
/// At most this many digit groups in one number are looked at.
const MAX_GROUPS: usize = 32;

/// `text` with every card number in it hidden: a run of 13 to 19 digits
/// that passes the Luhn check, written whole or in groups apart by spaces,
/// dashes or dots. A number glued to more digits of the same run counts
/// when it starts and ends where a group does ("4111 1111 1111 1111 123",
/// a card and its code), never inside a group: a long tracking number is
/// left alone. Borrowed when there is none.
pub fn hide_card_numbers(text: &str) -> Cow<'_, str> {
    let chars: Vec<char> = text.chars().collect();
    let mut hide: Vec<(usize, usize)> = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        if !chars[i].is_ascii_digit() {
            i += 1;
            continue;
        }
        // One run: digit groups with short gaps of separators between them.
        let mut groups: Vec<(usize, usize)> = Vec::new();
        let mut at = i;
        loop {
            let start = at;
            while at < chars.len() && chars[at].is_ascii_digit() {
                at += 1;
            }
            groups.push((start, at));
            let mut gap = at;
            while gap < chars.len() && separator(chars[gap]) && gap - at < MAX_GAP {
                gap += 1;
            }
            if gap > at && gap < chars.len() && chars[gap].is_ascii_digit() {
                at = gap;
            } else {
                break;
            }
        }
        i = at;
        // A digit right before or after the run would make it longer: none
        // is (the run took every digit), so look at its groups.
        let groups = &groups[..groups.len().min(MAX_GROUPS)];
        for (a, &(start, _)) in groups.iter().enumerate() {
            let mut digits: Vec<u32> = Vec::new();
            for &(s, e) in &groups[a..] {
                digits.extend(chars[s..e].iter().filter_map(|c| c.to_digit(10)));
                if digits.len() > 19 {
                    break;
                }
                if digits.len() >= 13 && luhn(&digits) {
                    hide.push((start, e));
                }
            }
        }
    }
    if hide.is_empty() {
        return Cow::Borrowed(text);
    }
    let mut out: Vec<char> = chars;
    for (s, e) in hide {
        for c in &mut out[s..e] {
            if c.is_ascii_digit() {
                *c = HIDDEN;
            }
        }
    }
    Cow::Owned(out.into_iter().collect())
}

/// Whether `digits` pass the Luhn check, as every card number does.
fn luhn(digits: &[u32]) -> bool {
    let sum: u32 = digits
        .iter()
        .rev()
        .enumerate()
        .map(|(i, d)| {
            if i % 2 == 1 {
                let x = d * 2;
                if x > 9 { x - 9 } else { x }
            } else {
                *d
            }
        })
        .sum();
    sum.is_multiple_of(10)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn luhn_reads_known_numbers() {
        let d = |s: &str| s.chars().filter_map(|c| c.to_digit(10)).collect::<Vec<_>>();
        assert!(luhn(&d("4111111111111111")));
        assert!(luhn(&d("378282246310005")));
        assert!(!luhn(&d("4111111111111112")));
    }
}

/// Whether `text` holds a card number as a mirror hides it (fix round 1;
/// switched off: tests first).
pub fn has_hidden_card(_text: &str) -> bool {
    false
}
