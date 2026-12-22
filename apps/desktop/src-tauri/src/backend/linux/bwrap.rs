//! The bubblewrap command line (spec §4.4 as spike A6 ran it, plus this
//! plan's /tmp, --disable-userns, --new-session and resolv.conf changes).
//! Everything the shell picks per launch goes in the launch env through
//! --ro-bind-data, never on this command line, which any local user can read
//! in /proc.

use std::ffi::OsString;
use std::path::PathBuf;

/// bwrap writes {"child-pid": N} and later {"exit-code": N} here.
pub const STATUS_FD: i32 = 3;
/// The launch env arrives on this fd and appears at LAUNCH_ENV_PATH.
pub const ENV_FD: i32 = 4;
pub const LAUNCH_ENV_PATH: &str = "/run/snapotter/launch.env";
pub const INIT: &str = "/usr/local/bin/desktop-linux-init.sh";
/// `ubuntu` in the amd64 image, which initdb needs a passwd entry for (A6).
pub const SANDBOX_UID: &str = "1000";
const SHM_BYTES: &str = "1073741824";

pub struct SandboxSpec {
    pub runtime: PathBuf,
    pub data: PathBuf,
    pub tmp: PathBuf,
    pub dev_binds: Vec<PathBuf>,
    /// (host path, sandbox path), bound read-only after /run exists.
    pub ro_binds: Vec<(PathBuf, PathBuf)>,
    pub command: Vec<String>,
}

fn os(items: &[&str]) -> Vec<OsString> {
    items.iter().map(OsString::from).collect()
}

