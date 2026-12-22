//! runtime-manifest.json, schema 1 (Plan 2's "Runtime interface"): the
//! signature check comes first, over the exact fetched bytes, then a strict
//! parse (spec §3.2 control 7). Every rule mirrors Plan 2's reference
//! verifier (scripts/desktop/runtime-manifest.mjs and verify-runtime.mjs):
//! whatever it refuses, this refuses too.

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::de::value::MapAccessDeserializer;
use serde::de::{Deserializer, IgnoredAny, MapAccess, Visitor};
use serde::Deserialize;

/// The manifest and its `.sig` are small; anything bigger is refused before
/// any work is done on it.
pub const MAX_SMALL_FILE: usize = 1024 * 1024;

/// Number.MAX_SAFE_INTEGER: the reference rejects any size above it.
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Deserialize)]
pub enum Platform {
    #[serde(rename = "linux-amd64")]
    LinuxAmd64,
    #[serde(rename = "macos-arm64")]
    MacosArm64,
}

impl Platform {
    pub const ALL: [Platform; 2] = [Platform::LinuxAmd64, Platform::MacosArm64];

    pub fn as_str(self) -> &'static str {
        match self {
            Platform::LinuxAmd64 => "linux-amd64",
            Platform::MacosArm64 => "macos-arm64",
        }
    }

    /// Exactly the artifacts a complete platform has.
    pub fn roles(self) -> &'static [Role] {
        match self {
            Platform::LinuxAmd64 => &[Role::RootfsTar],
            Platform::MacosArm64 => &[Role::RootfsExt4, Role::Kernel, Role::Initrd],
        }
    }

    /// Artifacts a platform may also carry. Each one installs on its own, in
    /// place of `roles()`, for a backend that asks for it: Windows attaches
    /// the prebuilt disk instead of unpacking the tar into its distro.
    pub fn optional_roles(self) -> &'static [Role] {
        match self {
            Platform::LinuxAmd64 => &[Role::RootfsVhdx],
            Platform::MacosArm64 => &[],
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Role {
    RootfsTar,
    RootfsExt4,
    /// The linux-amd64 rootfs as a read-only ext4 filesystem in a dynamic
    /// VHDX, which Windows attaches with `wsl --mount --vhd --bare`.
    RootfsVhdx,
    Kernel,
    Initrd,
}

impl Role {
    fn suffix(self) -> &'static str {
        match self {
            Role::RootfsTar => ".tar.zst",
            Role::RootfsExt4 => "-rootfs.img.zst",
            Role::RootfsVhdx => "-rootfs.vhdx.zst",
            Role::Kernel => "-kernel.zst",
            Role::Initrd => "-initrd.zst",
        }
    }
}

/// The one name an artifact may have, rebuilt from what it is. `parse`
/// refuses a manifest whose `file` differs, so the manifest can never point
/// a download or install at another path.
pub fn artifact_file(runtime_version: &str, platform: Platform, role: Role) -> String {
    format!(
        "snapotter-runtime-{runtime_version}-{}{}",
        platform.as_str(),
        role.suffix()
    )
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Artifact {
    pub platform: Platform,
    pub role: Role,
    /// Always equal to `artifact_file(runtime_version, platform, role)`.
    pub file: String,
    /// The compressed download.
    pub size: u64,
    pub sha256: String,
    /// The decompressed stream.
    pub unpacked_size: u64,
    /// Disk the installed artifact takes.
    pub installed_bytes: u64,
    pub image_digest: String,
    /// rootfs-vhdx only: the ext4 filesystem's UUID, unique to each runtime
    /// version, which the launcher finds the attached disk by. Every distro
    /// labels its disk the same, so a label can't tell two disks apart.
    #[serde(default)]
    pub fs_uuid: Option<String>,
    /// rootfs-vhdx only: the sha256 of the decompressed VHDX. The shell
    /// hashes what it writes and checks this before the file takes its
    /// final name, since the disk is attached as is, with no unpack to
    /// catch a bad byte.
    #[serde(default)]
    pub unpacked_sha256: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    pub schema: u32,
    pub runtime_version: String,
    pub image_version: String,
    pub image: String,
    pub image_index_digest: String,
    pub pg_major: u32,
    pub min_shell_version: String,
    pub built_at: String,
    pub source_revision: String,
    #[serde(deserialize_with = "objects")]
    pub artifacts: Vec<Artifact>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestError {
    pub code: &'static str,
    pub detail: String,
}

fn err(code: &'static str, detail: impl Into<String>) -> ManifestError {
    ManifestError {
        code,
        detail: detail.into(),
    }
}

impl Manifest {
    pub fn artifacts_for(&self, platform: Platform) -> Vec<&Artifact> {
        self.artifacts
            .iter()
            .filter(|a| a.platform == platform)
            .collect()
    }

    /// What a backend downloads and installs: the one `prefer` artifact
    /// when the manifest has it, else the platform's `roles()`.
    pub fn install_set(&self, platform: Platform, prefer: Option<Role>) -> Vec<&Artifact> {
        let all = self.artifacts_for(platform);
        if let Some(role) = prefer {
            if let Some(a) = all.iter().find(|a| a.role == role) {
                return vec![*a];
            }
        }
        all.into_iter()
            .filter(|a| platform.roles().contains(&a.role))
            .collect()
    }
}

/// Derived struct deserializers also accept a JSON array, filled by position.
/// The reference only accepts objects, so this wrapper asks for a map.
struct Object<T>(T);

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Object<T> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct V<T>(std::marker::PhantomData<T>);
        impl<'de, T: Deserialize<'de>> Visitor<'de> for V<T> {
            type Value = Object<T>;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("a JSON object")
            }
            fn visit_map<A: MapAccess<'de>>(self, map: A) -> Result<Self::Value, A::Error> {
                T::deserialize(MapAccessDeserializer::new(map)).map(Object)
            }
        }
        deserializer.deserialize_map(V(std::marker::PhantomData))
    }
}

fn objects<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Vec<Artifact>, D::Error> {
    let items = Vec::<Object<Artifact>>::deserialize(deserializer)?;
    Ok(items.into_iter().map(|o| o.0).collect())
}

/// Strict base64: canonical padding, no whitespace, no stray bits, not empty.
fn strict_base64(text: &str, what: &str) -> Result<Vec<u8>, ManifestError> {
    match STANDARD.decode(text) {
        Ok(bytes) if !text.is_empty() => Ok(bytes),
        _ => Err(err("sig_invalid", format!("{what} is not valid base64"))),
    }
}

/// Tauri wraps a minisign file in base64. Returns its non-empty lines (with
/// any `\r` removed) when there are exactly `count` and the first is the
/// untrusted comment.
fn unwrap_minisign(b64: &str, count: usize, what: &str) -> Result<Vec<String>, ManifestError> {
    let bytes = strict_base64(b64.trim(), what)?;
    let text =
        String::from_utf8(bytes).map_err(|_| err("sig_invalid", format!("{what} is not UTF-8")))?;
    let lines: Vec<String> = text
        .replace('\r', "")
        .split('\n')
        .filter(|l| !l.is_empty())
        .map(str::to_string)
        .collect();
    if lines.len() != count || !lines[0].starts_with("untrusted comment:") {
        return Err(err("sig_invalid", format!("not a minisign {what}")));
    }
    Ok(lines)
}

