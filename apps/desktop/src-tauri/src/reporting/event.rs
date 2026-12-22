//! Builds the Sentry event for one failure, and takes everything personal
//! out of the text that goes into it.

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::facts::Facts;

/// A loaded program or library, for turning addresses into function names.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Image {
    /// Base name only: the full path holds the user's home directory for an
    /// AppImage or an app run from Downloads.
    pub name: String,
    pub addr: u64,
    pub size: u64,
    pub debug_id: Option<String>,
    pub code_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Crumb {
    pub at: f64,
    pub category: String,
    pub message: String,
}

pub struct Failure {
    /// The closed set of failure kinds, also the `kind` tag.
    pub kind: &'static str,
    pub level: &'static str,
    /// The exception's type and text. Built from fixed words, codes and
    /// numbers, or by `panic_text`.
    pub title: String,
    pub value: String,
    pub tags: Vec<(&'static str, String)>,
    /// Groups the report and limits repeats. None lets Sentry group by the
    /// stack and `repeat_key` do the limiting.
    pub fingerprint: Option<Vec<String>>,
    pub repeat_key: String,
    /// Innermost first.
    pub frames: Vec<u64>,
}

impl Failure {
    pub fn coded(kind: &'static str, title: &str, codes: &[&str]) -> Self {
        let value = codes.join(" ");
        let mut fingerprint = vec!["desktop".to_string(), kind.to_string()];
        fingerprint.extend(codes.iter().map(|c| c.to_string()));
        Self {
            kind,
            level: "error",
            title: title.to_string(),
            repeat_key: fingerprint.join("|"),
            value,
            tags: Vec::new(),
            fingerprint: Some(fingerprint),
            frames: Vec::new(),
        }
    }
}

pub struct Context<'a> {
    pub facts: &'a Facts,
    pub crumbs: &'a [Crumb],
    pub images: &'a [Image],
    pub environment: &'a str,
    pub instance_id: &'a str,
    pub at_ms: u64,
}

/// Drops path parts that name the machine or the person who built or runs
/// the app, and keeps the crate-relative end that says where the code is.
pub fn source_path(file: &str) -> String {
    let file = file.replace('\\', "/");
    let after = |marker: &str, skip: usize| {
        let rest = &file[file.find(marker)? + marker.len()..];
        rest.splitn(skip + 1, '/').nth(skip).map(str::to_string)
    };
    let cut = after("/registry/src/", 1)
        .or_else(|| after("/git/checkouts/", 1))
        .or_else(|| after("/rustc/", 1));
    if let Some(cut) = cut {
        return cut;
    }
    let relative = !file.starts_with('/') && !file.contains(':') && !file.contains("..");
    if relative && file.starts_with("src/") {
        return file;
    }
    file.rsplit('/').next().unwrap_or("unknown").to_string()
}

fn digits_after<'a>(text: &'a str, marker: &str) -> Option<&'a str> {
    let rest = &text[text.find(marker)? + marker.len()..];
    let signed = rest.strip_prefix('-').unwrap_or(rest);
    let n = signed.bytes().take_while(u8::is_ascii_digit).count();
    (n > 0 && n <= 12).then(|| &rest[..rest.len() - signed.len() + n])
}

/// The numbers worth keeping from an error's text: an exit status and an OS
/// error number. The rest can hold paths, so it is never sent.
pub fn numbers_in(detail: &str) -> Vec<(&'static str, String)> {
    let mut out = Vec::new();
    if let Some(n) = digits_after(detail, "Code(").or_else(|| digits_after(detail, "exit code ")) {
        out.push(("exit_code", n.to_string()));
    }
    if let Some(n) = digits_after(detail, "Signal(") {
        out.push(("exit_signal", n.to_string()));
    }
    if let Some(n) = digits_after(detail, "os error ") {
        out.push(("os_error", n.to_string()));
    }
    out
}

