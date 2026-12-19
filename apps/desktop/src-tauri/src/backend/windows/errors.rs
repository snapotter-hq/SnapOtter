//! What a failed wsl.exe call means.
//!
//! wsl.exe exits with -1 for every failure and prints localized text
//! (measured on WSL 3.0.5, 2026-11-10), so nothing here reads the prose. The
//! stable part is the symbol after "Error code:", such as
//! `Wsl/Service/WSL_E_DISTRO_NOT_FOUND`, and the HRESULT older builds print
//! as `0x80370102`. The "Error code:" label itself may be translated, so the
//! scan looks for the `Wsl/` token anywhere.

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WslErrorKind {
    DistroNotFound,
    VhdInUse,
    UserNotFound,
    VirtualizationDisabled,
    WslNotInstalled,
    WslUpdateRequired,
    Other(String),
    Unrecognized,
}

impl WslErrorKind {
    /// Short code for diagnostics and the `error_code` telemetry property.
    pub fn code(&self) -> String {
        match self {
            Self::DistroNotFound => "WSL_E_DISTRO_NOT_FOUND".into(),
            Self::VhdInUse => "ERROR_SHARING_VIOLATION".into(),
            Self::UserNotFound => "WSL_E_USER_NOT_FOUND".into(),
            Self::VirtualizationDisabled => "HCS_E_HYPERV_NOT_INSTALLED".into(),
            Self::WslNotInstalled => "WSL_E_WSL_OPTIONAL_COMPONENT_REQUIRED".into(),
            Self::WslUpdateRequired => "ERROR_LINUX_SUBSYSTEM_UPDATE_REQUIRED".into(),
            Self::Other(code) => code.clone(),
            Self::Unrecognized => "unrecognized".into(),
        }
    }
}

fn is_hresult(token: &str) -> bool {
    token.len() == 10
        && (token.starts_with("0x") || token.starts_with("0X"))
        && token[2..].chars().all(|c| c.is_ascii_hexdigit())
}

/// Classifies wsl.exe's combined stdout and stderr. `:` is a separator too,
/// because `0x80370102` sometimes follows `error:` with no space.
pub fn classify(output: &str) -> WslErrorKind {
    let mut symbol: Option<String> = None;
    let mut hresult: Option<String> = None;
    for raw in output.split(|c: char| c.is_whitespace() || matches!(c, '(' | ')' | ',' | ':')) {
        let token = raw.trim_end_matches(|c: char| !(c.is_ascii_alphanumeric() || c == '_'));
        if let Some(rest) = token.strip_prefix("Wsl/") {
            if let Some(last) = rest.rsplit('/').next().filter(|s| !s.is_empty()) {
                symbol = Some(last.to_string());
            }
        } else if is_hresult(token) {
            hresult = Some(token[2..].to_ascii_lowercase());
        }
    }
    match (symbol.as_deref(), hresult.as_deref()) {
        (Some("WSL_E_DISTRO_NOT_FOUND"), _) => WslErrorKind::DistroNotFound,
        (Some("ERROR_SHARING_VIOLATION"), _) => WslErrorKind::VhdInUse,
        (Some("WSL_E_USER_NOT_FOUND"), _) => WslErrorKind::UserNotFound,
        (Some("HCS_E_HYPERV_NOT_INSTALLED"), _) | (_, Some("80370102")) => {
            WslErrorKind::VirtualizationDisabled
        }
        (Some("WSL_E_WSL_OPTIONAL_COMPONENT_REQUIRED"), _) | (_, Some("8007019e")) => {
            WslErrorKind::WslNotInstalled
        }
        (Some("ERROR_LINUX_SUBSYSTEM_UPDATE_REQUIRED"), _) | (_, Some("800701bc")) => {
            WslErrorKind::WslUpdateRequired
        }
        (Some(other), _) => WslErrorKind::Other(other.to_string()),
        (None, Some(h)) => WslErrorKind::Other(format!("0x{h}")),
        (None, None) => WslErrorKind::Unrecognized,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Captured on the windows laptop, WSL 3.0.5, 2026-11-10.
    const DISTRO_NOT_FOUND: &str = "There is no distribution with the supplied name.\r\nError code: Wsl/Service/WSL_E_DISTRO_NOT_FOUND\r\nIf this error was unexpected, please consider searching for existing issues or filing a new issue at https://github.com/microsoft/WSL/issues.\r\n";
    const VHD_IN_USE: &str = "The operation could not be completed because the VHD is currently in use. To force WSL to stop use: wsl.exe --shutdown\r\nError code: Wsl/Service/ERROR_SHARING_VIOLATION\r\n";
    const USER_NOT_FOUND: &str = "<3>WSL (10 - Relay) ERROR: CreateProcessParseCommon:1067: getpwnam(root) failed 2\r\nUser not found.\r\nError code: Wsl/WSL_E_USER_NOT_FOUND\r\n";
    // Shapes from Microsoft's WSL troubleshooting docs and issues; W21 replaces
    // them with captures from .247.
    const VIRT_OFF_NEW: &str = "Please enable the Virtual Machine Platform Windows feature and ensure virtualization is enabled in the BIOS.\r\nError code: Wsl/Service/CreateInstance/CreateVm/HCS/HCS_E_HYPERV_NOT_INSTALLED\r\n";
    const VIRT_OFF_OLD: &str = "WslRegisterDistribution failed with error: 0x80370102\r\nError: 0x80370102 The virtual machine could not be started because a required feature is not installed.\r\n";
    const NOT_ENABLED_OLD: &str = "WslRegisterDistribution failed with error: 0x8007019e\r\nThe Windows Subsystem for Linux optional component is not enabled.\r\n";

    #[test]
    fn reads_the_symbol_not_the_prose() {
        assert_eq!(classify(DISTRO_NOT_FOUND), WslErrorKind::DistroNotFound);
        assert_eq!(classify(VHD_IN_USE), WslErrorKind::VhdInUse);
        assert_eq!(classify(USER_NOT_FOUND), WslErrorKind::UserNotFound);
    }

    #[test]
    fn a_translated_label_still_classifies() {
        let fr = "Il n'existe aucune distribution portant le nom fourni.\r\nCode d'erreur : Wsl/Service/WSL_E_DISTRO_NOT_FOUND\r\n";
        assert_eq!(classify(fr), WslErrorKind::DistroNotFound);
    }

    #[test]
    fn virtualization_off_in_both_formats() {
        assert_eq!(classify(VIRT_OFF_NEW), WslErrorKind::VirtualizationDisabled);
        assert_eq!(classify(VIRT_OFF_OLD), WslErrorKind::VirtualizationDisabled);
    }

    #[test]
    fn optional_component_missing() {
        assert_eq!(classify(NOT_ENABLED_OLD), WslErrorKind::WslNotInstalled);
        assert_eq!(
            classify("Error code: Wsl/WSL_E_WSL_OPTIONAL_COMPONENT_REQUIRED"),
            WslErrorKind::WslNotInstalled
        );
    }

    #[test]
    fn unknown_symbols_are_kept_for_diagnostics() {
        let kind = classify("Error code: Wsl/Service/WSL_E_SOMETHING_NEW.");
        assert_eq!(kind, WslErrorKind::Other("WSL_E_SOMETHING_NEW".into()));
        assert_eq!(kind.code(), "WSL_E_SOMETHING_NEW");
        assert_eq!(
            classify("Error: 0x8000FFFF"),
            WslErrorKind::Other("0x8000ffff".into())
        );
        assert_eq!(
            classify("Usage: wsl.exe [Argument]"),
            WslErrorKind::Unrecognized
        );
    }
}
