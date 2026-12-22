//! Records a native crash (a bad memory access, an illegal instruction, an
//! abort) so the next launch can report it.
//!
//! The process is already broken when this code runs, so the handler only
//! stores a few numbers in a file opened beforehand: no allocation, no locks,
//! no formatting. Afterwards whatever handled the crash before still runs, so
//! the OS keeps writing its own crash report.
//!
//! Not caught here: Windows fail-fast and heap corruption, SIGKILL and a
//! power cut. Those show only as an unclean previous exit.

use std::fs::{File, OpenOptions};
use std::io;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

const MAGIC: u64 = 0x534e_4150_4352_5348;
const HEADER: usize = 4;
const MAX_FRAMES: usize = 64;
const WORDS: usize = HEADER + MAX_FRAMES;

static ENABLED: AtomicBool = AtomicBool::new(false);
static RECORDED: AtomicBool = AtomicBool::new(false);
/// When a Rust panic was last recorded, so the abort that can follow it isn't
/// reported as a second crash.
static LAST_PANIC_MS: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Debug, PartialEq)]
pub struct Record {
    /// A signal number, or a Windows exception code.
    pub signal: u64,
    pub code: u64,
    /// Innermost first.
    pub frames: Vec<u64>,
}

impl Record {
    pub fn name(&self) -> String {
        #[cfg(windows)]
        let name = match self.signal {
            0xC000_0005 => "EXCEPTION_ACCESS_VIOLATION",
            0xC000_001D => "EXCEPTION_ILLEGAL_INSTRUCTION",
            0xC000_00FD => "EXCEPTION_STACK_OVERFLOW",
            0xC000_0094 => "EXCEPTION_INT_DIVIDE_BY_ZERO",
            0xC000_0006 => "EXCEPTION_IN_PAGE_ERROR",
            0x8000_0003 => "EXCEPTION_BREAKPOINT",
            _ => return format!("exception {:#x}", self.signal),
        };
        #[cfg(unix)]
        let name = match self.signal as i32 {
            libc::SIGSEGV => "SIGSEGV",
            libc::SIGBUS => "SIGBUS",
            libc::SIGILL => "SIGILL",
            libc::SIGFPE => "SIGFPE",
            libc::SIGABRT => "SIGABRT",
            libc::SIGTRAP => "SIGTRAP",
            _ => return format!("signal {}", self.signal),
        };
        name.into()
    }
}

pub fn set_enabled(on: bool) {
    ENABLED.store(on, Ordering::SeqCst);
}

pub fn panic_recorded() {
    LAST_PANIC_MS.store(super::now_ms().max(1), Ordering::SeqCst);
}

/// Reads what an earlier launch left behind.
pub fn read(path: &Path) -> Option<Record> {
    let bytes = std::fs::read(path).ok()?;
    let words: Vec<u64> = bytes
        .chunks_exact(8)
        .map(|c| u64::from_ne_bytes(c.try_into().expect("8 bytes")))
        .collect();
    if words.len() < HEADER || words[0] != MAGIC {
        return None;
    }
    Some(Record {
        signal: words[1],
        code: words[2],
        frames: words[3..]
            .iter()
            .copied()
            .take_while(|w| *w != 0)
            .take(MAX_FRAMES)
            .collect(),
    })
}

/// Opens the record file and installs the handler. Called once, and only in
/// a build that has somewhere to send reports.
pub fn install(path: &Path) -> io::Result<()> {
    let file = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(path)?;
    sys::install(file)
}

pub fn clear(path: &Path) {
    let _ = OpenOptions::new().write(true).truncate(true).open(path);
}

pub fn clear_if_present(path: &Path) {
    if path.exists() {
        clear(path);
    }
}

/// The caller's return addresses, innermost first, for a Rust panic.
pub fn stack() -> Vec<u64> {
    sys::stack()
}

/// One crash per process, and none after an opt-out.
fn claim() -> bool {
    ENABLED.load(Ordering::SeqCst) && !RECORDED.swap(true, Ordering::SeqCst)
}

#[cfg(unix)]
mod sys {
    use super::*;
    use std::ffi::{c_int, c_void};
    use std::os::fd::IntoRawFd;
    use std::sync::atomic::{AtomicI32, AtomicPtr};

