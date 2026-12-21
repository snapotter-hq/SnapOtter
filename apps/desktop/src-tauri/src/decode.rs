//! Decompressing one zstd artifact into a file that is used as is: the
//! Windows runtime disk (rootfs-vhdx), which WSL attaches without any unpack
//! that could notice a bad byte. So the file is checked against the
//! manifest's `unpacked_size` and `unpacked_sha256` before it takes its
//! final name, and the hash is taken of the bytes as they are written, not
//! read back. The download's own sha256 covers the compressed file; this one
//! covers what came out of it.
//!
//! The decoder, the writer and the hasher each get a thread. On a laptop
//! without SHA extensions sha256 runs at about 100 MB/s, about the pace of
//! the decode and of the disk, so in one thread each would wait out the
//! others (a 7 GB disk would take a minute longer).

use crate::extract::{zstd_reader, ExtractError};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::Arc;

/// Buffers in flight to each of the writer and the hasher, and their size.
const IN_FLIGHT: usize = 4;
const BUFFER: usize = 1 << 20;
/// How often progress is reported, in decompressed bytes.
const REPORT_EVERY: u64 = 8 << 20;

fn derr(code: &'static str, detail: impl Into<String>) -> ExtractError {
    ExtractError {
        code,
        detail: detail.into(),
    }
}

fn io_failure(what: &str, e: io::Error) -> ExtractError {
    let full =
        e.kind() == io::ErrorKind::StorageFull || matches!(e.raw_os_error(), Some(28) | Some(112));
    derr(
        if full { "disk_full" } else { "extract_failed" },
        format!("{what}: {e}"),
    )
}

/// `<dest>.partial`, where the file is written until it checks out.
pub fn partial_path(dest: &Path) -> PathBuf {
    let mut name = dest.file_name().unwrap_or_default().to_os_string();
    name.push(".partial");
    dest.with_file_name(name)
}

/// Decompresses `src` into `dest` through `<dest>.partial`: written, synced
/// to disk, checked against `size` and `sha256`, then renamed. Any failure,
/// a cancel included, deletes the partial file and leaves `dest` as it was.
/// `progress(done)` gets decompressed bytes; false cancels with `cancelled`.
pub fn decode_to_file(
    src: &Path,
    dest: &Path,
    size: u64,
    sha256: &str,
    progress: &mut dyn FnMut(u64) -> bool,
) -> Result<(), ExtractError> {
    let partial = partial_path(dest);
    let _ = fs::remove_file(&partial);
    let result = decode_into(src, &partial, size, progress).and_then(|got| {
        if got != sha256 {
            return Err(derr(
                "unpacked_sha256_mismatch",
                format!(
                    "{} unpacks to sha256 {got}, the manifest says {sha256}",
                    src.display()
                ),
            ));
        }
        fs::rename(&partial, dest).map_err(|e| io_failure("renaming the unpacked file", e))
    });
    if result.is_err() {
        let _ = fs::remove_file(&partial);
    }
    result
}

/// Why the decode loop stopped handing out buffers.
enum End {
    Eof,
    Failed(ExtractError),
    /// The writer or the hasher hung up, which only a write error makes it do.
    Gone,
}

/// Writes the decompressed stream to `out_path` and returns its sha256.
fn decode_into(
    src: &Path,
    out_path: &Path,
    size: u64,
    progress: &mut dyn FnMut(u64) -> bool,
) -> Result<String, ExtractError> {
    let input = File::open(src).map_err(|e| io_failure("opening the download", e))?;
    let mut decoder = zstd_reader(input).map_err(|e| io_failure("reading the download", e))?;
    let mut out = File::create(out_path).map_err(|e| io_failure("creating the file", e))?;
    let (to_writer, writer_rx) = mpsc::sync_channel::<Arc<Vec<u8>>>(IN_FLIGHT);
    let (to_hasher, hasher_rx) = mpsc::sync_channel::<Arc<Vec<u8>>>(IN_FLIGHT);
    std::thread::scope(|scope| {
        let writer = scope.spawn(move || -> io::Result<()> {
            for buf in writer_rx {
                out.write_all(&buf)?;
            }
            // On disk before it can be renamed into place and attached.
            out.sync_all()
        });
        let hasher = scope.spawn(move || {
            let mut hash = Sha256::new();
            for buf in hasher_rx {
                hash.update(&buf[..]);
            }
            hex::encode(hash.finalize())
        });
        let mut done = 0u64;
        let mut reported = 0u64;
        let end = loop {
            let mut buf = vec![0u8; BUFFER];
            let n = match read_full(&mut decoder, &mut buf) {
                Ok(0) => break End::Eof,
                Ok(n) => n,
                Err(e) => break End::Failed(derr("extract_failed", format!("decompressing: {e}"))),
            };
            done += n as u64;
            if done > size {
                break End::Failed(derr(
                    "extract_failed",
                    format!("the download unpacks to more than the manifest's {size} bytes"),
                ));
            }
            buf.truncate(n);
            let buf = Arc::new(buf);
            if to_writer.send(buf.clone()).is_err() || to_hasher.send(buf).is_err() {
                break End::Gone;
            }
            if done - reported >= REPORT_EVERY {
                reported = done;
                if !progress(done) {
                    break End::Failed(derr("cancelled", "the shell is quitting"));
                }
            }
        };
        drop(to_writer);
        drop(to_hasher);
        let written = writer.join();
        let digest = hasher.join().unwrap_or_default();
        let written = match written {
            Ok(Ok(())) => Ok(()),
            Ok(Err(e)) => Err(io_failure("writing the file", e)),
            Err(_) => Err(derr("extract_failed", "the writer thread panicked")),
        };
        match end {
            End::Failed(e) => return Err(e),
            End::Gone | End::Eof => written?,
        }
        if done != size {
            return Err(derr(
                "extract_failed",
                format!("the download unpacks to {done} bytes, the manifest says {size}"),
            ));
        }
        if !progress(done) {
            return Err(derr("cancelled", "the shell is quitting"));
        }
        Ok(digest)
    })
}

