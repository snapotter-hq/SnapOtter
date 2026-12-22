//! vfkit runs the VM (spec 4.3). These builders follow Plan 2's smoke-vm.sh,
//! which boots the runtime under vfkit v0.6.4, with this plan's sizing and the
//! guest's disk contract (disks.sh, vm-init.sh).
use super::gvproxy::GUEST_MAC;
use super::layout::{unix_url, VmLayout};
use super::unix_http;
use std::ffi::OsString;
use std::io;
use std::path::Path;
use std::time::Duration;

/// console=tty0 comes first because hvc0 only exists once the initrd loads
/// virtio_console: without it /init starts with fds 0 to 2 closed, udevd dies,
/// /dev never moves, and run-init can't open the read-only root's /dev/console
/// (A2's boot loop). panic=0 halts instead of rebooting: Virtualization.framework
/// restarts a guest that resets, so panic=-1 loops forever.
/// arm64.nosve arm64.nosme: on an M4 the guest's 6.1 kernel advertises the
/// sve2 hwcap without sve (the CPU has SME, not SVE), so libx264 picks its
/// SVE code and dies on the first `ptrue` with SIGILL. Hiding both drops the
/// SVE hwcaps; M1 to M3 have neither, so nothing changes there.
pub const BASE_CMDLINE: &str = "console=tty0 console=hvc0 root=LABEL=snapotter-root ro rootfstype=ext4 init=/opt/snapotter-vm/vm-init.sh net.ifnames=0 panic=0 arm64.nosve arm64.nosme";

/// The virtio serial (vfkit's deviceId) of the root, data, swap and env disks,
/// in that order. vm-init.sh finds each disk by these, never by vda order.
pub const SERIALS: [&str; 4] = [
    "snapotter-root",
    "snapotter-data",
    "snapotter-swap",
    "snapotter-env",
];