    const SIGNALS: [c_int; 6] = [
        libc::SIGSEGV,
        libc::SIGBUS,
        libc::SIGILL,
        libc::SIGFPE,
        libc::SIGABRT,
        libc::SIGTRAP,
    ];

    static FD: AtomicI32 = AtomicI32::new(-1);
    static PID: AtomicI32 = AtomicI32::new(0);
    static PREVIOUS: AtomicPtr<[libc::sigaction; 6]> = AtomicPtr::new(std::ptr::null_mut());

    pub fn install(file: File) -> io::Result<()> {
        // SAFETY: a zeroed sigaction is valid storage for the kernel to fill,
        // `on_signal` has the SA_SIGINFO signature, and the previous actions
        // are published before the first handler can run.
        unsafe {
            let mut previous: Box<[libc::sigaction; 6]> = Box::new(std::mem::zeroed());
            for (i, sig) in SIGNALS.iter().enumerate() {
                if libc::sigaction(*sig, std::ptr::null(), &mut previous[i]) != 0 {
                    return Err(io::Error::last_os_error());
                }
            }
            PREVIOUS.store(Box::into_raw(previous), Ordering::SeqCst);
            FD.store(file.into_raw_fd(), Ordering::SeqCst);
            PID.store(libc::getpid(), Ordering::SeqCst);
            let mut action: libc::sigaction = std::mem::zeroed();
            action.sa_sigaction = on_signal as *const () as usize;
            action.sa_flags = libc::SA_SIGINFO | libc::SA_ONSTACK;
            libc::sigemptyset(&mut action.sa_mask);
            for sig in SIGNALS {
                if libc::sigaction(sig, &action, std::ptr::null_mut()) != 0 {
                    return Err(io::Error::last_os_error());
                }
            }
        }
        Ok(())
    }

    /// The faulting instruction and frame pointer from the saved registers.
    #[allow(clippy::unnecessary_cast)]
    unsafe fn registers(context: *mut c_void) -> (u64, u64) {
        if context.is_null() {
            return (0, 0);
        }
        let uc = &*(context as *const libc::ucontext_t);
        #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
        return (
            uc.uc_mcontext.gregs[libc::REG_RIP as usize] as u64,
            uc.uc_mcontext.gregs[libc::REG_RBP as usize] as u64,
        );
        #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
        return (uc.uc_mcontext.pc as u64, uc.uc_mcontext.regs[29] as u64);
        #[cfg(target_os = "macos")]
        {
            if uc.uc_mcontext.is_null() {
                return (0, 0);
            }
            let ss = &(*uc.uc_mcontext).__ss;
            #[cfg(target_arch = "aarch64")]
            return (ss.__pc as u64, ss.__fp as u64);
            #[cfg(target_arch = "x86_64")]
            return (ss.__rip as u64, ss.__rbp as u64);
        }
        #[allow(unreachable_code)]
        {
            let _ = uc;
            (0, 0)
        }
    }

    /// Two words at `addr`, or None when it isn't mapped: the kernel does the
    /// copy, so a bad frame pointer can't fault inside the handler.
    #[cfg(target_os = "linux")]
    unsafe fn read_pair(addr: u64) -> Option<[u64; 2]> {
        let mut out = [0u64; 2];
        let local = libc::iovec {
            iov_base: out.as_mut_ptr().cast(),
            iov_len: 16,
        };
        let remote = libc::iovec {
            iov_base: addr as *mut c_void,
            iov_len: 16,
        };
        let n = libc::process_vm_readv(libc::getpid(), &local, 1, &remote, 1, 0);
        (n == 16).then_some(out)
    }

    #[cfg(target_os = "macos")]
    unsafe fn read_pair(addr: u64) -> Option<[u64; 2]> {
        extern "C" {
            static mach_task_self_: u32;
            fn mach_vm_read_overwrite(
                task: u32,
                address: u64,
                size: u64,
                data: u64,
                out_size: *mut u64,
            ) -> i32;
        }
        let mut out = [0u64; 2];
        let mut got = 0u64;
        let rc =
            mach_vm_read_overwrite(mach_task_self_, addr, 16, out.as_mut_ptr() as u64, &mut got);
        (rc == 0 && got == 16).then_some(out)
    }

    /// arm64 system libraries sign return addresses in the top bits.
    fn plain(addr: u64) -> u64 {
        addr & 0x0000_7fff_ffff_ffff
    }