pub fn bwrap_args(spec: &SandboxSpec) -> Vec<OsString> {
    let fd = |n: i32| OsString::from(n.to_string());
    let mut a = os(&[
        "--unshare-user",
        "--unshare-pid",
        "--unshare-ipc",
        "--unshare-uts",
        "--uid",
        SANDBOX_UID,
        "--gid",
        SANDBOX_UID,
        "--disable-userns",
        "--hostname",
        "snapotter",
    ]);
    a.extend([
        OsString::from("--ro-bind"),
        spec.runtime.clone().into(),
        "/".into(),
    ]);
    a.extend([
        OsString::from("--bind"),
        spec.data.clone().into(),
        "/data".into(),
    ]);
    // OCR's memory gate reads cgroup limits through /sys and fails closed
    // without them (spec §4.4).
    a.extend(os(&[
        "--proc",
        "/proc",
        "--dev",
        "/dev",
        "--ro-bind",
        "/sys",
        "/sys",
    ]));
    a.extend([
        OsString::from("--bind"),
        spec.tmp.clone().into(),
        "/tmp".into(),
    ]);
    // resolv.conf after the /run tmpfs: on Ubuntu it's a symlink into
    // /run/systemd/resolve, and bwrap resolves the source on the host.
    a.extend(os(&[
        "--tmpfs", "/run", "--size", SHM_BYTES, "--tmpfs", "/dev/shm",
    ]));
    a.extend(os(&[
        "--ro-bind-try",
        "/etc/resolv.conf",
        "/etc/resolv.conf",
    ]));
    a.extend([
        OsString::from("--ro-bind-data"),
        fd(ENV_FD),
        LAUNCH_ENV_PATH.into(),
    ]);
    for d in &spec.dev_binds {
        a.extend([
            OsString::from("--dev-bind"),
            d.clone().into(),
            d.clone().into(),
        ]);
    }
    for (src, dst) in &spec.ro_binds {
        a.extend([
            OsString::from("--ro-bind"),
            src.clone().into(),
            dst.clone().into(),
        ]);
    }
    // --new-session: setsid, so nothing in the sandbox can push input into
    // the launching terminal with TIOCSTI (CVE-2017-5226).
    // --as-pid-1: the child-pid bwrap reports is then the init, which handles
    // SIGTERM. Without it the signal reaches bwrap's reaper and is dropped (A6).
    a.extend(os(&[
        "--clearenv",
        "--chdir",
        "/",
        "--die-with-parent",
        "--new-session",
        "--as-pid-1",
    ]));
    a.extend([OsString::from("--json-status-fd"), fd(STATUS_FD)]);
    a.extend(spec.command.iter().map(OsString::from));
    a
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::{BackendKind, HostArch, HostFacts, HostOs, InstallFormat};
    use crate::launch_env::{self, LaunchInputs};
    use crate::ports::Ports;

    fn spec(dev: Vec<PathBuf>, ro: Vec<(PathBuf, PathBuf)>) -> SandboxSpec {
        SandboxSpec {
            runtime: "/r/runtimes/0.0.0-r1".into(),
            data: "/r/data".into(),
            tmp: "/r/tmp".into(),
            dev_binds: dev,
            ro_binds: ro,
            command: vec![INIT.to_string()],
        }
    }

    fn strings(args: &[OsString]) -> Vec<String> {
        args.iter()
            .map(|a| a.to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn the_command_line_is_a6s_plus_this_plans_changes() {
        let got = strings(&bwrap_args(&spec(vec![], vec![])));
        let want: Vec<&str> = vec![
            "--unshare-user",
            "--unshare-pid",
            "--unshare-ipc",
            "--unshare-uts",
            "--uid",
            "1000",
            "--gid",
            "1000",
            "--disable-userns",
            "--hostname",
            "snapotter",
            "--ro-bind",
            "/r/runtimes/0.0.0-r1",
            "/",
            "--bind",
            "/r/data",
            "/data",
            "--proc",
            "/proc",
            "--dev",
            "/dev",
            "--ro-bind",
            "/sys",
            "/sys",
            "--bind",
            "/r/tmp",
            "/tmp",
            "--tmpfs",
            "/run",
            "--size",
            "1073741824",
            "--tmpfs",
            "/dev/shm",
            "--ro-bind-try",
            "/etc/resolv.conf",
            "/etc/resolv.conf",
            "--ro-bind-data",
            "4",
            "/run/snapotter/launch.env",
            "--clearenv",
            "--chdir",
            "/",
            "--die-with-parent",
            "--new-session",
            "--as-pid-1",
            "--json-status-fd",
            "3",
            "/usr/local/bin/desktop-linux-init.sh",
        ];
        assert_eq!(got, want);
    }

    /// TIOCSTI (CVE-2017-5226): without a new session, the sandbox can push
    /// keystrokes into the terminal that launched the shell.
    #[test]
    fn the_sandbox_gets_its_own_session() {
        let got = strings(&bwrap_args(&spec(vec![], vec![])));
        assert!(got.iter().any(|a| a == "--new-session"));
    }

    #[test]
    fn gpu_binds_come_after_the_mounts_they_need() {
        let got = strings(&bwrap_args(&spec(
            vec!["/dev/nvidiactl".into(), "/dev/nvidia0".into()],
            vec![(
                "/lib/x86_64-linux-gnu/libcuda.so.1".into(),
                "/run/host-gpu/lib/libcuda.so.1".into(),
            )],
        )));
        let at = |s: &str| got.iter().position(|a| a == s).unwrap();
        assert!(at("/dev/nvidia0") > at("/dev"));
        assert!(at("/run/host-gpu/lib/libcuda.so.1") > at("/run"));
        assert_eq!(got[at("/dev/nvidiactl") - 1], "--dev-bind");
        assert!(at("--clearenv") > at("/run/host-gpu/lib/libcuda.so.1"));
    }

    #[test]
    fn the_fd_numbers_match_what_spawn_wires() {
        let got = strings(&bwrap_args(&spec(vec![], vec![])));
        let at = |s: &str| got.iter().position(|a| a == s).unwrap();
        assert_eq!(got[at("--ro-bind-data") + 1], ENV_FD.to_string());
        assert_eq!(got[at("--json-status-fd") + 1], STATUS_FD.to_string());
    }

    #[test]
    fn no_launch_env_value_reaches_the_command_line() {
        let ports = Ports {
            app: 1349,
            pg: 20001,
            redis: 20002,
        };
        let token = "c0ffee".repeat(10) + "abcd";
        let env = launch_env::build(&LaunchInputs {
            ports: &ports,
            token: &token,
            instance_id: "3f1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d41",
            analytics_off: true,
            telemetry_killed: false,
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
        });
        assert_eq!(env.get("SNAPOTTER_DESKTOP_TOKEN"), Some(token.as_str()));
        let got = strings(&bwrap_args(&spec(
            vec!["/dev/nvidiactl".into()],
            vec![(
                "/usr/bin/nvidia-smi".into(),
                "/run/host-gpu/bin/nvidia-smi".into(),
            )],
        )));
        // The fd operands are small numbers that a numeric value such as
        // CONCURRENT_JOBS can equal without anything leaking.
        let fd_operand = |i: usize| {
            i > 0 && matches!(got[i - 1].as_str(), "--ro-bind-data" | "--json-status-fd")
        };
        for (key, value) in env.iter() {
            for (i, arg) in got.iter().enumerate() {
                assert!(!arg.contains(&format!("{key}=")), "{key} is in argv");
                if !fd_operand(i) {
                    assert_ne!(arg, value, "{key}'s value is in argv");
                }
                // Short values ("1", "off") occur inside unrelated arguments;
                // the token, the instance id and paths are all longer.
                if value.len() >= 8 {
                    assert!(!arg.contains(value), "{key}'s value is in argv");
                }
            }
        }
    }
}
