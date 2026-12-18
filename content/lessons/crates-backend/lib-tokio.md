---
title: Tokio: the async runtime
summary: Tokio in depth: runtimes, tasks, spawn_blocking, select! and JoinSet, the time module, sync primitives, and graceful shutdown patterns.
nodes: Tokio | Async Runtime
---

**Tokio** is the async runtime most of the Rust ecosystem targets. The [Asynchronous runtimes](#/learn/eco-async) lesson compared runtimes; this one goes deep on the one you will actually use.

Tokio provides three things:

- a **runtime**: a scheduler that polls tasks on worker threads, plus a reactor that waits on OS I/O events (epoll, kqueue, IOCP)
- **async primitives**: timers, channels, locks, a `Semaphore`
- **modules**: `net` (TCP, UDP, Unix sockets), `time`, `fs`, `io`, `signal`, `process`

## Feature flags

Tokio is compiled from pieces. Everything in this lesson is available with `features = ["full"]`, but for a lean binary pick what you use:

| Feature | What it enables |
|---|---|
| `rt` | The scheduler (current-thread) and `tokio::spawn` |
| `rt-multi-thread` | The multi-threaded work-stealing scheduler |
| `macros` | `#[tokio::main]`, `#[tokio::test]`, `select!`, `join!`, `try_join!` |
| `net` | `TcpListener`, `UdpSocket`, Unix sockets |
| `time` | `sleep`, `timeout`, `interval` |
| `io-util` | `AsyncReadExt`/`AsyncWriteExt` (`read_exact`, `write_all`, ...) |
| `sync` | Channels, `Mutex`, `RwLock`, `Semaphore`, `Notify` |
| `signal` | `ctrl_c()` and Unix signals |
| `full` | All of the above |

## `#[tokio::main]` and building a runtime by hand

```rust
use std::time::Duration;

#[tokio::main]
async fn main() {
    println!("async main starting");
    tokio::time::sleep(Duration::from_millis(20)).await;
    println!("timer fired, done");
}
```

`#[tokio::main]` is just sugar. It rewrites your `async fn main` into a sync `fn main` that builds a multi-threaded `Runtime` and calls `block_on` on your body:

```rust
fn main() {
    tokio::runtime::Runtime::new().unwrap()
        .block_on(async { /* your async main body */ });
}
```

You can build runtimes yourself, which is what you need inside a sync program, a library, or when you want different settings. Builder options: `new_multi_thread()` vs `new_current_thread()` (tasks on the calling thread, lower overhead, futures may be `!Send`), `worker_threads(n)`, `thread_name("...")`, and `enable_all()` — without it the runtime has no timer or I/O driver and anything time- or net-related panics.

```rust
use std::time::Duration;

fn main() {
    // A current-thread runtime: everything runs on this main thread
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();

    rt.block_on(async {
        let handle = tokio::spawn(async {
            tokio::time::sleep(Duration::from_millis(20)).await;
            std::thread::current().name().unwrap_or("?").to_string()
        });
        println!("task ran on thread: {}", handle.await.unwrap());
    });

    // A tuned multi-thread runtime, used briefly and shut down cleanly
    let rt2 = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .thread_name("demo")
        .enable_all()
        .build()
        .unwrap();
    let n = rt2.block_on(async { tokio::spawn(async { 21 * 2 }).await.unwrap() });
    println!("multi-thread runtime computed {n}");
    drop(rt2);
}
```

Run it: the first task reports it ran on the `main` thread — a current-thread runtime never leaves the calling thread. The `demo` workers carry your `thread_name` as their prefix.

## Tasks: spawn, handles, abort

`tokio::spawn` starts a task running concurrently and returns a **`JoinHandle`**. The future must be `'static` (it may outlive the caller) and `Send` (workers may move it between threads), which is why spawned closures usually `move` their data and share via `Arc`:

```rust
use std::sync::Arc;
use std::time::Duration;

async fn fetch(id: u32) -> String {
    tokio::time::sleep(Duration::from_millis(10 * id as u64)).await;
    format!("page {id}")
}

#[tokio::main]
async fn main() {
    // move + Arc: the future must own its data ('static) and be Send
    let base = Arc::new("https://example.test".to_string());

    let handle = {
        let base = base.clone();
        tokio::spawn(async move {
            fetch(1).await;
            format!("{base}/1")
        })
    };
    println!("spawned, still running...");
    println!("result: {}", handle.await.unwrap()); // Result<T, JoinError>

    // detached task: no handle kept, it just runs to completion
    tokio::spawn(fetch(2));

    // abort a task you no longer want; it is cancelled at the next .await
    let handle = tokio::spawn(async {
        tokio::time::sleep(Duration::from_secs(10)).await;
        1
    });
    handle.abort();
    println!("await after abort errored: {}", handle.await.is_err());
}
```

`.await` on a `JoinHandle` gives a `Result<T, JoinError>`: an `Err` means the task panicked or was aborted. Drop the handle instead and the task keeps running (it is detached) — but nobody learns about its panics.

## Blocking work: spawn_blocking

Async workers must never block. A task that busy-loops or does blocking I/O stalls *every* task scheduled on that worker thread. **`tokio::task::spawn_blocking`** moves the work onto a separate, larger thread pool that is allowed to block; you `.await` the result as usual. `tokio::task::block_in_place` is an alternative for the multi-threaded runtime: it moves *other* tasks off the current worker first, then runs your closure inline.

```rust
#[tokio::main]
async fn main() {
    // CPU-heavy or blocking work goes on the blocking pool
    let hash = tokio::task::spawn_blocking(|| {
        // pretend this is an expensive password hash
        let mut acc: u64 = 0;
        for i in 0..5_000_000 {
            acc = acc.wrapping_mul(31).wrapping_add(i);
        }
        acc
    })
    .await
    .unwrap();
    println!("hash result: {hash}");

    // block_in_place runs blocking work on the *current* worker,
    // after parking the other tasks (multi-thread runtime only)
    let n = tokio::task::block_in_place(|| 2 + 2);
    println!("block_in_place: {n}");
}
```

Rule of thumb: `spawn_blocking` for anything slower than a few hundred microseconds, or whenever a function you call is documented as blocking.

## Structured concurrency: join!, try_join!, select!

**`tokio::join!`** runs futures concurrently and waits for all of them; **`try_join!`** bails out at the first `Err`. **`tokio::select!`** runs futures concurrently and lets the *first one to finish win* — the other futures are dropped, so their tasks are cancelled at their next `.await`.

```rust
use std::time::Duration;

async fn fetch(name: &str, ms: u64) -> Result<String, String> {
    tokio::time::sleep(Duration::from_millis(ms)).await;
    if name == "boom" {
        Err(format!("{name} failed"))
    } else {
        Ok(format!("{name} ok"))
    }
}

#[tokio::main]
async fn main() {
    // join!: run to completion, get all results, in argument order
    let (a, b) = tokio::join!(fetch("a", 30), fetch("b", 10));
    println!("join!: {a:?}, {b:?}");

    // try_join!: same, but stop at the first error
    let res = tokio::try_join!(fetch("a", 10), fetch("b", 20));
    println!("try_join!: {res:?}");

    // select!: the first future to finish wins, the loser is dropped
    tokio::select! {
        msg = fetch("fast", 10) => println!("select!: {msg:?}"),
        msg = fetch("slow", 100) => println!("select!: {msg:?}"),
    }
}
```

Run it: `join!` takes 30 ms (the longest), not 40. `try_join!` needs futures that produce a `Result` — here both succeed, but if `fetch("boom", ...)` were in the mix it would return that `Err` as soon as it arrives, without waiting for the others. `select!` always prints the fast branch here. By default `select!` polls its branches in a random order each round, so no branch can starve another; add `biased;` as the first line if you want strict top-to-bottom polling. The classic server pattern — `select!` over a channel of work and a shutdown signal — appears at the end of this lesson.

## JoinSet: a bounded worker pool

**`tokio::task::JoinSet`** collects spawned tasks and yields their results as they finish, with `join_next()`, and can `abort_all()` in one call. Combined with an `mpsc` channel you get a classic worker pool: a fixed set of workers pulling jobs from a shared queue.

```rust
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{mpsc, Mutex};

#[tokio::main]
async fn main() {
    let (job_tx, job_rx) = mpsc::channel::<u32>(8);
    let (result_tx, mut result_rx) = mpsc::channel::<String>(8);

    let mut set = tokio::task::JoinSet::new();
    // 3 workers pull jobs from the same receiver. `mpsc::Receiver` allows only
    // ONE consumer, so it lives behind an Arc<Mutex<..>> that the workers share;
    // the lock is held just long enough to pull the next job.
    let job_rx = Arc::new(Mutex::new(job_rx));
    for worker in 0..3 {
        let job_rx = Arc::clone(&job_rx);
        let result_tx = result_tx.clone();
        set.spawn(async move {
            loop {
                let job = job_rx.lock().await.recv().await;
                match job {
                    Some(job) => {
                        tokio::time::sleep(Duration::from_millis(20)).await;
                        result_tx
                            .send(format!("worker {worker} finished job {job}"))
                            .await
                            .unwrap();
                    }
                    None => break, // channel closed: wind down
                }
            }
        });
    }
    drop(result_tx);

    for job in 1..=6 {
        job_tx.send(job).await.unwrap();
    }
    drop(job_tx); // workers see the closed channel and wind down

    while let Some(msg) = result_rx.recv().await {
        println!("{msg}");
    }
    while let Some(res) = set.join_next().await {
        res.unwrap();
    }
    println!("all jobs done");
}
```

Each job is handled by exactly one worker, but the six result lines arrive in whatever order the workers finished — real worker-pool behavior. The bounded channel also gives back-pressure: with only 8 slots, `job_tx.send` waits if the queue is full.

## Time: timeout, sleep, interval

| Function | What it does |
|---|---|
| `tokio::time::sleep(dur)` | Async sleep; the worker is free meanwhile |
| `sleep_until(deadline)` | Sleep until a `tokio::time::Instant` |
| `timeout(dur, fut)` | Wrap any future; `Err(Elapsed)` when the deadline passes |
| `timeout_at(deadline, fut)` | Deadline-based variant |
| `interval(dur)` | Repeating ticks on a fixed schedule |
| `interval_at(start, dur)` | First tick at a chosen `Instant` |
| `MissedTickBehavior` | What `interval` does when a tick is late: `Burst` (default, catches up), `Delay`, `Skip` |

```rust
use std::time::Duration;
use tokio::time::{interval, timeout, MissedTickBehavior};

async fn slow() -> u32 {
    tokio::time::sleep(Duration::from_millis(200)).await;
    42
}

#[tokio::main]
async fn main() {
    // timeout wraps ANY future
    match timeout(Duration::from_millis(50), slow()).await {
        Ok(v) => println!("got {v}"),
        Err(_) => println!("timed out"),
    }

    // interval ticks on a schedule; the first tick completes immediately
    let mut ticks = interval(Duration::from_millis(10));
    ticks.set_missed_tick_behavior(MissedTickBehavior::Delay);
    for _ in 0..3 {
        ticks.tick().await;
        print!("tick ");
    }
    println!();
}
```

The `slow()` future loses the race with 50 ms, so this prints `timed out`, then `tick tick tick`. Note `interval`, not a loop with `sleep`: `sleep` drifts by however long the body takes, `interval` stays anchored to the schedule — hence the missed-tick policy.

## tokio::sync: channels, locks, barriers

`oneshot` and `mpsc` were covered in the [Asynchronous runtimes](#/learn/eco-async) lesson (and `mpsc` above). The remaining pieces:

| Primitive | Use it for | Notes |
|---|---|---|
| `broadcast` | Every receiver gets every message (event bus, chat room) | Fixed capacity; lagging receivers get `Err(Lagged(n))` |
| `watch` | The latest value of something (config version, shutdown flag) | Single value, `changed()` to wait for updates |
| `Mutex` / `RwLock` | Shared mutable state across tasks | Only needed if the guard is held across `.await` |
| `Semaphore` | Cap concurrent work (N permits, like `buffer_unordered(n)`) | `acquire()` returns a permit; drop it to release |
| `Notify` | One-shot wake-up between tasks | `notify_one()` / `notify_waiters()`, `notified().await` |
| `Barrier` | Make N tasks wait for each other | `wait().await`, returns whether you are the leader |

```rust
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{broadcast, watch, Notify, Barrier};

#[tokio::main]
async fn main() {
    // broadcast: receivers that fall behind are told how much they missed
    let (tx, mut rx) = broadcast::channel::<u32>(2);
    for i in 0..4 {
        tx.send(i).unwrap();
    }
    println!("first read: {:?}", rx.try_recv()); // Err(Lagged(2))
    println!("next read:  {:?}", rx.try_recv()); // Ok(2)

    // watch: latest value only, plus a changed() signal
    let (cfg_tx, mut cfg_rx) = watch::channel(String::from("v1"));
    cfg_tx.send("v2".into()).unwrap();
    cfg_rx.changed().await.unwrap();
    println!("config is now {}", &*cfg_rx.borrow());

    // Notify: a one-shot wake-up between tasks
    let notify = Arc::new(Notify::new());
    let n = notify.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(20)).await;
        n.notify_one();
    });
    notify.notified().await;
    println!("got the notification");

    // Barrier: wait until N tasks arrive
    let barrier = Arc::new(Barrier::new(3));
    let mut handles = vec![];
    for i in 0..3 {
        let b = barrier.clone();
        handles.push(tokio::spawn(async move {
            b.wait().await;
            i
        }));
    }
    for h in handles {
        println!("through the barrier: {}", h.await.unwrap());
    }
}
```

Run it: with capacity 2 and four sends, the first read reports it lagged by 2 messages, and the next read resumes at the oldest retained value, `Ok(2)`. If a `broadcast` receiver cannot keep up in production, that `Lagged` error is your signal to increase capacity or slow the publisher.

:::warning
`tokio::sync::Mutex` is only needed when you hold the guard **across an `.await`**. For short critical sections, `std::sync::Mutex` inside async code is faster and perfectly fine — just never `.await` while holding its guard.
:::

## Graceful shutdown

The workhorse pattern is a **`watch` channel carrying a shutdown flag**, combined with `select!`: workers keep handling events until the flag flips, then finish cleanly. Put a `timeout` around the per-event work so shutdown cannot be held hostage by one stuck job.

```rust
use std::time::Duration;
use tokio::sync::watch;
use tokio::time::timeout;

async fn job() -> u32 {
    tokio::time::sleep(Duration::from_millis(5)).await;
    7
}

#[tokio::main]
async fn main() {
    let (shutdown_tx, shutdown_rx) = watch::channel(false);

    // a "server" loop: handle a job every 20 ms, exit on shutdown
    let server = tokio::spawn(async move {
        let mut rx = shutdown_rx;
        let mut tick = tokio::time::interval(Duration::from_millis(20));
        tick.tick().await; // first tick is immediate
        loop {
            tokio::select! {
                _ = tick.tick() => match timeout(Duration::from_millis(10), job()).await {
                    Ok(n) => println!("handled job -> {n}"),
                    Err(_) => println!("job timed out"),
                },
                _ = rx.changed() => {
                    if *rx.borrow() {
                        println!("shutting down");
                        break;
                    }
                }
            }
        }
    });

    tokio::time::sleep(Duration::from_millis(60)).await;
    shutdown_tx.send(true).unwrap();
    server.await.unwrap();
    println!("clean exit");
}
```

You get a few handled jobs, then a clean exit. For real servers, flip the flag from Ctrl+C instead of a timer:

```rust norun
use std::time::Duration;

#[tokio::main]
async fn main() {
    // resolves when the process receives SIGINT (Ctrl+C)
    tokio::signal::ctrl_c().await.unwrap();
    println!("shutting down");
    tokio::time::sleep(Duration::from_millis(100)).await; // let workers drain
}
```

For more elaborate shutdown graphs (a tree of cancellable tasks), the **`tokio_util`** crate provides `CancellationToken` — clone it into every task and `cancel()` once. This example is marked non-runnable because `tokio_util` is not available in the checkers:

```rust norun nocheck
let token = tokio_util::sync::CancellationToken::new();
let child = token.child_token();
tokio::spawn(async move {
    tokio::select! {
        _ = token.cancelled() => { /* clean up */ }
        _ = child.cancelled() => { /* clean up */ }
    }
});
token.cancel(); // cancels the whole tree
```

:::exercise Download supervisor
Simulate six downloads with `download(id)` (sleeps `(id % 4 + 1) * 20` ms). Spawn all of them into a `JoinSet`, but wrap each one in `tokio::time::timeout(Duration::from_millis(50), ...)`. Print every result in completion order, then print how many succeeded and how many timed out.

```rust exercise
use std::time::Duration;

async fn download(id: u32) -> String {
    tokio::time::sleep(Duration::from_millis(u64::from(id % 4 + 1) * 20)).await;
    format!("file {id}")
}

#[tokio::main]
async fn main() {
    // JoinSet + timeout: collect results, abort the slow ones
}
```

```rust solution
use std::time::Duration;
use tokio::task::JoinSet;
use tokio::time::timeout;

async fn download(id: u32) -> String {
    tokio::time::sleep(Duration::from_millis(u64::from(id % 4 + 1) * 20)).await;
    format!("file {id}")
}

#[tokio::main]
async fn main() {
    let mut set = JoinSet::new();
    for id in 0..6 {
        set.spawn(timeout(Duration::from_millis(50), download(id)));
    }

    let (mut ok, mut failed) = (0, 0);
    while let Some(res) = set.join_next().await {
        match res.unwrap() {
            Ok(msg) => {
                println!("{msg}");
                ok += 1;
            }
            Err(_) => {
                println!("download timed out");
                failed += 1;
            }
        }
    }
    println!("{ok} succeeded, {failed} timed out");
}
```
:::

:::quiz
? What does `#[tokio::main]` expand to?
+ Building a `Runtime` and calling `block_on` with your async main body
- One OS thread per task
- Nothing; the compiler has async support built in
> The language defines futures; the macro supplies the runtime that drives them.

? Why does CPU-heavy work belong in `spawn_blocking`?
+ It would stall the async worker thread, blocking every task scheduled there
- Futures cannot contain loops otherwise
- `spawn_blocking` makes the code compile faster
> Async workers must stay responsive; blocking work goes to a separate pool.

? What does a `broadcast` receiver get after falling behind the channel capacity?
+ `Err(Lagged(n))` saying how many messages it missed, then the oldest retained message
- The missed messages replay one by one
- The channel is closed
> Broadcast never buffers history for slow receivers; it tells you what you lost.
:::

:::checklist
- I can run async code with `#[tokio::main]` or a hand-built `Runtime` with the right builder options
- I can spawn, await and abort tasks, and move data into them with `move` and `Arc`
- I can offload CPU and blocking work with `spawn_blocking`
- I can compose futures with `join!`, `try_join!`, `select!` and `JoinSet`
- I can build a graceful shutdown with a `watch` channel, `timeout` and Ctrl+C
:::