    unsafe fn write_at(fd: c_int, words: &[u64], offset: usize) {
        libc::pwrite(
            fd,
            words.as_ptr().cast(),
            std::mem::size_of_val(words),
            (offset * 8) as libc::off_t,
        );
    }

    unsafe fn after_panic() -> bool {
        let last = LAST_PANIC_MS.load(Ordering::SeqCst);
        if last == 0 {
            return false;
        }
        let mut now: libc::timespec = std::mem::zeroed();
        libc::clock_gettime(libc::CLOCK_REALTIME, &mut now);
        let now = now.tv_sec as u64 * 1000 + now.tv_nsec as u64 / 1_000_000;
        now.saturating_sub(last) < 2000
    }

    unsafe fn record(sig: c_int, code: c_int, context: *mut c_void) {
        let fd = FD.load(Ordering::SeqCst);
        if fd < 0 || (sig == libc::SIGABRT && after_panic()) || !claim() {
            return;
        }
        let (pc, mut fp) = registers(context);
        // The crash itself first: walking the stack may not finish.
        write_at(
            fd,
            &[MAGIC, sig as u64, code as u32 as u64, plain(pc).max(1)],
            0,
        );
        let mut frames = [0u64; MAX_FRAMES - 1];
        let mut n = 0;
        while n < frames.len() && fp != 0 && fp % 8 == 0 {
            let Some([next, ret]) = read_pair(fp) else {
                break;
            };
            if plain(ret) == 0 {
                break;
            }
            frames[n] = plain(ret);
            n += 1;
            // The stack grows down, so a caller's frame is always higher.
            if next <= fp {
                break;
            }
            fp = next;
        }
        write_at(fd, &frames[..n], HEADER);
    }

    extern "C" fn on_signal(sig: c_int, info: *mut libc::siginfo_t, context: *mut c_void) {
        // SAFETY: only async-signal-safe calls and atomics are used, `info`
        // and `context` come from the kernel, and PREVIOUS is never freed.
        unsafe {
            // A child between fork and exec shares this handler and the file.
            let own = libc::getpid() == PID.load(Ordering::SeqCst);
            let code = if info.is_null() { 0 } else { (*info).si_code };
            if own {
                record(sig, code, context);
            }
            let previous = PREVIOUS.load(Ordering::SeqCst);
            let slot = SIGNALS.iter().position(|s| *s == sig);
            match slot {
                Some(i) if !previous.is_null() => {
                    libc::sigaction(sig, &(*previous)[i], std::ptr::null_mut());
                }
                _ => {
                    libc::signal(sig, libc::SIG_DFL);
                }
            }
            // Returning runs a faulting instruction again, which reaches the
            // previous handler with its own context. A signal someone sent,
            // or a trap that already moved past its instruction, wouldn't
            // come back, so it is raised again.
            #[cfg(target_os = "linux")]
            let sent = code <= 0;
            #[cfg(not(target_os = "linux"))]
            let sent = code == 0 || code >= 0x10000;
            if sent || sig == libc::SIGTRAP || sig == libc::SIGABRT {
                libc::raise(sig);
            }
        }
    }

    pub fn stack() -> Vec<u64> {
        extern "C" {
            fn _Unwind_Backtrace(
                f: extern "C" fn(*mut c_void, *mut c_void) -> c_int,
                arg: *mut c_void,
            ) -> c_int;
            fn _Unwind_GetIP(context: *mut c_void) -> usize;
        }
        extern "C" fn each(context: *mut c_void, arg: *mut c_void) -> c_int {
            // SAFETY: arg is the Vec passed below, alive for the whole walk.
            let frames = unsafe { &mut *(arg as *mut Vec<u64>) };
            // SAFETY: the unwinder passes a live context.
            let ip = unsafe { _Unwind_GetIP(context) } as u64;
            if ip != 0 {
                frames.push(plain(ip));
            }
            // 0 continues; 4 is _URC_END_OF_STACK.
            if frames.len() < MAX_FRAMES {
                0
            } else {
                4
            }
        }
        let mut frames: Vec<u64> = Vec::with_capacity(MAX_FRAMES);
        // SAFETY: `each` has the callback's signature, and `frames` outlives
        // the call.
        unsafe { _Unwind_Backtrace(each, (&mut frames as *mut Vec<u64>).cast()) };
        frames
    }
}

