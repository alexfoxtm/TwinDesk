// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The input lane in the helper (docs/protocol.md): what shared/inputlane.js's InputLane, MoveTotals,
// MoveApply and LaneDriven do for moves, with the same timings, so a native peer and a JS peer behave
// alike. The receiver sleeps until the next throttle, tail resend or ping. Scheduling an earlier
// deadline wakes it with a loopback datagram.
// td_move runs on the event tap's thread: a short lock and a send, never a wait.

use crate::wire::*;
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

const MOVE_GAP: Duration = Duration::from_millis(2);
const TAILS: [u64; 2] = [8, 24];
const PING_UP: u64 = 100;
const PING_ACTIVE: u64 = 250;
const PING_IDLE: u64 = 1000;
const DOWN_AFTER: u64 = 3;
const RESEND_FOR: Duration = Duration::from_secs(3);
const RTT_EVERY: Duration = Duration::from_secs(5);
const WAIT_MIN: Duration = Duration::from_millis(1); // socket timeout floor
const WAIT_MAX: Duration = Duration::from_secs(1); // idle: the longest sleep (a lost wake costs at most this)

/// What the lane tells the helper (outside the lock).
#[derive(Debug, Clone, PartialEq)]
pub enum Out {
    /// Driven: a delta to inject (speed applied; deduplicated; in order with the events).
    Move(f64, f64),
    /// An event from the lane: its JSON with "es" in it.
    Event(Vec<u8>),
    /// Up, with the rtt (ms): when it comes up, then again every RTT_EVERY with the latest.
    Up(f64),
    Down,
}

pub type Sink = Box<dyn Fn(Out) + Send + Sync>;

struct Session {
    keys: Keys,
    peer: SocketAddr,
    qos: Option<crate::qos::Flow>, // Windows: the voice flow to peer (qos.rs)
    seq: u64,
    win: ReplayWindow,
    up: bool,
    rtt_ms: f64,
    rtt_told: Option<Instant>,
    last_pong: Option<Instant>,
    ping_every: u64,
    next_ping: Instant,
    // driving
    drive_route: u32,
    mn: u32,
    cx: f64,
    cy: f64,
    es: u32,
    mv: Option<Move>,
    move_at: Option<Instant>,
    move_due: Option<Instant>,
    move_tails: Vec<Instant>,
    events: Vec<(u32, Vec<u8>)>,
    event_tails: Vec<Instant>,
    // driven
    d_route: u32,
    speed: f64,
    hold: bool,
    held_d: (f64, f64),
    ma_mn: u32,
    ma_cx: f64,
    ma_cy: f64,
    done: u32,
    held: Option<Move>,
    early: Option<Move>,
}

pub struct Lane {
    sock: Option<Arc<UdpSocket>>,
    sock4: Option<Arc<UdpSocket>>, // Windows: IPv4 on the same port (qWAVE can't flow a dual-stack socket's IPv4)
    v6: bool,
    port: u16,
    active: bool,
    sess: Option<Session>,
    sink: Option<Arc<Sink>>,
    loss: f64,
    rng: u64,
    epoch: Instant,
    pub sent: u64,
    pub received: u64,
    armed_until: Option<Instant>,
    #[cfg(test)]
    wakes: u32,
    closed: bool, // close_lane(): its thread ends and its socket goes
}

fn now_us(epoch: Instant) -> u64 {
    epoch.elapsed().as_micros() as u64
}

