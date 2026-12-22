// What a release build has and bakes, shared by build.rs (include!) and the
// unit tests (lib.rs), so the rules are tested without running a build.
// Only std, serde_json and base64: build.rs has no other dependencies.

/// Where the shell checks for a newer version. build.rs bakes this only into
/// release builds; test builds get an empty endpoint.
pub const RELEASE_UPDATE_ENDPOINT: &str = "https://dl.snapotter.com/latest.json";

/// What build.rs writes into runtime_source.rs.
#[derive(Debug, PartialEq, Eq)]
pub struct BakedSource {
    pub base: String,
    pub version: String,
    pub keys: Vec<String>,
    pub update_endpoint: String,
}

/// Where a published build reports to: a Sentry DSN, a PostHog host and key.
/// The release workflow passes them only for a run that uploads; a dry run,
/// and every build outside a release, bakes empty strings. All three or none,
/// so a lost secret can't ship a release that silently reports half.
pub fn report_addresses(
    release: bool,
    get: &dyn Fn(&str) -> Option<String>,
) -> Result<[String; 3], String> {
    let names = [
        "SNAPOTTER_DESKTOP_SENTRY_DSN",
        "SNAPOTTER_DESKTOP_POSTHOG_HOST",
        "SNAPOTTER_DESKTOP_POSTHOG_KEY",
    ];
    let values = names.map(|n| get(n).unwrap_or_default().trim().to_string());
    if !release || values.iter().all(String::is_empty) {
        return Ok(Default::default());
    }
    if let Some(i) = values.iter().position(String::is_empty) {
        return Err(format!("{} is empty but the others are set", names[i]));
    }
    for (name, value) in names.iter().zip(&values).take(2) {
        if !value.starts_with("https://") {
            return Err(format!("{name} must be an https URL"));
        }
    }
    Ok(values)
}

/// Only a release build (SNAPOTTER_RELEASE_BUILD=1) bakes release values.
/// Test builds keep the runtime version for diagnostics but embed no release
/// keys, runtime base URL or updater endpoint: a fleet build reads its own
/// overrides at launch instead.
pub fn baked_source(
    release: bool,
    keys: Vec<String>,
    base: String,
    version: String,
) -> BakedSource {
    if release {
        BakedSource {
            base,
            version,
            keys,
            update_endpoint: RELEASE_UPDATE_ENDPOINT.to_string(),
        }
    } else {
        BakedSource {
            base: String::new(),
            version,
            keys: Vec::new(),
            update_endpoint: String::new(),
        }
    }
}

/// `{"baseUrl": "https://dl.snapotter.com/runtime"}`: runtime archives live at
/// `<baseUrl>/<runtime version>/<file>`. The signature checks, not the host,
/// decide what is trusted, but the base must still be plain https so a typo
/// can't bake in a downgrade or a URL that mangles the joined path.
pub fn hosting_base(v: &serde_json::Value) -> String {
    let url = v
        .get("baseUrl")
        .and_then(serde_json::Value::as_str)
        .unwrap_or_else(|| panic!("runtime-hosting.json needs a baseUrl string"));
    let rest = url
        .strip_prefix("https://")
        .unwrap_or_else(|| panic!("runtime-hosting.json: baseUrl must start with https://"));
    let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
    let plain = |b: u8| b.is_ascii_alphanumeric() || b"._-/".contains(&b);
    assert!(
        !host.is_empty()
            && host
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b".-".contains(&b))
            && path.bytes().all(plain),
        "runtime-hosting.json: baseUrl is not a plain https URL"
    );
    url.trim_end_matches('/').to_string()
}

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
    fn only_a_release_build_bakes_release_values() {
        let keys = vec![pubkey(), pubkey()];
        let base = "https://dl.snapotter.com/runtime".to_string();

        // A test build validates present files, but keeps none of their values.
        let test = baked_source(false, keys.clone(), base.clone(), "0.0.0-r0".into());
        assert!(test.keys.is_empty());
        assert!(test.base.is_empty());
        assert!(test.update_endpoint.is_empty());
        assert_eq!(test.version, "0.0.0-r0");

        let release = baked_source(true, keys.clone(), base.clone(), "2.3.0-r1".into());
        assert_eq!(release.keys, keys);
        assert_eq!(release.base, base);
        assert_eq!(release.version, "2.3.0-r1");
        assert_eq!(release.update_endpoint, RELEASE_UPDATE_ENDPOINT);
    }

    #[test]
    fn report_addresses_are_all_or_nothing_and_release_only() {
        let all = |n: &str| {
            Some(match n {
                "SNAPOTTER_DESKTOP_SENTRY_DSN" => "https://k@h/1".to_string(),
                "SNAPOTTER_DESKTOP_POSTHOG_HOST" => "https://h".to_string(),
                _ => "phc".to_string(),
            })
        };
        let empty: [String; 3] = Default::default();
        assert_eq!(report_addresses(false, &all).unwrap(), empty);
        assert_eq!(report_addresses(true, &|_| None).unwrap(), empty);
        assert_eq!(
            report_addresses(true, &all).unwrap(),
            ["https://k@h/1", "https://h", "phc"]
        );
        let half = |n: &str| all(n).filter(|_| !n.ends_with("KEY"));
        assert!(report_addresses(true, &half).unwrap_err().contains("KEY"));
        let http = |n: &str| all(n).map(|v| v.replace("https", "http"));
        assert!(!report_addresses(true, &http).unwrap_err().contains("k@h"));
    }

    #[test]
    fn hosting_base_must_be_a_plain_https_url() {
        assert_eq!(
            hosting_base(&json!({"baseUrl": "https://dl.snapotter.com/runtime/"})),
            "https://dl.snapotter.com/runtime"
        );
        for bad in [
            json!({}),
            json!({"baseUrl": 1}),
            json!({"baseUrl": "http://dl.snapotter.com/runtime"}),
            json!({"baseUrl": "https://dl.snapotter.com/run?x=1"}),
            json!({"baseUrl": "https:///runtime"}),
        ] {
            assert!(
                std::panic::catch_unwind(|| hosting_base(&bad)).is_err(),
                "{bad}"
            );
        }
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