#[cfg(windows)]
mod sys {
    use super::*;
    use std::os::windows::io::IntoRawHandle;
    use std::sync::atomic::{AtomicIsize, AtomicUsize};
    use windows_sys::Win32::Storage::FileSystem::WriteFile;
    use windows_sys::Win32::System::Diagnostics::Debug::{
        SetUnhandledExceptionFilter, EXCEPTION_POINTERS, LPTOP_LEVEL_EXCEPTION_FILTER,
    };

    const EXCEPTION_CONTINUE_SEARCH: i32 = 0;

    static HANDLE: AtomicIsize = AtomicIsize::new(0);
    static PREVIOUS: AtomicUsize = AtomicUsize::new(0);

    // kernel32's name for it; windows-sys only has the ntdll one.
    #[link(name = "kernel32")]
    extern "system" {
        #[link_name = "RtlCaptureStackBackTrace"]
        fn capture_stack(skip: u32, count: u32, frames: *mut usize, hash: *mut u32) -> u16;
    }

    pub fn install(file: File) -> io::Result<()> {
        HANDLE.store(file.into_raw_handle() as isize, Ordering::SeqCst);
        // SAFETY: `on_exception` has the filter's signature. The filter it
        // replaces is kept and called from it.
        let previous = unsafe { SetUnhandledExceptionFilter(Some(on_exception)) };
        PREVIOUS.store(previous.map_or(0, |f| f as usize), Ordering::SeqCst);
        Ok(())
    }

    unsafe fn write(words: &[u64]) {
        let mut wrote = 0u32;
        WriteFile(
            HANDLE.load(Ordering::SeqCst) as _,
            words.as_ptr().cast(),
            std::mem::size_of_val(words) as u32,
            &mut wrote,
            std::ptr::null_mut(),
        );
    }

    unsafe extern "system" fn on_exception(info: *const EXCEPTION_POINTERS) -> i32 {
        if !info.is_null() && !(*info).ExceptionRecord.is_null() && claim() {
            let record = &*(*info).ExceptionRecord;
            // The crash itself first: walking the stack may not finish.
            write(&[
                MAGIC,
                record.ExceptionCode as u32 as u64,
                0,
                (record.ExceptionAddress as u64).max(1),
            ]);
            let mut raw = [0usize; MAX_FRAMES - 1];
            let n = capture_stack(0, raw.len() as u32, raw.as_mut_ptr(), std::ptr::null_mut());
            let mut frames = [0u64; MAX_FRAMES - 1];
            for i in 0..n as usize {
                frames[i] = raw[i] as u64;
            }
            write(&frames[..n as usize]);
        }
        let previous = PREVIOUS.load(Ordering::SeqCst);
        if previous != 0 {
            let previous: LPTOP_LEVEL_EXCEPTION_FILTER = std::mem::transmute(previous);
            if let Some(f) = previous {
                return f(info);
            }
        }
        EXCEPTION_CONTINUE_SEARCH
    }

    pub fn stack() -> Vec<u64> {
        let mut raw = [0usize; MAX_FRAMES];
        // SAFETY: raw has room for the count passed.
        let n =
            unsafe { capture_stack(0, raw.len() as u32, raw.as_mut_ptr(), std::ptr::null_mut()) };
        raw[..n as usize].iter().map(|f| *f as u64).collect()
    }
}

/// Every loaded program and library, for turning addresses into names.
pub fn images() -> Vec<super::event::Image> {
    use findshlibs::{SharedLibrary, SharedLibraryId, TargetSharedLibrary, TARGET_SUPPORTED};
    let mut out = Vec::new();
    if !TARGET_SUPPORTED {
        return out;
    }
    TargetSharedLibrary::each(|lib| {
        let debug_id = lib.debug_id().and_then(|id| match id {
            SharedLibraryId::Uuid(b) => Some(uuid::Uuid::from_bytes(b).to_string()),
            SharedLibraryId::GnuBuildId(b) => {
                let mut id = [0u8; 16];
                let n = b.len().min(16);
                id[..n].copy_from_slice(&b[..n]);
                // Sentry's debug id reads the first three fields as little
                // endian.
                id[..4].reverse();
                id[4..6].reverse();
                id[6..8].reverse();
                Some(uuid::Uuid::from_bytes(id).to_string())
            }
            SharedLibraryId::PdbSignature(mut id, age) => {
                id[..4].reverse();
                id[4..6].reverse();
                id[6..8].reverse();
                Some(format!("{}-{age:x}", uuid::Uuid::from_bytes(id)))
            }
            _ => None,
        });
        let name = lib.name().to_string_lossy();
        let name = name.rsplit(['/', '\\']).next().unwrap_or_default();
        let addr = if cfg!(windows) {
            lib.virtual_memory_bias().0
        } else {
            lib.actual_load_addr().0
        };
        out.push(super::event::Image {
            name: if name.is_empty() {
                "snapotter-desktop".into()
            } else {
                name.into()
            },
            addr: addr as u64,
            size: lib.len() as u64,
            debug_id,
            code_id: lib.id().map(|id| id.to_string()),
        });
    });
    out
}