impl Lane {
    fn new() -> Self {
        let loss = std::env::var("TWINDESK_LANE_LOSS").ok().and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0);
        Lane {
            sock: None, sock4: None, v6: true, port: 0, active: false, sess: None, sink: None, loss,
            rng: 0x9E3779B97F4A7C15 ^ (std::process::id() as u64), epoch: Instant::now(), sent: 0, received: 0, armed_until: None, closed: false,
            #[cfg(test)]
            wakes: 0,
        }
    }

    fn rand(&mut self) -> f64 {
        self.rng ^= self.rng << 13;
        self.rng ^= self.rng >> 7;
        self.rng ^= self.rng << 17;
        (self.rng >> 11) as f64 / (1u64 << 53) as f64
    }

    fn target(&self, ip: &str) -> Option<IpAddr> {
        let ip = ip.trim_start_matches("::ffff:");
        let ip = ip.split('%').next().unwrap_or(ip);
        match ip.parse::<IpAddr>().ok()? {
            IpAddr::V4(v4) => Some(if self.v6 && self.sock4.is_none() { IpAddr::V6(v4.to_ipv6_mapped()) } else { IpAddr::V4(v4) }),
            IpAddr::V6(v6) => if self.v6 { Some(IpAddr::V6(v6)) } else { None },
        }
    }

    // The socket that reaches peer: the IPv4 one for an IPv4 peer when there are two.
    fn sock_for(&self, peer: SocketAddr) -> Option<Arc<UdpSocket>> {
        match &self.sock4 {
            Some(s4) if peer.is_ipv4() => Some(s4.clone()),
            _ => self.sock.clone(),
        }
    }

    fn send(&mut self, typ: u8, body: &[u8]) {
        let peer = match &self.sess { Some(s) => s.peer, None => return };
        let (sock, s) = match (self.sock_for(peer), &mut self.sess) {
            (Some(sock), Some(s)) => (sock, s),
            _ => return,
        };
        s.seq += 1;
        let mut buf = [0; MAX_PACKET];
        let pkt = seal_into(&s.keys.tx, typ, s.seq, body, &mut buf).expect("bounded lane packet");
        if self.loss > 0.0 && self.rand() < self.loss {
            return;
        }
        self.sent += 1;
        let _ = sock.send_to(pkt, peer);
    }

    fn next_deadline(&self) -> Option<Instant> {
        let s = self.sess.as_ref()?;
        Some(s.move_due.iter().chain(&s.move_tails).chain(&s.event_tails)
            .copied().fold(s.next_ping, Instant::min))
    }

    fn wait(&self, now: Instant) -> Duration {
        self.next_deadline().map_or(WAIT_MAX, |at| at.saturating_duration_since(now).clamp(WAIT_MIN, WAIT_MAX))
    }

    // Called under the lane lock by external schedulers. tick itself always re-arms before recv.
    fn wake_if_earlier(&mut self) {
        if let Some(at) = self.next_deadline() {
            if self.armed_until.map_or(true, |until| at < until) {
                self.wake();
            }
        }
    }

    // The lane thread(s) out of recv now: a byte to our own port (not a packet: open() drops it).
    fn wake(&mut self) {
        #[cfg(test)]
        { self.wakes += 1; }
        for s in [&self.sock, &self.sock4].into_iter().flatten() {
            if let Ok(a) = s.local_addr() {
                let to: SocketAddr = if a.is_ipv6() { (Ipv6Addr::LOCALHOST, a.port()).into() } else { (Ipv4Addr::LOCALHOST, a.port()).into() };
                if s.send_to(&[0u8], to).is_err() && a.is_ipv6() {
                    let _ = s.send_to(&[0u8], SocketAddr::new(IpAddr::V6(Ipv4Addr::LOCALHOST.to_ipv6_mapped()), a.port()));
                }
            }
        }
    }

    fn set_up(&mut self, up: bool, out: &mut Vec<Out>) {
        let active = self.active;
        let s = match &mut self.sess { Some(s) => s, None => return };
        let now = Instant::now();
        if s.up == up {
            // Up again every RTT_EVERY with the latest rtt: the helpers pass it on, and Node's [link] line has it.
            if up && s.rtt_told.map_or(true, |t| now.duration_since(t) >= RTT_EVERY) {
                s.rtt_told = Some(now);
                out.push(Out::Up(s.rtt_ms));
            }
            return;
        }
        s.up = up;
        s.ping_every = if up { if active { PING_ACTIVE } else { PING_IDLE } } else { PING_UP };
        s.next_ping = now; // a ping at once, as the JS _pingLoop
        if up {
            s.rtt_told = Some(now);
        }
        out.push(if up { Out::Up(s.rtt_ms) } else { Out::Down });
    }

    fn ping(&mut self, now: Instant, out: &mut Vec<Out>) {
        let (up, overdue) = match &self.sess {
            Some(s) => (s.up, s.last_pong.map_or(true, |t| now.duration_since(t) > Duration::from_millis(DOWN_AFTER * s.ping_every + 50))),
            None => return,
        };
        if up && overdue {
            self.set_up(false, out);
        }
        let t = now_us(self.epoch);
        self.send(PING, &t.to_le_bytes());
        let active = self.active;
        let resend = match &self.sess {
            Some(s) if s.up && active => match (s.mv, s.move_at) {
                (Some(m), Some(at)) if now.duration_since(at) < RESEND_FOR => Some(m),
                _ => None,
            },
            _ => None,
        };
        if let Some(m) = resend {
            self.send(MOVE, &encode_move(&m));
        }
        if let Some(s) = &mut self.sess {
            s.next_ping = now + Duration::from_millis(s.ping_every);
        }
    }

    fn flush_move(&mut self, now: Instant) {
        let m = match &mut self.sess {
            Some(s) => {
                s.move_due = None;
                let Some(m) = s.mv else { return };
                s.move_at = Some(now);
                s.move_tails.clear();
                s.move_tails.extend(TAILS.map(|ms| now + Duration::from_millis(ms)));
                m
            }
            None => return,
        };
        self.send(MOVE, &encode_move(&m));
    }

    fn send_events(&mut self) {
        let Some(s) = &mut self.sess else { return };
        let mut buf = [0; MAX_PACKET - HDR - TAG];
        if let Some(body) = encode_events_into(&s.events, &mut buf) {
            self.send(EVENTS, body);
        }
    }

    /// Timers due: the throttled move, the tails, the ping.
    fn tick(&mut self, now: Instant, out: &mut Vec<Out>) {
        let (due, mtail, etail, ping) = match &mut self.sess {
            Some(s) => {
                let due = s.move_due.map_or(false, |t| now >= t);
                let mt = s.move_tails.first().map_or(false, |t| now >= *t);
                if mt { s.move_tails.remove(0); }
                let et = s.event_tails.first().map_or(false, |t| now >= *t);
                if et { s.event_tails.remove(0); }
                (due, mt, et, now >= s.next_ping)
            }
            None => return,
        };
        if due {
            self.flush_move(now);
        }
        if mtail {
            if let Some(m) = self.sess.as_ref().and_then(|s| s.mv) {
                self.send(MOVE, &encode_move(&m));
            }
        }
        if etail {
            self.send_events();
        }
        if ping {
            self.ping(now, out);
        }
    }

    fn packet(&mut self, pkt: &mut [u8], from: SocketAddr, out: &mut Vec<Out>) {
        let reply = self.sock_for(from);
        let (typ, body) = {
            let s = match &mut self.sess { Some(s) => s, None => return };
            let (typ, seq, body) = match open_into(&s.keys.rx, pkt) { Some(p) => p, None => return };
            if !s.win.ok(seq) {
                return;
            }
            s.win.mark(seq);
            if s.peer != from {
                s.peer = from; // the lane follows a switch between Wi-Fi and cable
                if let Some(sock) = &reply {
                    s.qos = None;
                    s.qos = crate::qos::Flow::add(sock, from);
                }
            }
            (typ, body)
        };
        self.received += 1;
        match typ {
            PING if body.len() == 8 => self.send(PONG, body),
            PONG if body.len() == 8 => {
                let t = u64::from_le_bytes(body[..8].try_into().unwrap());
                let rtt = (now_us(self.epoch) as f64 - t as f64) / 1000.0;
                if let Some(s) = &mut self.sess {
                    if (0.0..10000.0).contains(&rtt) {
                        s.rtt_ms = rtt;
                    }
                    s.last_pong = Some(Instant::now());
                }
                self.set_up(true, out);
            }
            MOVE => {
                if let Some(m) = decode_move(body) {
                    if let Some(s) = &mut self.sess {
                        s.driven_move(m, out);
                    }
                }
            }
            EVENTS => {
                for (es, json) in event_slices(body) {
                    if let Some(j) = with_es(json, es) {
                        out.push(Out::Event(j));
                    }
                }
            }
            _ => {}
        }
    }
}

