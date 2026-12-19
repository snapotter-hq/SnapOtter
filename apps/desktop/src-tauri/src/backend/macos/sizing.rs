//! The VM's size from the Mac's (spec 4.3).

pub const MIB: u64 = 1024 * 1024;
/// OCR needs 4 GiB of total memory and the guest sees a little less than it's
/// given: A2 measured 4,642,336,768 bytes at 4608 MiB, 331 MiB over the gate.
pub const MIN_MEMORY_MIB: u64 = 4608;
/// Memory the guest has touched stays charged to the Mac until the VM stops
/// (inflating Apple's virtio balloon doesn't give it back either),
/// so the ceiling caps how much a long session can pin.
pub const MAX_MEMORY_MIB: u64 = 8192;

pub fn memory_mib(host_memory_bytes: u64) -> u64 {
    (host_memory_bytes / MIB / 2).clamp(MIN_MEMORY_MIB, MAX_MEMORY_MIB)
}

pub fn cpus(host_cpus: u32) -> u32 {
    host_cpus.saturating_sub(2).clamp(2, 8)
}

#[cfg(target_os = "macos")]
pub fn host_memory_bytes() -> std::io::Result<u64> {
    let mut value: u64 = 0;
    let mut len = std::mem::size_of::<u64>();
    // SAFETY: hw.memsize is a 64-bit integer and len says how big value is.
    let rc = unsafe {
        libc::sysctlbyname(
            c"hw.memsize".as_ptr(),
            (&mut value as *mut u64).cast(),
            &mut len,
            std::ptr::null_mut(),
            0,
        )
    };
    if rc == 0 {
        Ok(value)
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const GIB: u64 = 1 << 30;

    #[test]
    fn memory_is_half_the_mac_within_the_floor_and_ceiling() {
        assert_eq!(memory_mib(8 * GIB), 4608); // 8 GB Macs get the OCR floor
        assert_eq!(memory_mib(16 * GIB), 8192);
        assert_eq!(memory_mib(24 * GIB), 8192);
        assert_eq!(memory_mib(64 * GIB), 8192);
    }

    #[test]
    fn cpus_leave_two_for_the_mac() {
        assert_eq!(cpus(1), 2);
        assert_eq!(cpus(4), 2);
        assert_eq!(cpus(8), 6);
        assert_eq!(cpus(10), 8);
        assert_eq!(cpus(12), 8);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn host_memory_reads_sysctl() {
        // Hosted CI runners have 7 GB; the test only proves sysctl returns real memory.
        assert!(host_memory_bytes().unwrap() >= 4 * GIB);
    }
}
