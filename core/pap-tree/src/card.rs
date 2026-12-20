//! Card numbers in values (Task 44f). Switched off: tests first.

use std::borrow::Cow;

/// `text` with every card number in it hidden (not yet: tests first).
pub fn hide_card_numbers(text: &str) -> Cow<'_, str> {
    Cow::Borrowed(text)
}