// {"es":N, …the event's fields} (the JSON lane copy, as inputlane.js's decodeEvents gives it).
pub(crate) fn with_es(json: &[u8], es: u32) -> Option<Vec<u8>> {
    if json.len() < 2 || json[0] != b'{' || json[json.len() - 1] != b'}' {
        return None;
    }
    let rest = &json[1..];
    let mut digits = [0u8; 10];
    let mut n = es;
    let mut i = 10;
    loop {
        i -= 1;
        digits[i] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    let digits = &digits[i..];
    let comma = rest != b"}";
    let mut v = Vec::with_capacity(6 + digits.len() + usize::from(comma) + rest.len());
    v.extend_from_slice(b"{\"es\":");
    v.extend_from_slice(digits);
    if comma {
        v.push(b',');
    }
    v.extend_from_slice(rest);
    Some(v)
}

impl Session {
    // LaneDriven.move: totals for this crossing, after the event they name.
    fn driven_move(&mut self, m: Move, out: &mut Vec<Out>) {
        if m.route != self.d_route {
            if m.route > self.d_route && self.early.map_or(true, |e| e.route != m.route || m.mn > e.mn) {
                self.early = Some(m);
            }
            return;
        }
        if m.es > self.done {
            if self.held.map_or(true, |h| m.mn > h.mn) {
                self.held = Some(m);
            }
            return;
        }
        if let Some((dx, dy)) = self.take(m) {
            self.inject(dx, dy, out);
        }
    }

    // MoveApply.take: what's new in a total, once (only a newer mn counts), speed applied.
    fn take(&mut self, m: Move) -> Option<(f64, f64)> {
        if m.route != self.d_route || m.mn <= self.ma_mn {
            return None;
        }
        let d = ((m.cx - self.ma_cx) * self.speed, (m.cy - self.ma_cy) * self.speed);
        self.ma_mn = m.mn;
        self.ma_cx = m.cx;
        self.ma_cy = m.cy;
        if d.0 == 0.0 && d.1 == 0.0 { None } else { Some(d) }
    }

    fn inject(&mut self, dx: f64, dy: f64, out: &mut Vec<Out>) {
        if self.hold {
            self.held_d.0 += dx;
            self.held_d.1 += dy;
        } else {
            out.push(Out::Move(dx, dy));
        }
    }
}

// ---- the lanes of the process ----
// Lane 0 is the one-to-one app's (the API without an id). The multi-device apps make one per device
// (its session's lane, #273), each with its own socket and thread. The tap's moves and fences go on
// the lane that drives (drive_reset with a route): one at a time, as there's one pointer.

type Shared = Arc<Mutex<Lane>>;
static LANES: OnceLock<Mutex<HashMap<u32, Shared>>> = OnceLock::new();
static DRIVE: AtomicU32 = AtomicU32::new(0);

fn lanes() -> &'static Mutex<HashMap<u32, Shared>> {
    LANES.get_or_init(|| Mutex::new(HashMap::new()))
}