struct TrustedKey {
    id: [u8; 8],
    key: minisign_verify::PublicKey,
}

fn parse_public_key(b64: &str) -> Result<TrustedKey, ManifestError> {
    let lines = unwrap_minisign(b64, 2, "public key")?;
    let raw = strict_base64(&lines[1], "public key")?;
    if raw.len() != 42 || &raw[..2] != b"Ed" {
        return Err(err("sig_invalid", "not an Ed25519 minisign public key"));
    }
    let key = minisign_verify::PublicKey::from_base64(&lines[1])
        .map_err(|e| err("sig_invalid", e.to_string()))?;
    let mut id = [0u8; 8];
    id.copy_from_slice(&raw[2..10]);
    Ok(TrustedKey { id, key })
}

/// The 8-byte minisign key id of a Tauri-format public key.
pub fn public_key_id(b64: &str) -> Result<[u8; 8], ManifestError> {
    Ok(parse_public_key(b64)?.id)
}

/// The key id a Tauri-format signature names, so the updater can pick which
/// trusted key to verify it with. Only reads the envelope: it says nothing
/// about whether the signature is valid.
pub fn signature_key_id(sig_b64: &str) -> Result<[u8; 8], ManifestError> {
    if sig_b64.len() > MAX_SMALL_FILE {
        return Err(err(
            "sig_invalid",
            format!("the signature is larger than {MAX_SMALL_FILE} bytes"),
        ));
    }
    let lines = unwrap_minisign(sig_b64, 4, "signature")?;
    let blob = strict_base64(&lines[1], "signature")?;
    if blob.len() != 74 || &blob[..2] != b"ED" {
        return Err(err("sig_invalid", "unsupported minisign signature"));
    }
    let mut id = [0u8; 8];
    id.copy_from_slice(&blob[2..10]);
    Ok(id)
}

/// Verifies `data` (the exact fetched manifest bytes) against the trusted keys
/// the runtime source supplies: the release current and next keys, or a fleet
/// build's test key. The signer is chosen by key id;
/// only prehashed "ED" signatures count, and the global signature over the
/// trusted comment must verify too. Any malformed key fails the whole check.
pub fn verify_signature(
    data: &[u8],
    sig_b64: &str,
    pubkeys: &[String],
) -> Result<(), ManifestError> {
    if pubkeys.is_empty() {
        return Err(err("sig_no_keys", "this build has no trusted runtime keys"));
    }
    if data.len() > MAX_SMALL_FILE {
        return Err(err(
            "manifest_invalid",
            format!("the manifest is larger than {MAX_SMALL_FILE} bytes"),
        ));
    }
    if sig_b64.len() > MAX_SMALL_FILE {
        return Err(err(
            "sig_invalid",
            format!("the signature is larger than {MAX_SMALL_FILE} bytes"),
        ));
    }
    let keys = pubkeys
        .iter()
        .map(|k| parse_public_key(k))
        .collect::<Result<Vec<_>, _>>()?;
    let lines = unwrap_minisign(sig_b64, 4, "signature")?;
    if !lines[2].starts_with("trusted comment: ") {
        return Err(err("sig_invalid", "not a minisign signature"));
    }
    let blob = strict_base64(&lines[1], "signature")?;
    // Only "ED" (Ed25519 over BLAKE2b-512 of the file). Legacy "Ed" would let
    // anyone relabel an ED signature so it verifies a file whose bytes are the
    // 64-byte digest it signed.
    if blob.len() != 74 || &blob[..2] != b"ED" {
        return Err(err("sig_invalid", "unsupported minisign signature"));
    }
    if strict_base64(&lines[3], "signature")?.len() != 64 {
        return Err(err(
            "sig_invalid",
            "the trusted comment's signature is not 64 bytes",
        ));
    }
    let signer = keys
        .iter()
        .find(|k| k.id[..] == blob[2..10])
        .ok_or_else(|| {
            err(
                "sig_invalid",
                format!("signed by unknown key {}", hex::encode(&blob[2..10])),
            )
        })?;
    // The lines are checked above; minisign-verify only does the crypto.
    let sig = minisign_verify::Signature::decode(&lines.join("\n"))
        .map_err(|e| err("sig_invalid", e.to_string()))?;
    // minisign-verify checks the file signature and then the global one in
    // a single call and reports both the same way.
    signer.key.verify(data, &sig, false).map_err(|_| {
        err(
            "sig_invalid",
            "the signature does not match the manifest, or the trusted comment's signature does not match",
        )
    })
}

/// MAJOR.MINOR.PATCH with no leading zeros, nothing else.
fn semver(s: &str) -> Option<[u64; 3]> {
    let mut out = [0u64; 3];
    let mut parts = s.split('.');
    for slot in &mut out {
        *slot = number(parts.next()?)?;
    }
    parts.next().is_none().then_some(out)
}

/// A decimal with no sign and no leading zero.
fn number(s: &str) -> Option<u64> {
    let digits = !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if !digits || (s.len() > 1 && s.starts_with('0')) {
        return None;
    }
    s.parse().ok()
}

/// `<MAJOR.MINOR.PATCH>-r<N>`, N >= 1. Returns the image version part.
pub fn runtime_version_image(rv: &str) -> Option<&str> {
    let (image, revision) = rv.split_once("-r")?;
    semver(image)?;
    (number(revision)? >= 1).then_some(image)
}

/// Orders runtime versions: the image version, then the revision, as numbers
/// (r10 is newer than r9). None for anything that isn't a runtime version.
pub fn runtime_version_key(rv: &str) -> Option<([u64; 3], u64)> {
    let image = semver(runtime_version_image(rv)?)?;
    Some((image, number(rv.split_once("-r")?.1)?))
}

/// Whether `rv` is a runtime version: `<MAJOR.MINOR.PATCH>-r<N>`, N >= 1,
/// with no leading zeros and nothing else, which is also safe as a path part.
pub fn is_runtime_version(rv: &str) -> bool {
    runtime_version_image(rv).is_some()
}

fn is_hex(s: &str, len: usize) -> bool {
    s.len() == len
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// 8-4-4-4-12 lowercase hex, the form blkid and mke2fs print.
fn is_uuid(s: &str) -> bool {
    let groups: Vec<&str> = s.split('-').collect();
    groups.len() == 5
        && groups
            .iter()
            .zip([8, 4, 4, 4, 12])
            .all(|(g, len)| is_hex(g, len))
}

fn is_digest(s: &str) -> bool {
    s.strip_prefix("sha256:").is_some_and(|h| is_hex(h, 64))
}

/// ^[a-z0-9][a-z0-9._/:@-]*$
fn is_image_ref(s: &str) -> bool {
    let lower = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    let mut bytes = s.bytes();
    bytes.next().is_some_and(lower) && bytes.all(|b| lower(b) || b"._/:@-".contains(&b))
}

/// YYYY-MM-DDTHH:MM:SSZ naming a real UTC second (no leap seconds, no 24:00).
fn is_utc_seconds(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 20
        || b[4] != b'-'
        || b[7] != b'-'
        || b[10] != b'T'
        || b[13] != b':'
        || b[16] != b':'
        || b[19] != b'Z'
    {
        return false;
    }
    let field = |from: usize, to: usize| -> Option<u32> {
        let part = &s[from..to];
        part.bytes()
            .all(|c| c.is_ascii_digit())
            .then(|| part.parse().ok())?
    };
    let (Some(year), Some(month), Some(day), Some(hour), Some(minute), Some(second)) = (
        field(0, 4),
        field(5, 7),
        field(8, 10),
        field(11, 13),
        field(14, 16),
        field(17, 19),
    ) else {
        return false;
    };
    let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    let days = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => return false,
    };
    (1..=days).contains(&day) && hour <= 23 && minute <= 59 && second <= 59
}

