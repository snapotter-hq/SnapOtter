//! %USERPROFILE%\.wslconfig belongs to the user and is shared with their
//! other distros and Docker Desktop (spec 4.2 Memory). SnapOtter reads it,
//! and writes only `memory=` under [wsl2], only after explicit consent,
//! keeping every other line and comment as it was.

fn section_name(line: &str) -> Option<&str> {
    let t = line.trim();
    t.strip_prefix('[')?.strip_suffix(']').map(str::trim)
}

fn key_of(line: &str) -> Option<&str> {
    let t = line.trim();
    if t.starts_with('#') || t.starts_with(';') {
        return None;
    }
    t.split_once('=').map(|(k, _)| k.trim())
}

/// The last value of `key` in `[section]`, without a trailing comment.
pub fn get(ini: &str, section: &str, key: &str) -> Option<String> {
    let mut inside = false;
    let mut found = None;
    for line in ini.lines() {
        if let Some(name) = section_name(line) {
            inside = name.eq_ignore_ascii_case(section);
            continue;
        }
        if inside && key_of(line).is_some_and(|k| k.eq_ignore_ascii_case(key)) {
            let value = line.split_once('=').map(|(_, v)| v).unwrap_or("");
            let value = value.split(['#', ';']).next().unwrap_or("").trim();
            found = Some(value.to_string());
        }
    }
    found
}

pub fn set_wsl2_memory(ini: &str, gb: u32) -> String {
    let newline = if ini.contains("\r\n") { "\r\n" } else { "\n" };
    let entry = format!("memory={gb}GB");
    let mut lines: Vec<String> = ini.lines().map(String::from).collect();
    let header = lines
        .iter()
        .position(|l| section_name(l).is_some_and(|n| n.eq_ignore_ascii_case("wsl2")));
    match header {
        Some(start) => {
            let end = lines[start + 1..]
                .iter()
                .position(|l| section_name(l).is_some())
                .map_or(lines.len(), |i| start + 1 + i);
            let existing = (start + 1..end)
                .rev()
                .find(|&i| key_of(&lines[i]).is_some_and(|k| k.eq_ignore_ascii_case("memory")));
            match existing {
                Some(i) => lines[i] = entry,
                None => lines.insert(start + 1, entry),
            }
        }
        None => {
            if lines.last().is_some_and(|l| !l.trim().is_empty()) {
                lines.push(String::new());
            }
            lines.push("[wsl2]".into());
            lines.push(entry);
        }
    }
    let mut out = lines.join(newline);
    out.push_str(newline);
    out
}

/// In NAT mode, localhostForwarding=false means Windows can't reach
/// 127.0.0.1 inside WSL, so the window couldn't reach the runtime.
pub fn localhost_forwarding_blocked(ini: &str) -> bool {
    let mirrored =
        get(ini, "wsl2", "networkingMode").is_some_and(|m| m.eq_ignore_ascii_case("mirrored"));
    let off =
        get(ini, "wsl2", "localhostForwarding").is_some_and(|v| v.eq_ignore_ascii_case("false"));
    off && !mirrored
}

#[cfg(test)]
mod tests {
    use super::*;
    const LAPTOP: &str =
        "[wsl2]\r\nmemory=12GB\r\nprocessors=8\r\n[experimental]\r\nautoMemoryReclaim=disabled\r\n";

    #[test]
    fn reads_keys_case_insensitively() {
        assert_eq!(get(LAPTOP, "WSL2", "Memory").as_deref(), Some("12GB"));
        assert_eq!(
            get(LAPTOP, "experimental", "autoMemoryReclaim").as_deref(),
            Some("disabled")
        );
        assert_eq!(get(LAPTOP, "wsl2", "swap"), None);
        assert_eq!(
            get("memory=1GB\n", "wsl2", "memory"),
            None,
            "keys outside a section don't count"
        );
    }

    #[test]
    fn replaces_memory_and_keeps_everything_else() {
        let out = set_wsl2_memory(LAPTOP, 6);
        assert_eq!(out, "[wsl2]\r\nmemory=6GB\r\nprocessors=8\r\n[experimental]\r\nautoMemoryReclaim=disabled\r\n");
    }

    #[test]
    fn adds_memory_to_an_existing_section() {
        let out = set_wsl2_memory("# mine\n[wsl2]\nprocessors=4\n", 5);
        assert_eq!(out, "# mine\n[wsl2]\nmemory=5GB\nprocessors=4\n");
    }

    #[test]
    fn adds_a_section_when_there_is_none() {
        assert_eq!(set_wsl2_memory("", 6), "[wsl2]\nmemory=6GB\n");
        assert_eq!(
            set_wsl2_memory("[experimental]\nsparseVhd=true", 6),
            "[experimental]\nsparseVhd=true\n\n[wsl2]\nmemory=6GB\n"
        );
    }

    #[test]
    fn localhost_forwarding() {
        assert!(!localhost_forwarding_blocked(LAPTOP));
        assert!(localhost_forwarding_blocked(
            "[wsl2]\nlocalhostForwarding=false\n"
        ));
        assert!(!localhost_forwarding_blocked(
            "[wsl2]\nlocalhostForwarding=false\nnetworkingMode=mirrored\n"
        ));
    }
}
