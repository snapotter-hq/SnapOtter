//! Elevation through UAC (spec 4.2): ShellExecuteExW with the "runas" verb.
//! There is no documented way for a running process to elevate itself.
//!
//! The wait is cancellable (Plan 3's `run_prereq` polls a cancel check), in
//! both halves: ShellExecuteExW blocks until the UAC prompt is answered, so it
//! runs on a helper thread, and the elevated process is waited on in short
//! slices. A cancel stops the wait but doesn't kill the elevated process: a
//! medium-integrity shell may not be allowed to, and stopping `wsl --install`
//! halfway would leave Windows features half-configured. It finishes on its
//! own, and the next probe sees whatever it did.

use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;
use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, ERROR_CANCELLED, HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT,
};
use windows_sys::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject};
use windows_sys::Win32::UI::Shell::{
    ShellExecuteExW, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS,
    SHELLEXECUTEINFOW,
};
use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

/// How long each wait slice blocks before the cancel check runs again.
const POLL: Duration = Duration::from_millis(200);

#[derive(Debug, PartialEq, Eq)]
pub enum Elevated {
    Exited(u32),
    /// The user closed or refused the UAC prompt.
    Declined,
    /// The shell cancelled before the process finished (or before it started).
    Cancelled,
    /// A Win32 error code from ShellExecuteExW or the wait.
    Failed(u32),
}

enum Launch {
    /// The process handle, as an integer so it can cross the thread boundary.
    Started(isize),
    Declined,
    Failed(u32),
}

fn wide(s: &OsStr) -> Vec<u16> {
    s.encode_wide().chain(std::iter::once(0)).collect()
}

/// Calls `step`, which blocks for at most the slice it is given, until it
/// yields a value or `cancelled` returns true. A value wins over a cancel
/// that arrives in the same slice.
fn poll_cancellable<T>(
    mut step: impl FnMut(Duration) -> Option<T>,
    cancelled: &dyn Fn() -> bool,
) -> Option<T> {
    loop {
        if let Some(value) = step(POLL) {
            return Some(value);
        }
        if cancelled() {
            return None;
        }
    }
}

fn shell_execute_runas(exe: &Path, params: &str) -> Launch {
    let verb = wide(OsStr::new("runas"));
    let file = wide(exe.as_os_str());
    let params = wide(OsStr::new(params));
    let mut info: SHELLEXECUTEINFOW = unsafe { std::mem::zeroed() };
    info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
    // NO_UI: a launch error comes back as a code instead of a modal message
    // box, which nobody can dismiss from a non-interactive session. It doesn't
    // suppress the UAC prompt itself.
    info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI;
    info.lpVerb = verb.as_ptr();
    info.lpFile = file.as_ptr();
    info.lpParameters = params.as_ptr();
    // Visible: wsl --install shows its own progress in that console.
    info.nShow = SW_SHOWNORMAL;
    if unsafe { ShellExecuteExW(&mut info) } == 0 {
        let err = unsafe { GetLastError() };
        return if err == ERROR_CANCELLED {
            Launch::Declined
        } else {
            Launch::Failed(err)
        };
    }
    if info.hProcess.is_null() {
        return Launch::Failed(0);
    }
    Launch::Started(info.hProcess as isize)
}