fn lane(id: u32) -> Shared {
    let mut m = lanes().lock().unwrap_or_else(|e| e.into_inner());
    m.entry(id).or_insert_with(|| Arc::new(Mutex::new(Lane::new()))).clone()
}

fn with_lane<R>(l: &Shared, f: impl FnOnce(&mut Lane, &mut Vec<Out>) -> R) -> R {
    let mut out = Vec::new();
    let (r, sink) = {
        let mut g = l.lock().unwrap_or_else(|e| e.into_inner());
        let r = f(&mut g, &mut out);
        if out.is_empty() {
            return r;
        }
        (r, g.sink.clone())
    };
    if let Some(sink) = sink {
        for o in out {
            sink(o);
        }
    }
    r
}

// A lane by id; one not bound (or closed already) answers as a lane with no session would, and
// isn't made (lane 0 always is, as before).
fn with<R>(id: u32, f: impl FnOnce(&mut Lane, &mut Vec<Out>) -> R) -> R {
    let l = if id == 0 { Some(lane(0)) } else { lanes().lock().unwrap_or_else(|e| e.into_inner()).get(&id).cloned() };
    match l {
        Some(l) => with_lane(&l, f),
        None => with_lane(&Arc::new(Mutex::new(Lane::new())), f),
    }
}

// The lane's socket: dual-stack where it can be, IPv4 otherwise. On Windows, an IPv6-only socket and
// an IPv4 one on the same port instead, as qWAVE (qos.rs) can't put a dual-stack socket's IPv4 in a flow.
fn make_socket() -> Option<(UdpSocket, bool, Option<UdpSocket>)> {
    use socket2::{Domain, Protocol, Socket, Type};
    #[cfg(windows)]
    for _ in 0..8 {
        let v6 = match Socket::new(Domain::IPV6, Type::DGRAM, Some(Protocol::UDP)) { Ok(s) => s, Err(_) => break };
        if v6.set_only_v6(true).is_err() || v6.bind(&SocketAddr::new(IpAddr::V6(Ipv6Addr::UNSPECIFIED), 0).into()).is_err() {
            break;
        }
        let port = match v6.local_addr().ok().and_then(|a| a.as_socket()) { Some(a) => a.port(), None => break };
        let v4 = match Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)) { Ok(s) => s, Err(_) => break };
        if v4.bind(&SocketAddr::new(IpAddr::V4(Ipv4Addr::UNSPECIFIED), port).into()).is_ok() {
            return Some((tune(v6, true), true, Some(tune(v4, false))));
        } // that port is taken on IPv4: another one
    }
    let v6 = Socket::new(Domain::IPV6, Type::DGRAM, Some(Protocol::UDP)).ok().and_then(|s| {
        s.set_only_v6(false).ok()?;
        s.bind(&SocketAddr::new(IpAddr::V6(Ipv6Addr::UNSPECIFIED), 0).into()).ok()?;
        Some(s)
    });
    let (s, is6) = match v6 {
        Some(s) => (s, true),
        None => {
            let s = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)).ok()?;
            s.bind(&SocketAddr::new(IpAddr::V4(Ipv4Addr::UNSPECIFIED), 0).into()).ok()?;
            (s, false)
        }
    };
    Some((tune(s, is6), is6, None))
}

fn tune(s: socket2::Socket, is6: bool) -> UdpSocket {
    let _ = s.set_send_buffer_size(256 * 1024);
    // DSCP EF (voice): Wi-Fi's WMM voice queue sends input ahead of screen video and files. Best effort.
    let _ = s.set_tos(0xB8);
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    if is6 {
        let _ = s.set_tclass_v6(0xB8);
    }
    let _ = is6; // Windows: qWAVE instead (qos.rs)
    s.into()
}

