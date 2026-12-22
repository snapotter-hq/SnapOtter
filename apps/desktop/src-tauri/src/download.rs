//! Range-resume downloads and file checks (plan §1.2 steps 2, 6, 7).
//!
//! Mirrors the reference verifier's rules (scripts/desktop/verify-runtime.mjs):
//! resume a `.part` with `Range`, append a 206 only when its Content-Range
//! starts where the part ends and names the manifest's size, start over on a
//! 200, never write past the size, and treat a dropped, reset or stalled
//! connection as worth another attempt. A server that names a length other
//! than the manifest's (Content-Length, a Content-Range total, or a 416 for a
//! resume short of the size) fails at once as a size mismatch: retrying would
//! only fetch the same short file again.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::Path;
use std::time::Duration;

use reqwest::blocking::{Client, Response};
use reqwest::header::{ACCEPT_ENCODING, CONTENT_RANGE, RANGE};
use reqwest::redirect::Policy;
use reqwest::StatusCode;
use sha2::{Digest, Sha256};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DownloadError {
    /// Fixed vocabulary (plan §1.2): network, http_<status>, insecure_url,
    /// too_many_redirects, response_too_large, size_mismatch, sha256_mismatch,
    /// disk_full, cancelled, io.
    pub code: String,
    pub detail: String,
}

fn derr(code: impl Into<String>, detail: impl Into<String>) -> DownloadError {
    DownloadError {
        code: code.into(),
        detail: detail.into(),
    }
}

fn io_err(e: io::Error) -> DownloadError {
    // Windows reports ERROR_DISK_FULL (112) on download writes; Unix uses
    // ENOSPC or EDQUOT, both covered by the shared filesystem-full check.
    let full = crate::extract::is_disk_full(&e) || (cfg!(windows) && e.raw_os_error() == Some(112));
    derr(if full { "disk_full" } else { "io" }, e.to_string())
}

fn network(e: impl ToString) -> DownloadError {
    derr("network", e.to_string())
}

/// Hops a download may follow (Hugging Face redirects `resolve` to its CDN).
const MAX_REDIRECTS: usize = 10;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RedirectDecision {
    Follow,
    /// The next hop's scheme isn't one this build may fetch.
    Insecure,
    TooMany,
}

/// `followed` is how many hops are already behind this one, counting the
/// original request, as reqwest's `Attempt::previous` does.
fn redirect_decision(allow_http: bool, scheme: &str, followed: usize) -> RedirectDecision {
    if followed > MAX_REDIRECTS {
        RedirectDecision::TooMany
    } else if scheme == "https" || (allow_http && scheme == "http") {
        RedirectDecision::Follow
    } else {
        RedirectDecision::Insecure
    }
}

#[derive(Debug)]
struct InsecureRedirect(String);

impl std::fmt::Display for InsecureRedirect {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "refused a redirect to {}", self.0)
    }
}

impl std::error::Error for InsecureRedirect {}

/// reqwest hands back, unfollowed, a redirect to a scheme it can't fetch at
/// all (file:// never reaches the policy), so any 3xx that arrives is refused
/// the same way as one the policy stopped.
fn unfollowed_redirect(resp: &Response) -> Option<DownloadError> {
    if !resp.status().is_redirection() {
        return None;
    }
    let to = resp
        .headers()
        .get(reqwest::header::LOCATION)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("nowhere");
    Some(derr("insecure_url", format!("refused a redirect to {to}")))
}

/// A refused redirect would be refused again, so neither redirect error is in
/// `retryable`'s list.
fn send_error(e: reqwest::Error) -> DownloadError {
    if !e.is_redirect() {
        return network(e);
    }
    let mut source = std::error::Error::source(&e);
    while let Some(inner) = source {
        if let Some(refused) = inner.downcast_ref::<InsecureRedirect>() {
            return derr("insecure_url", refused.to_string());
        }
        source = inner.source();
    }
    derr("too_many_redirects", e.to_string())
}

