//! The runtime environment, as boot.sh reads it from stdin: KEY=VALUE lines,
//! then one empty line. The pipe then stays open as the lifetime signal
//! (spec change 4 in Plan 5). These rules mirror lib.sh's valid_env_key and
//! valid_env_value; both are tested against wsl-launcher/tests/env-cases.txt.
//! Every key Plan 3's LaunchEnv sets today fits them. A key or value shape
//! the core adds later must be added to both validators and the cases file,
//! or the boot stops with exit 66, which is the intended loud failure.

#[derive(Debug, PartialEq, Eq)]
pub enum EnvError {
    Key(String),
    Value(String),
}

impl std::fmt::Display for EnvError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Never print the value: it may be the session token.
        match self {
            Self::Key(k) => write!(f, "environment key not allowed: {k}"),
            Self::Value(k) => write!(f, "environment value not allowed for {k}"),
        }
    }
}

impl std::error::Error for EnvError {}

fn key_ok(key: &str) -> bool {
    if matches!(key, "PUID" | "PGID") {
        return false;
    }
    if matches!(
        key,
        "AUTH_ENABLED"
            | "PORT"
            | "HOST"
            | "NODE_ENV"
            | "WORKSPACE_PATH"
            | "CONCURRENT_JOBS"
            | "MAX_WORKER_THREADS"
            | "AI_SESSION_IDLE_TIMEOUT"
            | "AI_SIDECAR_IDLE_TIMEOUT"
            | "REDIS_MAXMEMORY"
            | "MALLOC_ARENA_MAX"
            | "NODE_OPTIONS"
    ) {
        return true;
    }
    ["SNAPOTTER_", "EMBEDDED_"].iter().any(|prefix| {
        key.strip_prefix(prefix).is_some_and(|rest| {
            !rest.is_empty()
                && rest
                    .chars()
                    .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
        })
    })
}

fn value_ok(value: &str) -> bool {
    // The one value with an `=`: the heap cap the shell puts in NODE_OPTIONS.
    if let Some(mb) = value.strip_prefix("--max-old-space-size=") {
        return !mb.is_empty() && mb.chars().all(|c| c.is_ascii_digit());
    }
    value
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || "._:/@+-".contains(c))
}

pub fn encode(env: &[(String, String)]) -> Result<Vec<u8>, EnvError> {
    let mut out = Vec::new();
    for (key, value) in env {
        if !key_ok(key) {
            return Err(EnvError::Key(key.clone()));
        }
        if !value_ok(value) {
            return Err(EnvError::Value(key.clone()));
        }
        out.extend_from_slice(key.as_bytes());
        out.push(b'=');
        out.extend_from_slice(value.as_bytes());
        out.push(b'\n');
    }
    out.push(b'\n');
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const CASES: &str = include_str!("../../../../wsl-launcher/tests/env-cases.txt");

    #[test]
    fn matches_the_launcher_cases() {
        let mut checked = 0;
        for line in CASES
            .lines()
            .filter(|l| !l.is_empty() && !l.starts_with('#'))
        {
            let (want, entry) = line.split_once('|').unwrap();
            let got = match entry.split_once('=') {
                Some((k, v)) => encode(&[(k.to_string(), v.to_string())]).is_ok(),
                None => false,
            };
            assert_eq!(got, want == "accept", "case {entry:?}");
            checked += 1;
        }
        assert!(checked >= 20);
    }

    #[test]
    fn ends_with_one_empty_line() {
        let bytes = encode(&[
            ("PORT".into(), "1349".into()),
            ("HOST".into(), "127.0.0.1".into()),
        ])
        .unwrap();
        assert_eq!(bytes, b"PORT=1349\nHOST=127.0.0.1\n\n");
    }

    #[test]
    fn errors_name_the_key_only() {
        let err = encode(&[("SNAPOTTER_DESKTOP_TOKEN".into(), "bad value".into())]).unwrap_err();
        assert_eq!(
            err.to_string(),
            "environment value not allowed for SNAPOTTER_DESKTOP_TOKEN"
        );
    }

    #[test]
    fn rejects_newlines_and_nul_in_values_and_keys() {
        for v in ["a\nb", "a\r", "a\0b", "a\n\nPORT=1"] {
            assert!(encode(&[("PORT".into(), v.into())]).is_err(), "{v:?}");
        }
        assert!(encode(&[("PORT\nHOST".into(), "1".into())]).is_err());
        assert!(encode(&[("PORT\0".into(), "1".into())]).is_err());
    }
}