fn invalid(detail: impl Into<String>) -> ManifestError {
    err("manifest_invalid", detail)
}

fn check_fields(m: &Manifest) -> Result<(), ManifestError> {
    let image = runtime_version_image(&m.runtime_version)
        .ok_or_else(|| invalid("runtime_version must be MAJOR.MINOR.PATCH-rN"))?;
    if semver(&m.image_version).is_none() {
        return Err(invalid("image_version must be MAJOR.MINOR.PATCH"));
    }
    if image != m.image_version {
        return Err(invalid("runtime_version must start with image_version"));
    }
    if !is_image_ref(&m.image) {
        return Err(invalid("image must be a lowercase image reference"));
    }
    if !is_digest(&m.image_index_digest) {
        return Err(invalid("image_index_digest must be sha256:<64 hex>"));
    }
    if !(10..=99).contains(&m.pg_major) {
        return Err(invalid("pg_major must be an integer from 10 to 99"));
    }
    if semver(&m.min_shell_version).is_none() {
        return Err(invalid("min_shell_version must be MAJOR.MINOR.PATCH"));
    }
    if !is_utc_seconds(&m.built_at) {
        return Err(invalid("built_at must be YYYY-MM-DDTHH:MM:SSZ"));
    }
    if !is_hex(&m.source_revision, 40) {
        return Err(invalid("source_revision must be a 40-character git sha"));
    }
    if m.artifacts.is_empty() {
        return Err(invalid("artifacts must be a non-empty array"));
    }
    let mut seen: Vec<&Artifact> = Vec::new();
    for (i, a) in m.artifacts.iter().enumerate() {
        let at = format!("artifacts[{i}]");
        if !a.platform.roles().contains(&a.role) && !a.platform.optional_roles().contains(&a.role) {
            return Err(invalid(format!(
                "{at}: {} has no {:?} artifact",
                a.platform.as_str(),
                a.role
            )));
        }
        if seen
            .iter()
            .any(|s| s.platform == a.platform && s.role == a.role)
        {
            return Err(invalid(format!(
                "{at}: second {} {:?} artifact",
                a.platform.as_str(),
                a.role
            )));
        }
        seen.push(a);
        let expected = artifact_file(&m.runtime_version, a.platform, a.role);
        if a.file != expected {
            return Err(invalid(format!("{at}: file must be {expected}")));
        }
        for (name, value) in [
            ("size", a.size),
            ("unpacked_size", a.unpacked_size),
            ("installed_bytes", a.installed_bytes),
        ] {
            if value == 0 || value > MAX_SAFE_INTEGER {
                return Err(invalid(format!("{at}: {name} must be a positive integer")));
            }
        }
        if !is_hex(&a.sha256, 64) {
            return Err(invalid(format!("{at}: sha256 must be 64 lowercase hex")));
        }
        if !is_digest(&a.image_digest) {
            return Err(invalid(format!(
                "{at}: image_digest must be sha256:<64 hex>"
            )));
        }
        let disk = a.role == Role::RootfsVhdx;
        match (&a.fs_uuid, disk) {
            (Some(u), true) if is_uuid(u) => {}
            (None, false) => {}
            (_, true) => {
                return Err(invalid(format!("{at}: fs_uuid must be a lowercase UUID")));
            }
            (Some(_), false) => return Err(invalid(format!("{at}: unknown key fs_uuid"))),
        }
        match (&a.unpacked_sha256, disk) {
            (Some(h), true) if is_hex(h, 64) => {}
            (None, false) => {}
            (_, true) => {
                return Err(invalid(format!(
                    "{at}: unpacked_sha256 must be 64 lowercase hex"
                )));
            }
            (Some(_), false) => {
                return Err(invalid(format!("{at}: unknown key unpacked_sha256")));
            }
        }
    }
    for platform in Platform::ALL {
        let present: Vec<&&Artifact> = seen.iter().filter(|a| a.platform == platform).collect();
        let required = present
            .iter()
            .filter(|a| platform.roles().contains(&a.role))
            .count();
        if !present.is_empty() && required < platform.roles().len() {
            return Err(invalid(format!("{} is incomplete", platform.as_str())));
        }
        if present
            .iter()
            .any(|a| a.image_digest != present[0].image_digest)
        {
            return Err(invalid(format!(
                "{} artifacts come from different images",
                platform.as_str()
            )));
        }
    }
    Ok(())
}

/// Parses bytes whose signature has already been checked, refusing anything
/// the reference's validateManifest refuses (and duplicate keys, which it
/// silently collapses).
pub fn parse(
    data: &[u8],
    expected_version: &str,
    shell_version: &str,
) -> Result<Manifest, ManifestError> {
    #[derive(Deserialize)]
    struct Probe {
        schema: Option<serde_json::Value>,
        #[serde(flatten)]
        _rest: std::collections::BTreeMap<String, IgnoredAny>,
    }
    let probe: Object<Probe> = serde_json::from_slice(data).map_err(|e| invalid(e.to_string()))?;
    match probe.0.schema {
        Some(serde_json::Value::Number(n)) if n.as_u64() == Some(1) => {}
        Some(serde_json::Value::Number(n)) if n.is_u64() || n.is_i64() => {
            return Err(err("schema_unsupported", format!("schema {n}")));
        }
        _ => return Err(invalid("schema must be 1")),
    }
    let m = serde_json::from_slice::<Object<Manifest>>(data)
        .map_err(|e| invalid(e.to_string()))?
        .0;
    check_fields(&m)?;
    if m.runtime_version != expected_version {
        return Err(err(
            "version_mismatch",
            format!(
                "the manifest is for {}, not {expected_version}",
                m.runtime_version
            ),
        ));
    }
    let shell = semver(shell_version).ok_or_else(|| {
        invalid(format!(
            "shell version {shell_version} is not MAJOR.MINOR.PATCH"
        ))
    })?;
    if shell < semver(&m.min_shell_version).unwrap_or([u64::MAX; 3]) {
        return Err(err(
            "shell_too_old",
            format!(
                "the runtime needs shell {} or later, not {shell_version}",
                m.min_shell_version
            ),
        ));
    }
    Ok(m)
}

/// The first non-whitespace byte, skipping an optional UTF-8 BOM.
fn trimmed_body(bytes: &[u8]) -> &[u8] {
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    let start = bytes
        .iter()
        .position(|b| !b.is_ascii_whitespace())
        .unwrap_or(bytes.len());
    &bytes[start..]
}

/// Whether a response body is an HTML page (a captive portal or proxy login page).
pub fn looks_like_html(bytes: &[u8]) -> bool {
    trimmed_body(bytes).first() == Some(&b'<')
}

