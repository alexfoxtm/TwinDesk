// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The input lane's wire, byte for byte as shared/inputlane.js (the reference):
//   0..2 'T''L' | 2 ver=1 | 3 type | 4..12 seq u64 LE | AES-256-GCM(body) | 16-byte tag
//   AAD = bytes 0..12, nonce = 00000000 ‖ seq (8 bytes LE).
//   keys = HKDF-SHA256(key, empty salt, "twindesk-il-v1 host" | "twindesk-il-v1 guest", 32).

use aes_gcm::aead::{AeadInPlace, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce, Tag};
use hkdf::Hkdf;
use sha2::Sha256;

pub const HDR: usize = 12;
pub const TAG: usize = 16;
pub const MAX_PACKET: usize = 1200;
pub const VER: u8 = 1;
pub const PING: u8 = 1;
pub const PONG: u8 = 2;
pub const MOVE: u8 = 3;
pub const EVENTS: u8 = 4;
pub const MOVE_BODY: usize = 28;
pub const EVENTS_KEEP: usize = 4;
pub const WINDOW: u64 = 64;

pub struct Keys {
    pub tx: Aes256Gcm,
    pub rx: Aes256Gcm,
    pub tx_raw: [u8; 32],
    pub rx_raw: [u8; 32],
}

fn derive(key: &[u8], role: &str) -> [u8; 32] {
    let hk = Hkdf::<Sha256>::new(None, key);
    let mut out = [0u8; 32];
    hk.expand(format!("twindesk-il-v1 {role}").as_bytes(), &mut out).expect("32 bytes");
    out
}

/// role: "host" | "guest" (which key we seal with).
pub fn derive_keys(key: &[u8; 32], role: &str) -> Keys {
    let other = if role == "host" { "guest" } else { "host" };
    let tx_raw = derive(key, role);
    let rx_raw = derive(key, other);
    Keys {
        tx: Aes256Gcm::new_from_slice(&tx_raw).expect("key"),
        rx: Aes256Gcm::new_from_slice(&rx_raw).expect("key"),
        tx_raw,
        rx_raw,
    }
}

fn nonce(seq: u64) -> [u8; 12] {
    let mut n = [0u8; 12];
    n[4..].copy_from_slice(&seq.to_le_bytes());
    n
}

/// Write the complete datagram into caller-owned storage.
pub fn seal_into<'a>(key: &Aes256Gcm, typ: u8, seq: u64, body: &[u8], out: &'a mut [u8]) -> Option<&'a [u8]> {
    let pkt = out.get_mut(..HDR + body.len() + TAG)?;
    let (hdr, rest) = pkt.split_at_mut(HDR);
    let (ct, tag) = rest.split_at_mut(body.len());
    hdr[0] = b'T';
    hdr[1] = b'L';
    hdr[2] = VER;
    hdr[3] = typ;
    hdr[4..12].copy_from_slice(&seq.to_le_bytes());
    let n = nonce(seq);
    ct.copy_from_slice(body);
    let mac = key.encrypt_in_place_detached(Nonce::from_slice(&n), hdr, ct).ok()?;
    tag.copy_from_slice(&mac);
    Some(pkt)
}

pub fn seal(key: &Aes256Gcm, typ: u8, seq: u64, body: &[u8]) -> Vec<u8> {
    let mut pkt = vec![0; HDR + body.len() + TAG];
    seal_into(key, typ, seq, body, &mut pkt).expect("seal");
    pkt
}

/// Authenticate and decrypt in the receive buffer. The lane checks replay after authentication.
pub fn open_into<'a>(key: &Aes256Gcm, pkt: &'a mut [u8]) -> Option<(u8, u64, &'a [u8])> {
    if pkt.len() < HDR + TAG || pkt.len() > MAX_PACKET || pkt[0] != b'T' || pkt[1] != b'L' || pkt[2] != VER {
        return None;
    }
    let (hdr, rest) = pkt.split_at_mut(HDR);
    let (body, tag) = rest.split_at_mut(rest.len() - TAG);
    let seq = u64::from_le_bytes(hdr[4..12].try_into().ok()?);
    let n = nonce(seq);
    key.decrypt_in_place_detached(Nonce::from_slice(&n), hdr, body, Tag::from_slice(tag)).ok()?;
    Some((hdr[3], seq, body))
}

/// (type, seq, body), or None (not ours, or not authentic).
pub fn open(key: &Aes256Gcm, pkt: &[u8]) -> Option<(u8, u64, Vec<u8>)> {
    let mut buf = [0; MAX_PACKET];
    let data = buf.get_mut(..pkt.len())?;
    data.copy_from_slice(pkt);
    let (typ, seq, body) = open_into(key, data)?;
    Some((typ, seq, body.to_vec()))
}

