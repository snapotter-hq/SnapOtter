//! WSL's memory as the runtime sees it, and what to tell the user (spec 4.2
//! Memory). WSL's VM size comes from the user's global .wslconfig and is
//! shared with their other distros and Docker Desktop.

use serde::Serialize;

/// OCR needs 4 GiB of total memory (packages/ai/src/runtime-resources.ts),
/// and a 4 GiB VM reports about 3.8, so the card shows below 4.5 GiB.
pub const OCR_FLOOR_KIB: u64 = 4_718_592;

pub fn mem_total_kib(meminfo: &str) -> Option<u64> {
    meminfo.lines().find_map(|line| {
        line.strip_prefix("MemTotal:")?
            .trim()
            .strip_suffix("kB")?
            .trim()
            .parse()
            .ok()
    })
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MemoryAdvice {
    Enough,
    Low {
        visible_gb: f64,
        needed_gb: f64,
        /// The `memory=` value to offer, in WSL's GB (GiB), if any is safe.
        suggested_gb: Option<u32>,
    },
}

pub fn advise(mem_total_kib: u64, host_ram_bytes: u64) -> MemoryAdvice {
    if mem_total_kib >= OCR_FLOOR_KIB {
        return MemoryAdvice::Enough;
    }
    let host_gib = host_ram_bytes / (1 << 30);
    // Leave Windows at least 3 GB, and never ask for more than 6 GB, which
    // shows about 5.8 GiB inside WSL.
    let suggested_gb = host_gib
        .checked_sub(3)
        .map(|g| g.min(6))
        .filter(|g| *g >= 5)
        .map(|g| g as u32);
    MemoryAdvice::Low {
        visible_gb: (mem_total_kib as f64 / 1_048_576.0 * 10.0).round() / 10.0,
        needed_gb: 4.5,
        suggested_gb,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const GIB: u64 = 1 << 30;

    #[test]
    fn parses_mem_total() {
        let m = "MemTotal:       12250780 kB\nMemFree:         1000 kB\n";
        assert_eq!(mem_total_kib(m), Some(12_250_780));
        assert_eq!(mem_total_kib("nothing"), None);
    }

    #[test]
    fn enough_memory_needs_no_card() {
        assert_eq!(advise(12_250_780, 16 * GIB), MemoryAdvice::Enough);
        assert_eq!(advise(OCR_FLOOR_KIB, 16 * GIB), MemoryAdvice::Enough);
    }

    #[test]
    fn low_memory_suggests_a_safe_size() {
        // An 8 GB laptop with WSL's default half: about 3.8 GiB visible.
        match advise(3_984_000, 8 * GIB) {
            MemoryAdvice::Low {
                visible_gb,
                needed_gb,
                suggested_gb,
            } => {
                assert_eq!(visible_gb, 3.8);
                assert_eq!(needed_gb, 4.5);
                assert_eq!(suggested_gb, Some(5));
            }
            other => panic!("{other:?}"),
        }
        assert!(matches!(
            advise(3_984_000, 16 * GIB),
            MemoryAdvice::Low {
                suggested_gb: Some(6),
                ..
            }
        ));
    }

    #[test]
    fn no_suggestion_when_windows_would_starve() {
        assert!(matches!(
            advise(3_000_000, 6 * GIB),
            MemoryAdvice::Low {
                suggested_gb: None,
                ..
            }
        ));
    }
}