/// Whether a manifest body starts like the JSON object its schema expects.
pub fn looks_like_json_object(bytes: &[u8]) -> bool {
    trimmed_body(bytes).first() == Some(&b'{')
}

/// Whether a signature body looks like the base64 text Tauri writes: one
/// base64 block (surrounding whitespace allowed) whose length is a multiple
/// of four. A plain-text block page ("Please sign in") fails this.
pub fn looks_like_signature(bytes: &[u8]) -> bool {
    let body = trimmed_body(bytes);
    let end = body
        .iter()
        .rposition(|b| !b.is_ascii_whitespace())
        .map_or(0, |i| i + 1);
    let body = &body[..end];
    !body.is_empty()
        && body.len().is_multiple_of(4)
        && body
            .iter()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='))
}

/// What a manifest or signature response actually held when it wasn't the
/// runtime file at all, such as a captive portal's HTML login page or a
/// proxy's plain-text block page. None means its shape is right and the
/// signature check should decide.
pub fn intercepted_response(manifest_body: &[u8], sig_body: Option<&[u8]>) -> Option<&'static str> {
    if looks_like_html(manifest_body) {
        return Some("an HTML page instead of the runtime manifest");
    }
    if !looks_like_json_object(manifest_body) {
        return Some("a non-JSON response instead of the runtime manifest");
    }
    if let Some(sig) = sig_body {
        if looks_like_html(sig) {
            return Some("an HTML page instead of the manifest signature");
        }
        if !looks_like_signature(sig) {
            return Some("a non-base64 response instead of the manifest signature");
        }
    }
    None
}