/// Run `exe params` elevated and wait for it, polling `cancelled` while the
/// UAC prompt is up and while the process runs. Blocks: call it off the UI
/// thread.
pub fn run_elevated(exe: &Path, params: &str, cancelled: &dyn Fn() -> bool) -> Elevated {
    if cancelled() {
        return Elevated::Cancelled;
    }
    let (tx, rx) = mpsc::channel();
    let exe = exe.to_path_buf();
    let params = params.to_string();
    std::thread::spawn(move || {
        if let Err(mpsc::SendError(Launch::Started(handle))) =
            tx.send(shell_execute_runas(&exe, &params))
        {
            // Cancelled while the prompt was up: nobody waits for it now.
            unsafe { CloseHandle(handle as HANDLE) };
        }
    });
    let launch = poll_cancellable(
        |slice| match rx.recv_timeout(slice) {
            Ok(launch) => Some(launch),
            Err(mpsc::RecvTimeoutError::Timeout) => None,
            Err(mpsc::RecvTimeoutError::Disconnected) => Some(Launch::Failed(0)),
        },
        cancelled,
    );
    let handle = match launch {
        None => return Elevated::Cancelled,
        Some(Launch::Declined) => return Elevated::Declined,
        Some(Launch::Failed(err)) => return Elevated::Failed(err),
        Some(Launch::Started(handle)) => handle as HANDLE,
    };
    let waited = poll_cancellable(
        |slice| match unsafe { WaitForSingleObject(handle, slice.as_millis() as u32) } {
            WAIT_OBJECT_0 => Some(Ok(())),
            WAIT_TIMEOUT => None,
            _ => Some(Err(unsafe { GetLastError() })),
        },
        cancelled,
    );
    let result = match waited {
        None => Elevated::Cancelled,
        Some(Err(err)) => Elevated::Failed(err),
        Some(Ok(())) => {
            let mut code = 0u32;
            if unsafe { GetExitCodeProcess(handle, &mut code) } == 0 {
                Elevated::Failed(unsafe { GetLastError() })
            } else {
                Elevated::Exited(code)
            }
        }
    };
    unsafe { CloseHandle(handle) };
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use std::time::Instant;
    use windows_sys::Win32::Security::{
        GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
    };
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    #[test]
    fn poll_returns_the_value_without_asking_about_cancel_first() {
        let asked = Cell::new(0);
        let got = poll_cancellable(|_| Some(7), &|| {
            asked.set(asked.get() + 1);
            true
        });
        assert_eq!(got, Some(7));
        assert_eq!(asked.get(), 0);
    }

    #[test]
    fn poll_stops_once_cancelled() {
        let steps = Cell::new(0);
        let got: Option<()> = poll_cancellable(
            |_| {
                steps.set(steps.get() + 1);
                None
            },
            &|| steps.get() >= 3,
        );
        assert_eq!(got, None);
        assert_eq!(steps.get(), 3);
    }

    #[test]
    fn a_cancel_before_the_start_launches_nothing() {
        // A launch attempt would fail with ERROR_FILE_NOT_FOUND instead.
        let missing = Path::new(r"C:\no\such\snapotter-elevate-test.exe");
        assert_eq!(run_elevated(missing, "", &|| true), Elevated::Cancelled);
    }

    /// The live tests run only where "runas" shows no UAC prompt: an already
    /// elevated process (the fleet's ssh session). Elsewhere they would block
    /// on the secure desktop, so they skip.
    fn already_elevated() -> bool {
        let mut token: HANDLE = std::ptr::null_mut();
        if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0 {
            return false;
        }
        let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
        let mut len = 0u32;
        let ok = unsafe {
            GetTokenInformation(
                token,
                TokenElevation,
                &mut elevation as *mut _ as *mut core::ffi::c_void,
                std::mem::size_of::<TOKEN_ELEVATION>() as u32,
                &mut len,
            )
        };
        unsafe { CloseHandle(token) };
        ok != 0 && elevation.TokenIsElevated != 0
    }

    /// Live tests give up after this long, so a stray dialog can't hang the run.
    const LIVE_LIMIT: Duration = Duration::from_secs(15);

    fn bounded(start: Instant) -> impl Fn() -> bool {
        move || start.elapsed() > LIVE_LIMIT
    }

    fn cmd() -> std::path::PathBuf {
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
        Path::new(&root).join(r"System32\cmd.exe")
    }

    #[test]
    fn an_elevated_process_reports_its_exit_code() {
        if !already_elevated() {
            eprintln!("skipped: not elevated, runas would show a UAC prompt");
            return;
        }
        assert_eq!(
            run_elevated(&cmd(), "/c exit 7", &bounded(Instant::now())),
            Elevated::Exited(7)
        );
    }

    #[test]
    fn a_cancel_stops_the_wait_on_a_running_process() {
        if !already_elevated() {
            eprintln!("skipped: not elevated, runas would show a UAC prompt");
            return;
        }
        let start = Instant::now();
        // About 4 seconds of pinging, left to finish on its own after the cancel.
        let got = run_elevated(&cmd(), "/c ping -n 5 127.0.0.1 >nul", &|| {
            start.elapsed() > Duration::from_millis(300)
        });
        assert_eq!(got, Elevated::Cancelled);
        assert!(
            start.elapsed() < Duration::from_secs(3),
            "took {:?}",
            start.elapsed()
        );
    }

    #[test]
    fn a_missing_program_fails_with_its_win32_error() {
        if !already_elevated() {
            eprintln!("skipped: not elevated, runas would show a UAC prompt");
            return;
        }
        let missing = Path::new(r"C:\no\such\snapotter-elevate-test.exe");
        let got = run_elevated(missing, "", &bounded(Instant::now()));
        assert!(matches!(got, Elevated::Failed(e) if e != 0), "{got:?}");
    }
}
