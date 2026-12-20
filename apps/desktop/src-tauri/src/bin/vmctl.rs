//! Fleet-test CLI for the macOS VM, the role A2's host/vm.sh played: install a
//! runtime, boot it with the test control channel, send it commands, stop it.
//! Same code paths as the app, no UI. Built only with
//! `--features vmctl-cli --bin vmctl` (which enables `fleet-test`); on other
//! OSes it exits with an error, so a Linux or Windows build still succeeds.
//!
//!   vmctl paths
//!   vmctl install <artifact dir holding runtime-manifest.json>
//!   vmctl boot <runtime_version> [--port N] [--memory-mib N] [--ignore-stop]
//!   vmctl cmd <command...>
//!   vmctl stop
//!
//! SNAPOTTER_TEST_DATA_ROOT and SNAPOTTER_TEST_SIDECAR_DIR override the
//! defaults (~/Library/Application Support/SnapOtter, this binary's folder).

#[cfg(target_os = "macos")]
fn main() {
    mac::main()
}

#[cfg(not(target_os = "macos"))]
fn main() {
    eprintln!("vmctl: the macOS VM backend exists only on macOS");
    std::process::exit(2);
}

#[cfg(target_os = "macos")]
mod mac {
    use sha2::{Digest, Sha256};
    use snapotter_desktop_lib::backend::macos::runtime::{MacVm, TestOptions};
    use snapotter_desktop_lib::backend::macos::stop::{self, Pid};
    use snapotter_desktop_lib::backend::macos::{control, gvproxy, sizing, stale};
    use snapotter_desktop_lib::backend::VerifiedArtifact;
    use snapotter_desktop_lib::manifest::{Manifest, Platform};
    use snapotter_desktop_lib::paths;
    use std::collections::BTreeMap;
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::path::{Path, PathBuf};
    use std::process::exit;
    use std::time::{Duration, Instant};

    const DEFAULT_PORT: u16 = 18351;
    const READY_DEADLINE: Duration = Duration::from_secs(120);

    fn die(msg: impl std::fmt::Display) -> ! {
        eprintln!("vmctl: {msg:#}");
        exit(1)
    }

