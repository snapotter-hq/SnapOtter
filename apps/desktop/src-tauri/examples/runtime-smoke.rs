//! Boots a desktop runtime with no window, through the same LinuxBackend the
//! app uses (plan Task 24).
//!   runtime-smoke <root> <runtime-version> [--install <archive.tar.zst>]
//! Prints `READY port=<p> pg=<p> redis=<p> took_ms=<n>` and writes
//! <root>/smoke-session (mode 0600: `<port> <token>`) once readyz passes.
//! SIGTERM or SIGINT then stops the runtime; it prints
//! `STOPPED clean=<bool> took_ms=<n>` and exits 0 only on a clean stop.
//! SMOKE_GPU=off boots without the GPU binds.

#[cfg(not(target_os = "linux"))]
fn main() {
    eprintln!("runtime-smoke runs on Linux only");
    std::process::exit(2);
}

#[cfg(target_os = "linux")]
fn main() {
    use std::fs;
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    use snapotter_desktop_lib::backend::linux::LinuxBackend;
    use snapotter_desktop_lib::backend::{
        Backend, BackendContext, BootRequest, InstallFormat, PrereqStatus, VerifiedArtifact,
    };
    use snapotter_desktop_lib::config::GpuMode;
    use snapotter_desktop_lib::launch_env::{self, LaunchInputs};
    use snapotter_desktop_lib::manifest::{Artifact, Platform, Role};
    use snapotter_desktop_lib::ports::{self, PortPlan};
    use snapotter_desktop_lib::readiness::{wait_ready, ReadyProbe};
    use snapotter_desktop_lib::{download, extract, token};

    fn die(msg: impl std::fmt::Display) -> ! {
        eprintln!("runtime-smoke: {msg}");
        std::process::exit(1);
    }

    // install_runtime insists on the stream's exact decompressed length (the
    // manifest's unpacked_size). A bare archive has no manifest beside it, so
    // count it with the same decoder the install uses.
    fn unpacked_size(archive: &Path) -> std::io::Result<u64> {
        let mut decoder = extract::zstd_reader(fs::File::open(archive)?)?;
        std::io::copy(&mut decoder, &mut std::io::sink())
    }

    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() < 2 {
        die("usage: runtime-smoke <root> <runtime-version> [--install <archive.tar.zst>]");
    }
    let root = PathBuf::from(&args[0]);
    let version = args[1].clone();
    let backend = LinuxBackend::new(BackendContext {
        root: root.clone(),
        resource_dir: None,
    });

    if args.get(2).map(String::as_str) == Some("--install") {
        let archive = PathBuf::from(
            args.get(3)
                .unwrap_or_else(|| die("--install needs an archive")),
        );
        let a = Artifact {
            platform: Platform::LinuxAmd64,
            role: Role::RootfsTar,
            file: archive
                .file_name()
                .unwrap_or_else(|| die("--install needs a file"))
                .to_string_lossy()
                .into_owned(),
            size: fs::metadata(&archive).unwrap_or_else(|e| die(e)).len(),
            sha256: download::sha256_file(&archive).unwrap_or_else(|e| die(e)),
            unpacked_size: unpacked_size(&archive).unwrap_or_else(|e| die(e)),
            installed_bytes: 0,
            image_digest: String::new(),
            fs_uuid: None,
            unpacked_sha256: None,
        };
        backend
            .install_runtime(
                &version,
                &[VerifiedArtifact {
                    artifact: &a,
                    path: &archive,
                }],
                &mut |_, _| true,
            )
            .unwrap_or_else(|e| die(e));
        println!("INSTALLED {version}");
    }
    match backend.check_prereqs() {
        Ok(PrereqStatus::Ready) => {}
        other => die(format!("sandbox not ready: {other:?}")),
    }
    let mut random = token::random_u16;
    let p = match ports::plan(
        (None, None, None),
        &|port| backend.port_available(port),
        &mut random,
    ) {
        PortPlan::Ready(p) => p,
        other => die(format!("{other:?}")),
    };
    let session = token::new_session_token();
    let instance_id = token::new_instance_id();
    let env = launch_env::build(&LaunchInputs {
        ports: &p,
        token: &session,
        instance_id: &instance_id,
        analytics_off: true,
        bind_loopback: backend.bind_loopback(),
        facts: backend.host_facts(),
        free_disk_bytes: backend.free_disk_bytes().unwrap_or(0),
        kind: backend.kind(),
        format: Some(InstallFormat::Deb),
    });
    let gpu = if std::env::var("SMOKE_GPU").as_deref() == Ok("off") {
        GpuMode::Off
    } else {
        GpuMode::Auto
    };
    fs::create_dir_all(root.join("logs")).unwrap_or_else(|e| die(e));
    let log = root.join("logs/runtime.log");
    // Registered before the spawn, so a stop asked for during boot still goes
    // through handle.stop instead of killing this process outright.
    let stop = Arc::new(AtomicBool::new(false));
    for sig in [signal_hook::consts::SIGTERM, signal_hook::consts::SIGINT] {
        signal_hook::flag::register(sig, Arc::clone(&stop)).unwrap_or_else(|e| die(e));
    }
    let stopping = || stop.load(Ordering::SeqCst);
    let mut handle = backend
        .start(&BootRequest {
            runtime_version: &version,
            port: p.app,
            env: &env,
            log_path: &log,
            gpu,
        })
        .unwrap_or_else(|e| die(e));
    let probe = ReadyProbe::new();
    match wait_ready(
        &|| probe.ready(p.app),
        &mut || handle.try_wait().ok().flatten(),
        &stopping,
        backend.boot_timeout(),
    ) {
        Ok(took) => println!(
            "READY port={} pg={} redis={} took_ms={}",
            p.app,
            p.pg,
            p.redis,
            took.as_millis()
        ),
        Err(e) => {
            let _ = handle.stop(Duration::from_secs(15));
            die(format!("not ready: {e:?}"));
        }
    }
    let mut f = fs::OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .mode(0o600)
        .open(root.join("smoke-session"))
        .unwrap_or_else(|e| die(e));
    writeln!(f, "{} {session}", p.app).unwrap_or_else(|e| die(e));
    drop(f);

    // The main thread spawned bwrap and stays alive until the stop, which
    // --die-with-parent needs.
    while !stopping() {
        std::thread::sleep(Duration::from_millis(100));
    }
    let out = handle
        .stop(Duration::from_secs(15))
        .unwrap_or_else(|e| die(e));
    println!(
        "STOPPED clean={} took_ms={}",
        out.clean,
        out.took.as_millis()
    );
    std::process::exit(if out.clean { 0 } else { 1 });
}
