// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// tdfast: the input lane (docs/protocol.md) for the helpers. The same wire as shared/inputlane.js,
// so a native peer and a JS peer always interoperate; a C ABI (tdfast.h) for Swift, C and C#.
pub mod ffi;
pub mod lane;
mod qos;
pub mod wire;

/// Bench hook for the per-event JSON prefix. Hidden from the helper ABI.
#[doc(hidden)]
pub fn bench_prefix_event(json: &[u8], es: u32) -> Option<Vec<u8>> {
    lane::with_es(json, es)
}
