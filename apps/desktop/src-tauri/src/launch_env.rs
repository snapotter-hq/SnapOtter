//! The runtime's launch environment, the same for every backend (plan §1.3).
//! A backend passes it on unchanged and never on a command line: it holds the
//! session token, and other users can read any process's argv.

use std::collections::BTreeMap;
use std::fmt;

use crate::backend::{BackendKind, HostFacts, InstallFormat};
use crate::ports::Ports;

#[derive(Clone, Default, PartialEq, Eq)]
pub struct LaunchEnv(BTreeMap<String, String>);

pub struct LaunchInputs<'a> {
    pub ports: &'a Ports,
    pub token: &'a str,
    pub instance_id: &'a str,
    pub analytics_off: bool,
    pub bind_loopback: bool,
    pub facts: HostFacts,
    pub free_disk_bytes: u64,
    pub kind: BackendKind,
    pub format: Option<InstallFormat>,
}

impl LaunchEnv {
    pub fn insert(&mut self, key: &str, value: &str) -> Result<(), String> {
        let key_ok = key
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_uppercase() || c == '_')
            && key
                .chars()
                .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_');
        if !key_ok {
            return Err(format!("bad key {key}"));
        }
        if value.contains(['\0', '\n', '\r']) {
            return Err(format!("{key} has a newline or NUL"));
        }
        self.0.insert(key.to_string(), value.to_string());
        Ok(())
    }

    pub fn get(&self, key: &str) -> Option<&str> {
        self.0.get(key).map(String::as_str)
    }

    pub fn iter(&self) -> impl Iterator<Item = (&str, &str)> {
        self.0.iter().map(|(k, v)| (k.as_str(), v.as_str()))
    }

    /// `export KEY='value'` lines for a POSIX shell to source from a file or
    /// a pipe. Never splice the result into a command line (`sh -c`, a kernel
    /// command line): argv is visible to other users.
    pub fn to_sh(&self) -> String {
        self.iter()
            .map(|(k, v)| format!("export {k}='{}'\n", v.replace('\'', "'\\''")))
            .collect()
    }
}

/// Keys only, so a log line or panic can't print the session token.
impl fmt::Debug for LaunchEnv {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_list().entries(self.0.keys()).finish()
    }
}