fn run(me: Shared, sock: Arc<UdpSocket>) {
    let mut buf = [0u8; 2048];
    let mut out = Vec::with_capacity(2); // reuse across moves, including a simultaneous lane transition
    let mut cur = None;
    let mut got = None;
    loop {
        let mut l = me.lock().unwrap_or_else(|e| e.into_inner());
        l.armed_until = None;
        if l.closed {
            return;
        }
        if let Some((n, from)) = got.take() {
            l.packet(&mut buf[..n], from, &mut out);
        }
        let now = Instant::now();
        l.tick(now, &mut out);
        if !out.is_empty() {
            let sink = l.sink.clone();
            drop(l);
            for o in out.drain(..) {
                if let Some(sink) = &sink {
                    sink(o);
                }
            }
            continue; // callbacks may have changed the timers or closed the lane
        }

        // Publish the timeout under the same lock as the deadlines. A wake between unlock and
        // recv is queued on the socket. With two sockets either receiver can service the timers.
        let next = l.wait(now);
        if cur != Some(next) {
            if sock.set_read_timeout(Some(next)).is_err() {
                drop(l);
                std::thread::sleep(WAIT_MIN);
                continue;
            }
            cur = Some(next);
        }
        l.armed_until = Some(now + next);
        drop(l);
        got = sock.recv_from(&mut buf).ok();
    }
}

// ---- the API (ffi.rs wraps it for C) ----

/// The socket (once, dual-stack where it can be) and its thread: the port, 0 when there's none.
pub fn bind_lane(id: u32) -> u16 {
    let me = lane(id);
    with_lane(&me.clone(), |l, _| {
        if l.port != 0 {
            return l.port;
        }
        let (s, v6, s4) = match make_socket() { Some(x) => x, None => return 0 };
        let port = s.local_addr().map(|a| a.port()).unwrap_or(0);
        let s = Arc::new(s);
        l.sock = Some(s.clone());
        l.v6 = v6;
        l.port = port;
        let m1 = me.clone();
        std::thread::Builder::new().name("tdfast-lane".into()).spawn(move || run(m1, s)).ok();
        if let Some(s4) = s4 {
            let s4 = Arc::new(s4);
            l.sock4 = Some(s4.clone());
            let m2 = me.clone();
            std::thread::Builder::new().name("tdfast-lane4".into()).spawn(move || run(m2, s4)).ok();
        }
        port
    })
}

pub fn set_sink_lane(id: u32, sink: Option<Sink>) {
    with(id, |l, _| l.sink = sink.map(Arc::new));
}

/// A session: role "host" | "guest", the welcome's key (64 hex), the peer's address. false: can't.
pub fn start_lane(id: u32, role: &str, key_hex: &str, ip: &str, port: u16) -> bool {
    with(id, |l, out| {
        let key = match hex32(key_hex) { Some(k) => k, None => return false };
        let addr = match l.target(ip) { Some(a) => a, None => return false };
        if l.sock.is_none() || port == 0 {
            return false;
        }
        stop_in(l, out);
        let now = Instant::now();
        let peer = SocketAddr::new(addr, port);
        let qos = l.sock_for(peer).and_then(|sock| crate::qos::Flow::add(&sock, peer));
        l.sess = Some(Session {
            keys: derive_keys(&key, if role == "host" { "host" } else { "guest" }),
            peer, qos, seq: 0, win: ReplayWindow::new(), up: false, rtt_ms: -1.0, rtt_told: None, last_pong: None,
            ping_every: PING_UP, next_ping: now,
            drive_route: 0, mn: 0, cx: 0.0, cy: 0.0, es: 0, mv: None, move_at: None, move_due: None, move_tails: Vec::with_capacity(TAILS.len()),
            events: Vec::new(), event_tails: Vec::with_capacity(TAILS.len()),
            d_route: 0, speed: 1.0, hold: false, held_d: (0.0, 0.0), ma_mn: 0, ma_cx: 0.0, ma_cy: 0.0, done: 0, held: None, early: None,
        });
        l.ping(now, out);
        l.wake_if_earlier();
        true
    })
}

fn stop_in(l: &mut Lane, out: &mut Vec<Out>) {
    if let Some(s) = l.sess.take() {
        if s.up {
            out.push(Out::Down);
        }
    }
}

/// The session ended: no keys, no pings; the socket stays for the next one.
pub fn stop_lane(id: u32) {
    with(id, |l, out| stop_in(l, out));
}

pub fn is_up_lane(id: u32) -> bool {
    with(id, |l, _| l.sess.as_ref().map_or(false, |s| s.up))
}

pub fn rtt_ms_lane(id: u32) -> f64 {
    with(id, |l, _| l.sess.as_ref().map_or(-1.0, |s| s.rtt_ms))
}

pub fn active_lane(id: u32, on: bool) {
    with(id, |l, _| {
        if l.active == on {
            return;
        }
        l.active = on;
        if let Some(s) = &mut l.sess {
            if s.up {
                s.ping_every = if on { PING_ACTIVE } else { PING_IDLE };
                s.next_ping = Instant::now();
                l.wake_if_earlier();
            }
        }
    })
}

