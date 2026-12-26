// Release benchmark for the per-event JSON prefix on the input lane.
// Counts heap allocations with a global allocator around the measured loop.
use std::alloc::{GlobalAlloc, Layout, System};
use std::hint::black_box;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;
use tdfast::bench_prefix_event;

struct CountingAlloc;
static ALLOCS: AtomicUsize = AtomicUsize::new(0);
static BYTES: AtomicUsize = AtomicUsize::new(0);

unsafe impl GlobalAlloc for CountingAlloc {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        ALLOCS.fetch_add(1, Ordering::Relaxed);
        BYTES.fetch_add(layout.size(), Ordering::Relaxed);
        unsafe { System.alloc(layout) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) }
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        ALLOCS.fetch_add(1, Ordering::Relaxed);
        BYTES.fetch_add(new_size, Ordering::Relaxed);
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

#[global_allocator]
static ALLOC: CountingAlloc = CountingAlloc;

fn main() {
    let json = br#"{"t":"k.wh","dx":1,"dy":-2}"#;
    for _ in 0..1000 {
        black_box(bench_prefix_event(json, black_box(42)));
    }
    let iters = 200_000u64;
    ALLOCS.store(0, Ordering::Relaxed);
    BYTES.store(0, Ordering::Relaxed);
    let start = Instant::now();
    for i in 0..iters {
        black_box(bench_prefix_event(json, black_box((i as u32) % 100_000)));
    }
    let ns = start.elapsed().as_nanos() as f64 / iters as f64;
    let allocs = ALLOCS.load(Ordering::Relaxed) as f64 / iters as f64;
    let bytes = BYTES.load(Ordering::Relaxed) as f64 / iters as f64;
    println!("prefix_event {ns:.2} ns/op {allocs:.3} allocs/op {bytes:.1} bytes/op");
}