/// Whether another attempt could succeed: anything on the wire (connection
/// refused, reset, closed early, timed out), a server error, or a 4xx that
/// means "try later". A local write failure, a cancel, or a server whose file
/// isn't the manifest's will fail the same way again.
fn retryable(code: &str) -> bool {
    matches!(code, "network" | "http_408" | "http_429") || code.starts_with("http_5")
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct DownloadStats {
    pub bytes_downloaded: u64,
    pub resumed_count: u32,
    /// Hex sha256 of the whole finished part, hashed as it was written, or
    /// None when this call didn't see every byte go by (a part that was
    /// already complete). `verify_downloaded` re-reads the file then.
    pub sha256: Option<String>,
}

/// A running sha256 of a part's first `len` bytes, kept across one call's
/// attempts so the finished file needs no second read (about 21 s for the
/// 2.2 GB Windows runtime on a CPU without SHA extensions).
struct PartHash {
    hasher: Sha256,
    len: u64,
}

impl PartHash {
    fn new() -> Self {
        Self {
            hasher: Sha256::new(),
            len: 0,
        }
    }

    fn update(&mut self, bytes: &[u8]) {
        self.hasher.update(bytes);
        self.len += bytes.len() as u64;
    }

    /// Makes the hash cover exactly the part's first `have` bytes. Kept as
    /// is when it already does (a retry in this call); otherwise rebuilt by
    /// reading them back (a part left by an earlier launch). `progress` is
    /// asked between chunks so a cancel isn't held up by a long re-read;
    /// false means it cancelled. The caller has already reported `have`
    /// bytes on disk, so progress runs from there rather than dropping back
    /// to zero while the hash catches up.
    fn cover(
        &mut self,
        part: &Path,
        have: u64,
        progress: &mut dyn FnMut(u64) -> bool,
    ) -> Result<bool, DownloadError> {
        if self.len == have {
            return Ok(true);
        }
        *self = Self::new();
        let start = have;
        let mut file = File::open(part).map_err(io_err)?.take(have);
        let mut buf = vec![0u8; CHUNK];
        let mut read = 0u64;
        loop {
            let n = file.read(&mut buf).map_err(io_err)?;
            if n == 0 {
                break;
            }
            self.update(&buf[..n]);
            read += n as u64;
            if !progress(start + read) {
                return Ok(false);
            }
        }
        if self.len != have {
            return Err(derr("io", "the part shrank while resuming"));
        }
        Ok(true)
    }

    fn hex(&self) -> String {
        hex::encode(self.hasher.clone().finalize())
    }
}

/// What one `get_resumable` call has written so far, across its attempts.
struct Tally {
    stats: DownloadStats,
    hash: PartHash,
}

pub struct Fetcher {
    client: Client,
    allow_http: bool,
    backoff: Duration,
}

/// Failed attempts in a row that wrote nothing, with backoff doubling from
/// `Fetcher::backoff` (1, 2, 4, 8 s in the shell). An attempt that wrote
/// bytes starts the count again.
const MAX_ATTEMPTS: u32 = 5;
/// Attempts per artifact in all, so a connection that always drops after a
/// little progress can't retry forever.
const MAX_TOTAL_ATTEMPTS: u32 = 50;
/// Bytes fetched per artifact in all, as a multiple of its size, so a server
/// that ignores Range and drops late can't make every retry refetch the lot.
const MAX_BYTES_FACTOR: u64 = 3;
const CHUNK: usize = 256 * 1024;
/// How long one read (or the wait for response headers) may stall before the
/// attempt counts as a dropped connection and resumes.
const STALL_TIMEOUT: Duration = Duration::from_secs(60);

pub fn artifact_url(base: &str, version: &str, file: &str) -> String {
    format!("{}/{version}/{file}", base.trim_end_matches('/'))
}

fn digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

/// Parses `bytes <start>-<end>/<total>` into (start, total).
fn content_range(resp: &Response) -> Option<(u64, u64)> {
    let value = resp.headers().get(CONTENT_RANGE)?.to_str().ok()?;
    let (span, total) = value.strip_prefix("bytes ")?.split_once('/')?;
    let (start, end) = span.split_once('-')?;
    if !digits(start) || !digits(end) || !digits(total) {
        return None;
    }
    Some((start.parse().ok()?, total.parse().ok()?))
}

/// The total in a 416's `bytes */<total>`, the length of the server's file.
fn unsatisfied_total(resp: &Response) -> Option<u64> {
    let value = resp.headers().get(CONTENT_RANGE)?.to_str().ok()?;
    let total = value.strip_prefix("bytes */")?;
    digits(total).then(|| total.parse().ok()).flatten()
}

fn wrong_total(total: u64, expected: u64) -> DownloadError {
    derr(
        "size_mismatch",
        format!("the server's file is {total} bytes, the manifest says {expected}"),
    )
}

impl Fetcher {
    pub fn new(allow_http: bool) -> Self {
        Self::build(allow_http, STALL_TIMEOUT, Duration::from_secs(1))
    }

    fn build(allow_http: bool, stall_timeout: Duration, backoff: Duration) -> Self {
        // reqwest's blocking timeout bounds the wait for headers and each body
        // read separately, so it catches a stall without capping a long
        // download. No gzip feature: the bytes on disk are the manifest's.
        let builder = || {
            let policy = Policy::custom(move |attempt| {
                let followed = attempt.previous().len();
                match redirect_decision(allow_http, attempt.url().scheme(), followed) {
                    RedirectDecision::Follow => attempt.follow(),
                    RedirectDecision::Insecure => {
                        let to = attempt.url().to_string();
                        attempt.error(InsecureRedirect(to))
                    }
                    RedirectDecision::TooMany => attempt.error("too many redirects"),
                }
            });
            Client::builder()
                .redirect(policy)
                .connect_timeout(Duration::from_secs(20))
                .timeout(stall_timeout)
                .user_agent(concat!("SnapOtter-Desktop/", env!("CARGO_PKG_VERSION")))
        };
        // reqwest refuses to build when nothing in the system's certificate
        // store can be read. The bundled certificates still work then.
        let client = builder().build().unwrap_or_else(|_| {
            builder()
                .tls_built_in_native_certs(false)
                .build()
                .expect("a reqwest client with rustls builds")
        });
        Self {
            client,
            allow_http,
            backoff,
        }
    }

    fn check_url(&self, url: &str) -> Result<(), DownloadError> {
        if url.starts_with("https://") || (self.allow_http && url.starts_with("http://")) {
            Ok(())
        } else {
            Err(derr("insecure_url", url))
        }
    }

    /// A small file read whole (the manifest and its signature).
    pub fn get_small(&self, url: &str, max_bytes: usize) -> Result<Vec<u8>, DownloadError> {
        self.check_url(url)?;
        let resp = self
            .client
            .get(url)
            .header(ACCEPT_ENCODING, "identity")
            .send()
            .map_err(send_error)?;
        if let Some(e) = unfollowed_redirect(&resp) {
            return Err(e);
        }
        if !resp.status().is_success() {
            return Err(derr(format!("http_{}", resp.status().as_u16()), url));
        }
        let mut buf = Vec::new();
        resp.take(max_bytes as u64 + 1)
            .read_to_end(&mut buf)
            .map_err(network)?;
        if buf.len() > max_bytes {
            return Err(derr("response_too_large", url));
        }
        Ok(buf)
    }

    /// Downloads `url` into `part` until it holds `expected` bytes, resuming
    /// whatever is already there. `progress(done)` returns false to cancel,
    /// which keeps the part for the next launch. A size mismatch deletes it,
    /// and so does any failure that leaves it empty.
    pub fn get_resumable(
        &self,
        url: &str,
        part: &Path,
        expected: u64,
        progress: &mut dyn FnMut(u64) -> bool,
    ) -> Result<DownloadStats, DownloadError> {
        self.check_url(url)?;
        let result = self.resume_until_done(url, part, expected, progress);
        if result.is_err() && fs::metadata(part).is_ok_and(|m| m.len() == 0) {
            let _ = fs::remove_file(part);
        }
        result
    }

    fn resume_until_done(
        &self,
        url: &str,
        part: &Path,
        expected: u64,
        progress: &mut dyn FnMut(u64) -> bool,
    ) -> Result<DownloadStats, DownloadError> {
        let mut t = Tally {
            stats: DownloadStats::default(),
            hash: PartHash::new(),
        };
        let mut failures = 0;
        let mut attempts = 0;
        loop {
            let have = fs::metadata(part).map(|m| m.len()).unwrap_or(0);
            if have > expected {
                fs::remove_file(part).map_err(io_err)?;
                continue;
            }
            if have == expected {
                // Only a hash that saw every byte of this file may stand in
                // for reading it back.
                t.stats.sha256 = (t.hash.len == expected).then(|| t.hash.hex());
                return Ok(t.stats);
            }
            if have > 0 {
                t.stats.resumed_count += 1;
                // Before the request, so a long re-read can't stall the
                // response into a timeout. The caller already showed `have`
                // bytes for this part, so keep that offset while the prefix is
                // hashed rather than reporting a lower one (or running past
                // what is on disk).
                let mut cover_progress = |done: u64| progress(done.min(have));
                if !t.hash.cover(part, have, &mut cover_progress)? {
                    return Err(derr("cancelled", url));
                }
            }
            let written_before = t.stats.bytes_downloaded;
            attempts += 1;
            match self.fetch_from(url, part, have, expected, progress, &mut t) {
                Ok(()) => {}
                Err(e) if e.code == "size_mismatch" => {
                    let _ = fs::remove_file(part);
                    return Err(e);
                }
                Err(e) if !retryable(&e.code) => return Err(e),
                Err(e) => {
                    if t.stats.bytes_downloaded > written_before {
                        failures = 0;
                    }
                    failures += 1;
                    if failures >= MAX_ATTEMPTS
                        || attempts >= MAX_TOTAL_ATTEMPTS
                        || t.stats.bytes_downloaded >= expected.saturating_mul(MAX_BYTES_FACTOR)
                    {
                        return Err(e);
                    }
                    std::thread::sleep(self.backoff * (1 << (failures - 1)));
                }
            }
        }
    }

    fn fetch_from(
        &self,
        url: &str,
        part: &Path,
        have: u64,
        expected: u64,
        progress: &mut dyn FnMut(u64) -> bool,
        t: &mut Tally,
    ) -> Result<(), DownloadError> {
        let mut req = self.client.get(url).header(ACCEPT_ENCODING, "identity");
        if have > 0 {
            req = req.header(RANGE, format!("bytes={have}-"));
        }
        let mut resp = req.send().map_err(send_error)?;
        if let Some(e) = unfollowed_redirect(&resp) {
            return Err(e);
        }
        let (mut file, mut done) = match resp.status() {
            StatusCode::PARTIAL_CONTENT if have > 0 => match content_range(&resp) {
                Some((_, total)) if total != expected => return Err(wrong_total(total, expected)),
                Some((start, _)) if start == have => (
                    OpenOptions::new().append(true).open(part).map_err(io_err)?,
                    have,
                ),
                _ => {
                    return Err(network(format!(
                        "the server answered a different range than bytes={have}-"
                    )))
                }
            },
            StatusCode::OK => match resp.content_length() {
                Some(total) if total != expected => return Err(wrong_total(total, expected)),
                _ => {
                    let file = File::create(part).map_err(io_err)?;
                    t.hash = PartHash::new();
                    (file, 0)
                }
            },
            // Only a resume sends a Range, and `have` is short of the size, so
            // the server's file ends before the manifest's does. Resuming
            // again would get the same answer.
            StatusCode::RANGE_NOT_SATISFIABLE => {
                return Err(match unsatisfied_total(&resp) {
                    Some(total) => wrong_total(total, expected),
                    None => derr(
                        "size_mismatch",
                        format!(
                            "the server has no bytes past {have}, the manifest says {expected}"
                        ),
                    ),
                });
            }
            s => return Err(derr(format!("http_{}", s.as_u16()), url)),
        };
        let mut buf = vec![0u8; CHUNK];
        loop {
            // A reset, an early close and a stall all surface here as an
            // error (or a short body below); what was written stays for the
            // next attempt's Range.
            let n = match resp.read(&mut buf) {
                Ok(n) => n,
                Err(e) => {
                    file.sync_all().map_err(io_err)?;
                    return Err(network(e));
                }
            };
            if n == 0 {
                break;
            }
            done += n as u64;
            if done > expected {
                return Err(derr(
                    "size_mismatch",
                    format!("the server sent more than {expected} bytes"),
                ));
            }
            file.write_all(&buf[..n]).map_err(io_err)?;
            t.hash.update(&buf[..n]);
            t.stats.bytes_downloaded += n as u64;
            if !progress(done) {
                file.sync_all().map_err(io_err)?;
                return Err(derr("cancelled", url));
            }
        }
        file.sync_all().map_err(io_err)?;
        if done < expected {
            return Err(network(format!(
                "connection closed at {done} of {expected}"
            )));
        }
        Ok(())
    }
}

pub fn sha256_file(path: &Path) -> io::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; CHUNK];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

