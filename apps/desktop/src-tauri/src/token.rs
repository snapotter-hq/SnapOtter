//! Session tokens and instance ids, from the OS's random source.

pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut buf = [0u8; N];
    // Without OS randomness there is no safe token to make; nothing to fall
    // back to.
    getrandom::getrandom(&mut buf).expect("the OS random source failed");
    buf
}

/// 64 lowercase hex characters, new for every launch. The API accepts 43 to
/// 128 URL-safe characters (apps/api/src/lib/env.ts).
pub fn new_session_token() -> String {
    hex::encode(random_bytes::<32>())
}

/// Lowercase hyphenated UUIDv4, the only form the API takes (Plan 1 B6).
pub fn new_instance_id() -> String {
    uuid::Uuid::new_v4().hyphenated().to_string()
}

pub fn random_u16() -> u16 {
    u16::from_le_bytes(random_bytes::<2>())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_are_64_lowercase_hex_and_differ() {
        let a = new_session_token();
        let b = new_session_token();
        assert_eq!(a.len(), 64);
        assert!(a
            .chars()
            .all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c)));
        assert_ne!(a, b);
    }

    #[test]
    fn instance_ids_pass_the_config_check() {
        // Task 6's config::valid_instance_id is not on this branch yet; this
        // pins the same lowercase hyphenated UUIDv4 shape.
        let id = new_instance_id();
        let parts: Vec<&str> = id.split('-').collect();
        let lens: Vec<usize> = parts.iter().map(|p| p.len()).collect();
        assert_eq!(lens, [8, 4, 4, 4, 12]);
        assert!(id
            .chars()
            .all(|c| c == '-' || c.is_ascii_digit() || ('a'..='f').contains(&c)));
        assert!(parts[2].starts_with('4'));
    }
}