/// Crashes on purpose, for the fleet's tests of this file.
#[cfg(any(test, feature = "fleet-test"))]
#[inline(never)]
pub fn crash_now(how: &str) {
    match how {
        // SAFETY: not safe on purpose.
        "segv" => unsafe {
            std::ptr::write_volatile(std::hint::black_box(8usize) as *mut u32, 1);
        },
        "abort" => std::process::abort(),
        _ => panic!("crash on purpose"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_record_that_is_not_ours_is_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("crash.bin");
        assert_eq!(read(&path), None);
        for bytes in [&b""[..], b"short", &[0u8; 64]] {
            std::fs::write(&path, bytes).unwrap();
            assert_eq!(read(&path), None);
        }
        let words = [MAGIC, 11, 1, 0x1000, 0x2000, 0, 0x3000];
        let bytes: Vec<u8> = words.iter().flat_map(|w| w.to_ne_bytes()).collect();
        std::fs::write(&path, bytes).unwrap();
        assert_eq!(read(&path).unwrap().frames, vec![0x1000, 0x2000]);
        clear(&path);
        assert_eq!(read(&path), None);
    }

    /// Runs in a child process started by the tests below; does nothing in a
    /// normal run.
    #[test]
    fn child_that_crashes() {
        let Ok(spec) = std::env::var("SNAPOTTER_CRASH_CHILD") else {
            return;
        };
        let (how, path) = spec.split_once(':').unwrap();
        install(Path::new(path)).unwrap();
        set_enabled(how != "optout");
        crash_now(if how == "optout" { "segv" } else { how });
    }

    fn crash_child(how: &str) -> (std::process::ExitStatus, Option<Record>) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("crash.bin");
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "reporting::crash::tests::child_that_crashes"])
            .env("SNAPOTTER_CRASH_CHILD", format!("{how}:{}", path.display()))
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .unwrap();
        (status, read(&path))
    }

    #[test]
    fn a_bad_memory_access_is_recorded_and_the_process_still_dies_of_it() {
        let (status, record) = crash_child("segv");
        let record = record.expect("a crash record");
        assert!(record.name().contains("SEGV") || record.name().contains("ACCESS_VIOLATION"));
        assert!(record.frames[0] > 1);
        #[cfg(unix)]
        {
            use std::os::unix::process::ExitStatusExt;
            // Rust's own stack-overflow handler ran next and passed it on.
            assert_eq!(status.signal(), Some(libc::SIGSEGV));
        }
        #[cfg(windows)]
        assert_eq!(status.code().map(|c| c as u32), Some(0xC000_0005));
    }

    #[cfg(unix)]
    #[test]
    fn an_abort_is_recorded_and_still_aborts() {
        use std::os::unix::process::ExitStatusExt;
        let (status, record) = crash_child("abort");
        assert_eq!(record.unwrap().name(), "SIGABRT");
        assert_eq!(status.signal(), Some(libc::SIGABRT));
    }

    #[test]
    fn nothing_is_recorded_after_an_opt_out() {
        let (status, record) = crash_child("optout");
        assert!(!status.success());
        assert_eq!(record, None);
    }

    #[test]
    fn the_panic_stack_and_the_image_list_describe_this_program() {
        let images = images();
        assert!(!images.is_empty());
        assert!(images
            .iter()
            .all(|i| !i.name.contains('/') && !i.name.contains('\\')));
        let frames = stack();
        assert!(frames.len() > 2);
        assert!(frames
            .iter()
            .any(|f| images.iter().any(|i| *f >= i.addr && *f - i.addr < i.size)));
    }
}