/// 64-wide sliding replay window: each slot holds the last seq seen there.
pub struct ReplayWindow {
    slots: [u64; WINDOW as usize],
    max: u64,
}

impl ReplayWindow {
    pub fn new() -> Self {
        ReplayWindow { slots: [0; WINDOW as usize], max: 0 }
    }
    pub fn ok(&self, seq: u64) -> bool {
        if seq < 1 {
            return false;
        }
        if seq > self.max {
            return true;
        }
        if self.max - seq >= WINDOW {
            return false;
        }
        self.slots[(seq % WINDOW) as usize] != seq
    }
    pub fn mark(&mut self, seq: u64) {
        self.slots[(seq % WINDOW) as usize] = seq;
        if seq > self.max {
            self.max = seq;
        }
    }
}

impl Default for ReplayWindow {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct Move {
    pub route: u32,
    pub mn: u32,
    pub es: u32,
    pub cx: f64,
    pub cy: f64,
}

pub fn encode_move(s: &Move) -> [u8; MOVE_BODY] {
    let mut b = [0u8; MOVE_BODY];
    b[0..4].copy_from_slice(&s.route.to_le_bytes());
    b[4..8].copy_from_slice(&s.mn.to_le_bytes());
    b[8..12].copy_from_slice(&s.es.to_le_bytes());
    b[12..20].copy_from_slice(&s.cx.to_le_bytes());
    b[20..28].copy_from_slice(&s.cy.to_le_bytes());
    b
}

pub fn decode_move(b: &[u8]) -> Option<Move> {
    if b.len() != MOVE_BODY {
        return None;
    }
    let u = |o: usize| u32::from_le_bytes(b[o..o + 4].try_into().unwrap());
    let f = |o: usize| f64::from_le_bytes(b[o..o + 8].try_into().unwrap());
    let s = Move { route: u(0), mn: u(4), es: u(8), cx: f(12), cy: f(20) };
    if s.cx.is_finite() && s.cy.is_finite() {
        Some(s)
    } else {
        None
    }
}

/// events: (es, json) newest last; as many of the newest as fit, EVENTS_KEEP at most (as JS).
pub fn encode_events(events: &[(u32, Vec<u8>)]) -> Option<Vec<u8>> {
    let mut buf = [0; MAX_PACKET - HDR - TAG];
    encode_events_into(events, &mut buf).map(<[u8]>::to_vec)
}

/// Select the newest suffix that fits, then write it oldest first without a temporary list.
pub fn encode_events_into<'a>(events: &[(u32, Vec<u8>)], out: &'a mut [u8; MAX_PACKET - HDR - TAG]) -> Option<&'a [u8]> {
    let mut start = events.len();
    let mut room = out.len() - 1;
    for (_, json) in events.iter().rev().take(EVENTS_KEEP) {
        let len = 6 + json.len();
        if len > room {
            break;
        }
        room -= len;
        start -= 1;
    }
    if start == events.len() {
        return None;
    }
    out[0] = (events.len() - start) as u8;
    let mut off = 1;
    for (es, json) in &events[start..] {
        out[off..off + 4].copy_from_slice(&es.to_le_bytes());
        out[off + 4..off + 6].copy_from_slice(&(json.len() as u16).to_le_bytes());
        off += 6;
        out[off..off + json.len()].copy_from_slice(json);
        off += json.len();
    }
    Some(&out[..off])
}

/// Borrow the complete records up to the first truncated one from the opened datagram.
pub fn event_slices(b: &[u8]) -> impl Iterator<Item = (u32, &[u8])> {
    let mut off = 1;
    (0..b.first().copied().unwrap_or(0)).map_while(move |_| {
        let header = b.get(off..off + 6)?;
        let es = u32::from_le_bytes(header[..4].try_into().unwrap());
        let len = u16::from_le_bytes(header[4..].try_into().unwrap()) as usize;
        let json = b.get(off + 6..off + 6 + len)?;
        off += 6 + len;
        Some((es, json))
    })
}

/// (es, json bytes) for each well-formed event.
pub fn decode_events(b: &[u8]) -> Vec<(u32, Vec<u8>)> {
    event_slices(b).map(|(es, json)| (es, json.to_vec())).collect()
}

pub fn hex32(s: &str) -> Option<[u8; 32]> {
    if s.len() != 64 {
        return None;
    }
    let mut out = [0u8; 32];
    for i in 0..32 {
        out[i] = u8::from_str_radix(s.get(i * 2..i * 2 + 2)?, 16).ok()?;
    }
    Some(out)
}
