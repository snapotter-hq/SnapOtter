// What a release build must have, shared by build.rs (include!) and the
// unit tests (lib.rs), so the refusal is tested without running a build.
// Only std, serde_json and base64: build.rs has no other dependencies.

/// `{"current": "<tauri pubkey>", "next": "<tauri pubkey>"}`, in that order.
/// Both must be well-formed Ed25519 minisign keys with different key ids,
/// since the shell (runtime manifest and updater) picks the signer by key id.
pub fn release_keys(v: &serde_json::Value) -> Result<Vec<String>, String> {
    let mut keys = Vec::new();
    let mut ids = Vec::new();
    for name in ["current", "next"] {
        let key = v
            .get(name)
            .and_then(serde_json::Value::as_str)
            .map(str::trim)
            .filter(|k| !k.is_empty())
            .ok_or_else(|| {
                format!("a release build needs both keys in docker/desktop/release-keys.json ({name} is missing)")
            })?;
        ids.push(key_id(key).map_err(|why| format!("release-keys.json: {name} {why}"))?);
        keys.push(key.to_string());
    }
    if ids[0] == ids[1] {
        return Err("release-keys.json: current and next have the same key id".into());
    }
    Ok(keys)
}

/// The rules manifest::parse_public_key applies at launch: strict base64 of a
/// two-line minisign public key file whose key is "Ed" + 8-byte id + 32 bytes.
pub fn key_id(b64: &str) -> Result<[u8; 8], &'static str> {
    use base64::Engine;
    let engine = base64::engine::general_purpose::STANDARD;
    let text = engine
        .decode(b64)
        .ok()
        .and_then(|b| String::from_utf8(b).ok())
        .ok_or("is not base64 of UTF-8 text")?;
    let lines: Vec<&str> = text
        .split('\n')
        .map(|l| l.trim_end_matches('\r'))
        .filter(|l| !l.is_empty())
        .collect();
    if lines.len() != 2 || !lines[0].starts_with("untrusted comment:") {
        return Err("is not a minisign public key");
    }
    let raw = engine
        .decode(lines[1])
        .map_err(|_| "is not a minisign public key")?;
    if raw.len() != 42 || &raw[..2] != b"Ed" {
        return Err("is not an Ed25519 minisign public key");
    }
    let mut id = [0u8; 8];
    id.copy_from_slice(&raw[2..10]);
    Ok(id)
}

/// `<MAJOR.MINOR.PATCH>-r<N>`, no leading zeros, N >= 1, and not a fleet
/// runtime (those use image version 0.0.0).
pub fn is_release_runtime_version(rv: &str) -> bool {
    let number = |s: &str| {
        !s.is_empty()
            && s.bytes().all(|b| b.is_ascii_digit())
            && (s.len() == 1 || !s.starts_with('0'))
    };
    let Some((image, revision)) = rv.split_once("-r") else {
        return false;
    };
    let parts: Vec<&str> = image.split('.').collect();
    parts.len() == 3
        && parts.iter().all(|p| number(p))
        && image != "0.0.0"
        && number(revision)
        && revision != "0"
}

/// Why a release build (SNAPOTTER_RELEASE_BUILD=1) must not go ahead, or
/// None. `keys` is what release-keys.json gave (empty when it's missing):
/// without both keys the runtime manifest and the updater would trust
/// nothing, so a release shell could never verify a download or an update.
pub fn release_refusal(
    keys: &[String],
    hosting_base: &str,
    runtime_version: &str,
) -> Option<String> {
    if keys.len() != 2 {
        return Some("a release build needs both keys in docker/desktop/release-keys.json".into());
    }
    if hosting_base.is_empty() {
        return Some("a release build needs docker/desktop/runtime-hosting.json".into());
    }
    if !is_release_runtime_version(runtime_version) {
        return Some(format!(
            "a release build needs a real runtime-target.json, not {runtime_version}"
        ));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use serde_json::json;

    fn pubkey() -> String {
        let kp = minisign::KeyPair::generate_unencrypted_keypair().unwrap();
        STANDARD.encode(kp.pk.to_box().unwrap().to_string())
    }

    #[test]
    fn a_release_build_without_release_keys_json_is_refused() {
        // build.rs passes an empty list when the file is missing.
        let why = release_refusal(&[], "https://huggingface.co/o/r/resolve/main", "2.3.0-r1");
        assert!(why.unwrap().contains("release-keys.json"));
        let one = vec![pubkey()];
        assert!(
            release_refusal(&one, "https://huggingface.co/o/r/resolve/main", "2.3.0-r1").is_some()
        );
    }

    #[test]
    fn a_release_build_needs_hosting_and_a_real_runtime_too() {
        let keys = vec![pubkey(), pubkey()];
        let base = "https://huggingface.co/o/r/resolve/main";
        assert_eq!(release_refusal(&keys, base, "2.3.0-r1"), None);
        assert!(release_refusal(&keys, "", "2.3.0-r1")
            .unwrap()
            .contains("runtime-hosting.json"));
        assert!(release_refusal(&keys, base, "0.0.0-r0")
            .unwrap()
            .contains("runtime-target.json"));
    }

    #[test]
    fn release_keys_need_two_distinct_valid_keys_in_order() {
        let (a, b) = (pubkey(), pubkey());
        assert_eq!(
            release_keys(&json!({"current": a, "next": b})).unwrap(),
            vec![a.clone(), b.clone()]
        );
        // Surrounding whitespace from a pasted .pub file is fine.
        assert_eq!(
            release_keys(&json!({"current": format!("{a}\n"), "next": b})).unwrap()[0],
            a
        );
        assert!(release_keys(&json!({"current": a}))
            .unwrap_err()
            .contains("next is missing"));
        assert!(release_keys(&json!({"current": a, "next": "  "})).is_err());
        assert!(release_keys(&json!({"current": a, "next": a}))
            .unwrap_err()
            .contains("same key id"));
        assert!(release_keys(&json!({"current": "bm90IGEga2V5", "next": b}))
            .unwrap_err()
            .contains("current"));
    }

    #[test]
    fn release_runtime_versions() {
        for ok in ["2.3.0-r1", "10.0.1-r12"] {
            assert!(is_release_runtime_version(ok), "{ok}");
        }
        for bad in [
            "0.0.0-r1",
            "2.3.0-r0",
            "2.3.0",
            "02.3.0-r1",
            "2.3-r1",
            "2.3.0-r01",
        ] {
            assert!(!is_release_runtime_version(bad), "{bad}");
        }
    }
}
