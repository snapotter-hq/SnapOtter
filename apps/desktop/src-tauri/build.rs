//! Bakes the runtime source into the binary: the release base URL (from Plan
//! 2's docker/desktop/runtime-hosting.json), the pinned runtime version and
//! the release public keys (docker/desktop/release-keys.json). A fleet-test
//! build reads its overrides at launch instead (src/keys.rs), and can never
//! be a release build.
//!
//! Only the release workflow sets SNAPOTTER_RELEASE_BUILD=1. Without it a
//! missing key or hosting file is allowed (dev and fleet builds), but a file
//! that is present must be valid: one malformed key makes every signature
//! check fail closed, fleet ones included.

use serde_json::Value;
use std::{env, fs, path::Path};

const KEYS: &str = "../../../docker/desktop/release-keys.json";
const HOSTING: &str = "../../../docker/desktop/runtime-hosting.json";
const TARGET: &str = "runtime-target.json";

include!("src/command_names.rs");
include!("src/release_rules.rs");

fn main() {
    println!("cargo:rerun-if-changed={KEYS}");
    println!("cargo:rerun-if-changed={HOSTING}");
    println!("cargo:rerun-if-changed={TARGET}");
    println!("cargo:rerun-if-changed=src/command_names.rs");
    println!("cargo:rerun-if-changed=src/release_rules.rs");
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

    // A present file must be valid even in a test build: one malformed key
    // would make every signature check fail closed.
    let keys = read_json(KEYS)
        .map(|v| release_keys(&v).unwrap_or_else(|e| panic!("{e}")))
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
        if let Some(why) = release_refusal(&keys, &base, &version) {
            panic!("{why}");
        }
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

/// Plan 2's `{"repo": "<owner>/<name>", "repoType": "model", "revision": "main"}`.
fn hosting_base(v: &Value) -> String {
    let part = |s: &str| {
        !s.is_empty()
            && !s.starts_with('.')
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    };
    let repo = v
        .get("repo")
        .and_then(Value::as_str)
        .filter(|r| matches!(r.split_once('/'), Some((o, n)) if part(o) && part(n)))
        .unwrap_or_else(|| panic!("{HOSTING} needs repo as <owner>/<name>"));
    match v.get("repoType") {
        None => {}
        Some(t) if t == "model" => {}
        Some(t) => panic!("{HOSTING}: repoType {t} is not supported, only model"),
    }
    let revision = match v.get("revision") {
        None => "main",
        Some(Value::String(r)) if part(r) => r,
        Some(r) => panic!("{HOSTING}: revision {r} is not a branch or tag name"),
    };
    format!("https://huggingface.co/{repo}/resolve/{revision}")
}