/// Driving from this crossing (route 0: not driving).
pub fn drive_reset_lane(id: u32, route: u32) {
    if route != 0 {
        DRIVE.store(id, Ordering::SeqCst);
    }
    with(id, |l, _| {
        if let Some(s) = &mut l.sess {
            s.drive_route = route;
            s.mn = 0;
            s.cx = 0.0;
            s.cy = 0.0;
            s.mv = None;
            s.move_due = None;
            s.move_tails.clear();
        }
    })
}

/// A move while driving: (sent on the lane, the totals). None: not driving on a lane (as always).
pub fn move_by(dx: f64, dy: f64) -> Option<(bool, Move)> {
    with(DRIVE.load(Ordering::SeqCst), |l, _| {
        let now = Instant::now();
        let (m, flush_now) = {
            let s = l.sess.as_mut()?;
            if s.drive_route == 0 {
                return None;
            }
            s.mn += 1;
            s.cx += dx;
            s.cy += dy;
            let m = Move { route: s.drive_route, mn: s.mn, es: s.es, cx: s.cx, cy: s.cy };
            if !s.up {
                return Some((false, m));
            }
            s.mv = Some(m);
            if s.move_due.is_some() {
                return Some((true, m)); // only the totals changed
            }
            s.move_due = s.move_at.map(|at| at + MOVE_GAP).filter(|due| *due > now);
            (m, s.move_due.is_none())
        };
        if flush_now {
            l.flush_move(now);
        }
        l.wake_if_earlier(); // the throttle or the first tail scheduled by flush_move
        Some((true, m))
    })
}

/// A click, key, wheel or gesture while driving: its event number and fence (where the moves took the
/// pointer). None: no session.
pub fn fence() -> Option<(u32, Move)> {
    with(DRIVE.load(Ordering::SeqCst), |l, _| {
        let s = l.sess.as_mut()?;
        s.es += 1;
        Some((s.es, Move { route: s.drive_route, mn: s.mn, es: s.es, cx: s.cx, cy: s.cy }))
    })
}

// Keep the resend history contiguous and reuse the oldest payload once full.
fn remember_event(events: &mut Vec<(u32, Vec<u8>)>, es: u32, json: &[u8]) {
    if events.len() == EVENTS_KEEP {
        events.rotate_left(1);
        let (seq, bytes) = &mut events[EVENTS_KEEP - 1];
        *seq = es;
        bytes.clear();
        bytes.extend_from_slice(json);
    } else {
        events.push((es, json.to_vec()));
    }
}

/// An event (its JSON without es; es from fence()) on the lane, with the few before it.
pub fn send_event_lane(id: u32, json: &[u8], es: u32) {
    with(id, |l, _| {
        if json.len() > MAX_PACKET - HDR - TAG - 7 {
            return; // too big: its WSS copy is enough
        }
        let now = Instant::now();
        match &mut l.sess {
            Some(s) if s.up => {
                remember_event(&mut s.events, es, json);
                s.event_tails.clear();
                s.event_tails.extend(TAILS.map(|ms| now + Duration::from_millis(ms)));
            }
            _ => return,
        }
        l.send_events();
        l.wake_if_earlier();
    })
}

/// Driven by this crossing (kvm.take), with this speed; route 0: not driven.
pub fn driven_lane(id: u32, route: u32, speed: f64) {
    with(id, |l, out| {
        if let Some(s) = &mut l.sess {
            s.d_route = route;
            s.speed = if speed.is_finite() && speed > 0.0 { speed } else { 1.0 };
            s.ma_mn = 0;
            s.ma_cx = 0.0;
            s.ma_cy = 0.0;
            s.held = None;
            s.hold = false;
            s.held_d = (0.0, 0.0);
            if let Some(e) = s.early.take() {
                if e.route == route {
                    s.driven_move(e, out);
                }
            }
        }
    })
}

/// Hold the moves (a drag from the other computer starts where the pointer came in): summed, then
/// injected as one when it ends.
pub fn hold_lane(id: u32, on: bool) {
    with(id, |l, out| {
        if let Some(s) = &mut l.sess {
            s.hold = on;
            if !on && (s.held_d.0 != 0.0 || s.held_d.1 != 0.0) {
                out.push(Out::Move(s.held_d.0, s.held_d.1));
                s.held_d = (0.0, 0.0);
            }
        }
    })
}

/// A fence (an event's, or a WSS k.mm's totals): the delta to inject first (speed applied), if any.
pub fn fence_apply_lane(id: u32, route: u32, mn: u32, cx: f64, cy: f64) -> Option<(f64, f64)> {
    with(id, |l, _| {
        let s = l.sess.as_mut()?;
        let d = s.take(Move { route, mn, es: 0, cx, cy })?;
        if s.hold {
            s.held_d.0 += d.0;
            s.held_d.1 += d.1;
            return None;
        }
        Some(d)
    })
}