/// Checks the length, then the streamed sha256. Either mismatch deletes the
/// file, so the next attempt starts from zero instead of resuming bad bytes.
/// The caller renames it into place only after this passes.
pub fn verify_file(path: &Path, size: u64, sha256: &str) -> Result<(), DownloadError> {
    verify_downloaded(path, size, sha256, None)
}

/// `verify_file` with the digest `get_resumable` computed while writing
/// `path` (`DownloadStats::sha256`), which saves reading the file again.
/// None reads it, as for a file found already on disk.
pub fn verify_downloaded(
    path: &Path,
    size: u64,
    sha256: &str,
    hashed: Option<&str>,
) -> Result<(), DownloadError> {
    let len = fs::metadata(path).map_err(io_err)?.len();
    if len != size {
        let _ = fs::remove_file(path);
        return Err(derr(
            "size_mismatch",
            format!(
                "{} is {len} bytes, the manifest says {size}",
                path.display()
            ),
        ));
    }
    let actual = match hashed {
        Some(h) => h.to_string(),
        None => sha256_file(path).map_err(io_err)?,
    };
    if actual != sha256 {
        let _ = fs::remove_file(path);
        return Err(derr(
            "sha256_mismatch",
            format!("{} does not match the manifest", path.display()),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum Mode {
        /// Honors Range with 206.
        Ranges,
        /// Ignores Range and always sends 200 with the whole body.
        NoRanges,
        /// The first request sends half the body, then closes the connection.
        DropFirst,
        /// The first request sends half the body, then resets the connection.
        ResetFirst,
        /// The first request sends half the body, then goes silent.
        StallFirst,
        /// Answers a range with 206 but a Content-Range that starts elsewhere.
        WrongStart,
        /// Answers a range with 206 for a file of a different total size.
        WrongTotal,
        /// Sends more bytes than the manifest's size.
        Oversize,
        NotFound,
        /// The first this-many requests each send the next 1,000 bytes of
        /// the range they asked for, then close the connection.
        DropEachAfterProgress(usize),
        /// Every request sends its headers and no body, then closes.
        DropWithoutProgress,
        /// The first request is a 302 to this Location; later ones are served.
        RedirectFirst(&'static str),
        /// Every request is a 302 to this Location.
        RedirectAlways(&'static str),
        /// The server's copy is only the first this-many bytes, served
        /// honestly: Content-Length and Content-Range name the short size, and
        /// a range past its end is a 416.
        Truncated(usize),
        /// The same short copy sent as a 200 with no Content-Length, so the
        /// client can't know the size until the connection closes; a range
        /// past its end is a 416 naming the short total.
        TruncatedUnsized(usize),
        /// A 416 with no Content-Range for any range request.
        RangeRefused,
        /// Ignores Range, names the full size, and closes after 90% of it.
        NoRangesShort,
    }

    struct Server {
        base: String,
        count: Arc<AtomicUsize>,
        /// The lowercased header block of every request, in arrival order.
        requests: Arc<Mutex<Vec<String>>>,
    }

    /// Serves `body` at any path until the test ends, one thread per
    /// connection so a stalled reply doesn't hold up the retry.
    fn serve(body: Vec<u8>, mode: Mode) -> Server {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let count = Arc::new(AtomicUsize::new(0));
        let requests = Arc::new(Mutex::new(Vec::new()));
        let body = Arc::new(body);
        let (seen, log) = (count.clone(), requests.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { return };
                let n = seen.fetch_add(1, Ordering::SeqCst);
                let (body, log) = (body.clone(), log.clone());
                std::thread::spawn(move || answer(stream, n, mode, &body, &log));
            }
        });
        Server {
            base,
            count,
            requests,
        }
    }

    fn answer(mut stream: TcpStream, n: usize, mode: Mode, body: &[u8], log: &Mutex<Vec<String>>) {
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        let mut headers = String::new();
        let mut range_from = None;
        loop {
            let mut line = String::new();
            if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                break;
            }
            let line = line.to_ascii_lowercase();
            if let Some(v) = line.strip_prefix("range: bytes=") {
                range_from = v.trim().trim_end_matches('-').parse::<usize>().ok();
            }
            headers.push_str(&line);
        }
        log.lock().unwrap().push(headers);
        let len = body.len();
        let ok = |content: &[u8], length: usize| {
            let mut r =
                format!("HTTP/1.1 200 OK\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n")
                    .into_bytes();
            r.extend_from_slice(content);
            r
        };
        let partial = |from: usize, start: usize, total: usize| {
            let mut r = format!(
                "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {start}-{}/{total}\r\nConnection: close\r\n\r\n",
                len - from,
                start + len - from - 1
            )
            .into_bytes();
            r.extend_from_slice(&body[from..]);
            r
        };
        let redirect = |to: &str| {
            format!("HTTP/1.1 302 Found\r\nLocation: {to}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .into_bytes()
        };
        let first_half =
            matches!(mode, Mode::DropFirst | Mode::ResetFirst | Mode::StallFirst) && n == 0;
        let unsatisfiable = |total: Option<usize>| {
            let range = total.map_or(String::new(), |t| format!("Content-Range: bytes */{t}\r\n"));
            format!("HTTP/1.1 416 Range Not Satisfiable\r\n{range}Content-Length: 0\r\nConnection: close\r\n\r\n")
                .into_bytes()
        };
        let reply = match (mode, range_from) {
            (Mode::Truncated(k), Some(from)) if from >= k => unsatisfiable(Some(k)),
            (Mode::Truncated(k), Some(from)) => {
                let mut r = format!(
                    "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {from}-{}/{k}\r\nConnection: close\r\n\r\n",
                    k - from,
                    k - 1
                )
                .into_bytes();
                r.extend_from_slice(&body[from..k]);
                r
            }
            (Mode::Truncated(k), None) => ok(&body[..k], k),
            (Mode::TruncatedUnsized(k), Some(_)) => unsatisfiable(Some(k)),
            (Mode::TruncatedUnsized(k), None) => {
                let mut r = b"HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n".to_vec();
                r.extend_from_slice(&body[..k]);
                r
            }
            (Mode::RangeRefused, Some(_)) => unsatisfiable(None),
            (Mode::NoRangesShort, _) => {
                let mut r = ok(body, len);
                r.truncate(r.len() - len / 10);
                r
            }
            (Mode::NotFound, _) => {
                b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec()
            }
            (Mode::Oversize, _) => ok(&[body, b"extra"].concat(), len + 5),
            (Mode::RedirectAlways(to), _) => redirect(to),
            (Mode::RedirectFirst(to), _) if n == 0 => redirect(to),
            _ if first_half => ok(&body[..len / 2], len),
            (Mode::DropEachAfterProgress(k), from) if n < k => {
                let from = from.unwrap_or(0);
                let mut r = if from > 0 {
                    partial(from, from, len)
                } else {
                    ok(body, len)
                };
                let headers_end = r.len() - (len - from);
                r.truncate(headers_end + 1_000.min(len - from));
                r
            }
            (Mode::DropWithoutProgress, Some(from)) => {
                let mut r = partial(from, from, len);
                r.truncate(r.len() - (len - from));
                r
            }
            (Mode::DropWithoutProgress, None) => {
                let mut r = ok(body, len);
                r.truncate(r.len() - len);
                r
            }
            (Mode::WrongStart, Some(from)) => partial(from, from + 1, len),
            (Mode::WrongTotal, Some(from)) => partial(from, from, len + 1),
            (Mode::NoRanges, _) | (_, None) => ok(body, len),
            (_, Some(from)) => partial(from, from, len),
        };
        let _ = stream.write_all(&reply);
        let _ = stream.flush();
        if first_half && mode == Mode::ResetFirst {
            reset(&stream);
        }
        if first_half && mode == Mode::StallFirst {
            std::thread::sleep(Duration::from_secs(30));
        }
    }

    /// SO_LINGER 0 makes the close send an RST, so the client's read fails
    /// with a connection reset rather than a clean end of stream.
    #[cfg(unix)]
    fn reset(stream: &TcpStream) {
        use std::os::fd::AsRawFd;
        let linger = libc::linger {
            l_onoff: 1,
            l_linger: 0,
        };
        // SAFETY: the fd is open for the life of `stream`, and `linger` is the
        // struct SO_LINGER takes, passed with its own size.
        let rc = unsafe {
            libc::setsockopt(
                stream.as_raw_fd(),
                libc::SOL_SOCKET,
                libc::SO_LINGER,
                (&linger as *const libc::linger).cast(),
                std::mem::size_of::<libc::linger>() as libc::socklen_t,
            )
        };
        assert_eq!(rc, 0);
    }

    #[cfg(not(unix))]
    fn reset(_: &TcpStream) {}

    fn body() -> Vec<u8> {
        (0..300_000u32).map(|i| (i % 251) as u8).collect()
    }

    fn sha(data: &[u8]) -> String {
        use sha2::Digest;
        hex::encode(sha2::Sha256::digest(data))
    }

    /// Short timeouts and backoff, so retry paths finish in milliseconds.
    fn fetcher() -> Fetcher {
        Fetcher::build(true, Duration::from_millis(500), Duration::from_millis(10))
    }

    /// Not a test of its own: the two below run it in a process whose system
    /// certificate store they chose, and scripts can point it at a real one.
    #[test]
    #[ignore = "needs SNAPOTTER_TEST_HTTPS_URL"]
    fn fetch_https_url_from_env() {
        let url = std::env::var("SNAPOTTER_TEST_HTTPS_URL").unwrap();
        match Fetcher::new(false).get_small(&url, 1 << 20) {
            Ok(body) => println!("fetched {} bytes", body.len()),
            Err(e) => println!("refused {}: {}", e.code, e.detail),
        }
    }

    /// Fetches `url` in a child process that takes `store` for the system's
    /// certificates (rustls-native-certs reads SSL_CERT_FILE first).
    #[cfg(target_os = "linux")]
    fn fetch_with_system_store(url: &str, store: &Path) -> String {
        let out = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "download::tests::fetch_https_url_from_env"])
            .args(["--ignored", "--nocapture"])
            .env("SNAPOTTER_TEST_HTTPS_URL", url)
            .env("SSL_CERT_FILE", store)
            .env_remove("SSL_CERT_DIR")
            .output()
            .unwrap();
        String::from_utf8_lossy(&out.stdout).into_owned() + &String::from_utf8_lossy(&out.stderr)
    }

    #[cfg(target_os = "linux")]
    struct TlsServer {
        child: std::process::Child,
        url: String,
        dir: tempfile::TempDir,
    }

    #[cfg(target_os = "linux")]
    impl Drop for TlsServer {
        fn drop(&mut self) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }

    /// An HTTPS server for localhost whose certificate only `ca.pem` vouches
    /// for. None where there's no openssl to run it.
    #[cfg(target_os = "linux")]
    fn private_ca_server() -> Option<TlsServer> {
        use std::process::{Command, Stdio};
        if Command::new("openssl").arg("version").output().is_err() {
            eprintln!("skipped: no openssl");
            return None;
        }
        let dir = tempfile::tempdir().unwrap();
        let openssl = |args: &str| {
            let out = Command::new("openssl")
                .args(args.split(' '))
                .current_dir(dir.path())
                .output()
                .unwrap();
            assert!(
                out.status.success(),
                "openssl {args}: {}",
                String::from_utf8_lossy(&out.stderr)
            );
        };
        fs::write(
            dir.path().join("leaf.ext"),
            "subjectAltName=DNS:localhost\nbasicConstraints=CA:FALSE\n",
        )
        .unwrap();
        openssl("req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=SnapOtter-test-CA -keyout ca.key -out ca.pem");
        openssl("req -newkey rsa:2048 -nodes -subj /CN=localhost -keyout leaf.key -out leaf.csr");
        openssl("x509 -req -in leaf.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile leaf.ext -out leaf.pem");
        let port = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let child = Command::new("openssl")
            .args(["s_server", "-quiet", "-WWW", "-cert", "leaf.pem"])
            .args(["-key", "leaf.key", "-accept", &port.to_string()])
            .current_dir(dir.path())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let server = TlsServer {
            child,
            url: format!("https://localhost:{port}/leaf.ext"),
            dir,
        };
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        while TcpStream::connect(("localhost", port)).is_err() {
            assert!(
                std::time::Instant::now() < deadline,
                "s_server never came up"
            );
            std::thread::yield_now();
        }
        Some(server)
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_certificate_only_the_system_trusts_is_enough() {
        let Some(server) = private_ca_server() else {
            return;
        };
        let ca = server.dir.path().join("ca.pem");
        let out = fetch_with_system_store(&server.url, &ca);
        assert!(out.contains("fetched "), "{out}");
        // Nobody vouches for it: the connection is still refused.
        let none = server.dir.path().join("empty.pem");
        fs::write(&none, "").unwrap();
        let out = fetch_with_system_store(&server.url, &none);
        assert!(out.contains("refused network"), "{out}");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn an_unreadable_system_store_leaves_the_bundled_certificates() {
        let Some(server) = private_ca_server() else {
            return;
        };
        let garbage = server.dir.path().join("garbage.pem");
        fs::write(
            &garbage,
            "-----BEGIN CERTIFICATE-----\nbm90IGEgY2VydGlmaWNhdGU=\n-----END CERTIFICATE-----\n",
        )
        .unwrap();
        let out = fetch_with_system_store(&server.url, &garbage);
        assert!(out.contains("refused network"), "{out}");
    }

    #[test]
    fn resumes_a_partial_file_with_a_range_request() {
        let data = body();
        let s = serve(data.clone(), Mode::Ranges);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        std::fs::write(&part, &data[..100_000]).unwrap();
        let stats = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap();
        assert_eq!(std::fs::read(&part).unwrap(), data);
        assert_eq!(stats.bytes_downloaded, 200_000);
        assert_eq!(stats.resumed_count, 1);
        assert_eq!(s.count.load(Ordering::SeqCst), 1);
        let req = &s.requests.lock().unwrap()[0];
        assert!(req.contains("range: bytes=100000-\r\n"), "{req}");
        // The prefix left by an earlier launch is read back into the hash.
        assert_eq!(stats.sha256.as_deref(), Some(sha(&data).as_str()));
        verify_file(&part, data.len() as u64, &sha(&data)).unwrap();
    }

    #[test]
    fn every_request_asks_for_the_bytes_unencoded() {
        let data = body();
        let s = serve(data.clone(), Mode::Ranges);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap();
        fetcher()
            .get_small(&format!("{}/m", s.base), 1 << 20)
            .unwrap();
        let requests = s.requests.lock().unwrap();
        assert_eq!(requests.len(), 2);
        for req in requests.iter() {
            assert!(req.contains("accept-encoding: identity\r\n"), "{req}");
        }
        assert!(
            !requests[0].contains("range:"),
            "a fresh download sends no Range"
        );
    }

    #[test]
    fn a_server_that_ignores_ranges_restarts_from_zero() {
        let data = body();
        let s = serve(data.clone(), Mode::NoRanges);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        // Not the server's bytes: a restart must drop them from the hash too.
        std::fs::write(&part, vec![9u8; 100_000]).unwrap();
        let stats = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap();
        assert_eq!(std::fs::read(&part).unwrap(), data);
        assert_eq!(stats.sha256.as_deref(), Some(sha(&data).as_str()));
    }

    #[test]
    fn a_dropped_connection_is_retried_and_resumed() {
        let data = body();
        let s = serve(data.clone(), Mode::DropFirst);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        let stats = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap();
        assert_eq!(std::fs::read(&part).unwrap(), data);
        assert_eq!(s.count.load(Ordering::SeqCst), 2);
        assert_eq!(stats.resumed_count, 1);
        assert_eq!(stats.sha256.as_deref(), Some(sha(&data).as_str()));
        let req = &s.requests.lock().unwrap()[1];
        assert!(
            req.contains(&format!("range: bytes={}-\r\n", data.len() / 2)),
            "{req}"
        );
    }

    #[test]
    fn a_reset_connection_is_retried_and_resumed() {
        let data = body();
        let s = serve(data.clone(), Mode::ResetFirst);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        let stats = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap();
        assert_eq!(std::fs::read(&part).unwrap(), data);
        assert_eq!(s.count.load(Ordering::SeqCst), 2);
        assert_eq!(stats.resumed_count, 1);
        assert_eq!(stats.sha256.as_deref(), Some(sha(&data).as_str()));
    }

    #[test]
    fn many_drops_still_hash_every_byte_once() {
        let data = body();
        let s = serve(data.clone(), Mode::DropEachAfterProgress(20));
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        std::fs::write(&part, &data[..5_000]).unwrap();
        let stats = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap();
        assert_eq!(stats.resumed_count, 21);
        assert_eq!(stats.sha256.as_deref(), Some(sha(&data).as_str()));
    }

    #[test]
    fn a_bad_prefix_from_an_earlier_launch_is_in_the_hash() {
        // The hash covers the file's bytes, not the server's: a part whose
        // first bytes went bad on disk must fail verification.
        let data = body();
        let s = serve(data.clone(), Mode::Ranges);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        let mut bad = data[..100_000].to_vec();
        bad[10] ^= 1;
        std::fs::write(&part, &bad).unwrap();
        let stats = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap();
        let on_disk = std::fs::read(&part).unwrap();
        assert_eq!(stats.sha256.as_deref(), Some(sha(&on_disk).as_str()));
        let err = verify_downloaded(
            &part,
            data.len() as u64,
            &sha(&data),
            stats.sha256.as_deref(),
        )
        .unwrap_err();
        assert_eq!(err.code, "sha256_mismatch");
        assert!(!part.exists());
    }

    #[test]
    fn a_cancel_while_rehashing_the_prefix_keeps_the_part() {
        let data = body();
        let s = serve(data.clone(), Mode::Ranges);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        std::fs::write(&part, &data[..100_000]).unwrap();
        let err = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| false,
            )
            .unwrap_err();
        assert_eq!(err.code, "cancelled");
        assert_eq!(s.count.load(Ordering::SeqCst), 0, "nothing was requested");
        assert_eq!(std::fs::metadata(&part).unwrap().len(), 100_000);
    }

    #[test]
    fn a_rehash_reports_its_running_offset() {
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        let len = CHUNK * 2 + 123;
        std::fs::write(&part, vec![5u8; len]).unwrap();
        let mut hash = PartHash::new();
        let mut seen = Vec::new();
        let start = len as u64;
        assert!(hash
            .cover(&part, start, &mut |done| {
                seen.push(done);
                true
            })
            .unwrap());
        assert_eq!(
            seen,
            vec![
                start + CHUNK as u64,
                start + (CHUNK * 2) as u64,
                start + len as u64
            ]
        );
    }

    #[test]
    fn a_resumed_download_reports_offsets_from_the_existing_part() {
        let data: Vec<u8> = (0..CHUNK * 3 + 123).map(|i| (i % 251) as u8).collect();
        let s = serve(data.clone(), Mode::Ranges);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        let have = (CHUNK + 100_000) as u64;
        std::fs::write(&part, &data[..have as usize]).unwrap();
        let mut seen = Vec::new();
        fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |done| {
                    seen.push(done);
                    true
                },
            )
            .unwrap();
        assert_eq!(seen.first(), Some(&have));
        assert_eq!(seen.last(), Some(&(data.len() as u64)));
        assert!(
            seen.windows(2).all(|w| w[0] <= w[1]),
            "resume progress went backward: {seen:?}"
        );
    }

    #[test]
    fn a_fresh_download_hashes_as_it_writes() {
        let data = body();
        let s = serve(data.clone(), Mode::Ranges);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        let stats = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap();
        assert_eq!(stats.sha256.as_deref(), Some(sha(&data).as_str()));
        verify_downloaded(
            &part,
            data.len() as u64,
            &sha(&data),
            stats.sha256.as_deref(),
        )
        .unwrap();
    }

    #[test]
    fn a_stalled_connection_times_out_and_resumes() {
        let data = body();
        let s = serve(data.clone(), Mode::StallFirst);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        let started = std::time::Instant::now();
        let stats = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap();
        assert!(
            started.elapsed() < Duration::from_secs(10),
            "{:?}",
            started.elapsed()
        );
        assert_eq!(std::fs::read(&part).unwrap(), data);
        assert_eq!(s.count.load(Ordering::SeqCst), 2);
        assert_eq!(stats.resumed_count, 1);
    }

    #[test]
    fn drops_that_each_make_progress_do_not_use_up_the_attempts() {
        let data = body();
        let s = serve(data.clone(), Mode::DropEachAfterProgress(7));
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap();
        assert_eq!(std::fs::read(&part).unwrap(), data);
        assert_eq!(s.count.load(Ordering::SeqCst), 8);
    }

    #[test]
    fn drops_without_progress_fail_after_the_attempt_limit() {
        let data = body();
        let s = serve(data.clone(), Mode::DropWithoutProgress);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        std::fs::write(&part, &data[..100_000]).unwrap();
        let e = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap_err();
        assert_eq!(e.code, "network");
        assert_eq!(s.count.load(Ordering::SeqCst), MAX_ATTEMPTS as usize);
    }

    #[test]
    fn a_trickle_that_never_finishes_stops_at_the_overall_cap() {
        let data = body();
        let s = serve(data.clone(), Mode::DropEachAfterProgress(usize::MAX));
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        let e = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap_err();
        assert_eq!(e.code, "network");
        assert_eq!(s.count.load(Ordering::SeqCst), MAX_TOTAL_ATTEMPTS as usize);
        assert_eq!(
            std::fs::read(&part).unwrap(),
            &data[..MAX_TOTAL_ATTEMPTS as usize * 1_000]
        );
    }

    #[test]
    fn a_range_that_starts_elsewhere_is_never_appended() {
        let data = body();
        let s = serve(data.clone(), Mode::WrongStart);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        std::fs::write(&part, &data[..100_000]).unwrap();
        let e = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap_err();
        assert_eq!(e.code, "network");
        assert!(e.detail.contains("different range"), "{}", e.detail);
        assert_eq!(s.count.load(Ordering::SeqCst), MAX_ATTEMPTS as usize);
        assert_eq!(std::fs::read(&part).unwrap(), &data[..100_000]);
    }

    #[test]
    fn a_server_file_of_another_size_fails_and_drops_the_part() {
        let data = body();
        let s = serve(data.clone(), Mode::WrongTotal);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        std::fs::write(&part, &data[..100_000]).unwrap();
        let e = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap_err();
        assert_eq!(e.code, "size_mismatch");
        assert_eq!(s.count.load(Ordering::SeqCst), 1);
        assert!(!part.exists());
    }

    #[test]
    fn more_bytes_than_the_size_aborts_and_drops_the_part() {
        let data = body();
        let s = serve(data.clone(), Mode::Oversize);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        let e = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap_err();
        assert_eq!(e.code, "size_mismatch");
        assert_eq!(s.count.load(Ordering::SeqCst), 1);
        assert!(!part.exists());
    }

    #[test]
    fn a_complete_part_is_not_fetched_again() {
        let data = body();
        let s = serve(data.clone(), Mode::Ranges);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        std::fs::write(&part, &data).unwrap();
        let stats = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap();
        assert_eq!(stats, DownloadStats::default());
        assert_eq!(s.count.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn a_part_longer_than_the_size_starts_over() {
        let data = body();
        let s = serve(data.clone(), Mode::Ranges);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        std::fs::write(&part, [&data[..], b"junk"].concat()).unwrap();
        fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap();
        assert_eq!(std::fs::read(&part).unwrap(), data);
        assert!(!s.requests.lock().unwrap()[0].contains("range:"));
    }

    #[test]
    fn not_found_is_not_retried() {
        let s = serve(body(), Mode::NotFound);
        let dir = tempfile::tempdir().unwrap();
        let e = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &dir.path().join("a.part"),
                10,
                &mut |_| true,
            )
            .unwrap_err();
        assert_eq!(e.code, "http_404");
        assert_eq!(s.count.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn cancelling_stops_the_download_and_keeps_the_part() {
        let data = body();
        let s = serve(data.clone(), Mode::Ranges);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        let e = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| false,
            )
            .unwrap_err();
        assert_eq!(e.code, "cancelled");
        assert_eq!(s.count.load(Ordering::SeqCst), 1);
        let kept = std::fs::read(&part).unwrap();
        assert!(!kept.is_empty() && data.starts_with(&kept));
    }

    #[test]
    fn plain_http_needs_the_fleet_build() {
        let e = Fetcher::new(false)
            .get_small("http://127.0.0.1:1/x", 10)
            .unwrap_err();
        assert_eq!(e.code, "insecure_url");
        let dir = tempfile::tempdir().unwrap();
        let e = Fetcher::new(false)
            .get_resumable(
                "http://127.0.0.1:1/x",
                &dir.path().join("a.part"),
                10,
                &mut |_| true,
            )
            .unwrap_err();
        assert_eq!(e.code, "insecure_url");
    }

    #[test]
    fn a_wrong_hash_or_size_is_caught_and_the_file_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let f = dir.path().join("a");
        std::fs::write(&f, b"hello").unwrap();
        assert_eq!(
            verify_file(&f, 5, &sha(b"hellp")).unwrap_err().code,
            "sha256_mismatch"
        );
        assert!(!f.exists());
        std::fs::write(&f, b"hello").unwrap();
        assert_eq!(
            verify_file(&f, 6, &sha(b"hello")).unwrap_err().code,
            "size_mismatch"
        );
        assert!(!f.exists());
        std::fs::write(&f, b"hello").unwrap();
        verify_file(&f, 5, &sha(b"hello")).unwrap();
        assert_eq!(std::fs::read(&f).unwrap(), b"hello");
        // A digest from the download stands in for the read, mismatch and
        // all, and the size is still checked first.
        let wrong = sha(b"hellp");
        assert_eq!(
            verify_downloaded(&f, 5, &sha(b"hello"), Some(&wrong))
                .unwrap_err()
                .code,
            "sha256_mismatch"
        );
        assert!(!f.exists());
        std::fs::write(&f, b"hello").unwrap();
        let right = sha(b"hello");
        assert_eq!(
            verify_downloaded(&f, 6, &right, Some(&right))
                .unwrap_err()
                .code,
            "size_mismatch"
        );
        std::fs::write(&f, b"hello").unwrap();
        verify_downloaded(&f, 5, &right, Some(&right)).unwrap();
    }

    #[test]
    fn small_fetches_are_capped() {
        let s = serve(vec![b'x'; 2048], Mode::Ranges);
        assert_eq!(
            fetcher()
                .get_small(&format!("{}/m", s.base), 1024)
                .unwrap_err()
                .code,
            "response_too_large"
        );
        assert_eq!(
            fetcher()
                .get_small(&format!("{}/m", s.base), 4096)
                .unwrap()
                .len(),
            2048
        );
    }

    #[test]
    fn redirects_stay_on_schemes_the_build_may_fetch() {
        use RedirectDecision::*;
        assert_eq!(redirect_decision(false, "https", 1), Follow);
        assert_eq!(redirect_decision(false, "http", 1), Insecure);
        assert_eq!(redirect_decision(false, "ftp", 1), Insecure);
        assert_eq!(redirect_decision(true, "http", 1), Follow);
        assert_eq!(redirect_decision(true, "https", 1), Follow);
        assert_eq!(redirect_decision(true, "file", 1), Insecure);
        assert_eq!(redirect_decision(true, "ftp", 1), Insecure);
        assert_eq!(redirect_decision(false, "https", MAX_REDIRECTS), Follow);
        assert_eq!(
            redirect_decision(false, "https", MAX_REDIRECTS + 1),
            TooMany
        );
    }

    #[test]
    fn a_redirect_to_another_scheme_is_refused_once() {
        for to in ["ftp://127.0.0.1/x", "file:///etc/passwd"] {
            let s = serve(body(), Mode::RedirectAlways(to));
            let dir = tempfile::tempdir().unwrap();
            let part = dir.path().join("a.part");
            let url = format!("{}/a", s.base);
            let e = fetcher()
                .get_resumable(&url, &part, 10, &mut |_| true)
                .unwrap_err();
            assert_eq!(e.code, "insecure_url", "{to}: {}", e.detail);
            assert_eq!(s.count.load(Ordering::SeqCst), 1, "{to}: not retried");
            let e = fetcher().get_small(&url, 1024).unwrap_err();
            assert_eq!(e.code, "insecure_url", "{to}: {}", e.detail);
        }
    }

    #[test]
    fn an_http_to_http_redirect_is_followed() {
        let data = body();
        let s = serve(data.clone(), Mode::RedirectFirst("/elsewhere"));
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap();
        assert_eq!(std::fs::read(&part).unwrap(), data);
        assert_eq!(s.count.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn a_redirect_loop_stops_without_retrying() {
        let s = serve(body(), Mode::RedirectAlways("/loop"));
        let dir = tempfile::tempdir().unwrap();
        let e = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &dir.path().join("a.part"),
                10,
                &mut |_| true,
            )
            .unwrap_err();
        assert_eq!(e.code, "too_many_redirects");
        assert_eq!(s.count.load(Ordering::SeqCst), MAX_REDIRECTS + 1);
    }

    #[test]
    fn a_short_copy_named_by_content_length_fails_at_once() {
        let data = body();
        let s = serve(data.clone(), Mode::Truncated(50_000));
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        let e = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap_err();
        assert_eq!(e.code, "size_mismatch", "{}", e.detail);
        assert_eq!(s.count.load(Ordering::SeqCst), 1);
        assert!(!part.exists());
    }

    #[test]
    fn a_short_copy_named_by_content_range_fails_at_once() {
        let data = body();
        let s = serve(data.clone(), Mode::Truncated(150_000));
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        std::fs::write(&part, &data[..100_000]).unwrap();
        let e = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap_err();
        assert_eq!(e.code, "size_mismatch", "{}", e.detail);
        assert_eq!(s.count.load(Ordering::SeqCst), 1);
        assert!(!part.exists());
    }

    #[test]
    fn a_resume_past_the_end_of_a_short_copy_is_a_size_mismatch() {
        let data = body();
        let s = serve(data.clone(), Mode::Truncated(100_000));
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        std::fs::write(&part, &data[..100_000]).unwrap();
        let e = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap_err();
        assert_eq!(e.code, "size_mismatch", "{}", e.detail);
        assert_eq!(s.count.load(Ordering::SeqCst), 1);
        assert!(!part.exists());
    }

    #[test]
    fn an_unsized_short_copy_fails_on_the_resume() {
        let data = body();
        let s = serve(data.clone(), Mode::TruncatedUnsized(50_000));
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        let e = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap_err();
        assert_eq!(e.code, "size_mismatch", "{}", e.detail);
        assert_eq!(s.count.load(Ordering::SeqCst), 2);
        assert!(!part.exists());
    }

    #[test]
    fn a_bare_416_is_a_size_mismatch_and_drops_the_part() {
        let data = body();
        let s = serve(data.clone(), Mode::RangeRefused);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        std::fs::write(&part, &data[..100_000]).unwrap();
        let e = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap_err();
        assert_eq!(e.code, "size_mismatch", "{}", e.detail);
        assert_eq!(s.count.load(Ordering::SeqCst), 1);
        assert!(!part.exists());
    }

    #[test]
    fn restarts_from_zero_stop_at_the_byte_budget() {
        let data = body();
        let s = serve(data.clone(), Mode::NoRangesShort);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        let e = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap_err();
        assert_eq!(e.code, "network");
        let fetched = s.count.load(Ordering::SeqCst) as u64 * (data.len() as u64 * 9 / 10);
        assert!(
            fetched <= (MAX_BYTES_FACTOR + 1) * data.len() as u64,
            "{} requests",
            s.count.load(Ordering::SeqCst)
        );
    }

    #[test]
    fn a_failed_download_never_leaves_an_empty_part() {
        let data = body();
        let s = serve(data.clone(), Mode::DropWithoutProgress);
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("a.part");
        let e = fetcher()
            .get_resumable(
                &format!("{}/a", s.base),
                &part,
                data.len() as u64,
                &mut |_| true,
            )
            .unwrap_err();
        assert_eq!(e.code, "network");
        assert!(!part.exists());
    }

    #[test]
    fn full_or_quota_disk_errors_are_tagged_disk_full() {
        for error in [
            io::Error::from(io::ErrorKind::StorageFull),
            io::Error::from(io::ErrorKind::QuotaExceeded),
            io::Error::from_raw_os_error(28),
        ] {
            assert_eq!(io_err(error).code, "disk_full");
        }
        #[cfg(unix)]
        assert_eq!(
            io_err(io::Error::from_raw_os_error(libc::EDQUOT)).code,
            "disk_full"
        );
        assert_eq!(
            io_err(io::Error::from_raw_os_error(112)).code,
            if cfg!(windows) { "disk_full" } else { "io" }
        );
        assert_eq!(io_err(io::Error::other("x")).code, "io");
    }

    #[test]
    fn artifact_urls_sit_under_the_version_directory() {
        assert_eq!(
            artifact_url("https://dl.snapotter.com/runtime/", "2.3.0-r1", "a.zst"),
            "https://dl.snapotter.com/runtime/2.3.0-r1/a.zst"
        );
    }
}
