//! Disk and memory thresholds (spec §5.1; sizes from spike A5 arrive through
//! the manifest's `size` and `installed_bytes`).

use crate::manifest::Artifact;

/// Headroom on top of the download and the unpacked runtime (§5.1).
pub const HEADROOM_BYTES: u64 = 5_000_000_000;
/// The host guard warns below this much free space...
pub const WARN_BELOW_BYTES: u64 = 5_000_000_000;
/// ...and stops the runtime cleanly below this, before guest writes fail.
pub const STOP_BELOW_BYTES: u64 = 2_000_000_000;
/// OCR needs 4 GiB of total memory (packages/ai/src/runtime-resources.ts);
/// below 4.5 GiB the setup card says which tools won't run.
pub const RAM_SHORT_BELOW_BYTES: u64 = 4_831_838_208;

pub fn download_bytes(artifacts: &[&Artifact]) -> u64 {
    artifacts.iter().map(|a| a.size).sum()
}

/// Free space setup needs, less what the `.part` files already hold.
pub fn needed_bytes(artifacts: &[&Artifact], partial_bytes: u64) -> u64 {
    let total: u64 = artifacts.iter().map(|a| a.size + a.installed_bytes).sum();
    total.saturating_sub(partial_bytes) + HEADROOM_BYTES
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DiskLevel {
    Ok,
    Warn,
    Stop,
}

pub fn disk_level(free_bytes: u64) -> DiskLevel {
    if free_bytes < STOP_BELOW_BYTES {
        DiskLevel::Stop
    } else if free_bytes < WARN_BELOW_BYTES {
        DiskLevel::Warn
    } else {
        DiskLevel::Ok
    }
}

pub fn ram_short(ram_bytes: u64) -> bool {
    ram_bytes < RAM_SHORT_BELOW_BYTES
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::manifest::{Platform, Role};

    fn art(size: u64, installed: u64) -> Artifact {
        Artifact {
            platform: Platform::LinuxAmd64,
            role: Role::RootfsTar,
            file: "a".into(),
            size,
            sha256: String::new(),
            unpacked_size: 0,
            installed_bytes: installed,
            image_digest: String::new(),
            fs_uuid: None,
            unpacked_sha256: None,
        }
    }

    #[test]
    fn a5s_amd64_numbers_need_about_15_gb() {
        let a = art(2_072_341_264, 7_045_943_296);
        assert_eq!(needed_bytes(&[&a], 0), 14_118_284_560);
        assert_eq!(needed_bytes(&[&a], 1_000_000_000), 13_118_284_560);
        assert_eq!(download_bytes(&[&a]), 2_072_341_264);
    }

    #[test]
    fn disk_levels_and_ram() {
        assert_eq!(disk_level(1_999_999_999), DiskLevel::Stop);
        assert_eq!(disk_level(4_999_999_999), DiskLevel::Warn);
        assert_eq!(disk_level(5_000_000_000), DiskLevel::Ok);
        assert!(ram_short(4 * 1024 * 1024 * 1024));
        assert!(!ram_short(8_000_000_000));
    }
}