/// A panic's text. One written in the source is safe as it is. One built at
/// run time can hold a path or a file name, so only known parts survive.
pub fn panic_text(literal: Option<&str>, formatted: Option<&str>) -> String {
    if let Some(text) = literal {
        return text.to_string();
    }
    let Some(text) = formatted else {
        return "panic without a message".into();
    };
    if let Some(rest) = text.strip_prefix("index out of bounds: the len is ") {
        let words_ok = rest
            .split(' ')
            .all(|w| ["but", "the", "index", "is"].contains(&w) || w.parse::<u64>().is_ok());
        if words_ok {
            return text.to_string();
        }
    }
    let known = [
        "called `Result::unwrap()` on an `Err` value",
        "called `Result::expect_err()` on an `Ok` value",
        "assertion `left == right` failed",
        "assertion `left != right` failed",
        "range end index",
        "range start index",
        "slice index starts at",
        "failed to spawn thread",
        "byte index",
    ];
    let mut out = known
        .iter()
        .find(|p| text.starts_with(**p))
        .copied()
        .unwrap_or("message withheld")
        .to_string();
    if let Some(code) =
        digits_after(text, "Os { code: ").or_else(|| digits_after(text, "os error "))
    {
        out.push_str(&format!(", os error {code}"));
    }
    if let Some(at) = text.find("kind: ") {
        let kind: String = text[at + 6..]
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric())
            .take(32)
            .collect();
        if !kind.is_empty() {
            out.push_str(&format!(", kind {kind}"));
        }
    }
    out
}

fn image_of(images: &[Image], addr: u64) -> Option<&Image> {
    images
        .iter()
        .find(|i| addr >= i.addr && addr - i.addr < i.size)
}

/// `module+0x1234`, which stays the same between launches.
pub fn relative(images: &[Image], addr: u64) -> String {
    match image_of(images, addr) {
        Some(i) => format!("{}+{:#x}", i.name, addr - i.addr),
        None => "unknown".into(),
    }
}

fn image_type() -> &'static str {
    match std::env::consts::OS {
        "windows" => "pe",
        "macos" => "macho",
        _ => "elf",
    }
}

