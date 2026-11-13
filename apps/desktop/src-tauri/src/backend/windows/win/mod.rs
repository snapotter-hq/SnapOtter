//! Windows-only parts of the WSL backend: Win32 calls, the registry, and the
//! wsl.exe processes that live as long as the runtime.

pub mod backend;
pub mod commands;
pub mod elevate;
pub mod host;
pub mod job;
pub mod lifetime;
pub mod memory;
pub mod resume;
pub mod stream;
