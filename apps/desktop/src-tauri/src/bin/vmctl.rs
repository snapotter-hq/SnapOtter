//! Fleet-test CLI for the macOS VM (Plan 4 Task 10 fills it). Built only with
//! `--features fleet-test`; on other OSes it exits with an error, so a Linux or
//! Windows `cargo build --features fleet-test` still succeeds.

#[cfg(target_os = "macos")]
fn main() {}

#[cfg(not(target_os = "macos"))]
fn main() {
    eprintln!("vmctl: the macOS VM backend exists only on macOS");
    std::process::exit(2);
}
