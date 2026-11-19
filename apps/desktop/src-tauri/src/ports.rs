//! Loopback port choice (spec §4.5, §3.2 control 4). The app port is saved
//! once and reused, because the browser keys stored preferences to it. It is
//! never 80: browsers drop :80 from Host, and the desktop guard would answer
//! 403 to every request (Plan 1 B3 review).

use socket2::{Domain, Socket, Type};
use std::io;
use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
use std::ops::RangeInclusive;
use std::time::Duration;

pub const PREFERRED_APP_PORT: u16 = 1349;
pub const RANDOM_RANGE: RangeInclusive<u16> = 20000..=60999;

/// Free only when nothing holds the port on any address `localhost` can
/// reach. Testing 127.0.0.1 alone accepted 1349 while Docker listened on
/// [::]:1349, so a browser resolving localhost to ::1 reached Docker.
///
/// Each OS lets a 127.0.0.1 bind succeed past a different holder, so all
/// four are tried. Linux: a v6-only [::] or [::1] listener. macOS: with
/// SO_REUSEADDR, also a 0.0.0.0 or [::] listener (BSD lets a specific
/// address bind over a wildcard). Windows: IPv4 and IPv6 are separate
/// stacks, so any IPv6 listener, and a wildcard one where the default
/// sharing rules allow the specific bind.
///
/// Windows lets a plain bind succeed next to another process's wildcard
/// listener (Docker Desktop's [::]:1349 and 0.0.0.0:1349 on the fleet
/// laptop), so each probe socket there asks for SO_EXCLUSIVEADDRUSE, which
/// fails while anything holds the port. A short connect to 127.0.0.1 and
/// ::1 backs that up on every OS: an answer means a listener is there.
///
/// The sockets are bound and dropped, never listened on, so the wildcard
/// tries don't raise a firewall prompt.
pub fn loopback_port_free(port: u16) -> bool {
    let v4 = |ip: Ipv4Addr| SocketAddr::from((ip, port));
    let v6 = |ip: Ipv6Addr| SocketAddr::from((ip, port));
    let binds = [
        v4(Ipv4Addr::LOCALHOST),
        v4(Ipv4Addr::UNSPECIFIED),
        v6(Ipv6Addr::LOCALHOST),
        v6(Ipv6Addr::UNSPECIFIED),
    ]
    .iter()
    .all(|addr| match try_bind(*addr) {
        Ok(()) => true,
        Err(e) => !holds_port(&e, addr.is_ipv6()),
    });
    binds && !something_answers(port)
}

/// Whether a listener on 127.0.0.1 or ::1 accepts a connection on `port`.
fn something_answers(port: u16) -> bool {
    let addrs = [
        SocketAddr::from((Ipv4Addr::LOCALHOST, port)),
        SocketAddr::from((Ipv6Addr::LOCALHOST, port)),
    ];
    // Both at once: on a free port each one runs out its timeout, and a start
    // asks about three ports, so in turn they cost 6 x CONNECT_PROBE.
    std::thread::scope(|scope| {
        let probes: Vec<_> = addrs
            .iter()
            .map(|addr| scope.spawn(|| TcpStream::connect_timeout(addr, CONNECT_PROBE).is_ok()))
            .collect();
        probes.into_iter().any(|p| p.join().unwrap_or(false))
    })
}

/// Long enough for a loopback listener to answer, short enough that a
/// Windows connect to a closed port (which retries for about 2 s) doesn't
/// slow the launch.
const CONNECT_PROBE: Duration = Duration::from_millis(150);

fn try_bind(addr: SocketAddr) -> io::Result<()> {
    let socket = Socket::new(Domain::for_address(addr), Type::STREAM, None)?;
    if addr.is_ipv6() {
        socket.set_only_v6(true)?;
    }
    // What std's TcpListener does on Unix: a TIME_WAIT left by our last run
    // mustn't read as busy. On Windows the option means "share the port".
    #[cfg(unix)]
    socket.set_reuse_address(true)?;
    #[cfg(windows)]
    exclusive_address_use(&socket)?;
    socket.bind(&addr.into())
}

