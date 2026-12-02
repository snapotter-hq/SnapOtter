//! Bakes the runtime source into the binary: the release base URL (from
//! docker/desktop/runtime-hosting.json), the pinned runtime version and
//! the release public keys (docker/desktop/release-keys.json). A fleet-test
//! build reads its overrides at launch instead (src/keys.rs), and can never
//! be a release build.
//!
//! Only the release workflow sets SNAPOTTER_RELEASE_BUILD=1. Without it a
//! missing key or hosting file is allowed (dev and fleet builds), but a file
//! that is present must be valid: one malformed key makes every signature
//! check fail closed, fleet ones included.

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::Value;
use std::{env, fs, path::Path};

const KEYS: &str = "../../../docker/desktop/release-keys.json";
const HOSTING: &str = "../../../docker/desktop/runtime-hosting.json";
const TARGET: &str = "runtime-target.json";

include!("src/command_names.rs");

fn main() {
    println!("cargo:rerun-if-changed={KEYS}");
    println!("cargo:rerun-if-changed={HOSTING}");
    println!("cargo:rerun-if-changed={TARGET}");
    println!("cargo:rerun-if-changed=src/command_names.rs");
    println!("cargo:rerun-if-env-changed=SNAPOTTER_RELEASE_BUILD");

    let release = match env::var("SNAPOTTER_RELEASE_BUILD").as_deref() {
        Ok("1") => true,
        Ok("0") | Ok("") | Err(env::VarError::NotPresent) => false,
        _ => panic!("SNAPOTTER_RELEASE_BUILD must be 1 or unset"),
    };
    let fleet = env::var_os("CARGO_FEATURE_FLEET_TEST").is_some();
    if release && fleet {
        panic!("the fleet-test feature can never be part of a release build");
    }

    let keys = read_json(KEYS)
        .map(|v| release_keys(&v))
        .unwrap_or_default();
    let base = read_json(HOSTING)
        .map(|v| hosting_base(&v))
        .unwrap_or_default();
    let version = read_json(TARGET)
        .unwrap_or_else(|| panic!("{TARGET} is missing"))
        .get("runtime_version")
        .and_then(Value::as_str)
        .unwrap_or_else(|| panic!("{TARGET} needs a runtime_version string"))
        .to_string();

    if release {
        assert_eq!(
            keys.len(),
            2,
            "a release build needs both keys in docker/desktop/release-keys.json"
        );
        assert!(
            !base.is_empty(),
            "a release build needs docker/desktop/runtime-hosting.json"
        );
        assert!(
            is_release_runtime_version(&version),
            "a release build needs a real runtime-target.json, not {version}"
        );
    }

    let out = Path::new(&env::var("OUT_DIR").unwrap()).join("runtime_source.rs");
    fs::write(
        out,
        format!(
            "pub const RELEASE_BASE: &str = {base:?};\npub const RELEASE_VERSION: &str = {version:?};\npub const RELEASE_KEYS: &[&str] = &{keys:?};\n"
        ),
    )
    .unwrap();

    // Declaring the app's commands makes Tauri check the ACL for every call,
    // local ones included, so only the capability's allow-* grants reach them.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("tauri-build failed");
}

/// None when the file doesn't exist; a file that exists must be JSON.
fn read_json(path: &str) -> Option<Value> {
    let text = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return None,
        Err(e) => panic!("{path}: {e}"),
    };
    Some(serde_json::from_str(&text).unwrap_or_else(|e| panic!("{path} is not JSON: {e}")))
}

/// `{"current": "<tauri pubkey>", "next": "<tauri pubkey>"}`, in that order.
/// Both must be well-formed Ed25519 minisign keys with different key ids,
/// since the shell picks the signer by key id.
fn release_keys(v: &Value) -> Vec<String> {
    let keys: Vec<String> = ["current", "next"]
        .iter()
        .map(|name| {
            let key = v
                .get(*name)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|k| !k.is_empty())
                .unwrap_or_else(|| {
                    panic!("a release build needs both keys in docker/desktop/release-keys.json ({name} is missing)")
                });
            key.to_string()
        })
        .collect();
    let ids: Vec<[u8; 8]> = keys
        .iter()
        .zip(["current", "next"])
        .map(|(k, name)| key_id(k).unwrap_or_else(|why| panic!("release-keys.json: {name} {why}")))
        .collect();
    assert_ne!(
        ids[0], ids[1],
        "release-keys.json: current and next have the same key id"
    );
    keys
}

/// The rules manifest::parse_public_key applies at launch: strict base64 of a
/// two-line minisign public key file whose key is "Ed" + 8-byte id + 32 bytes.
fn key_id(b64: &str) -> Result<[u8; 8], &'static str> {
    let text = STANDARD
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
    let raw = STANDARD
        .decode(lines[1])
        .map_err(|_| "is not a minisign public key")?;
    if raw.len() != 42 || &raw[..2] != b"Ed" {
        return Err("is not an Ed25519 minisign public key");
    }
    let mut id = [0u8; 8];
    id.copy_from_slice(&raw[2..10]);
    Ok(id)
}

/// `{"baseUrl": "https://dl.snapotter.com/runtime"}`: runtime archives live at
/// `<baseUrl>/<runtime version>/<file>`. The signature checks, not the host,
/// decide what is trusted, but the base must still be plain https so a typo
/// can't bake in a downgrade or a URL that mangles the joined path.
fn hosting_base(v: &Value) -> String {
    let url = v
        .get("baseUrl")
        .and_then(Value::as_str)
        .unwrap_or_else(|| panic!("{HOSTING} needs a baseUrl string"));
    let rest = url
        .strip_prefix("https://")
        .unwrap_or_else(|| panic!("{HOSTING}: baseUrl must start with https://"));
    let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
    let plain = |b: u8| b.is_ascii_alphanumeric() || b"._-/".contains(&b);
    assert!(
        !host.is_empty()
            && host
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b".-".contains(&b))
            && path.bytes().all(plain),
        "{HOSTING}: baseUrl is not a plain https URL"
    );
    url.trim_end_matches('/').to_string()
}

/// `<MAJOR.MINOR.PATCH>-r<N>`, no leading zeros, N >= 1, and not a fleet
/// runtime (those use image version 0.0.0).
fn is_release_runtime_version(rv: &str) -> bool {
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