    fn data_root() -> PathBuf {
        std::env::var_os("SNAPOTTER_TEST_DATA_ROOT")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                let home = std::env::var_os("HOME").unwrap_or_else(|| die("no HOME"));
                PathBuf::from(home).join("Library/Application Support/SnapOtter")
            })
    }

    fn sidecars() -> PathBuf {
        if let Some(dir) = std::env::var_os("SNAPOTTER_TEST_SIDECAR_DIR") {
            return PathBuf::from(dir);
        }
        let exe = std::env::current_exe().unwrap_or_else(|e| die(e));
        exe.parent()
            .unwrap_or_else(|| die("this binary has no folder"))
            .to_path_buf()
    }

    fn random_hex(n: usize) -> String {
        let mut buf = vec![0u8; n];
        std::fs::File::open("/dev/urandom")
            .and_then(|mut f| f.read_exact(&mut buf))
            .unwrap_or_else(|e| die(e));
        hex::encode(buf)
    }

    /// Plan 3 §1.3's launch environment as the core builds it on macOS (no
    /// HOST: bind_loopback() is false), plus SNAPOTTER_TELEMETRY=0 so a test VM
    /// sends nothing.
    fn test_env(port: u16, token: &str) -> BTreeMap<String, String> {
        let ram_gb = (sizing::host_memory_bytes().unwrap_or(0) as f64 / 1e9).round() as u64;
        let cpus = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(1);
        [
            ("SNAPOTTER_DESKTOP", "1".to_string()),
            ("NODE_ENV", "production".into()),
            ("AUTH_ENABLED", "false".into()),
            ("PORT", port.to_string()),
            ("SNAPOTTER_DESKTOP_TOKEN", token.into()),
            ("SNAPOTTER_INSTANCE_ID", uuid::Uuid::new_v4().to_string()),
            ("SNAPOTTER_ANALYTICS_DEFAULT", "off".into()),
            ("SNAPOTTER_TELEMETRY", "0".into()),
            ("EMBEDDED_PG_PORT", "25432".into()),
            ("EMBEDDED_REDIS_PORT", "26379".into()),
            ("EMBEDDED_DB_PASSWORDS", "1".into()),
            ("WORKSPACE_PATH", "/data/workspace".into()),
            ("SNAPOTTER_HOST_OS", "darwin".into()),
            ("SNAPOTTER_HOST_ARCH", "arm64".into()),
            ("SNAPOTTER_INSTALL_FORMAT", "dmg".into()),
            ("SNAPOTTER_RUNTIME_BACKEND", "vz-vfkit".into()),
            ("SNAPOTTER_HOST_RAM_GB", ram_gb.to_string()),
            ("SNAPOTTER_HOST_CPUS", cpus.to_string()),
            ("SNAPOTTER_HOST_FREE_DISK_GB", "100".into()),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v))
        .collect()
    }

    fn readyz(port: u16) -> bool {
        let addr = ([127, 0, 0, 1], port).into();
        let Ok(mut s) = TcpStream::connect_timeout(&addr, Duration::from_secs(2)) else {
            return false;
        };
        let _ = s.set_read_timeout(Some(Duration::from_secs(2)));
        let req = format!(
            "GET /api/v1/readyz HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
        );
        if s.write_all(req.as_bytes()).is_err() {
            return false;
        }
        let mut buf = [0u8; 16];
        matches!(s.read(&mut buf), Ok(n) if n >= 12 && &buf[9..12] == b"200")
    }

    fn sha256(path: &Path) -> String {
        let mut file = std::fs::File::open(path).unwrap_or_else(|e| die(e));
        let mut hasher = Sha256::new();
        std::io::copy(&mut file, &mut hasher).unwrap_or_else(|e| die(e));
        hex::encode(hasher.finalize())
    }

    /// The fleet runtime's manifest is read unsigned: vmctl tests the VM, and
    /// the signature path is the app's (Plan 3's manifest tests). Each file's
    /// sha256 is still checked, as the core does before install_runtime.
    fn install(vm: &MacVm, dir: &Path) {
        let text = std::fs::read(dir.join("runtime-manifest.json")).unwrap_or_else(|e| die(e));
        let manifest: Manifest = serde_json::from_slice(&text).unwrap_or_else(|e| die(e));
        let mac = manifest.artifacts_for(Platform::MacosArm64);
        let paths: Vec<PathBuf> = mac.iter().map(|a| dir.join(&a.file)).collect();
        for (a, path) in mac.iter().zip(&paths) {
            if sha256(path) != a.sha256 {
                die(format!("{} doesn't match its sha256", path.display()));
            }
        }
        let files: Vec<VerifiedArtifact<'_>> = mac
            .iter()
            .zip(&paths)
            .map(|(a, path)| VerifiedArtifact { artifact: a, path })
            .collect();
        let t0 = Instant::now();
        vm.install(&manifest.runtime_version, &files, &mut |_, _| true)
            .unwrap_or_else(|e| die(format!("{}: {}", e.code, e.detail)));
        println!(
            "installed {} in {:.1} s",
            manifest.runtime_version,
            t0.elapsed().as_secs_f64()
        );
    }

    fn boot(vm: &MacVm, root: &Path, console: &Path, args: &[String]) {
        let rv = args.get(1).unwrap_or_else(|| die("boot <runtime_version>"));
        let flag = |name: &str| {
            args.iter()
                .position(|a| a == name)
                .and_then(|i| args.get(i + 1))
        };
        let number = |name: &str| {
            flag(name).map(|v| {
                v.parse::<u64>()
                    .unwrap_or_else(|_| die(format!("{name} {v}")))
            })
        };
        let port = number("--port").map_or(DEFAULT_PORT, |p| {
            u16::try_from(p).unwrap_or_else(|_| die(format!("--port {p}")))
        });
        let test = TestOptions {
            test_control: true,
            ignore_stop: args.iter().any(|a| a == "--ignore-stop"),
            memory_mib: number("--memory-mib"),
            console_direct: true,
        };
        let token = random_hex(32);
        // Like the core: one rotated copy of the runtime log per boot.
        std::fs::create_dir_all(root.join("logs")).unwrap_or_else(|e| die(e));
        paths::rotate_log(console).unwrap_or_else(|e| die(e));
        let t0 = Instant::now();
        let mut running = vm
            .launch(rv, port, &test_env(port, &token), console, test)
            .unwrap_or_else(|e| die(e));
        let session = format!(r#"{{"port":{port},"token":"{token}"}}"#);
        gvproxy::write_private(
            &vm.layout().run.join("vmctl-session.json"),
            session.as_bytes(),
        )
        .unwrap_or_else(|e| die(e));
        let deadline = Instant::now() + READY_DEADLINE;
        while !readyz(port) {
            if let Ok(Some(status)) = running.try_wait() {
                die(format!(
                    "the VM stopped during boot ({status}); see {}",
                    console.display()
                ));
            }
            if Instant::now() > deadline {
                die(format!(
                    "readyz not 200 after {} s",
                    READY_DEADLINE.as_secs()
                ));
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        println!(
            "readyz 200 after {:.1} s ({} MiB, {} vCPUs)",
            t0.elapsed().as_secs_f64(),
            running.size.memory_mib,
            running.size.cpus
        );
        // Leave the VM running for later vmctl calls: no Drop, so no stop.
        // vfkit and gvproxy run in their own process group and outlive this
        // process; the data-disk lock goes when it exits, and `vmctl stop`
        // finds the VM by its arguments, as a relaunched shell would.
        std::mem::forget(running);
    }

    /// Stops this layout's VM the way a relaunched shell's cleanup does, but
    /// says how the stop went. Under the data-disk lock, like that cleanup, so
    /// a VM the app is still running is refused rather than stopped.
    fn stop_vm(vm: &MacVm) {
        let layout = vm.layout();
        if !layout.root.exists() {
            println!("no VM running");
            return;
        }
        let _lock = stale::lock(layout).unwrap_or_else(|e| die(e));
        let snapshot = stale::ps_snapshot().unwrap_or_else(|e| die(e));
        let found = stale::candidates(&snapshot, layout);
        let mut verified: Vec<(Pid, stale::Kind)> = found
            .into_iter()
            .filter_map(|(pid, kind)| Pid::verified(pid, kind.program()).map(|p| (p, kind)))
            .collect();
        let Some(index) = verified.iter().position(|(_, k)| *k == stale::Kind::Vfkit) else {
            for (pid, _) in &verified {
                stale::end_pid(pid);
            }
            stale::remove_run_files(layout);
            println!("no VM running");
            return;
        };
        let (mut vfkit, _) = verified.swap_remove(index);
        let stopped = stop::stop_sequence(layout, stop::PRODUCTION, &mut vfkit);
        for (pid, kind) in &verified {
            if *kind == stale::Kind::Gvproxy {
                stale::end_pid(pid);
            }
        }
        stale::remove_run_files(layout);
        println!(
            "stopped: {:?} after {:.1} s",
            stopped.method, stopped.seconds
        );
    }

    pub fn main() {
        let args: Vec<String> = std::env::args().skip(1).collect();
        let root = data_root();
        let console = paths::Layout::new(root.clone()).runtime_log();
        let vm = MacVm::new(&root, sidecars());
        match args.first().map(String::as_str) {
            Some("paths") => {
                let mut prev = console.clone().into_os_string();
                prev.push(".1");
                println!(
                    "root={}\nrun={}\nconsole={}\nconsole_prev={}",
                    vm.layout().root.display(),
                    vm.layout().run.display(),
                    console.display(),
                    PathBuf::from(prev).display()
                );
            }
            Some("install") => install(
                &vm,
                Path::new(args.get(1).unwrap_or_else(|| die("install <dir>"))),
            ),
            Some("boot") => boot(&vm, &root, &console, &args),
            Some("cmd") => {
                let line = args[1..].join(" ");
                match control::send(
                    &vm.layout().socket("control.sock"),
                    &line,
                    Duration::from_secs(60),
                ) {
                    Ok(reply) => print!("{reply}"),
                    Err(e) => die(e),
                }
            }
            Some("stop") => stop_vm(&vm),
            _ => die("usage: vmctl paths|install|boot|cmd|stop"),
        }
    }
}