pub fn verify_and_parse(
    data: &[u8],
    sig_b64: &str,
    pubkeys: &[String],
    expected_version: &str,
    shell_version: &str,
) -> Result<Manifest, ManifestError> {
    verify_signature(data, sig_b64, pubkeys)?;
    parse(data, expected_version, shell_version)
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;

    const SHA: &str = "0000000000000000000000000000000000000000000000000000000000000000";
    const RV: &str = "2.3.0-r1";

    pub fn sample(version: &str) -> String {
        let image = version.split('-').next().unwrap_or(version);
        let d = |c: char| format!("sha256:{}", c.to_string().repeat(64));
        let (idx, lin, mac) = (d('8'), d('9'), d('1'));
        format!(
            r#"{{
  "schema": 1,
  "runtime_version": "{version}",
  "image_version": "{image}",
  "image": "docker.io/snapotter/snapotter",
  "image_index_digest": "{idx}",
  "pg_major": 17,
  "min_shell_version": "0.1.0",
  "built_at": "2026-11-12T03:00:00Z",
  "source_revision": "0123456789abcdef0123456789abcdef01234567",
  "artifacts": [
    {{ "platform": "linux-amd64", "role": "rootfs-tar", "file": "snapotter-runtime-{version}-linux-amd64.tar.zst",
      "size": 2072341264, "sha256": "{SHA}", "unpacked_size": 6876753920, "installed_bytes": 7045943296,
      "image_digest": "{lin}" }},
    {{ "platform": "macos-arm64", "role": "rootfs-ext4", "file": "snapotter-runtime-{version}-macos-arm64-rootfs.img.zst",
      "size": 869554567, "sha256": "{SHA}", "unpacked_size": 5260000000, "installed_bytes": 5260000000, "image_digest": "{mac}" }},
    {{ "platform": "macos-arm64", "role": "kernel", "file": "snapotter-runtime-{version}-macos-arm64-kernel.zst",
      "size": 1, "sha256": "{SHA}", "unpacked_size": 1, "installed_bytes": 1, "image_digest": "{mac}" }},
    {{ "platform": "macos-arm64", "role": "initrd", "file": "snapotter-runtime-{version}-macos-arm64-initrd.zst",
      "size": 1, "sha256": "{SHA}", "unpacked_size": 1, "installed_bytes": 1, "image_digest": "{mac}" }}
  ]
}}"#
        )
    }

    fn keypair() -> (String, minisign::SecretKey) {
        let kp = minisign::KeyPair::generate_unencrypted_keypair().unwrap();
        (STANDARD.encode(kp.pk.to_box().unwrap().to_string()), kp.sk)
    }

    fn sign_with(sk: &minisign::SecretKey, data: &[u8], comment: &str) -> String {
        let sig =
            minisign::sign(None, sk, std::io::Cursor::new(data), Some(comment), None).unwrap();
        STANDARD.encode(sig.to_string())
    }

    fn sign(sk: &minisign::SecretKey, data: &[u8]) -> String {
        sign_with(sk, data, "timestamp:1762743600\tfile:runtime-manifest.json")
    }

    /// The decoded minisign signature file's lines.
    fn sig_lines(sig_b64: &str) -> Vec<String> {
        let text = String::from_utf8(STANDARD.decode(sig_b64).unwrap()).unwrap();
        text.lines().map(str::to_string).collect()
    }

    fn wrap(lines: &[String]) -> String {
        STANDARD.encode(format!("{}\n", lines.join("\n")))
    }

    fn sig_err(data: &[u8], sig: &str, keys: &[String]) -> ManifestError {
        verify_signature(data, sig, keys).unwrap_err()
    }

    fn parse_err(data: &str) -> ManifestError {
        parse(data.as_bytes(), RV, "0.1.0").unwrap_err()
    }

    #[test]
    fn a_signed_manifest_parses_and_lists_its_platform() {
        let (pk, sk) = keypair();
        let data = sample(RV);
        let sig = sign(&sk, data.as_bytes());
        let m = verify_and_parse(data.as_bytes(), &sig, &[pk], RV, "0.1.0").unwrap();
        let linux = m.artifacts_for(Platform::LinuxAmd64);
        assert_eq!(linux.len(), 1);
        assert_eq!(linux[0].role, Role::RootfsTar);
        assert_eq!(
            linux[0].file,
            artifact_file(RV, Platform::LinuxAmd64, Role::RootfsTar)
        );
        assert_eq!(m.artifacts_for(Platform::MacosArm64).len(), 3);
    }

    #[test]
    fn artifact_names_come_from_version_platform_and_role() {
        assert_eq!(
            artifact_file("2.3.0-r1", Platform::LinuxAmd64, Role::RootfsTar),
            "snapotter-runtime-2.3.0-r1-linux-amd64.tar.zst"
        );
        assert_eq!(
            artifact_file("0.0.0-r12", Platform::MacosArm64, Role::RootfsExt4),
            "snapotter-runtime-0.0.0-r12-macos-arm64-rootfs.img.zst"
        );
        assert_eq!(
            artifact_file("0.0.0-r1", Platform::MacosArm64, Role::Kernel),
            "snapotter-runtime-0.0.0-r1-macos-arm64-kernel.zst"
        );
        assert_eq!(
            artifact_file("0.0.0-r1", Platform::MacosArm64, Role::Initrd),
            "snapotter-runtime-0.0.0-r1-macos-arm64-initrd.zst"
        );
    }

    #[test]
    fn the_next_key_verifies_too() {
        let (current, _) = keypair();
        let (next, sk) = keypair();
        let data = sample(RV);
        assert!(verify_signature(
            data.as_bytes(),
            &sign(&sk, data.as_bytes()),
            &[current, next]
        )
        .is_ok());
    }

    #[test]
    fn a_signature_names_the_key_that_made_it() {
        let (pk, sk) = keypair();
        let (other, _) = keypair();
        let sig = sign(&sk, b"data");
        assert_eq!(signature_key_id(&sig).unwrap(), public_key_id(&pk).unwrap());
        assert_ne!(
            signature_key_id(&sig).unwrap(),
            public_key_id(&other).unwrap()
        );
        assert_eq!(
            signature_key_id("bm9wZQ==").unwrap_err().code,
            "sig_invalid"
        );
        assert_eq!(public_key_id("bm9wZQ==").unwrap_err().code, "sig_invalid");
    }

    #[test]
    fn a_changed_byte_fails_the_signature() {
        let (pk, sk) = keypair();
        let data = sample(RV);
        let sig = sign(&sk, data.as_bytes());
        let tampered = data.replace("2072341264", "2072341265");
        let e = sig_err(tampered.as_bytes(), &sig, &[pk]);
        assert_eq!(e.code, "sig_invalid");
        assert!(
            e.detail.contains("does not match the manifest"),
            "{}",
            e.detail
        );
    }

    #[test]
    fn an_unknown_key_fails_and_no_keys_is_its_own_error() {
        let (_, sk) = keypair();
        let (other, _) = keypair();
        let data = sample(RV);
        let sig = sign(&sk, data.as_bytes());
        let e = sig_err(data.as_bytes(), &sig, std::slice::from_ref(&other));
        assert_eq!(e.code, "sig_invalid");
        assert!(e.detail.contains("signed by unknown key"), "{}", e.detail);
        assert_eq!(sig_err(data.as_bytes(), &sig, &[]).code, "sig_no_keys");
        assert_eq!(
            sig_err(data.as_bytes(), "not base64!", &[other]).code,
            "sig_invalid"
        );
    }

    #[test]
    fn a_key_that_is_not_a_minisign_ed25519_key_fails_closed() {
        let (pk, sk) = keypair();
        let data = sample(RV);
        let sig = sign(&sk, data.as_bytes());
        // A bad key anywhere in the list is a broken build, not a key to skip.
        assert_eq!(
            sig_err(data.as_bytes(), &sig, &[pk.clone(), "x".into()]).code,
            "sig_invalid"
        );
        let key_text = String::from_utf8(STANDARD.decode(&pk).unwrap()).unwrap();
        let body = key_text.lines().nth(1).unwrap().to_string();
        let mut raw = STANDARD.decode(&body).unwrap();
        raw[1] = b'D';
        let relabelled = format!("untrusted comment: k\n{}\n", STANDARD.encode(&raw));
        assert_eq!(
            sig_err(data.as_bytes(), &sig, &[STANDARD.encode(relabelled)]).code,
            "sig_invalid"
        );
        let three_lines = format!("{key_text}extra\n");
        assert_eq!(
            sig_err(data.as_bytes(), &sig, &[STANDARD.encode(three_lines)]).code,
            "sig_invalid"
        );
        let no_comment = format!("{body}\n");
        assert_eq!(
            sig_err(data.as_bytes(), &sig, &[STANDARD.encode(no_comment)]).code,
            "sig_invalid"
        );
        let short = format!("untrusted comment: k\n{}\n", STANDARD.encode(&raw[..41]));
        assert_eq!(
            sig_err(data.as_bytes(), &sig, &[STANDARD.encode(short)]).code,
            "sig_invalid"
        );
    }

    #[test]
    fn a_legacy_ed_label_is_refused() {
        let (pk, sk) = keypair();
        let data = sample(RV);
        let mut lines = sig_lines(&sign(&sk, data.as_bytes()));
        let mut blob = STANDARD.decode(&lines[1]).unwrap();
        assert_eq!(&blob[..2], b"ED");
        blob[1] = b'd';
        lines[1] = STANDARD.encode(&blob);
        let e = sig_err(data.as_bytes(), &wrap(&lines), &[pk]);
        assert_eq!(e.code, "sig_invalid");
        assert!(
            e.detail.contains("unsupported minisign signature"),
            "{}",
            e.detail
        );
    }

    #[test]
    fn the_trusted_comment_is_covered_by_the_global_signature() {
        let (pk, sk) = keypair();
        let data = sample(RV);
        let mut lines = sig_lines(&sign(&sk, data.as_bytes()));
        lines[2] = "trusted comment: timestamp:1\tfile:other.json".into();
        let e = sig_err(data.as_bytes(), &wrap(&lines), std::slice::from_ref(&pk));
        assert_eq!(e.code, "sig_invalid");
        assert!(
            e.detail.contains("trusted comment's signature"),
            "{}",
            e.detail
        );
        let mut lines = sig_lines(&sign(&sk, data.as_bytes()));
        let mut global = STANDARD.decode(&lines[3]).unwrap();
        global[0] ^= 1;
        lines[3] = STANDARD.encode(&global);
        assert!(sig_err(data.as_bytes(), &wrap(&lines), &[pk])
            .detail
            .contains("trusted comment's signature"));
    }

    #[test]
    fn crlf_and_blank_lines_are_tolerated_like_the_reference() {
        let (pk, sk) = keypair();
        let data = sample(RV);
        let lines = sig_lines(&sign(&sk, data.as_bytes()));
        let crlf = STANDARD.encode(format!("{}\r\n", lines.join("\r\n\r\n")));
        assert!(verify_signature(data.as_bytes(), &crlf, std::slice::from_ref(&pk)).is_ok());
        let padded = format!("  {}\n", sign(&sk, data.as_bytes()));
        assert!(verify_signature(data.as_bytes(), &padded, &[pk]).is_ok());
    }

    #[test]
    fn the_signature_envelope_is_strict() {
        let (pk, sk) = keypair();
        let data = sample(RV);
        let good = sig_lines(&sign(&sk, data.as_bytes()));
        let check = |lines: Vec<String>| {
            let e = sig_err(data.as_bytes(), &wrap(&lines), std::slice::from_ref(&pk));
            assert_eq!(e.code, "sig_invalid", "{lines:?}");
        };
        check(good[..3].to_vec());
        let mut extra = good.clone();
        extra.push("more".into());
        check(extra);
        let mut untrusted = good.clone();
        untrusted[0] = "comment: x".into();
        check(untrusted);
        let mut trusted = good.clone();
        trusted[2] = "trusted comment:x".into();
        check(trusted);
        let mut loose = good.clone();
        loose[1] = format!("{} ", good[1]);
        check(loose);
        let mut unpadded = good.clone();
        unpadded[3] = good[3].trim_end_matches('=').to_string();
        check(unpadded);
        let mut short = good.clone();
        short[1] = STANDARD.encode(&STANDARD.decode(&good[1]).unwrap()[..73]);
        check(short);
        let mut short_global = good.clone();
        short_global[3] = STANDARD.encode(&STANDARD.decode(&good[3]).unwrap()[..63]);
        check(short_global);
        // The outer wrapping is strict base64 too.
        let outer = wrap(&good);
        for loose_outer in [
            format!("{}\n{}", &outer[..8], &outer[8..]),
            format!("{}={}", &outer[..8], &outer[8..]),
        ] {
            assert_eq!(
                sig_err(data.as_bytes(), &loose_outer, std::slice::from_ref(&pk)).code,
                "sig_invalid"
            );
        }
        assert_eq!(
            sig_err(data.as_bytes(), "", std::slice::from_ref(&pk)).code,
            "sig_invalid"
        );
    }

    #[test]
    fn oversized_inputs_are_refused_before_any_crypto() {
        let (pk, sk) = keypair();
        let big = vec![b' '; MAX_SMALL_FILE + 1];
        let sig = sign(&sk, &big);
        assert_eq!(
            sig_err(&big, &sig, std::slice::from_ref(&pk)).code,
            "manifest_invalid"
        );
        let data = sample(RV);
        let huge_sig = "A".repeat(MAX_SMALL_FILE + 4);
        assert_eq!(
            sig_err(data.as_bytes(), &huge_sig, &[pk]).code,
            "sig_invalid"
        );
    }

    #[test]
    fn version_shell_and_schema_rules() {
        let data = sample(RV);
        assert_eq!(
            parse(data.as_bytes(), "2.3.0-r2", "0.1.0")
                .unwrap_err()
                .code,
            "version_mismatch"
        );
        let newer = data.replace(
            r#""min_shell_version": "0.1.0""#,
            r#""min_shell_version": "0.2.0""#,
        );
        let e = parse(newer.as_bytes(), RV, "0.1.0").unwrap_err();
        assert_eq!(e.code, "shell_too_old");
        assert!(
            e.detail.contains("needs shell 0.2.0 or later"),
            "{}",
            e.detail
        );
        // Numeric, not string, comparison.
        let ten = data.replace(
            r#""min_shell_version": "0.1.0""#,
            r#""min_shell_version": "0.10.0""#,
        );
        assert_eq!(
            parse(ten.as_bytes(), RV, "0.9.0").unwrap_err().code,
            "shell_too_old"
        );
        assert!(parse(ten.as_bytes(), RV, "0.10.0").is_ok());
        assert!(parse(data.as_bytes(), RV, "1.0.0").is_ok());
        assert_eq!(
            parse(data.as_bytes(), RV, "0.1").unwrap_err().code,
            "manifest_invalid"
        );
        let schema2 = data.replace(r#""schema": 1"#, r#""schema": 2"#);
        assert_eq!(parse_err(&schema2).code, "schema_unsupported");
        let schema0 = data.replace(r#""schema": 1"#, r#""schema": 0"#);
        assert_eq!(parse_err(&schema0).code, "schema_unsupported");
        let schema_str = data.replace(r#""schema": 1"#, r#""schema": "1""#);
        assert_eq!(parse_err(&schema_str).code, "manifest_invalid");
        let no_schema = data.replace(r#""schema": 1,"#, "");
        assert_eq!(parse_err(&no_schema).code, "manifest_invalid");
    }

    #[test]
    fn strict_fields_names_and_roles() {
        let data = sample(RV);
        let extra = data.replace(r#""pg_major": 17,"#, r#""pg_major": 17, "surprise": true,"#);
        assert_eq!(parse_err(&extra).code, "manifest_invalid");
        let proto = data.replace(r#""pg_major": 17,"#, r#""pg_major": 17, "__proto__": {},"#);
        assert_eq!(parse_err(&proto).code, "manifest_invalid");
        let path = data.replace(
            "snapotter-runtime-2.3.0-r1-linux-amd64.tar.zst",
            "../evil.tar.zst",
        );
        assert_eq!(parse_err(&path).code, "manifest_invalid");
        let other = data.replace(
            "2.3.0-r1-linux-amd64.tar.zst",
            "2.3.0-r2-linux-amd64.tar.zst",
        );
        assert_eq!(parse_err(&other).code, "manifest_invalid");
        let upper = data.replacen(SHA, &SHA.replace('0', "A"), 1);
        assert_eq!(parse_err(&upper).code, "manifest_invalid");
        let no_kernel = data.replace(r#""role": "kernel""#, r#""role": "initrd""#);
        assert_eq!(parse_err(&no_kernel).code, "manifest_invalid");
    }

    const UUID: &str = "4b0c7a52-1f3e-5d6a-9b8c-0d1e2f3a4b5c";

    /// `sample` plus a linux-amd64 rootfs-vhdx entry ending in `tail`.
    fn with_vhdx(tail: &str) -> String {
        let data = sample(RV);
        let vhdx = format!(
            r#"{{ "platform": "linux-amd64", "role": "rootfs-vhdx", "file": "snapotter-runtime-{RV}-linux-amd64-rootfs.vhdx.zst",
      "size": 2199000000, "sha256": "{SHA}", "unpacked_size": 7080000000, "installed_bytes": 7080000000,
      "image_digest": "sha256:{}"{tail} }},
    {{ "platform": "macos-arm64", "role": "rootfs-ext4","#,
            "9".repeat(64)
        );
        data.replacen(
            r#"{ "platform": "macos-arm64", "role": "rootfs-ext4","#,
            &vhdx,
            1,
        )
    }

    fn vhdx_fields() -> String {
        format!(
            r#", "fs_uuid": "{UUID}", "unpacked_sha256": "{}""#,
            "a".repeat(64)
        )
    }

    #[test]
    fn a_vhdx_is_optional_and_replaces_the_tar_only_when_asked_for() {
        let m = parse(with_vhdx(&vhdx_fields()).as_bytes(), RV, "0.1.0").unwrap();
        let vhdx = m
            .install_set(Platform::LinuxAmd64, Some(Role::RootfsVhdx))
            .into_iter()
            .map(|a| (a.role, a.fs_uuid.clone()))
            .collect::<Vec<_>>();
        assert_eq!(vhdx, [(Role::RootfsVhdx, Some(UUID.to_string()))]);
        let plain = m.install_set(Platform::LinuxAmd64, None);
        assert_eq!(plain.len(), 1);
        assert_eq!(plain[0].role, Role::RootfsTar);
        assert_eq!(plain[0].fs_uuid, None);
        assert_eq!(m.install_set(Platform::MacosArm64, None).len(), 3);
        // A manifest without the disk still installs the tar for Windows.
        let old = parse(sample(RV).as_bytes(), RV, "0.1.0").unwrap();
        let fallback = old.install_set(Platform::LinuxAmd64, Some(Role::RootfsVhdx));
        assert_eq!(fallback.len(), 1);
        assert_eq!(fallback[0].role, Role::RootfsTar);
        assert_eq!(
            artifact_file(RV, Platform::LinuxAmd64, Role::RootfsVhdx),
            "snapotter-runtime-2.3.0-r1-linux-amd64-rootfs.vhdx.zst"
        );
    }

    #[test]
    fn the_vhdx_fields_belong_to_the_vhdx_alone() {
        let hex = "a".repeat(64);
        let bad = [
            ("no fields", with_vhdx("")),
            (
                "no uuid",
                with_vhdx(&format!(r#", "unpacked_sha256": "{hex}""#)),
            ),
            ("no hash", with_vhdx(&format!(r#", "fs_uuid": "{UUID}""#))),
            (
                "upper uuid",
                with_vhdx(&format!(
                    r#", "fs_uuid": "{}", "unpacked_sha256": "{hex}""#,
                    UUID.to_uppercase()
                )),
            ),
            (
                "uuid without dashes",
                with_vhdx(&format!(
                    r#", "fs_uuid": "{}", "unpacked_sha256": "{hex}""#,
                    UUID.replace('-', "")
                )),
            ),
            (
                "short hash",
                with_vhdx(&format!(
                    r#", "fs_uuid": "{UUID}", "unpacked_sha256": "abc""#
                )),
            ),
            (
                "uuid on the tar",
                with(
                    r#""role": "rootfs-tar","#,
                    &format!(r#""role": "rootfs-tar", "fs_uuid": "{UUID}","#),
                ),
            ),
            (
                "hash on the tar",
                with(
                    r#""role": "rootfs-tar","#,
                    &format!(r#""role": "rootfs-tar", "unpacked_sha256": "{hex}","#),
                ),
            ),
            ("vhdx on macos", {
                let d = with_vhdx(&vhdx_fields());
                d.replacen(
                    r#""platform": "linux-amd64", "role": "rootfs-vhdx""#,
                    r#""platform": "macos-arm64", "role": "rootfs-vhdx""#,
                    1,
                )
            }),
            ("vhdx without the tar", {
                let d = with_vhdx(&vhdx_fields());
                let start = d
                    .find(r#"{ "platform": "linux-amd64", "role": "rootfs-tar""#)
                    .unwrap();
                let end = d[start..].find("},").unwrap() + start + 2;
                format!("{}{}", &d[..start], &d[end..])
            }),
            (
                "vhdx from another image",
                with_vhdx(&vhdx_fields()).replacen(
                    &format!(r#""image_digest": "sha256:{}", "fs_uuid""#, "9".repeat(64)),
                    &format!(r#""image_digest": "sha256:{}", "fs_uuid""#, "7".repeat(64)),
                    1,
                ),
            ),
        ];
        for (name, data) in bad {
            assert_eq!(parse_err(&data).code, "manifest_invalid", "{name}");
        }
    }

    /// One field replaced, everything else as in `sample`.
    fn with(from: &str, to: &str) -> String {
        let data = sample(RV);
        assert!(data.contains(from), "sample has no {from}");
        data.replacen(from, to, 1)
    }

    #[test]
    fn every_reference_field_rule_is_enforced() {
        let artifact_extra = with(
            r#""role": "rootfs-tar","#,
            r#""role": "rootfs-tar", "x": 1,"#,
        );
        let missing_top = with(r#""pg_major": 17,"#, "");
        let missing_artifact = with(r#""unpacked_size": 6876753920,"#, "");
        let duplicate_top = with(r#""pg_major": 17,"#, r#""pg_major": 17, "pg_major": 17,"#);
        let duplicate_artifact = with(
            r#""role": "rootfs-tar","#,
            r#""role": "rootfs-tar", "role": "rootfs-tar","#,
        );
        let bad = [
            ("unknown artifact key", artifact_extra),
            ("missing top key", missing_top),
            ("missing artifact key", missing_artifact),
            ("duplicate top key", duplicate_top),
            ("duplicate artifact key", duplicate_artifact),
            ("rv leading zero", sample("2.3.0-r01")),
            ("rv r0", sample("2.3.0-r0")),
            ("rv no revision", with(r#""runtime_version": "2.3.0-r1""#, r#""runtime_version": "2.3.0""#)),
            ("image_version disagrees", with(r#""image_version": "2.3.0""#, r#""image_version": "2.3.1""#)),
            ("image_version leading zero", sample("02.3.0-r1")),
            ("image uppercase", with("docker.io/snapotter", "docker.io/SnapOtter")),
            ("image empty", with(r#""image": "docker.io/snapotter/snapotter""#, r#""image": """#)),
            ("image space", with("docker.io/snapotter/snapotter", "docker.io/snap otter")),
            ("index digest short", with(&format!("sha256:{}", "8".repeat(64)), "sha256:8")),
            ("index digest upper", with(&format!("sha256:{}", "8".repeat(64)), &format!("sha256:{}", "A".repeat(64)))),
            ("pg_major low", with(r#""pg_major": 17"#, r#""pg_major": 9"#)),
            ("pg_major high", with(r#""pg_major": 17"#, r#""pg_major": 100"#)),
            ("pg_major float", with(r#""pg_major": 17"#, r#""pg_major": 17.5"#)),
            ("min shell not semver", with(r#""min_shell_version": "0.1.0""#, r#""min_shell_version": "0.1""#)),
            ("min shell leading zero", with(r#""min_shell_version": "0.1.0""#, r#""min_shell_version": "0.01.0""#)),
            ("min shell prerelease", with(r#""min_shell_version": "0.1.0""#, r#""min_shell_version": "0.1.0-beta""#)),
            ("built_at millis", with("2026-11-12T03:00:00Z", "2026-11-12T03:00:00.000Z")),
            ("built_at offset", with("2026-11-12T03:00:00Z", "2026-11-12T03:00:00+00:00")),
            ("built_at feb 30", with("2026-11-12T03:00:00Z", "2026-02-30T03:00:00Z")),
            ("built_at feb 29 non-leap", with("2026-11-12T03:00:00Z", "2026-02-29T03:00:00Z")),
            ("built_at 1900 not leap", with("2026-11-12T03:00:00Z", "1900-02-29T03:00:00Z")),
            ("built_at hour 24", with("2026-11-12T03:00:00Z", "2026-11-12T24:00:00Z")),
            ("built_at second 60", with("2026-11-12T03:00:00Z", "2026-11-12T23:59:60Z")),
            ("built_at month 13", with("2026-11-12T03:00:00Z", "2026-13-12T03:00:00Z")),
            ("built_at day 0", with("2026-11-12T03:00:00Z", "2026-11-00T03:00:00Z")),
            ("source revision short", with("0123456789abcdef0123456789abcdef01234567", "0123456")),
            ("source revision upper", with("0123456789abcdef0123456789abcdef01234567", "0123456789ABCDEF0123456789abcdef01234567")),
            ("no artifacts", {
                let data = sample(RV);
                let start = data.find("\"artifacts\": [").unwrap();
                format!("{}\"artifacts\": []\n}}", &data[..start])
            }),
            ("artifacts not array", {
                let data = sample(RV);
                let start = data.find("\"artifacts\": [").unwrap();
                format!("{}\"artifacts\": {{}}\n}}", &data[..start])
            }),
            ("unknown platform", with(r#""platform": "linux-amd64""#, r#""platform": "linux-arm64""#)),
            ("constructor platform", with(r#""platform": "linux-amd64""#, r#""platform": "constructor""#)),
            ("role on wrong platform", with(r#""role": "rootfs-tar""#, r#""role": "kernel""#)),
            ("size zero", with(r#""size": 2072341264"#, r#""size": 0"#)),
            ("size negative", with(r#""size": 2072341264"#, r#""size": -1"#)),
            ("size float", with(r#""size": 2072341264"#, r#""size": 2072341264.0"#)),
            ("size exponent", with(r#""size": 2072341264"#, r#""size": 2e9"#)),
            ("size string", with(r#""size": 2072341264"#, r#""size": "2072341264""#)),
            ("size above 2^53-1", with(r#""size": 2072341264"#, r#""size": 9007199254740992"#)),
            ("unpacked zero", with(r#""unpacked_size": 6876753920"#, r#""unpacked_size": 0"#)),
            ("installed zero", with(r#""installed_bytes": 7045943296"#, r#""installed_bytes": 0"#)),
            ("sha short", with(SHA, &SHA[..63])),
            ("sha non-hex", with(SHA, &SHA.replacen('0', "g", 1))),
            ("image digest bare", with(&format!("sha256:{}", "9".repeat(64)), &"9".repeat(64))),
            ("mixed images on macos", with(&format!("\"size\": 1, \"sha256\": \"{SHA}\", \"unpacked_size\": 1, \"installed_bytes\": 1, \"image_digest\": \"sha256:{}\"", "1".repeat(64)),
                &format!("\"size\": 1, \"sha256\": \"{SHA}\", \"unpacked_size\": 1, \"installed_bytes\": 1, \"image_digest\": \"sha256:{}\"", "2".repeat(64)))),
            ("array instead of object", "[1]".to_string()),
            ("artifact as array", {
                let data = sample(RV);
                let start = data.find("\"artifacts\": [").unwrap();
                format!(
                    "{}\"artifacts\": [[\"linux-amd64\", \"rootfs-tar\", \"snapotter-runtime-2.3.0-r1-linux-amd64.tar.zst\", 1, \"{SHA}\", 1, 1, \"sha256:{}\"]]\n}}",
                    &data[..start],
                    "9".repeat(64)
                )
            }),
            ("trailing garbage", format!("{} x", sample(RV))),
            ("not json", "nope".to_string()),
        ];
        for (name, text) in bad {
            let e = parse(text.as_bytes(), RV, "0.1.0");
            assert!(e.is_err(), "{name} was accepted");
            assert_eq!(e.unwrap_err().code, "manifest_invalid", "{name}");
        }
    }

    #[test]
    fn a_second_artifact_for_the_same_role_is_refused() {
        let data = sample(RV);
        let start = data.find("{ \"platform\": \"linux-amd64\"").unwrap();
        let end = data[start..].find("},").unwrap() + start + 2;
        let twice = format!("{}{}{}", &data[..end], &data[start..end], &data[end..]);
        assert_eq!(parse_err(&twice).code, "manifest_invalid");
    }

    #[test]
    fn edge_values_the_reference_accepts_are_accepted() {
        let max = with(r#""size": 2072341264"#, r#""size": 9007199254740991"#);
        assert!(parse(max.as_bytes(), RV, "0.1.0").is_ok());
        let leap = with("2026-11-12T03:00:00Z", "2024-02-29T23:59:59Z");
        assert!(parse(leap.as_bytes(), RV, "0.1.0").is_ok());
        let y2000 = with("2026-11-12T03:00:00Z", "2000-02-29T00:00:00Z");
        assert!(parse(y2000.as_bytes(), RV, "0.1.0").is_ok());
        // A platform may be absent (the shell only needs its own).
        let data = sample(RV);
        let mac = data.find(",\n    { \"platform\": \"macos-arm64\"").unwrap();
        let linux_only = format!("{}\n  ]\n}}", &data[..mac]);
        let m = parse(linux_only.as_bytes(), RV, "0.1.0").unwrap();
        assert!(m.artifacts_for(Platform::MacosArm64).is_empty());
        let big_rev = sample("10.20.30-r123");
        assert!(parse(big_rev.as_bytes(), "10.20.30-r123", "0.1.0").is_ok());
    }

    /// Cross-checks against manifests and signatures made by Plan 2's own
    /// tooling (scripts/desktop/runtime-manifest.mjs, the Tauri signer and
    /// verify-runtime.mjs). The directory holds `test-public-key.txt` and one
    /// `<case>.json` / `<case>.json.sig` pair per case, plus `verdicts.txt`
    /// with `<case> ok|reject|stricter <runtime version>` lines from the reference
    /// verifier. Nothing in it is committed: the generator makes a throwaway
    /// key each run.
    #[test]
    #[ignore = "needs SNAPOTTER_MANIFEST_CROSS_CHECK_DIR from the reference tooling"]
    fn agrees_with_the_reference_verifier() {
        let dir = std::path::PathBuf::from(
            std::env::var("SNAPOTTER_MANIFEST_CROSS_CHECK_DIR")
                .expect("set SNAPOTTER_MANIFEST_CROSS_CHECK_DIR"),
        );
        let key = std::fs::read_to_string(dir.join("test-public-key.txt")).unwrap();
        let keys = [key.trim().to_string()];
        let verdicts = std::fs::read_to_string(dir.join("verdicts.txt")).unwrap();
        let mut checked = 0;
        for line in verdicts.lines().filter(|l| !l.is_empty()) {
            let parts: Vec<&str> = line.split(' ').collect();
            let (case, verdict, rv) = (parts[0], parts[1], parts[2]);
            let data = std::fs::read(dir.join(format!("{case}.json"))).unwrap();
            let sig = std::fs::read_to_string(dir.join(format!("{case}.json.sig"))).unwrap();
            let got = verify_and_parse(&data, &sig, &keys, rv, "0.1.0");
            match verdict {
                "ok" => assert!(
                    got.is_ok(),
                    "{case}: reference accepts, shell refuses: {got:?}"
                ),
                "reject" => assert!(got.is_err(), "{case}: reference refuses, shell accepts"),
                // The reference accepts it, but the shell is deliberately
                // stricter (a size written as 4.096e3, say).
                "stricter" => assert!(got.is_err(), "{case}: the shell must refuse this"),
                other => panic!("bad verdict {other}"),
            }
            checked += 1;
        }
        assert!(checked > 0, "no cases in {}", dir.display());
        eprintln!("cross-checked {checked} cases");
    }

    #[test]
    fn html_and_non_json_responses_are_told_apart_from_signature_errors() {
        let manifest = sample(RV);
        let sig = STANDARD.encode("untrusted comment: signature\nAAAA\n");
        assert_eq!(intercepted_response(manifest.as_bytes(), None), None);
        assert_eq!(
            intercepted_response(manifest.as_bytes(), Some(sig.as_bytes())),
            None
        );
        // UTF-8 BOM and leading whitespace don't hide a valid JSON body.
        let bom = format!("\u{feff}\n  {manifest}");
        assert_eq!(
            intercepted_response(bom.as_bytes(), Some(sig.as_bytes())),
            None
        );

        let pages: [&[u8]; 2] = [
            b"<!doctype html><html><body>Sign in</body></html>",
            b"  \n<html><form></form></html>",
        ];
        for page in pages {
            let what = intercepted_response(page, None).unwrap();
            assert!(
                what.contains("HTML page") && what.contains("manifest"),
                "{what}"
            );
        }
        let text = intercepted_response(b"Sign in to this Wi-Fi network", None).unwrap();
        assert!(
            text.contains("non-JSON") && text.contains("manifest"),
            "{text}"
        );
        let html_sig =
            intercepted_response(manifest.as_bytes(), Some(b"<html>login</html>")).unwrap();
        assert!(
            html_sig.contains("HTML page") && html_sig.contains("signature"),
            "{html_sig}"
        );
        let text_sig = intercepted_response(manifest.as_bytes(), Some(b"Please sign in")).unwrap();
        assert!(
            text_sig.contains("non-base64") && text_sig.contains("signature"),
            "{text_sig}"
        );
    }
}
