//! NVIDIA device nodes and driver libraries to bind into the sandbox when the
//! host has them (spec §4.4). Libraries go under /run/host-gpu because the
//! read-only runtime has no mount points where the container toolkit puts them.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Command;

pub const HOST_GPU_DIR: &str = "/run/host-gpu";
const DEVICE_NODES: &[&str] = &[
    "/dev/nvidiactl",
    "/dev/nvidia-uvm",
    "/dev/nvidia-uvm-tools",
    "/dev/nvidia-modeset",
];
const LIB_PREFIXES: &[&str] = &["libcuda.so", "libcudadebugger.so", "libnvidia-"];

#[derive(Debug, Default, PartialEq, Eq)]
pub struct GpuBinds {
    pub dev: Vec<PathBuf>,
    pub ro: Vec<(PathBuf, PathBuf)>,
}

/// `ldconfig` is `ldconfig -p` output; only 64-bit x86 libraries count.
pub fn discover(
    exists: &dyn Fn(&Path) -> bool,
    ldconfig: &str,
    nvidia_smi: Option<PathBuf>,
) -> GpuBinds {
    if !exists(Path::new("/dev/nvidiactl")) {
        return GpuBinds::default();
    }
    let mut dev: Vec<PathBuf> = DEVICE_NODES
        .iter()
        .map(PathBuf::from)
        .filter(|p| exists(p))
        .collect();
    for n in 0..64 {
        let p = PathBuf::from(format!("/dev/nvidia{n}"));
        if exists(&p) {
            dev.push(p);
        }
    }
    let mut seen = HashSet::new();
    let mut ro = Vec::new();
    for line in ldconfig.lines() {
        let Some((left, path)) = line.split_once(" => ") else {
            continue;
        };
        let Some((name, flags)) = left.trim().split_once(' ') else {
            continue;
        };
        if !flags.contains("x86-64") || !LIB_PREFIXES.iter().any(|p| name.starts_with(p)) {
            continue;
        }
        if seen.insert(name.to_string()) {
            ro.push((
                PathBuf::from(path.trim()),
                PathBuf::from(format!("{HOST_GPU_DIR}/lib/{name}")),
            ));
        }
    }
    if let Some(smi) = nvidia_smi {
        ro.push((smi, PathBuf::from(format!("{HOST_GPU_DIR}/bin/nvidia-smi"))));
    }
    GpuBinds { dev, ro }
}

pub fn discover_host() -> GpuBinds {
    let ldconfig = ["/sbin/ldconfig", "/usr/sbin/ldconfig"]
        .iter()
        .find_map(|p| Command::new(p).arg("-p").output().ok())
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
        .unwrap_or_default();
    let smi = ["/usr/bin/nvidia-smi", "/usr/local/bin/nvidia-smi"]
        .iter()
        .map(PathBuf::from)
        .find(|p| p.exists());
    discover(&|p| p.exists(), &ldconfig, smi)
}

#[cfg(test)]
mod tests {
    use super::*;

    const LDCONFIG: &str = "1234 libs found in cache `/etc/ld.so.cache'
\tlibz.so.1 (libc6,x86-64) => /lib/x86_64-linux-gnu/libz.so.1
\tlibnvidia-ml.so.1 (libc6,x86-64) => /lib/x86_64-linux-gnu/libnvidia-ml.so.1
\tlibcuda.so.1 (libc6,x86-64) => /lib/x86_64-linux-gnu/libcuda.so.1
\tlibcuda.so.1 (libc6) => /lib/i386-linux-gnu/libcuda.so.1
\tlibcuda.so (libc6,x86-64) => /lib/x86_64-linux-gnu/libcuda.so
\tlibcudadebugger.so.1 (libc6,x86-64, OS ABI: Linux 3.2.0) => /lib/x86_64-linux-gnu/libcudadebugger.so.1
";

    #[test]
    fn no_nvidiactl_means_no_binds() {
        assert_eq!(discover(&|_| false, LDCONFIG, None), GpuBinds::default());
    }

    #[test]
    fn devices_libraries_and_nvidia_smi_are_bound() {
        let present = ["/dev/nvidiactl", "/dev/nvidia-uvm", "/dev/nvidia0"];
        let b = discover(
            &|p| present.iter().any(|x| Path::new(x) == p),
            LDCONFIG,
            Some("/usr/bin/nvidia-smi".into()),
        );
        assert_eq!(
            b.dev,
            vec![
                PathBuf::from("/dev/nvidiactl"),
                PathBuf::from("/dev/nvidia-uvm"),
                PathBuf::from("/dev/nvidia0")
            ]
        );
        let dests: Vec<String> = b.ro.iter().map(|(_, d)| d.display().to_string()).collect();
        assert_eq!(
            dests,
            vec![
                "/run/host-gpu/lib/libnvidia-ml.so.1",
                "/run/host-gpu/lib/libcuda.so.1",
                "/run/host-gpu/lib/libcuda.so",
                "/run/host-gpu/lib/libcudadebugger.so.1",
                "/run/host-gpu/bin/nvidia-smi",
            ]
        );
        assert_eq!(
            b.ro[1].0,
            PathBuf::from("/lib/x86_64-linux-gnu/libcuda.so.1")
        );
    }
}