/// socket2 has no setter for SO_EXCLUSIVEADDRUSE.
#[cfg(windows)]
fn exclusive_address_use(socket: &Socket) -> io::Result<()> {
    use std::os::windows::io::AsRawSocket;
    use windows_sys::Win32::Networking::WinSock::{setsockopt, SOL_SOCKET, SO_EXCLUSIVEADDRUSE};
    let on: i32 = 1;
    // SAFETY: the socket is open for the call, and optval points at an i32
    // that outlives it, with its size as optlen.
    let rc = unsafe {
        setsockopt(
            socket.as_raw_socket() as usize,
            SOL_SOCKET,
            SO_EXCLUSIVEADDRUSE,
            (&on as *const i32).cast(),
            std::mem::size_of::<i32>() as i32,
        )
    };
    if rc == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

/// A failed IPv4 bind means busy, as before. A host without IPv6 (no ::1,
/// or no IPv6 sockets at all) can't have a listener there, so only "in use"
/// and Windows' "access denied" (an exclusive holder, or a port range WSL or
/// Hyper-V reserved) count.
fn holds_port(err: &io::Error, ipv6: bool) -> bool {
    !ipv6
        || matches!(
            err.kind(),
            io::ErrorKind::AddrInUse | io::ErrorKind::PermissionDenied
        )
}

/// The Fetch standard's "bad ports": WebKit and Chromium refuse to load a
/// page from any of them, so an app port here would show an error page.
/// https://fetch.spec.whatwg.org/#port-blocking
const FETCH_BAD_PORTS: &[u16] = &[
    0, 1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101,
    102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427,
    465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990,
    993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667,
    6668, 6669, 6679, 6697, 10080,
];

/// A saved port we may reuse: unprivileged (so never 80) and not one the
/// browser blocks. The random range holds no blocked port.
pub fn usable(port: u16) -> bool {
    port >= 1024 && !FETCH_BAD_PORTS.contains(&port)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Ports {
    pub app: u16,
    pub pg: u16,
    pub redis: u16,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PortPlan {
    Ready(Ports),
    /// The saved app port is taken. The user decides (the PortBusy card).
    AppPortBusy(u16),
    Exhausted,
}

fn pick_random(
    free: &dyn Fn(u16) -> bool,
    random: &mut dyn FnMut() -> u16,
    exclude: &[u16],
) -> Option<u16> {
    let start = *RANDOM_RANGE.start();
    let span = u32::from(*RANDOM_RANGE.end() - start) + 1;
    for _ in 0..500 {
        let port = start + (u32::from(random()) % span) as u16;
        if !exclude.contains(&port) && free(port) {
            return Some(port);
        }
    }
    None
}

/// The ports for this launch. A saved app port is kept or reported busy; the
/// database ports are kept when still free and re-picked silently otherwise.
pub fn plan(
    saved: (Option<u16>, Option<u16>, Option<u16>),
    free: &dyn Fn(u16) -> bool,
    random: &mut dyn FnMut() -> u16,
) -> PortPlan {
    let (saved_app, saved_pg, saved_redis) = saved;
    let app = match saved_app.filter(|p| usable(*p)) {
        Some(p) if free(p) => p,
        Some(p) => return PortPlan::AppPortBusy(p),
        None if free(PREFERRED_APP_PORT) => PREFERRED_APP_PORT,
        None => match pick_random(free, random, &[]) {
            Some(p) => p,
            None => return PortPlan::Exhausted,
        },
    };
    let keep =
        |p: Option<u16>, taken: &[u16]| p.filter(|p| usable(*p) && !taken.contains(p) && free(*p));
    let pg = match keep(saved_pg, &[app]).or_else(|| pick_random(free, random, &[app])) {
        Some(p) => p,
        None => return PortPlan::Exhausted,
    };
    let redis =
        match keep(saved_redis, &[app, pg]).or_else(|| pick_random(free, random, &[app, pg])) {
            Some(p) => p,
            None => return PortPlan::Exhausted,
        };
    PortPlan::Ready(Ports { app, pg, redis })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seq(values: &[u16]) -> impl FnMut() -> u16 + '_ {
        let mut i = 0;
        move || {
            let v = values[i % values.len()];
            i += 1;
            v
        }
    }

    #[test]
    fn a_first_run_takes_1349_and_two_random_ports() {
        let mut r = seq(&[100, 200]);
        let PortPlan::Ready(p) = plan((None, None, None), &|_| true, &mut r) else {
            panic!()
        };
        assert_eq!(
            p,
            Ports {
                app: 1349,
                pg: 20100,
                redis: 20200
            }
        );
    }

    #[test]
    fn a_busy_1349_on_first_run_falls_back_to_a_random_port() {
        let mut r = seq(&[7, 8, 9]);
        let PortPlan::Ready(p) = plan((None, None, None), &|port| port != 1349, &mut r) else {
            panic!()
        };
        assert_eq!(p.app, 20007);
        assert!(RANDOM_RANGE.contains(&p.pg) && RANDOM_RANGE.contains(&p.redis));
    }

    #[test]
    fn a_busy_saved_app_port_is_the_users_call() {
        let mut r = seq(&[1]);
        assert_eq!(
            plan(
                (Some(1349), Some(20001), Some(20002)),
                &|port| port != 1349,
                &mut r
            ),
            PortPlan::AppPortBusy(1349)
        );
    }

    #[test]
    fn saved_database_ports_are_kept_or_quietly_replaced() {
        let mut r = seq(&[500]);
        let PortPlan::Ready(p) = plan(
            (Some(1349), Some(20001), Some(20002)),
            &|port| port != 20002,
            &mut r,
        ) else {
            panic!()
        };
        assert_eq!(
            p,
            Ports {
                app: 1349,
                pg: 20001,
                redis: 20500
            }
        );
    }

    #[test]
    fn the_database_ports_never_collide_with_each_other_or_the_app() {
        let mut r = seq(&[5, 5, 6, 7]);
        let PortPlan::Ready(p) = plan((Some(20005), None, None), &|_| true, &mut r) else {
            panic!()
        };
        assert_eq!(p.app, 20005);
        assert_ne!(p.pg, p.app);
        assert_ne!(p.redis, p.app);
        assert_ne!(p.redis, p.pg);
    }

    #[test]
    fn port_80_or_any_privileged_saved_port_is_never_reused() {
        let mut r = seq(&[1, 2]);
        let PortPlan::Ready(p) = plan((Some(80), None, None), &|_| true, &mut r) else {
            panic!()
        };
        assert_eq!(p.app, 1349);
    }

    #[test]
    fn ports_the_browser_refuses_to_load_are_never_reused() {
        for port in [1719, 2049, 5060, 6000, 6666, 6697, 10080] {
            assert!(!usable(port), "{port}");
        }
        assert!(usable(1349) && usable(6001) && usable(10081));
        let mut r = seq(&[1, 2]);
        let PortPlan::Ready(p) = plan((Some(6000), Some(10080), None), &|_| true, &mut r) else {
            panic!()
        };
        assert_eq!(p.app, 1349);
        assert_ne!(p.pg, 10080);
    }

    #[test]
    fn a_machine_with_no_free_ports_is_reported() {
        let mut r = seq(&[1]);
        assert_eq!(
            plan((None, None, None), &|_| false, &mut r),
            PortPlan::Exhausted
        );
    }

    use std::net::TcpListener;

    /// A listener on `addr` with a kernel-chosen port. [::] is v6-only, the
    /// way Docker's proxy and most dual-socket servers bind it.
    fn listen_on(addr: SocketAddr) -> Option<(Socket, u16)> {
        let socket = Socket::new(Domain::for_address(addr), Type::STREAM, None).ok()?;
        if addr.is_ipv6() {
            socket.set_only_v6(true).ok()?;
        }
        socket.bind(&addr.into()).ok()?;
        socket.listen(1).ok()?;
        let port = socket.local_addr().ok()?.as_socket()?.port();
        Some((socket, port))
    }

    fn ipv6_loopback() -> bool {
        TcpListener::bind((Ipv6Addr::LOCALHOST, 0)).is_ok()
    }

    #[test]
    fn a_listener_on_any_localhost_address_makes_the_port_taken() {
        let mut addrs = vec![
            SocketAddr::from((Ipv4Addr::LOCALHOST, 0)),
            SocketAddr::from((Ipv4Addr::UNSPECIFIED, 0)),
        ];
        if ipv6_loopback() {
            addrs.push(SocketAddr::from((Ipv6Addr::LOCALHOST, 0)));
            addrs.push(SocketAddr::from((Ipv6Addr::UNSPECIFIED, 0)));
        } else {
            eprintln!("no IPv6 loopback here: the ::1 and [::] cases are skipped");
        }
        for addr in addrs {
            let (_held, port) = listen_on(addr).unwrap();
            assert!(
                !loopback_port_free(port),
                "a listener on {addr} went unseen"
            );
        }
    }

    #[test]
    fn the_connect_probe_sees_a_listener_a_bind_might_miss() {
        let (_held, port) = listen_on(SocketAddr::from((Ipv4Addr::LOCALHOST, 0))).unwrap();
        assert!(something_answers(port));
        if ipv6_loopback() {
            let (_held6, port6) = listen_on(SocketAddr::from((Ipv6Addr::UNSPECIFIED, 0))).unwrap();
            assert!(something_answers(port6));
        }
        let free = listen_on(SocketAddr::from((Ipv4Addr::LOCALHOST, 0)))
            .unwrap()
            .1;
        assert!(!something_answers(free));
    }

    #[test]
    fn a_port_nobody_holds_is_free() {
        let port = listen_on(SocketAddr::from((Ipv4Addr::LOCALHOST, 0)))
            .unwrap()
            .1;
        assert!(loopback_port_free(port));
    }

    #[test]
    fn a_host_without_ipv6_still_has_free_ports() {
        let unavailable = io::Error::from(io::ErrorKind::AddrNotAvailable);
        assert!(!holds_port(&unavailable, true));
        assert!(holds_port(&unavailable, false));
        assert!(holds_port(&io::Error::from(io::ErrorKind::AddrInUse), true));
        assert!(holds_port(
            &io::Error::from(io::ErrorKind::PermissionDenied),
            true
        ));
    }
}
