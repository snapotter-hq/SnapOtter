//! Where the runtime comes from and which keys sign it (plan §1.2 step 1).
//! build.rs bakes the release values only in a release build
//! (SNAPOTTER_RELEASE_BUILD=1) and leaves them empty in a test build. A
//! `fleet-test` build reads its own base, version and test key at launch
//! (plan §1.5). Code that reads a `SNAPOTTER_TEST_*` variable exists only in
//! `fleet-test` items.

use crate::reporting::{Dsn, PostHog, Sinks};

include!(concat!(env!("OUT_DIR"), "/runtime_source.rs"));

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RuntimeSource {
    pub base: String,
    pub version: String,
    /// Tauri-format public keys: current and next in a release build; a
    /// fleet-test build trusts only its test key. manifest::verify_signature
    /// picks the signer by key id.
    pub pubkeys: Vec<String>,
    pub allow_http: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourceConfigError {
    pub code: &'static str,
    pub detail: String,
}

/// Compiled into fleet-test builds only; check-release-binary.sh fails a
/// release bundle that contains it.
#[cfg(feature = "fleet-test")]
pub const FLEET_MARKER: Option<&str> = Some("snapotter-fleet-test-build");
#[cfg(not(feature = "fleet-test"))]
pub const FLEET_MARKER: Option<&str> = None;

pub fn window_title() -> String {
    match FLEET_MARKER {
        Some(marker) => {
            // Keeps the marker's bytes in any binary that sets the title, so
            // check-release-binary.sh can find them even if nothing logs it.
            std::hint::black_box(marker);
            "SnapOtter (fleet test)".to_string()
        }
        None => "SnapOtter".to_string(),
    }
}

fn release_source() -> RuntimeSource {
    RuntimeSource {
        base: RELEASE_BASE.to_string(),
        version: RELEASE_VERSION.to_string(),
        pubkeys: RELEASE_KEYS.iter().map(|k| k.to_string()).collect(),
        allow_http: false,
    }
}

/// The overrides of plan §1.5, from any lookup (the process environment in
/// the app, a map in tests).
#[cfg(feature = "fleet-test")]
pub fn fleet_source(
    get: &dyn Fn(&str) -> Option<String>,
) -> Result<RuntimeSource, SourceConfigError> {
    let need = |name: &'static str| {
        get(name)
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .ok_or(SourceConfigError {
                code: "fleet_env_missing",
                detail: name.to_string(),
            })
    };
    let mut src = release_source();
    src.base = need("SNAPOTTER_TEST_RUNTIME_BASE")?;
    src.version = need("SNAPOTTER_TEST_RUNTIME_VERSION")?;
    src.pubkeys.push(need("SNAPOTTER_TEST_PUBKEY")?);
    src.allow_http = true;
    Ok(src)
}

/// The runtime version for Copy Diagnostics: the source's version when it
/// resolved, otherwise the pinned runtime-target version baked at build time.
/// Test builds have no runtime source but still need this in diagnostics.
pub fn diagnostic_version(source: &Result<RuntimeSource, SourceConfigError>) -> String {
    source
        .as_ref()
        .map(|s| s.version.clone())
        .unwrap_or_else(|_| RELEASE_VERSION.to_string())
}

pub fn runtime_source() -> Result<RuntimeSource, SourceConfigError> {
    #[cfg(feature = "fleet-test")]
    {
        fleet_source(&|name| std::env::var(name).ok())
    }
    #[cfg(not(feature = "fleet-test"))]
    {
        let src = release_source();
        if src.base.is_empty() {
            return Err(SourceConfigError {
                code: "no_runtime_source",
                detail: "this is not a release build, so it has no release runtime base".into(),
            });
        }
        Ok(src)
    }
}

/// Where this build sends crash reports and usage data. Only a release build
/// that was given the addresses has any (build.rs), so dev, test and dry-run
/// builds have nowhere to send.
pub fn report_sinks() -> Sinks {
    #[cfg(feature = "fleet-test")]
    {
        fleet_sinks(&|name| std::env::var(name).ok())
    }
    #[cfg(not(feature = "fleet-test"))]
    {
        sinks(SENTRY_DSN, POSTHOG_HOST, POSTHOG_KEY, "production")
    }
}

