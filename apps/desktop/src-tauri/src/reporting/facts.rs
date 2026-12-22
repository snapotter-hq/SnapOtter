//! What every report says about this install: closed values and version
//! numbers, never a host name, user name or path.

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Facts {
    pub host_os: String,
    pub host_arch: String,
    pub os_version: String,
    pub install_format: String,
    pub runtime_backend: String,
    pub webview_version: String,
    pub shell_version: String,
    pub engine_version: String,
}

impl Facts {
    pub fn here(engine_version: &str) -> Self {
        Self {
            host_os: match std::env::consts::OS {
                "windows" => "win32",
                "macos" => "darwin",
                _ => "linux",
            }
            .into(),
            host_arch: match std::env::consts::ARCH {
                "aarch64" => "arm64",
                _ => "amd64",
            }
            .into(),
            os_version: os_version().and_then(|v| short(&v)).unwrap_or_default(),
            shell_version: env!("CARGO_PKG_VERSION").into(),
            engine_version: short(engine_version).unwrap_or_default(),
            ..Self::default()
        }
    }

    /// The known facts as name and value; an unknown one is left out.
    pub fn pairs(&self) -> Vec<(&'static str, &str)> {
        [
            ("host_os", &self.host_os),
            ("host_arch", &self.host_arch),
            ("os_version", &self.os_version),
            ("install_format", &self.install_format),
            ("runtime_backend", &self.runtime_backend),
            ("webview_version", &self.webview_version),
            ("shell_version", &self.shell_version),
            ("engine_version", &self.engine_version),
        ]
        .into_iter()
        .filter(|(_, v)| !v.is_empty())
        .map(|(k, v)| (k, v.as_str()))
        .collect()
    }
}

/// A version-shaped word: letters, digits, dots, dashes and underscores.
pub fn short(value: &str) -> Option<String> {
    let v = value.trim();
    let ok = !v.is_empty()
        && v.len() <= 40
        && v.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'));
    ok.then(|| v.to_string())
}

/// `ubuntu-24.04` from os-release. The pretty name is free text on some
/// distributions, so only ID and VERSION_ID are used.
#[cfg(any(target_os = "linux", test))]
fn linux_version(os_release: &str) -> Option<String> {
    let field = |name: &str| {
        os_release
            .lines()
            .find_map(|l| l.strip_prefix(name)?.strip_prefix('='))
            .map(|v| v.trim_matches(['"', '\'']).to_string())
            .filter(|v| !v.is_empty())
    };
    let id = field("ID")?;
    Some(match field("VERSION_ID") {
        Some(v) => format!("{id}-{v}"),
        None => id,
    })
}

#[cfg(target_os = "linux")]
fn os_version() -> Option<String> {
    let text = std::fs::read_to_string("/etc/os-release")
        .or_else(|_| std::fs::read_to_string("/usr/lib/os-release"))
        .ok()?;
    linux_version(&text)
}

#[cfg(target_os = "macos")]
fn sysctl(name: &std::ffi::CStr, buf: &mut [u8]) -> Option<usize> {
    let mut len = buf.len();
    // SAFETY: buf is writable for len bytes and the kernel writes no more.
    let rc = unsafe {
        libc::sysctlbyname(
            name.as_ptr(),
            buf.as_mut_ptr().cast(),
            &mut len,
            std::ptr::null_mut(),
            0,
        )
    };
    (rc == 0 && len <= buf.len()).then_some(len)
}

#[cfg(target_os = "macos")]
fn os_version() -> Option<String> {
    let mut buf = [0u8; 32];
    let len = sysctl(c"kern.osproductversion", &mut buf)?;
    Some(
        String::from_utf8_lossy(&buf[..len])
            .trim_end_matches('\0')
            .to_string(),
    )
}

/// The registry holds the real build; GetVersionEx answers with whatever the
/// app manifest claims.
#[cfg(windows)]
fn os_version() -> Option<String> {
    let key = winreg::RegKey::predef(winreg::enums::HKEY_LOCAL_MACHINE)
        .open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
        .ok()?;
    let build: String = key.get_value("CurrentBuildNumber").ok()?;
    let major: u32 = key.get_value("CurrentMajorVersionNumber").ok()?;
    let minor: u32 = key.get_value("CurrentMinorVersionNumber").ok()?;
    Some(format!("{major}.{minor}.{build}"))
}

/// When this machine started, in Unix seconds. A different answer than the
/// last launch's means the machine restarted in between.
#[cfg(target_os = "linux")]
pub fn boot_time() -> Option<i64> {
    std::fs::read_to_string("/proc/stat")
        .ok()?
        .lines()
        .find_map(|l| l.strip_prefix("btime ")?.trim().parse().ok())
}

#[cfg(target_os = "macos")]
pub fn boot_time() -> Option<i64> {
    let mut buf = [0u8; std::mem::size_of::<libc::timeval>()];
    let len = sysctl(c"kern.boottime", &mut buf)?;
    (len == buf.len()).then(|| i64::from_ne_bytes(buf[..8].try_into().expect("8 bytes")))
}

#[cfg(windows)]
pub fn boot_time() -> Option<i64> {
    // SAFETY: takes no arguments and only reads a counter.
    let up = unsafe { windows_sys::Win32::System::SystemInformation::GetTickCount64() };
    Some((super::now_ms() / 1000) as i64 - (up / 1000) as i64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn linux_names_the_distribution_and_its_version_only() {
        let text = "PRETTY_NAME=\"Alice's laptop\"\nID=ubuntu\nVERSION_ID=\"24.04\"\n";
        assert_eq!(linux_version(text).as_deref(), Some("ubuntu-24.04"));
        assert_eq!(linux_version("ID=arch\n").as_deref(), Some("arch"));
        assert_eq!(linux_version("NAME=x\n"), None);
    }

    #[test]
    fn this_machine_answers_with_version_shaped_facts() {
        let f = Facts::here("2.4.0-r1");
        assert_eq!(f.engine_version, "2.4.0-r1");
        assert!(["win32", "darwin", "linux"].contains(&f.host_os.as_str()));
        assert!(!f.os_version.is_empty());
        assert!(boot_time().is_some_and(|t| t > 1_500_000_000));
        assert!(f.pairs().iter().all(|(_, v)| short(v).is_some()));
        assert!(!f.pairs().iter().any(|(k, _)| *k == "install_format"));
        assert_eq!(short("/home/alice"), None);
    }
}