/// Every event up to es is through (after it was injected): a move that waited for it goes now.
pub fn done_lane(id: u32, es: u32) {
    with(id, |l, out| {
        if let Some(s) = &mut l.sess {
            if es > s.done {
                s.done = es;
            }
            if let Some(h) = s.held {
                if h.es <= s.done {
                    s.held = None;
                    s.driven_move(h, out);
                }
            }
        }
    })
}

pub fn counts_lane(id: u32) -> (u64, u64) {
    with(id, |l, _| (l.sent, l.received))
}

/// A multi-device lane is done with (its device went): the session stops, its thread ends within a
/// second and its socket closes. Lane 0 keeps its socket (close() only stops it).
pub fn close_lane(id: u32) {
    let l = match lanes().lock().unwrap_or_else(|e| e.into_inner()).remove(&id) { Some(l) => l, None => return };
    let _ = DRIVE.compare_exchange(id, 0, Ordering::SeqCst, Ordering::SeqCst);
    with_lane(&l, |l, out| {
        stop_in(l, out);
        l.closed = true;
        l.wake();
    });
}

// Lane 0, the one-to-one app's: the API as it always was.
pub fn bind() -> u16 { bind_lane(0) }
pub fn set_sink(sink: Option<Sink>) { set_sink_lane(0, sink) }
pub fn start(role: &str, key_hex: &str, ip: &str, port: u16) -> bool { start_lane(0, role, key_hex, ip, port) }
pub fn stop() { stop_lane(0) }
pub fn is_up() -> bool { is_up_lane(0) }
pub fn rtt_ms() -> f64 { rtt_ms_lane(0) }
pub fn active(on: bool) { active_lane(0, on) }
pub fn drive_reset(route: u32) { drive_reset_lane(0, route) }
pub fn send_event(json: &[u8], es: u32) { send_event_lane(0, json, es) }
pub fn driven(route: u32, speed: f64) { driven_lane(0, route, speed) }
pub fn hold(on: bool) { hold_lane(0, on) }
pub fn fence_apply(route: u32, mn: u32, cx: f64, cy: f64) -> Option<(f64, f64)> { fence_apply_lane(0, route, mn, cx, cy) }
pub fn done(es: u32) { done_lane(0, es) }
pub fn counts() -> (u64, u64) { counts_lane(0) }

#[cfg(test)]
mod tests {
    use super::*;
    use std::thread::sleep;

    #[test]
    fn resend_history_reuses_storage_without_sending_stale_bytes() {
        let mut events = Vec::new();
        let wheel = br#"{"t":"k.wh"}"#;
        for es in 1..=4 {
            remember_event(&mut events, es, wheel);
        }
        let oldest = events[0].1.as_ptr();
        remember_event(&mut events, 5, b"{}");
        assert_eq!(events[3].1.as_ptr(), oldest);
        let expected = [(2, wheel.to_vec()), (3, wheel.to_vec()), (4, wheel.to_vec()), (5, b"{}".to_vec())];
        assert_eq!(encode_events(&events), encode_events(&expected));
    }