/// The vsock port stop_listener.py listens on.
const CONTROL_VSOCK_PORT: u32 = 6;

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct BootFlags {
    pub format_data: bool,
    pub test_control: bool,
    pub test_ignore_stop: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VmSize {
    pub memory_mib: u64,
    pub cpus: u32,
}

/// Only flags go here. Every user on the Mac can read vfkit's arguments in
/// ps, so the launch environment travels on the read-only snapotter-env disk.
pub fn kernel_cmdline(flags: BootFlags) -> String {
    let mut line = String::from(BASE_CMDLINE);
    for (on, flag) in [
        (flags.format_data, "snapotter.format_data=1"),
        (flags.test_control, "snapotter.test_control=1"),
        (flags.test_ignore_stop, "snapotter.test_ignore_stop=1"),
    ] {
        if on {
            line.push(' ');
            line.push_str(flag);
        }
    }
    line
}

/// vfkit's arguments. `console_log` is the core's runtime log (Plan 3's
/// BootRequest.log_path): vm-init, s6 and the API all print to the guest
/// console. There is deliberately no launch-env parameter. Callers must run
/// `VmLayout::check_vfkit_safe` first, since vfkit splits options on commas.
pub fn args(
    layout: &VmLayout,
    runtime_version: &str,
    size: VmSize,
    flags: BootFlags,
    console_log: &Path,
) -> Vec<OsString> {
    let devices = [
        format!(
            "virtio-blk,path={},readonly,deviceId={}",
            layout.rootfs(runtime_version).display(),
            SERIALS[0]
        ),
        format!(
            "virtio-blk,path={},deviceId={}",
            layout.data_img().display(),
            SERIALS[1]
        ),
        format!(
            "virtio-blk,path={},deviceId={}",
            layout.swap_img().display(),
            SERIALS[2]
        ),
        format!(
            "virtio-blk,path={},readonly,deviceId={}",
            layout.env_img().display(),
            SERIALS[3]
        ),
        format!(
            "virtio-net,unixSocketPath={},mac={GUEST_MAC}",
            layout.socket("net.sock").display()
        ),
        format!("virtio-serial,logFilePath={}", console_log.display()),
        "virtio-rng".to_string(),
        format!(
            "virtio-vsock,port={CONTROL_VSOCK_PORT},socketURL={},connect",
            layout.socket("control.sock").display()
        ),
    ];
    let mut out: Vec<OsString> = vec![
        "--cpus".into(),
        size.cpus.to_string().into(),
        "--memory".into(),
        size.memory_mib.to_string().into(),
        "--bootloader".into(),
        format!(
            "linux,kernel={},initrd={},cmdline=\"{}\"",
            layout.kernel(runtime_version).display(),
            layout.initrd(runtime_version).display(),
            kernel_cmdline(flags)
        )
        .into(),
    ];
    for device in devices {
        out.push("--device".into());
        out.push(device.into());
    }
    out.extend([
        "--restful-uri".into(),
        unix_url("unix", &layout.socket("vfkit.sock")).into(),
        "--pidfile".into(),
        layout.vfkit_pidfile().into(),
    ]);
    out
}

/// Asks vfkit to pull the plug. The reply can get lost when vfkit exits first
/// (A2), so callers judge by whether vfkit exits, not by this status.
pub fn hard_stop(layout: &VmLayout) -> io::Result<u16> {
    unix_http::request(
        &layout.socket("vfkit.sock"),
        "POST",
        "/vm/state",
        r#"{"state":"HardStop"}"#,
        Duration::from_secs(3),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::{BackendKind, HostArch, HostFacts, HostOs, InstallFormat};
    use crate::launch_env::{self, LaunchInputs};
    use crate::ports::Ports;
    use std::path::{Path, PathBuf};

    fn layout() -> VmLayout {
        VmLayout {
            root: PathBuf::from("/S/vm"),
            run: PathBuf::from("/S/vm/run"),
        }
    }

    fn all_flags() -> BootFlags {
        BootFlags {
            format_data: true,
            test_control: true,
            test_ignore_stop: true,
        }
    }

    fn strings(args: Vec<OsString>) -> Vec<String> {
        args.into_iter().map(|a| a.into_string().unwrap()).collect()
    }

    #[test]
    fn the_command_line_carries_flags_and_never_the_environment() {
        assert_eq!(kernel_cmdline(BootFlags::default()), BASE_CMDLINE);
        assert_eq!(
            kernel_cmdline(all_flags()),
            format!("{BASE_CMDLINE} snapotter.format_data=1 snapotter.test_control=1 snapotter.test_ignore_stop=1")
        );
        // Plan 2's macOS guest contract, word for word (smoke-vm.sh's CMDLINE).
        assert_eq!(
            BASE_CMDLINE,
            "console=tty0 console=hvc0 root=LABEL=snapotter-root ro rootfstype=ext4 init=/opt/snapotter-vm/vm-init.sh net.ifnames=0 panic=0 arm64.nosve arm64.nosme"
        );
    }

    #[test]
    fn args_attach_four_disks_by_serial_with_root_and_env_read_only() {
        let size = VmSize {
            memory_mib: 8192,
            cpus: 8,
        };
        let got = strings(args(
            &layout(),
            "0.0.0-r2",
            size,
            BootFlags::default(),
            Path::new("/S/logs/runtime.log"),
        ));
        let expected = [
            "--cpus".to_string(),
            "8".into(),
            "--memory".into(),
            "8192".into(),
            "--bootloader".into(),
            format!("linux,kernel=/S/vm/runtimes/0.0.0-r2/kernel,initrd=/S/vm/runtimes/0.0.0-r2/initrd,cmdline=\"{BASE_CMDLINE}\""),
            "--device".into(),
            "virtio-blk,path=/S/vm/runtimes/0.0.0-r2/rootfs.img,readonly,deviceId=snapotter-root".into(),
            "--device".into(),
            "virtio-blk,path=/S/vm/data.img,deviceId=snapotter-data".into(),
            "--device".into(),
            "virtio-blk,path=/S/vm/swap.img,deviceId=snapotter-swap".into(),
            "--device".into(),
            "virtio-blk,path=/S/vm/run/env.img,readonly,deviceId=snapotter-env".into(),
            "--device".into(),
            "virtio-net,unixSocketPath=/S/vm/run/net.sock,mac=5a:94:ef:e4:0c:ee".into(),
            "--device".into(),
            "virtio-serial,logFilePath=/S/logs/runtime.log".into(),
            "--device".into(),
            "virtio-rng".into(),
            "--device".into(),
            "virtio-vsock,port=6,socketURL=/S/vm/run/control.sock,connect".into(),
            "--restful-uri".into(),
            "unix:///S/vm/run/vfkit.sock".into(),
            "--pidfile".into(),
            "/S/vm/run/vfkit.pid".into(),
        ];
        assert_eq!(got, expected);
    }

    #[test]
    fn boot_flags_reach_the_bootloader_cmdline() {
        let size = VmSize {
            memory_mib: 4608,
            cpus: 4,
        };
        let got = strings(args(
            &layout(),
            "0.0.0-r2",
            size,
            all_flags(),
            Path::new("/S/logs/runtime.log"),
        ));
        assert_eq!(
            got[5],
            format!(
                "linux,kernel=/S/vm/runtimes/0.0.0-r2/kernel,initrd=/S/vm/runtimes/0.0.0-r2/initrd,cmdline=\"{}\"",
                kernel_cmdline(all_flags())
            )
        );
    }

    #[test]
    fn no_launch_env_key_or_value_reaches_the_argv() {
        let ports = Ports {
            app: 41349,
            pg: 42100,
            redis: 42200,
        };
        let token = "c0ffee".repeat(10) + "beef";
        let instance_id = "9b2e4d61-7c3a-4f0e-a5d8-1e6f2b9c0a73";
        let env = launch_env::build(&LaunchInputs {
            ports: &ports,
            token: &token,
            instance_id,
            analytics_off: true,
            telemetry_killed: false,
            bind_loopback: false,
            facts: HostFacts {
                os: HostOs::Darwin,
                arch: HostArch::Arm64,
                ram_bytes: 17_179_869_184,
                cpus: 10,
            },
            free_disk_bytes: 123_456_789_012,
            kind: BackendKind::VzVfkit,
            format: Some(InstallFormat::Dmg),
        });
        assert_eq!(env.get("SNAPOTTER_DESKTOP_TOKEN"), Some(token.as_str()));
        let size = VmSize {
            memory_mib: 8192,
            cpus: 8,
        };
        let argv = strings(args(
            &layout(),
            "0.0.0-r2",
            size,
            all_flags(),
            Path::new("/S/logs/runtime.log"),
        ))
        .join("\n");
        for (key, value) in env.iter() {
            assert!(!argv.contains(key), "{key} reached vfkit's argv");
            // Short values ("1", "off") occur by chance and "arm64" is in the
            // kernel's arm64.* options; the ports, ids and the token are long
            // enough to mean a leak.
            if value.len() >= 5 && value != "arm64" {
                assert!(
                    !argv.contains(value),
                    "the value of {key} reached vfkit's argv"
                );
            }
        }
        assert!(
            !argv.contains(&token[..16]),
            "part of the token reached vfkit's argv"
        );
    }

    /// Plan 2's macOS guest overlay, or None while this tree doesn't carry it
    /// yet (it lands on feat/desktop-runtime first).
    fn guest_overlay() -> Option<PathBuf> {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../docker/desktop/overlay/macos-arm64/opt/snapotter-vm");
        if dir.is_dir() {
            return Some(dir);
        }
        eprintln!(
            "skipped the guest contract: {} is not in this tree",
            dir.display()
        );
        None
    }

    #[test]
    fn serials_fit_virtio_and_match_the_guest() {
        for serial in SERIALS {
            assert!(
                serial.len() <= 20,
                "virtio-blk serials hold 20 bytes: {serial}"
            );
        }
        let Some(dir) = guest_overlay() else {
            return;
        };
        let read = |name: &str| {
            std::fs::read_to_string(dir.join(name)).unwrap_or_else(|e| panic!("{name}: {e}"))
        };
        let (init, disks, listener) = (
            read("vm-init.sh"),
            read("disks.sh"),
            read("stop_listener.py"),
        );
        for serial in SERIALS {
            assert!(
                init.contains(&format!("disk_by_serial {serial}")),
                "vm-init.sh doesn't look for {serial}"
            );
        }
        // swap_disk_ok refuses any disk but this serial, so the names must agree.
        assert!(disks.contains(&format!("= {}", SERIALS[2])));
        assert!(init.contains("snapotter.format_data=1"));
        assert!(listener.contains("snapotter.test_control=1"));
        assert!(listener.contains("snapotter.test_ignore_stop=1"));
    }
}
