---
title: Atomic operations and memory barriers
summary: Lock-free counters and flags with std::sync::atomic. What an atomic read-modify-write is, what the Ordering argument means, and when Relaxed, Acquire/Release or SeqCst is right.
nodes: Atomic Operations & Memory Barriers
---

A `Mutex` is the general tool for shared state, but for a single counter or flag it is heavy. **Atomics** are integer and boolean types whose operations the CPU performs indivisibly, so several threads can update them without a lock.

## Why plain increments break

`count += 1` is really three steps: load, add, store. If two threads interleave those steps, one update is lost. Step through it, then switch to the atomic version:

::viz[thread-race]

Safe Rust will not even let you write the racy version: sharing a plain `&mut i32` between threads does not compile. Atomics are how you do it correctly without a lock.

## Atomic types

`AtomicBool`, `AtomicI8` to `AtomicI64`, `AtomicU8` to `AtomicU64`, `AtomicIsize`, `AtomicUsize` and `AtomicPtr<T>` live in `std::sync::atomic`. All operations take `&self`, so you share them with `Arc` or put them in a `static`.

```rust
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;

fn main() {
    let requests = Arc::new(AtomicUsize::new(0));

    let handles: Vec<_> = (0..8)
        .map(|_| {
            let r = Arc::clone(&requests);
            thread::spawn(move || {
                for _ in 0..10_000 {
                    r.fetch_add(1, Ordering::Relaxed);
                }
            })
        })
        .collect();
    for h in handles {
        h.join().unwrap();
    }
    println!("requests: {}", requests.load(Ordering::Relaxed)); // always 80000
}
```

| Operation | Does |
|---|---|
| `load(ord)` / `store(v, ord)` | Read / write |
| `fetch_add`, `fetch_sub`, `fetch_and`, `fetch_or`, `fetch_max` ... | Read-modify-write, returns the old value |
| `swap(v, ord)` | Store `v`, return the old value |
| `compare_exchange(current, new, ok, fail)` | Store `new` only if the value is still `current` |
| `fetch_update(ok, fail, f)` | A CAS loop around a closure |

## Statics: global counters without Arc

```rust
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

fn new_connection_id() -> u64 {
    NEXT_ID.fetch_add(1, Ordering::Relaxed)
}

fn main() {
    let ids: Vec<u64> = thread::scope(|s| {
        let hs: Vec<_> = (0..4).map(|_| s.spawn(new_connection_id)).collect();
        hs.into_iter().map(|h| h.join().unwrap()).collect()
    });
    let mut sorted = ids.clone();
    sorted.sort();
    println!("unique ids: {sorted:?}");
}
```

## Compare-and-swap

`compare_exchange` is the building block of lock-free algorithms: "set it to `new`, but only if it still equals what I last saw". If another thread got there first, you retry.

```rust
use std::sync::atomic::{AtomicU32, Ordering};
use std::thread;

// Allow at most 3 concurrent connections, without a lock.
static ACTIVE: AtomicU32 = AtomicU32::new(0);
const LIMIT: u32 = 3;

fn try_acquire() -> bool {
    let mut current = ACTIVE.load(Ordering::Relaxed);
    loop {
        if current >= LIMIT {
            return false;
        }
        match ACTIVE.compare_exchange_weak(current, current + 1, Ordering::Acquire, Ordering::Relaxed) {
            Ok(_) => return true,
            Err(actual) => current = actual, // someone changed it; retry with the fresh value
        }
    }
}

fn release() {
    ACTIVE.fetch_sub(1, Ordering::Release);
}

fn main() {
    let accepted: usize = thread::scope(|s| {
        let hs: Vec<_> = (0..10).map(|_| s.spawn(try_acquire)).collect();
        hs.into_iter().map(|h| h.join().unwrap() as usize).sum()
    });
    println!("accepted {accepted} of 10 (limit {LIMIT})");
    for _ in 0..accepted {
        release();
    }
    println!("active after release: {}", ACTIVE.load(Ordering::Relaxed));
}
```

## Memory ordering

Compilers and CPUs reorder memory operations for speed. On one thread you never notice. Across threads, another thread may observe your writes in a different order than you made them. The `Ordering` argument says which reorderings are forbidden around this atomic operation; it is a **memory barrier** of the strength you choose.

| Ordering | Guarantee | Typical use |
|---|---|---|
| `Relaxed` | Only that this operation is atomic. No ordering with other memory. | Counters, statistics, ID generators |
| `Release` (on a store) | Every write before it is visible to a thread that `Acquire`-loads this value | Publishing data: "the buffer is ready" |
| `Acquire` (on a load) | Reads after it see everything written before the matching `Release` | Consuming published data |
| `AcqRel` | Both, for read-modify-write operations | Locks, reference counts dropping to zero |
| `SeqCst` | Acquire/Release plus one global order all threads agree on | When in doubt; rarely actually needed |