fn sinks(dsn: &str, host: &str, key: &str, environment: &'static str) -> Sinks {
    Sinks {
        sentry: Dsn::parse(dsn),
        posthog: (!host.is_empty() && !key.is_empty()).then(|| PostHog {
            host: host.trim_end_matches('/').to_string(),
            key: key.to_string(),
        }),
        environment,
    }
}

/// A fleet-test build reports to a stub or a test project, never production.
#[cfg(feature = "fleet-test")]
pub fn fleet_sinks(get: &dyn Fn(&str) -> Option<String>) -> Sinks {
    let value = |name| get(name).unwrap_or_default().trim().to_string();
    sinks(
        &value("SNAPOTTER_TEST_SENTRY_DSN"),
        &value("SNAPOTTER_TEST_POSTHOG_HOST"),
        &value("SNAPOTTER_TEST_POSTHOG_KEY"),
        "test",
    )
}

/// Where Copy Diagnostics and the fleet harness can find the session.
#[cfg(feature = "fleet-test")]
pub fn session_file() -> Option<std::path::PathBuf> {
    std::env::var_os("SNAPOTTER_TEST_SESSION_FILE").map(std::path::PathBuf::from)
}

#[cfg(not(feature = "fleet-test"))]
pub fn session_file() -> Option<std::path::PathBuf> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(feature = "fleet-test")]
    use base64::{engine::general_purpose::STANDARD, Engine};

    #[test]
    fn a_test_build_has_nowhere_to_send_reports() {
        assert_eq!((SENTRY_DSN, POSTHOG_HOST, POSTHOG_KEY), ("", "", ""));
        let none = sinks("", "https://h", "", "production");
        assert!(none.sentry.is_none() && none.posthog.is_none());
        let both = sinks("https://k@h/1", "https://h/", "phc", "production");
        assert!(both.sentry.is_some());
        assert_eq!(both.posthog.unwrap().host, "https://h");
    }

    #[cfg(feature = "fleet-test")]
    #[test]
    fn a_fleet_build_reports_only_where_its_environment_says() {
        assert!(fleet_sinks(&|_| None).sentry.is_none());
        let s = fleet_sinks(&|name| {
            (name == "SNAPOTTER_TEST_SENTRY_DSN").then(|| "http://k@127.0.0.1:9/1".into())
        });
        assert!(s.sentry.is_some());
        assert_eq!(s.environment, "test");
    }

    #[cfg(not(feature = "fleet-test"))]
    #[test]
    fn a_normal_build_has_no_fleet_marker_and_never_allows_http() {
        assert_eq!(FLEET_MARKER, None);
        assert_eq!(window_title(), "SnapOtter");
        assert!(session_file().is_none());
        // cargo test builds without SNAPOTTER_RELEASE_BUILD=1, so it is a test
        // build: no release base, keys or updater endpoint are baked in.
        assert!(RELEASE_BASE.is_empty());
        assert!(RELEASE_KEYS.is_empty());
        assert!(RELEASE_UPDATE_ENDPOINT.is_empty());
        let e = runtime_source().unwrap_err();
        assert_eq!(e.code, "no_runtime_source");
        let src = release_source();
        assert!(src.base.is_empty());
        assert!(src.pubkeys.is_empty());
        assert!(!src.allow_http);
    }

    #[cfg(not(feature = "fleet-test"))]
    #[test]
    fn a_test_build_keeps_its_runtime_version_for_diagnostics() {
        let source = runtime_source();
        assert!(source.is_err());
        assert!(!RELEASE_VERSION.is_empty());
        assert_eq!(diagnostic_version(&source), RELEASE_VERSION);
    }

    #[test]
    fn a_test_build_bakes_an_empty_release_key_list() {
        assert!(RELEASE_KEYS.is_empty());
        assert_eq!(release_source().pubkeys, RELEASE_KEYS);
        assert!(!release_source().allow_http);
    }

    #[cfg(feature = "fleet-test")]
    fn keypair() -> (String, minisign::SecretKey) {
        let kp = minisign::KeyPair::generate_unencrypted_keypair().unwrap();
        (STANDARD.encode(kp.pk.to_box().unwrap().to_string()), kp.sk)
    }

    #[cfg(feature = "fleet-test")]
    fn lookup(
        base: Option<&'static str>,
        version: Option<&'static str>,
        key: Option<String>,
    ) -> impl Fn(&str) -> Option<String> {
        move |name: &str| match name {
            "SNAPOTTER_TEST_RUNTIME_BASE" => base.map(str::to_string),
            "SNAPOTTER_TEST_RUNTIME_VERSION" => version.map(str::to_string),
            "SNAPOTTER_TEST_PUBKEY" => key.clone(),
            _ => None,
        }
    }

    #[cfg(feature = "fleet-test")]
    #[test]
    fn a_fleet_build_needs_all_three_overrides() {
        let base = Some("http://127.0.0.1:18400");
        let version = Some("0.0.0-r1");
        let key = Some("a2V5".to_string());
        let src = fleet_source(&lookup(base, version, key.clone())).unwrap();
        assert!(src.allow_http);
        assert_eq!(src.base, "http://127.0.0.1:18400");
        assert_eq!(src.version, "0.0.0-r1");
        assert!(RELEASE_KEYS.is_empty());
        assert_eq!(src.pubkeys, vec![key.clone().unwrap()]);

        for (b, v, k, missing) in [
            (None, version, key.clone(), "SNAPOTTER_TEST_RUNTIME_BASE"),
            (base, None, key.clone(), "SNAPOTTER_TEST_RUNTIME_VERSION"),
            (base, version, None, "SNAPOTTER_TEST_PUBKEY"),
            (
                base,
                version,
                Some("  \n".to_string()),
                "SNAPOTTER_TEST_PUBKEY",
            ),
        ] {
            let e = fleet_source(&lookup(b, v, k)).unwrap_err();
            assert_eq!(e.code, "fleet_env_missing");
            assert_eq!(e.detail, missing);
        }
        assert_eq!(window_title(), "SnapOtter (fleet test)");
        assert_eq!(FLEET_MARKER, Some("snapotter-fleet-test-build"));
    }

    #[cfg(feature = "fleet-test")]
    #[test]
    fn a_fleet_build_trims_what_it_reads() {
        let key = format!("{}\n", keypair().0);
        let src = fleet_source(&lookup(
            Some(" http://192.168.0.248:18400 \n"),
            Some("0.0.0-r1\n"),
            Some(key.clone()),
        ))
        .unwrap();
        assert_eq!(src.base, "http://192.168.0.248:18400");
        assert_eq!(src.version, "0.0.0-r1");
        assert_eq!(src.pubkeys.last().unwrap(), key.trim());
    }

    /// A throwaway key made here, as test-sign.sh does for the fleet: the
    /// manifest it signs verifies against the fleet source's key list, which
    /// picks the signer by key id.
    #[cfg(feature = "fleet-test")]
    #[test]
    fn a_manifest_signed_by_the_fleet_key_verifies() {
        let (pk, sk) = keypair();
        let rv = "0.0.0-r1";
        let src =
            fleet_source(&lookup(Some("http://127.0.0.1:18400"), Some(rv), Some(pk))).unwrap();
        let data = crate::manifest::tests::sample(rv).replace("2.3.0", "0.0.0");
        let data = data.replace(
            "\"min_shell_version\": \"0.1.0\"",
            "\"min_shell_version\": \"0.0.0\"",
        );
        let sig =
            minisign::sign(None, &sk, std::io::Cursor::new(data.as_bytes()), None, None).unwrap();
        let sig = STANDARD.encode(sig.to_string());
        let m = crate::manifest::verify_and_parse(
            data.as_bytes(),
            &sig,
            &src.pubkeys,
            &src.version,
            env!("CARGO_PKG_VERSION"),
        )
        .unwrap();
        assert_eq!(m.runtime_version, rv);

        let (other, _) = keypair();
        let wrong = fleet_source(&lookup(
            Some("http://127.0.0.1:18400"),
            Some(rv),
            Some(other),
        ))
        .unwrap();
        let e =
            crate::manifest::verify_signature(data.as_bytes(), &sig, &wrong.pubkeys).unwrap_err();
        assert!(e.detail.contains("signed by unknown key"), "{}", e.detail);
    }
}