    #[test]
    fn event_sequence_preserves_callback_bytes() {
        assert_eq!(with_es(b"{}", 0).unwrap(), br#"{"es":0}"#);
        assert_eq!(with_es(br#"{"t":"k.kd", "code":"KeyA"}"#, u32::MAX).unwrap(),
            br#"{"es":4294967295,"t":"k.kd", "code":"KeyA"}"#);
        assert_eq!(with_es(br#"{"t":"k.kd""#, 1), None);
    }

    fn until(mut ready: impl FnMut() -> bool) {
        let start = Instant::now();
        while !ready() {
            assert!(start.elapsed() < Duration::from_millis(120), "receiver failed to wake or arm");
            sleep(Duration::from_micros(100));
        }
    }

    #[test]
    fn sleeping_lane_throttles_resends_and_closes() {
        let id = 71;
        let peer = UdpSocket::bind("127.0.0.1:0").unwrap();
        peer.set_read_timeout(Some(Duration::from_millis(100))).unwrap();
        let keys = derive_keys(&[1; 32], "guest");
        let recv = |expected| {
            let mut buf = [0; MAX_PACKET];
            let (n, from) = peer.recv_from(&mut buf).unwrap();
            let (typ, _, body) = open(&keys.rx, &buf[..n]).unwrap();
            assert_eq!(typ, expected);
            (body, from)
        };
        assert_ne!(bind_lane(id), 0);
        active_lane(id, true);
        assert!(start_lane(id, "host", &"01".repeat(32), "127.0.0.1", peer.local_addr().unwrap().port()));
        let (ping, addr) = recv(PING);
        peer.send_to(&seal(&keys.tx, PONG, 1, &ping), addr).unwrap();
        recv(PING); // the transition to up pings immediately
        drive_reset_lane(id, 1);
        let armed_for = |ms| with(id, |l, _| l.armed_until.is_some_and(|t| t > Instant::now() + Duration::from_millis(ms)));
        until(|| armed_for(200));
        sleep(Duration::from_millis(20));

        let start = Instant::now();
        assert!(move_by(1.0, 0.0).unwrap().0);
        assert!(move_by(1.0, 0.0).unwrap().0);
        for (mn, earliest_ms) in [(1, 0), (2, 2), (2, 10), (2, 26)] {
            let m = decode_move(&recv(MOVE).0).unwrap();
            let elapsed = start.elapsed();
            assert_eq!(m.mn, mn);
            assert!(elapsed >= Duration::from_millis(earliest_ms) && elapsed < Duration::from_millis(100));
        }
        until(|| armed_for(100));
        send_event_lane(id, b"{}", 1);
        for _ in 0..3 {
            recv(EVENTS);
        }

        let wakes = || with(id, |l, _| l.wakes);
        let before = wakes();
        for _ in 0..64 {
            assert!(move_by(1.0, 0.0).unwrap().0);
            sleep(MOVE_GAP);
        }
        let extra = wakes() - before;
        assert!(extra <= 3, "{extra} wakes during 64 moves at 2 ms intervals");
        close_lane(id);

        // A fresh, sessionless lane sleeps for a full second. Its last Arc goes with run().
        assert_ne!(bind_lane(id), 0);
        let weak = Arc::downgrade(&lane(id));
        until(|| armed_for(900));
        close_lane(id);
        until(|| weak.upgrade().is_none());
    }

    #[test]
    fn malformed_packets_do_not_consume_the_replay_slot() {
        let id = 72;
        let peer = UdpSocket::bind("127.0.0.1:0").unwrap();
        assert_ne!(bind_lane(id), 0);
        assert!(start_lane(id, "host", &"02".repeat(32), "127.0.0.1", peer.local_addr().unwrap().port()));
        let keys = derive_keys(&[2; 32], "guest");
        let pkt = seal(&keys.tx, MOVE, 1, &[0; MOVE_BODY]);
        with(id, |l, out| {
            let from = l.sess.as_ref().unwrap().peer;
            let mut bad = pkt.clone();
            bad[HDR] ^= 1;
            l.packet(&mut bad, from, out);
            for len in 0..pkt.len() {
                l.packet(&mut pkt[..len].to_vec(), from, out);
            }
            let mut big = seal(&keys.tx, MOVE, 1, &[0; MAX_PACKET - HDR - TAG + 1]);
            l.packet(&mut big, from, out);
            assert_eq!(l.received, 0);
            l.packet(&mut pkt.clone(), from, out);
            assert_eq!(l.received, 1);
            l.packet(&mut pkt.clone(), from, out);
            assert_eq!(l.received, 1);
        });
        close_lane(id);
    }

    #[test]
    fn event_prefix_digits_match_decimal_insertion() {
        for es in [0, 1, 9, 10, 11, 99, 100, 999, 1000, 1_000_000, u32::MAX / 2, u32::MAX] {
            assert_eq!(with_es(br#"{"t":"k.wh"}"#, es).unwrap(), format!("{{\"es\":{es},\"t\":\"k.wh\"}}").into_bytes());
            assert_eq!(with_es(b"{}", es).unwrap(), format!("{{\"es\":{es}}}").into_bytes());
        }
        assert!(with_es(b"", 1).is_none());
        assert!(with_es(b"{", 1).is_none());
        assert!(with_es(b"}", 1).is_none());
        assert!(with_es(b"[]", 1).is_none());
        assert!(with_es(b"{ ", 1).is_none());
    }

    #[test]
    fn event_prefix_is_stable_across_threads() {
        let mut threads = Vec::new();
        for worker in 0..4u32 {
            threads.push(std::thread::spawn(move || {
                for step in 0..200u32 {
                    let es = step.wrapping_mul(worker + 1);
                    assert_eq!(with_es(b"{}", es).unwrap(), format!("{{\"es\":{es}}}").into_bytes());
                }
            }));
        }
        for thread in threads {
            thread.join().unwrap();
        }
    }

    #[test]
    fn received_event_prefix_matches_with_es() {
        let id = 74u32;
        assert_ne!(bind_lane(id), 0);
        let guest = derive_keys(&[8; 32], "guest");
        assert!(start_lane(id, "host", &"08".repeat(32), "127.0.0.1", 9));
        let body = encode_events(&[(7, br#"{"t":"k.wh"}"#.to_vec())]).unwrap();
        let mut pkt = seal(&guest.tx, EVENTS, 1, &body);
        let want = with_es(br#"{"t":"k.wh"}"#, 7).unwrap();
        with(id, |l, out| {
            let from = l.sess.as_ref().unwrap().peer;
            l.packet(&mut pkt, from, out);
            assert!(matches!(&out[..], [Out::Event(got)] if got == &want));
        });
        close_lane(id);
    }
}
