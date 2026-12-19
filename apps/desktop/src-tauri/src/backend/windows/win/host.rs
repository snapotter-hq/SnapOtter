//! Facts about this Windows PC that the probe and Plan 3's core need: the
//! native architecture, the build, the boot time, RAM and free disk.

use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
use windows_sys::Win32::System::SystemInformation::{
    GetTickCount64, GlobalMemoryStatusEx, IMAGE_FILE_MACHINE_ARM64, MEMORYSTATUSEX,
};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, IsWow64Process2};

/// Physical RAM of the PC (not of the WSL VM), for `HostFacts.ram_bytes`.
pub fn ram_bytes() -> u64 {
    let mut status: MEMORYSTATUSEX = unsafe { std::mem::zeroed() };
    status.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
    if unsafe { GlobalMemoryStatusEx(&mut status) } != 0 {
        status.ullTotalPhys
    } else {
        0
    }
}

/// Free bytes for this user on the volume holding `path` (the host guard's
/// number, spec 5.1; the VHDX's own free space means nothing).
pub fn free_disk_bytes(path: &Path) -> std::io::Result<u64> {
    let wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut available = 0u64;
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut available,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    if ok == 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(available)
}

/// True on Windows on Arm. The app is x64 and runs there under emulation, so
/// the architecture it was built for says nothing; ask for the native one.
pub fn native_is_arm64() -> bool {
    let mut process = 0u16;
    let mut native = 0u16;
    let ok = unsafe { IsWow64Process2(GetCurrentProcess(), &mut process, &mut native) };
    ok != 0 && native == IMAGE_FILE_MACHINE_ARM64
}

/// CurrentBuildNumber from the registry (19045 on the test laptop), 0 if it
/// can't be read.
pub fn windows_build() -> u32 {
    winreg::RegKey::predef(winreg::enums::HKEY_LOCAL_MACHINE)
        .open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
        .and_then(|key| key.get_value::<String, _>("CurrentBuildNumber"))
        .ok()
        .and_then(|build| build.trim().parse().ok())
        .unwrap_or(0)
}

/// When Windows last booted, in seconds since the epoch. Two reads can differ
/// by a second because the clock and the tick count aren't read atomically.
pub fn boot_epoch() -> u64 {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    now.saturating_sub(unsafe { GetTickCount64() } / 1000)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn this_x64_laptop() {
        assert!(!native_is_arm64());
        assert!(windows_build() >= 19041, "build {}", windows_build());
        let boot = boot_epoch();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs();
        assert!(boot < now && now - boot < 400 * 24 * 3600);
        assert!(boot_epoch().abs_diff(boot) <= 2);
        assert!(ram_bytes() > 8 << 30, "ram {}", ram_bytes());
        assert!(free_disk_bytes(Path::new(r"C:\")).unwrap() > 1_000_000_000);
    }

    #[test]
    fn free_disk_on_a_missing_path_is_an_error() {
        assert!(free_disk_bytes(Path::new(r"Q:\no\such\volume")).is_err());
    }
}