The classic pattern is a flag that publishes data:

```rust
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::thread;
use std::time::Duration;

static DATA: AtomicU64 = AtomicU64::new(0);
static READY: AtomicBool = AtomicBool::new(false);

fn main() {
    thread::scope(|s| {
        s.spawn(|| {
            DATA.store(42, Ordering::Relaxed);        // 1. write the payload
            READY.store(true, Ordering::Release);     // 2. publish: nothing above may move below this
        });
        s.spawn(|| {
            while !READY.load(Ordering::Acquire) {    // 3. wait for the flag
                thread::sleep(Duration::from_millis(1));
            }
            // Acquire pairs with Release: the payload write is guaranteed visible here.
            println!("data = {}", DATA.load(Ordering::Relaxed));
        });
    });
}
```

With `Relaxed` on both flag operations, the reader could legally see `READY == true` and still read the old `DATA` on weakly ordered CPUs like ARM.

:::warning
Lock-free code is very hard to get right, and the bugs it causes may only appear on certain CPUs under load. Use a `Mutex`, a channel or a well-tested crate (`crossbeam`, `arc-swap`, `dashmap`) unless profiling proves you need custom atomics. When you do write them, test with `loom`, which explores every interleaving.
:::

## Shutdown flags

A very common real use: tell worker threads to stop.

```rust
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

fn main() {
    let running = Arc::new(AtomicBool::new(true));
    let r = Arc::clone(&running);
    let worker = thread::spawn(move || {
        let mut ticks = 0;
        while r.load(Ordering::Relaxed) {
            ticks += 1;
            thread::sleep(Duration::from_millis(10));
        }
        ticks
    });
    thread::sleep(Duration::from_millis(100));
    running.store(false, Ordering::Relaxed);
    println!("worker stopped after about {} ticks", worker.join().unwrap());
}
```

:::exercise Track the maximum
Several threads report request latencies. Keep the global maximum in an `AtomicU64` using `fetch_max`, and the total with `fetch_add`. Then print the max and average.

```rust exercise
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;

static MAX_MS: AtomicU64 = AtomicU64::new(0);
static TOTAL_MS: AtomicU64 = AtomicU64::new(0);

fn main() {
    let samples = [[12, 40, 7], [33, 5, 90], [15, 15, 61]];
    thread::scope(|s| {
        for batch in &samples {
            s.spawn(move || {
                // record each latency in batch
            });
        }
    });
    println!("max {} ms, total {} ms", MAX_MS.load(Ordering::Relaxed), TOTAL_MS.load(Ordering::Relaxed));
}
```

```rust solution
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;

static MAX_MS: AtomicU64 = AtomicU64::new(0);
static TOTAL_MS: AtomicU64 = AtomicU64::new(0);

fn main() {
    let samples = [[12, 40, 7], [33, 5, 90], [15, 15, 61]];
    thread::scope(|s| {
        for batch in &samples {
            s.spawn(move || {
                for &ms in batch {
                    MAX_MS.fetch_max(ms, Ordering::Relaxed);
                    TOTAL_MS.fetch_add(ms, Ordering::Relaxed);
                }
            });
        }
    });
    let total = TOTAL_MS.load(Ordering::Relaxed);
    println!("max {} ms, average {:.1} ms", MAX_MS.load(Ordering::Relaxed), total as f64 / 9.0);
}
```
:::

:::quiz
? Why can `count += 1` from two threads lose updates (in languages that allow it)?
+ It is a separate load, add and store, and another thread can interleave between them
- Integers are cached per thread forever
- The compiler removes one of the additions
> Atomic read-modify-write operations make the three steps indivisible.

? Which ordering is enough for a statistics counter that is only read at the end?
+ `Relaxed`
- `Acquire`
- `SeqCst` is required for counters
> Joining the threads already synchronises; the counter only needs atomicity.

? A writer fills a buffer, then sets a `ready` flag. What orderings should the flag use?
- `Relaxed` store and `Relaxed` load
+ `Release` store and `Acquire` load
- `SeqCst` on the buffer only
> Release/Acquire guarantees the buffer writes are visible once the flag is seen.
:::

:::checklist
- I can explain why unsynchronised increments lose updates
- I can share atomics with `Arc` or `static` and use `fetch_add`, `swap` and `load`/`store`
- I can write a compare-and-swap retry loop
- I can explain `Relaxed`, `Release`, `Acquire` and `SeqCst` and pick one
- I know when a `Mutex` or channel is a better choice than atomics
:::