/// Fills `buf` unless the stream ends first; returns how much it read.
fn read_full(r: &mut dyn Read, buf: &mut [u8]) -> io::Result<usize> {
    let mut n = 0;
    while n < buf.len() {
        match r.read(&mut buf[n..]) {
            Ok(0) => break,
            Ok(k) => n += k,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(e) => return Err(e),
        }
    }
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A zstd file of `data` in `dir`, with its sha256.
    fn artifact(dir: &Path, data: &[u8]) -> (PathBuf, String) {
        let src = dir.join("disk.vhdx.zst");
        fs::write(&src, zstd::encode_all(data, 3).unwrap()).unwrap();
        (src, hex::encode(Sha256::digest(data)))
    }

    fn data() -> Vec<u8> {
        // Several buffers and a ragged end, so the hand-off and the last
        // partial buffer are both exercised.
        (0..(3 * BUFFER + 12_345))
            .map(|i| (i % 251) as u8)
            .collect()
    }

    #[test]
    fn a_good_stream_lands_under_its_final_name() {
        let dir = tempfile::tempdir().unwrap();
        let data = data();
        let (src, sha) = artifact(dir.path(), &data);
        let dest = dir.path().join("runtime.vhdx");
        let mut last = 0;
        decode_to_file(&src, &dest, data.len() as u64, &sha, &mut |d| {
            last = d;
            true
        })
        .unwrap();
        assert_eq!(fs::read(&dest).unwrap(), data);
        assert_eq!(last, data.len() as u64);
        assert!(!partial_path(&dest).exists());
    }

    #[test]
    fn a_wrong_hash_never_takes_the_final_name() {
        let dir = tempfile::tempdir().unwrap();
        let data = data();
        let (src, _) = artifact(dir.path(), &data);
        let dest = dir.path().join("runtime.vhdx");
        let e = decode_to_file(&src, &dest, data.len() as u64, &"0".repeat(64), &mut |_| {
            true
        })
        .unwrap_err();
        assert_eq!(e.code, "unpacked_sha256_mismatch");
        assert!(!dest.exists());
        assert!(!partial_path(&dest).exists());
    }

    #[test]
    fn a_stream_longer_or_shorter_than_the_manifest_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let data = data();
        let (src, sha) = artifact(dir.path(), &data);
        let dest = dir.path().join("runtime.vhdx");
        for size in [data.len() as u64 - 1, data.len() as u64 + 1] {
            let e = decode_to_file(&src, &dest, size, &sha, &mut |_| true).unwrap_err();
            assert_eq!(e.code, "extract_failed", "{size}: {}", e.detail);
            assert!(!dest.exists());
            assert!(!partial_path(&dest).exists());
        }
    }

    #[test]
    fn a_cancel_or_a_bad_frame_leaves_the_old_file_alone() {
        let dir = tempfile::tempdir().unwrap();
        let data: Vec<u8> = (0..(20 << 20)).map(|i| (i % 7) as u8).collect();
        let (src, sha) = artifact(dir.path(), &data);
        let dest = dir.path().join("runtime.vhdx");
        fs::write(&dest, b"the disk from before").unwrap();
        let e = decode_to_file(&src, &dest, data.len() as u64, &sha, &mut |_| false).unwrap_err();
        assert_eq!(e.code, "cancelled");
        let bad = dir.path().join("bad.zst");
        fs::write(&bad, b"not zstd at all").unwrap();
        let e = decode_to_file(&bad, &dest, 10, &sha, &mut |_| true).unwrap_err();
        assert_eq!(e.code, "extract_failed");
        assert_eq!(fs::read(&dest).unwrap(), b"the disk from before");
        assert!(!partial_path(&dest).exists());
    }
}