pub fn build(i: &LaunchInputs<'_>) -> LaunchEnv {
    let mut env = LaunchEnv::default();
    let mut set = |k: &str, v: &str| {
        env.insert(k, v)
            .expect("launch env keys and values are fixed-form")
    };
    set("SNAPOTTER_DESKTOP", "1");
    // The image sets it too; pinned because the desktop guard relies on CORS
    // never answering a preflight before it (Plan 1 B3 review).
    set("NODE_ENV", "production");
    set("AUTH_ENABLED", "false");
    if i.bind_loopback {
        set("HOST", "127.0.0.1");
    }
    set("PORT", &i.ports.app.to_string());
    set("SNAPOTTER_DESKTOP_TOKEN", i.token);
    set("SNAPOTTER_INSTANCE_ID", i.instance_id);
    if i.analytics_off {
        set("SNAPOTTER_ANALYTICS_DEFAULT", "off");
    }
    set("EMBEDDED_PG_PORT", &i.ports.pg.to_string());
    set("EMBEDDED_REDIS_PORT", &i.ports.redis.to_string());
    set("EMBEDDED_DB_PASSWORDS", "1");
    // Results outlive a relaunch (decided 2026-11-10); /tmp is wiped.
    set("WORKSPACE_PATH", "/data/workspace");
    set("SNAPOTTER_HOST_OS", i.facts.os.as_env());
    set("SNAPOTTER_HOST_ARCH", i.facts.arch.as_env());
    if let Some(format) = i.format {
        set("SNAPOTTER_INSTALL_FORMAT", format.as_env());
    }
    set("SNAPOTTER_RUNTIME_BACKEND", i.kind.as_env());
    // Decimal GB, the unit the API buckets (desktop-host-info.ts).
    set(
        "SNAPOTTER_HOST_RAM_GB",
        &((i.facts.ram_bytes as f64 / 1e9).round() as u64).to_string(),
    );
    set("SNAPOTTER_HOST_CPUS", &i.facts.cpus.to_string());
    set(
        "SNAPOTTER_HOST_FREE_DISK_GB",
        &(i.free_disk_bytes / 1_000_000_000).to_string(),
    );
    env
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::{BackendKind, HostArch, HostFacts, HostOs, InstallFormat};
    use crate::ports::Ports;

    fn inputs<'a>(ports: &'a Ports) -> LaunchInputs<'a> {
        LaunchInputs {
            ports,
            token: "ab".repeat(32).leak(),
            instance_id: "3f1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d41",
            analytics_off: true,
            bind_loopback: true,
            facts: HostFacts {
                os: HostOs::Linux,
                arch: HostArch::Amd64,
                ram_bytes: 16_491_446_272,
                cpus: 12,
            },
            free_disk_bytes: 45_910_441_472,
            kind: BackendKind::Bwrap,
            format: Some(InstallFormat::Deb),
        }
    }

    #[test]
    fn the_linux_env_is_exactly_plan_section_1_3() {
        let ports = Ports {
            app: 1349,
            pg: 20100,
            redis: 20200,
        };
        let env = build(&inputs(&ports));
        let got: Vec<(&str, &str)> = env.iter().collect();
        assert_eq!(
            got,
            vec![
                ("AUTH_ENABLED", "false"),
                ("EMBEDDED_DB_PASSWORDS", "1"),
                ("EMBEDDED_PG_PORT", "20100"),
                ("EMBEDDED_REDIS_PORT", "20200"),
                ("HOST", "127.0.0.1"),
                ("NODE_ENV", "production"),
                ("PORT", "1349"),
                ("SNAPOTTER_ANALYTICS_DEFAULT", "off"),
                ("SNAPOTTER_DESKTOP", "1"),
                (
                    "SNAPOTTER_DESKTOP_TOKEN",
                    "abababababababababababababababababababababababababababababababab"
                ),
                ("SNAPOTTER_HOST_ARCH", "amd64"),
                ("SNAPOTTER_HOST_CPUS", "12"),
                ("SNAPOTTER_HOST_FREE_DISK_GB", "45"),
                ("SNAPOTTER_HOST_OS", "linux"),
                ("SNAPOTTER_HOST_RAM_GB", "16"),
                ("SNAPOTTER_INSTALL_FORMAT", "deb"),
                (
                    "SNAPOTTER_INSTANCE_ID",
                    "3f1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d41"
                ),
                ("SNAPOTTER_RUNTIME_BACKEND", "bwrap"),
                ("WORKSPACE_PATH", "/data/workspace"),
            ]
        );
        assert!(env.iter().all(|(k, _)| k != "PUID" && k != "PGID"));
    }

    #[test]
    fn optional_keys_are_left_out_when_they_dont_apply() {
        let ports = Ports {
            app: 1349,
            pg: 20100,
            redis: 20200,
        };
        let mut i = inputs(&ports);
        i.analytics_off = false;
        i.bind_loopback = false;
        i.format = None;
        let env = build(&i);
        assert_eq!(env.get("HOST"), None);
        assert_eq!(env.get("SNAPOTTER_ANALYTICS_DEFAULT"), None);
        assert_eq!(env.get("SNAPOTTER_INSTALL_FORMAT"), None);
    }

    #[test]
    fn sh_rendering_quotes_every_value() {
        let mut env = LaunchEnv::default();
        env.insert("A", "it's here").unwrap();
        env.insert("B", "$HOME `x`").unwrap();
        assert_eq!(
            env.to_sh(),
            "export A='it'\\''s here'\nexport B='$HOME `x`'\n"
        );
    }

    #[test]
    fn bad_keys_and_multi_line_values_are_refused() {
        let mut env = LaunchEnv::default();
        assert!(env.insert("lower", "x").is_err());
        assert!(env.insert("A", "two\nlines").is_err());
        assert!(env.insert("A", "nul\0").is_err());
    }

    #[test]
    fn debug_output_never_shows_the_token() {
        let ports = Ports {
            app: 1349,
            pg: 20100,
            redis: 20200,
        };
        let shown = format!("{:?}", build(&inputs(&ports)));
        assert!(!shown.contains("abab"));
        assert!(shown.contains("SNAPOTTER_DESKTOP_TOKEN"));
    }
}
