//! Bakes the runtime source into the binary for a release build
//! (SNAPOTTER_RELEASE_BUILD=1): the release base URL (from
//! docker/desktop/runtime-hosting.json), the pinned runtime version and the
//! release public keys (docker/desktop/release-keys.json), plus the release
//! updater endpoint. A test build bakes no release keys, runtime base URL or
//! updater endpoint; a fleet-test build reads its overrides at launch instead
//! (src/keys.rs), and can never be a release build.
//!
//! Only the release workflow and build-macos.sh's RELEASE=1 path set
//! SNAPOTTER_RELEASE_BUILD=1. Outside a release build a missing release file
//! is allowed (dev, test and fleet builds), but a file that is present must
//! be valid: one malformed key makes every signature check fail closed, fleet
//! ones included.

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

    // Present release files must be valid even in a test build: one malformed
    // key would make every signature check fail closed.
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
    let baked = baked_source(release, keys, base, version);
    for name in ["SENTRY_DSN", "POSTHOG_HOST", "POSTHOG_KEY"] {
        println!("cargo:rerun-if-env-changed=SNAPOTTER_DESKTOP_{name}");
    }
    let [dsn, posthog_host, posthog_key] =
        report_addresses(release, &|n| env::var(n).ok()).unwrap_or_else(|e| panic!("{e}"));

    println!("cargo:rerun-if-env-changed=SNAPOTTER_DESKTOP_SYMBOLS");
    let symbols = env::var("SNAPOTTER_DESKTOP_SYMBOLS").as_deref() == Ok("1");
    // rustc passes /DEBUG to link.exe on MSVC even with debug = 0 and
    // strip = "symbols", leaving CodeView, VC_FEATURE and POGO entries in the
    // PE debug directory. /DEBUG:NONE drops CodeView and /NOCOFFGRPINFO drops
    // the remaining COFF group entry. A build that keeps its PDB for crash
    // reports needs the CodeView entry, whose GUID pairs the two; it names the
    // PDB without a path.
    if env::var("PROFILE").as_deref() == Ok("release")
        && env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc")
    {
        if symbols {
            println!("cargo:rustc-link-arg=/PDBALTPATH:snapotter-desktop.pdb");
        } else {
            println!("cargo:rustc-link-arg=/DEBUG:NONE");
        }
        println!("cargo:rustc-link-arg=/NOCOFFGRPINFO");
    }

    let out = Path::new(&env::var("OUT_DIR").unwrap()).join("runtime_source.rs");
    fs::write(
        out,
        format!(
            "pub const RELEASE_BASE: &str = {:?};\npub const RELEASE_VERSION: &str = {:?};\npub const RELEASE_KEYS: &[&str] = &{:?};\npub const RELEASE_UPDATE_ENDPOINT: &str = {:?};\npub const SENTRY_DSN: &str = {dsn:?};\npub const POSTHOG_HOST: &str = {posthog_host:?};\npub const POSTHOG_KEY: &str = {posthog_key:?};\n",
            baked.base, baked.version, baked.keys, baked.update_endpoint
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