pub fn build(id: &str, failure: &Failure, cx: &Context<'_>) -> Value {
    // An address outside every known image could point at anything, the
    // user's data included, so it is left out.
    let known: Vec<(u64, &Image)> = failure
        .frames
        .iter()
        .filter_map(|a| image_of(cx.images, *a).map(|i| (*a, i)))
        .collect();
    let mut used: Vec<&Image> = Vec::new();
    for (_, image) in &known {
        if !used.contains(image) {
            used.push(image);
        }
    }
    let frames: Vec<Value> = known
        .iter()
        .rev()
        .map(|(a, i)| {
            json!({
                "instruction_addr": format!("{a:#x}"),
                "image_addr": format!("{:#x}", i.addr),
                "package": i.name,
            })
        })
        .collect();
    let images: Vec<Value> = used
        .iter()
        .map(|i| {
            let mut v = json!({
                "type": image_type(),
                "image_addr": format!("{:#x}", i.addr),
                "image_size": i.size,
                "code_file": i.name,
                "debug_file": i.name,
            });
            if let Some(id) = &i.debug_id {
                v["debug_id"] = json!(id);
            }
            if let Some(id) = &i.code_id {
                v["code_id"] = json!(id);
            }
            v
        })
        .collect();

    let mut tags = Map::new();
    for (k, v) in cx.facts.pairs() {
        tags.insert(k.into(), json!(v));
    }
    tags.insert("kind".into(), json!(failure.kind));
    tags.insert("deploy_mode".into(), json!("desktop"));
    if !cx.instance_id.is_empty() {
        tags.insert("instance_id".into(), json!(cx.instance_id));
    }
    for (k, v) in &failure.tags {
        tags.insert((*k).into(), json!(v));
    }

    let mut exception = json!({
        "type": failure.title,
        "value": failure.value,
        "mechanism": { "type": failure.kind, "handled": failure.level != "fatal" },
    });
    if !frames.is_empty() {
        exception["stacktrace"] = json!({ "frames": frames });
    }
    let crumbs: Vec<Value> = cx
        .crumbs
        .iter()
        .map(|c| json!({ "timestamp": c.at, "category": c.category, "message": c.message }))
        .collect();
    let mut event = json!({
        "event_id": id,
        "timestamp": cx.at_ms as f64 / 1000.0,
        "platform": "native",
        "level": failure.level,
        "logger": "desktop-shell",
        "release": format!("snapotter-desktop@{}", cx.facts.shell_version),
        "environment": cx.environment,
        "tags": tags,
        "exception": { "values": [exception] },
        "breadcrumbs": { "values": crumbs },
        "sdk": {
            "name": "snapotter.desktop",
            "version": env!("CARGO_PKG_VERSION"),
            "settings": { "infer_ip": "never" },
        },
    });
    if !images.is_empty() {
        event["debug_meta"] = json!({ "images": images });
    }
    if let Some(f) = &failure.fingerprint {
        event["fingerprint"] = json!(f);
    }
    event
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn source_paths_lose_every_home_directory() {
        for (given, want) in [
            ("src/app.rs", "src/app.rs"),
            (r"src\updater.rs", "src/updater.rs"),
            (
                "/Users/alice/.cargo/registry/src/index.crates.io-1/wry-0.57.2/src/lib.rs",
                "wry-0.57.2/src/lib.rs",
            ),
            (
                r"C:\Users\alice\.cargo\registry\src\index-1\tao-0.37.2\src\x.rs",
                "tao-0.37.2/src/x.rs",
            ),
            (
                "/rustc/abc123/library/core/src/option.rs",
                "library/core/src/option.rs",
            ),
            ("/home/alice/code/src/app.rs", "app.rs"),
            (r"D:\alice\build.rs", "build.rs"),
            ("../alice/x.rs", "x.rs"),
        ] {
            assert_eq!(source_path(given), want, "{given}");
        }
    }

    #[test]
    fn a_run_time_panic_message_keeps_no_path_or_name() {
        let secret = "called `Result::unwrap()` on an `Err` value: Os { code: 2, kind: NotFound, message: \"/Users/alice/tax return.pdf\" }";
        let text = panic_text(None, Some(secret));
        assert_eq!(
            text,
            "called `Result::unwrap()` on an `Err` value, os error 2, kind NotFound"
        );
        assert_eq!(
            panic_text(None, Some("opening C:\\Users\\alice\\cv.docx")),
            "message withheld"
        );
        assert_eq!(
            panic_text(
                None,
                Some("byte index 3 is not a char boundary; it is inside 'é' of `résumé alice.pdf`")
            ),
            "byte index"
        );
        assert_eq!(
            panic_text(
                None,
                Some("index out of bounds: the len is 3 but the index is 9")
            ),
            "index out of bounds: the len is 3 but the index is 9"
        );
        assert_eq!(
            panic_text(
                None,
                Some("index out of bounds: the len is alice but the index is 9")
            ),
            "message withheld"
        );
        assert_eq!(panic_text(Some("no window"), None), "no window");
        assert_eq!(panic_text(None, None), "panic without a message");
    }

    #[test]
    fn only_numbers_survive_from_an_error_s_detail() {
        assert_eq!(
            numbers_in("Code(137)"),
            vec![("exit_code", "137".to_string())]
        );
        assert_eq!(
            numbers_in("/Users/alice/x: No space left on device (os error 28)"),
            vec![("os_error", "28".to_string())]
        );
        assert!(numbers_in("alice's disk").is_empty());
    }

    #[test]
    fn an_event_names_only_images_that_hold_a_frame() {
        let image = |name: &str, addr| Image {
            name: name.into(),
            addr,
            size: 0x100,
            debug_id: Some("d".into()),
            code_id: None,
        };
        let images = [image("snapotter-desktop", 0x1000), image("libgtk", 0x5000)];
        let facts = Facts::here("2.4.0-r1");
        let mut failure = Failure::coded("native_crash", "SIGSEGV", &["x"]);
        failure.frames = vec![0x1010, 0xdead_beef, 0x1020];
        let v = build(
            "id",
            &failure,
            &Context {
                facts: &facts,
                crumbs: &[],
                images: &images,
                environment: "test",
                instance_id: "i",
                at_ms: 1500,
            },
        );
        let frames = v["exception"]["values"][0]["stacktrace"]["frames"]
            .as_array()
            .unwrap();
        // Sentry wants the innermost frame last.
        assert_eq!(frames.len(), 2);
        assert_eq!(frames[1]["instruction_addr"], "0x1010");
        assert_eq!(v["debug_meta"]["images"].as_array().unwrap().len(), 1);
        assert_eq!(v["tags"]["host_os"], facts.host_os);
        assert_eq!(v["tags"]["engine_version"], "2.4.0-r1");
        assert_eq!(v["sdk"]["settings"]["infer_ip"], "never");
        assert_eq!(
            v["release"],
            format!("snapotter-desktop@{}", env!("CARGO_PKG_VERSION"))
        );
        for absent in ["user", "server_name", "request"] {
            assert!(v.get(absent).is_none(), "{absent}");
        }
        assert_eq!(relative(&images, 0x1010), "snapotter-desktop+0x10");
    }
}
