//! Loopback port choice (spec §4.5, §3.2 control 4). The app port is saved
//! once and reused, because the browser keys stored preferences to it. It is
//! never 80: browsers drop :80 from Host, and the desktop guard would answer
//! 403 to every request (Plan 1 B3 review).

use std::net::{Ipv4Addr, TcpListener};
use std::ops::RangeInclusive;

pub const PREFERRED_APP_PORT: u16 = 1349;
pub const RANDOM_RANGE: RangeInclusive<u16> = 20000..=60999;

pub fn loopback_port_free(port: u16) -> bool {
    TcpListener::bind((Ipv4Addr::LOCALHOST, port)).is_ok()
}

/// A saved port we may reuse: unprivileged, so never 80.
pub fn usable(port: u16) -> bool {
    port >= 1024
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
    fn a_machine_with_no_free_ports_is_reported() {
        let mut r = seq(&[1]);
        assert_eq!(
            plan((None, None, None), &|_| false, &mut r),
            PortPlan::Exhausted
        );
    }

    #[test]
    fn a_bound_port_is_seen_as_taken() {
        let l = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        assert!(!loopback_port_free(l.local_addr().unwrap().port()));
    }
}
