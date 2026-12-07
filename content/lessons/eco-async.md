---
title: Asynchronous runtimes
summary: Async Rust needs a runtime to drive futures. Tokio in depth (tasks, sync primitives, streams), how async-std and smol differ, and the futures crate that ties them together.
nodes: Asynchronous Programming | Tokio | async-std | smol
---

The language provides `async`/`.await` and the `Future` trait, but no executor and no async I/O. A **runtime** provides both: a scheduler that polls tasks, and a reactor that talks to the OS (epoll, kqueue, IOCP) to know when sockets and timers are ready.

| Runtime | Character | Notes |
|---|---|---|
| **Tokio** | The de facto standard; multi-threaded work-stealing scheduler | Used by Axum, Hyper, Tonic, reqwest, sqlx and most of the ecosystem |
| **async-std** | Mirrors the `std` API in async form | Discontinued in 2025; its maintainers point users to smol |
| **smol** | Small, simple, built from composable pieces (`async-io`, `async-executor`) | Good for small programs and for learning how runtimes work |
| **embassy** | Async for microcontrollers, no heap needed | See the Embedded lesson |

:::note
Libraries should avoid tying users to one runtime where they can, but in practice most networking crates target Tokio. When in doubt, use Tokio.
:::

## Tokio's building blocks

```rust
use std::time::Duration;
use tokio::sync::{mpsc, oneshot, Mutex, RwLock, Semaphore};
use std::sync::Arc;

#[tokio::main]
async fn main() {
    // mpsc: many producers, one consumer, bounded (gives back-pressure)
    let (tx, mut rx) = mpsc::channel::<String>(8);
    for id in 0..3 {
        let tx = tx.clone();
        tokio::spawn(async move {
            tx.send(format!("hello from task {id}")).await.unwrap();
        });
    }
    drop(tx);
    while let Some(msg) = rx.recv().await {
        println!("{msg}");
    }

    // oneshot: a single reply, the async version of a return value
    let (reply_tx, reply_rx) = oneshot::channel();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(20)).await;
        reply_tx.send(42).unwrap();
    });
    println!("reply: {}", reply_rx.await.unwrap());

    // Mutex / RwLock that can be held across .await
    let counter = Arc::new(Mutex::new(0));
    let config = Arc::new(RwLock::new("v1".to_string()));
    *counter.lock().await += 1;
    *config.write().await = "v2".into();
    println!("counter {} config {}", counter.lock().await, config.read().await);

    // Semaphore: limit concurrency, e.g. at most 2 outgoing requests at once
    let permits = Arc::new(Semaphore::new(2));
    let mut handles = vec![];
    for i in 0..5 {
        let p = permits.clone();
        handles.push(tokio::spawn(async move {
            let _permit = p.acquire().await.unwrap();
            tokio::time::sleep(Duration::from_millis(30)).await;
            i
        }));
    }
    for h in handles {
        print!("{} ", h.await.unwrap());
    }
    println!();
}
```

:::warning
Use `tokio::sync::Mutex` only if you hold the lock **across an `.await`**. For short critical sections, `std::sync::Mutex` is faster and fine inside async code, as long as you never `.await` while holding its guard.
:::

## Broadcast and watch

Two more channel types you will meet in servers:

```rust
use tokio::sync::{broadcast, watch};

#[tokio::main]
async fn main() {
    // broadcast: every receiver gets every message (chat rooms, event buses)
    let (tx, mut a) = broadcast::channel::<&str>(16);
    let mut b = tx.subscribe();
    tx.send("server restarting").unwrap();
    println!("a got {:?}, b got {:?}", a.recv().await, b.recv().await);

    // watch: receivers see only the latest value (config reloads, shutdown flags)
    let (cfg_tx, mut cfg_rx) = watch::channel(1);
    let task = tokio::spawn(async move {
        cfg_rx.changed().await.unwrap();
        *cfg_rx.borrow()
    });
    cfg_tx.send(2).unwrap();
    println!("watcher saw version {}", task.await.unwrap());
}
```

## Streams and the futures crate

A `Stream` is the async version of an iterator. The `futures` crate defines the trait and combinators, and works with any runtime.

