// A fixture: apps-gen reads this file; nothing builds it.
pub struct Alpha;

#[cfg(feature = "host")]
pub fn new() -> Alpha {
    Alpha
}
