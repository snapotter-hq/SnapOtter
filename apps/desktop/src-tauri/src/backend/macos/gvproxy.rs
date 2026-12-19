//! gvproxy gives the VM NAT and DNS for outbound HTTPS (AI bundle downloads) and
//! forwards the Mac's 127.0.0.1:{port} to the guest API on the same port
//! (spec 3.2 control 3: the Host allowlist pins one port, so there's no remap).
use super::layout::{unix_url, VmLayout};
use std::ffi::OsString;
use std::fs;
use std::io::{self, Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;

pub const GUEST_IP: &str = "192.168.127.2";
/// vfkit gives the guest's virtio-net device this MAC, and the static lease in
/// CONFIG_YAML hands it GUEST_IP.
pub const GUEST_MAC: &str = "5a:94:ef:e4:0c:ee";

/// gvproxy v0.9.0 maps 192.168.127.254 to the Mac's 127.0.0.1 unless a config
/// file says otherwise, and it fills an empty `nat` with that same default, so
/// the entry has to exist and point somewhere harmless. 127.0.0.2 isn't
/// assigned to macOS's lo0: a connect there times out and never reaches a
/// service on 127.0.0.1 or 0.0.0.0 (checked on macOS 26.6, 2026-11-10). With a
/// config file gvproxy also drops its default SSH forward and its DNS zones;
/// the static lease and gateway MAC below are the defaults it would otherwise use.
pub const CONFIG_YAML: &str = "\
# Written by SnapOtter at every launch (backend/macos/gvproxy.rs).
log-level: info
stack:
  mtu: 1500
  subnet: 192.168.127.0/24
  gatewayIP: 192.168.127.1
  deviceIP: 192.168.127.2
  hostIP: 192.168.127.254
  gatewayMacAddress: 5a:94:ef:e4:0c:dd
  nat:
    192.168.127.254: 127.0.0.2
  gatewayVirtualIPs:
    - 192.168.127.254
  dhcpStaticLeases:
    192.168.127.2: 5a:94:ef:e4:0c:ee
";

/// `-api-token-file` makes the API the guest can reach (192.168.127.1:80)
/// answer 401. The host API on the unix socket has no token check, which is
/// why the socket lives in the 0700 run directory. The token itself never goes
/// on the command line: every user on the Mac can read argv with ps.
pub fn args(layout: &VmLayout) -> Vec<OsString> {
    vec![
        "-config".into(),
        layout.gvproxy_config().into(),
        "-api-token-file".into(),
        layout.gvproxy_token().into(),
        "-listen".into(),
        unix_url("unix", &layout.socket("gvproxy.sock")).into(),
        "-listen-vfkit".into(),
        unix_url("unixgram", &layout.socket("net.sock")).into(),
        "-pid-file".into(),
        layout.gvproxy_pidfile().into(),
        "-log-file".into(),
        layout.gvproxy_log().into(),
    ]
}

/// The body for POST /services/forwarder/expose on the host API.
pub fn expose_body(port: u16) -> String {
    format!(r#"{{"local":"127.0.0.1:{port}","remote":"{GUEST_IP}:{port}"}}"#)
}

pub fn new_token() -> io::Result<String> {
    let mut bytes = [0u8; 32];
    fs::File::open("/dev/urandom")?.read_exact(&mut bytes)?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// Mode 0600, replacing any old file. gvproxy refuses a token file that isn't
/// 0600, and env.img holds the session token.
pub fn write_private(path: &Path, contents: &[u8]) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
        _ => {}
    }
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    file.write_all(contents)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::macos::scratch_dir;
    use std::os::unix::fs::MetadataExt;
    use std::path::PathBuf;

    #[test]
    fn the_config_sends_the_host_address_nowhere() {
        assert!(CONFIG_YAML.contains("nat:\n    192.168.127.254: 127.0.0.2\n"));
        assert!(CONFIG_YAML.contains("gatewayVirtualIPs:\n    - 192.168.127.254\n"));
        // No NAT to the Mac's real loopback, no SSH forward, no DNS zones.
        assert!(!CONFIG_YAML.contains("127.0.0.1"));
        assert!(!CONFIG_YAML.contains("forwards:"));
        assert!(!CONFIG_YAML.contains("dns:"));
    }

    #[test]
    fn the_static_lease_names_the_guest_vfkit_starts() {
        assert!(CONFIG_YAML.contains(&format!("    {GUEST_IP}: {GUEST_MAC}\n")));
    }

    #[test]
    fn args_name_every_file_and_socket() {
        let l = VmLayout {
            root: PathBuf::from("/A B/vm"),
            run: PathBuf::from("/A B/vm/run"),
        };
        let args: Vec<String> = args(&l)
            .into_iter()
            .map(|a| a.into_string().unwrap())
            .collect();
        assert_eq!(
            args,
            [
                "-config",
                "/A B/vm/run/gvproxy.yaml",
                "-api-token-file",
                "/A B/vm/run/gvproxy.token",
                "-listen",
                "unix:///A%20B/vm/run/gvproxy.sock",
                "-listen-vfkit",
                "unixgram:///A%20B/vm/run/net.sock",
                "-pid-file",
                "/A B/vm/run/gvproxy.pid",
                "-log-file",
                "/A B/vm/logs/gvproxy.log",
            ]
        );
    }

    #[test]
    fn the_forward_uses_the_same_port_on_both_sides() {
        assert_eq!(
            expose_body(1349),
            r#"{"local":"127.0.0.1:1349","remote":"192.168.127.2:1349"}"#
        );
    }

    #[test]
    fn tokens_are_fresh_hex() {
        let a = new_token().unwrap();
        let b = new_token().unwrap();
        assert_eq!(a.len(), 64);
        assert!(a.bytes().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    #[test]
    fn private_files_are_0600_and_replaced() {
        let dir = scratch_dir("gvproxy-private");
        let path = dir.join("gvproxy.token");
        write_private(&path, b"one").unwrap();
        write_private(&path, b"two").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "two");
        assert_eq!(fs::metadata(&path).unwrap().mode() & 0o777, 0o600);
    }
}