```rust
use futures::stream::{self, StreamExt};
use futures::future::join_all;
use std::time::Duration;

async fn lookup(host: &str) -> (String, usize) {
    tokio::time::sleep(Duration::from_millis(10 * host.len() as u64)).await;
    (host.to_string(), host.len())
}

#[tokio::main]
async fn main() {
    // Run all futures concurrently and collect in order
    let all = join_all(["a.com", "bb.org", "ccc.net"].map(lookup)).await;
    println!("{all:?}");

    // Process a stream with at most 2 lookups in flight at a time
    let results: Vec<_> = stream::iter(["rust-lang.org", "docs.rs", "crates.io", "x.dev"])
        .map(lookup)
        .buffer_unordered(2)
        .filter(|(_, n)| futures::future::ready(*n > 5))
        .collect()
        .await;
    println!("{results:?}");
}
```

`buffer_unordered(n)` is one of the most useful tools in async Rust: concurrency with a limit, in one line.

## Choosing a runtime flavour

```rust norun nocheck
// Multi-threaded (default): tasks run on a pool of worker threads
#[tokio::main]
async fn main() {}

// Single-threaded: lower overhead, tasks need not be Send
#[tokio::main(flavor = "current_thread")]
async fn main() {}

// Building one by hand, e.g. inside a sync program
fn main() {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(4)
        .enable_all()
        .build()
        .unwrap();
    rt.block_on(async { /* ... */ });
}
```

## smol in one glance

```rust norun nocheck
fn main() -> std::io::Result<()> {
    smol::block_on(async {
        let listener = smol::net::TcpListener::bind("127.0.0.1:7000").await?;
        loop {
            let (stream, _) = listener.accept().await?;
            smol::spawn(async move {
                let (r, mut w) = (stream.clone(), stream);
                smol::io::copy(r, &mut w).await.ok(); // echo
            })
            .detach();
        }
    })
}
```

:::exercise Bounded crawler
Simulate fetching 10 URLs with `fetch(i)` (sleeps `(i % 3 + 1) * 20` ms). Use a `Semaphore` (or `buffer_unordered`) so no more than 3 run at once, and print the peak number of concurrent fetches you observed.

```rust exercise
use std::time::Duration;

async fn fetch(i: u64) -> u64 {
    tokio::time::sleep(Duration::from_millis((i % 3 + 1) * 20)).await;
    i
}

#[tokio::main]
async fn main() {
    // limit to 3 at once, track the peak
}
```

```rust solution
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Semaphore;

async fn fetch(i: u64) -> u64 {
    tokio::time::sleep(Duration::from_millis((i % 3 + 1) * 20)).await;
    i
}

#[tokio::main]
async fn main() {
    let limit = Arc::new(Semaphore::new(3));
    let active = Arc::new(AtomicUsize::new(0));
    let peak = Arc::new(AtomicUsize::new(0));

    let mut handles = vec![];
    for i in 0..10 {
        let (limit, active, peak) = (limit.clone(), active.clone(), peak.clone());
        handles.push(tokio::spawn(async move {
            let _permit = limit.acquire().await.unwrap();
            let now = active.fetch_add(1, Ordering::SeqCst) + 1;
            peak.fetch_max(now, Ordering::SeqCst);
            let r = fetch(i).await;
            active.fetch_sub(1, Ordering::SeqCst);
            r
        }));
    }
    for h in handles {
        h.await.unwrap();
    }
    println!("peak concurrency: {}", peak.load(Ordering::SeqCst));
}
```
:::

:::quiz
? What does an async runtime provide that the language does not?
+ An executor that polls tasks and a reactor that waits on OS I/O events
- The `async` keyword
- The `Future` trait
> The language defines futures; runtimes drive them.

? Which Tokio channel gives every subscriber every message?
- `mpsc`
- `watch`
+ `broadcast`
> `watch` keeps only the latest value; `mpsc` delivers each message to one consumer.

? When do you need `tokio::sync::Mutex` instead of `std::sync::Mutex`?
+ When the guard must be held across an `.await`
- Always, inside async code
- Never
> A std guard held over an await can block a worker thread or make the future non-Send.
:::

:::checklist
- I can explain what a runtime does and compare Tokio, async-std and smol
- I can use Tokio's `mpsc`, `oneshot`, `broadcast` and `watch` channels
- I can limit concurrency with `Semaphore` or `buffer_unordered`
- I can use `join_all` and stream combinators from the `futures` crate
- I can choose between the multi-threaded and current-thread runtime
:::
