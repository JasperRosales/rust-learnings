---
title: Futures and async/await
summary: Async lets one thread juggle thousands of waiting tasks. Learn what a Future is, what .await really does, why futures are lazy, how an executor polls and wakes tasks, and how to run them with Tokio.
nodes: Futures and Async/Await Paradigm
---

A thread per task is simple, but threads are expensive: each has its own stack (megabytes reserved) and the OS has to schedule them. A server with 10 000 open connections spends most of its time **waiting** for the network. Async lets a few threads interleave thousands of such tasks, switching whenever one would otherwise block.

## async fn returns a Future

An `async fn` does not run when you call it. It returns a **future**: a value describing work that can make progress when polled. `.await` inside another async function says "run this future to completion, letting other tasks run while it is waiting".

```rust
use std::time::Duration;
use tokio::time::sleep;

async fn fetch(name: &str, ms: u64) -> String {
    sleep(Duration::from_millis(ms)).await; // stands in for a network call
    format!("{name} done after {ms} ms")
}

#[tokio::main]
async fn main() {
    let start = std::time::Instant::now();

    // Sequential: one after the other, ~300 ms
    let a = fetch("A", 200).await;
    let b = fetch("B", 100).await;
    println!("{a}, {b} (sequential: {} ms)", start.elapsed().as_millis());

    // Concurrent: both wait at the same time, ~200 ms
    let start = std::time::Instant::now();
    let (a, b) = tokio::join!(fetch("A", 200), fetch("B", 100));
    println!("{a}, {b} (concurrent: {} ms)", start.elapsed().as_millis());
}
```

:::warning
Futures are **lazy**. Calling `fetch("A", 200)` without `.await` (or spawning it) does nothing at all, and the compiler warns that the future is unused.
:::

## What is a Future, really?

```rust nocheck
pub trait Future {
    type Output;
    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output>;
}

pub enum Poll<T> {
    Ready(T),
    Pending,
}
```

An executor calls `poll`. The future either finishes (`Ready(value)`) or says `Pending`, after arranging for the **waker** in `cx` to be called when it can make progress (a socket became readable, a timer expired). The compiler turns every `async fn` into a state machine that implements this trait, with one state per `.await` point.

Step through what the runtime does with two spawned tasks on a single thread:

::viz[async-executor]

## A future by hand

Writing one `Future` manually shows there is no magic. This countdown is `Pending` twice before it is `Ready`, and it wakes itself so the executor polls it again.

```rust
use std::future::Future;
use std::pin::Pin;
use std::task::{Context, Poll};

struct Countdown(u32);

impl Future for Countdown {
    type Output = &'static str;
    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        if self.0 == 0 {
            Poll::Ready("liftoff")
        } else {
            println!("poll: {} left, returning Pending", self.0);
            self.0 -= 1;
            cx.waker().wake_by_ref(); // ask to be polled again
            Poll::Pending
        }
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let msg = Countdown(2).await;
    println!("{msg}");
}
```

## Tasks: spawn and join

`tokio::spawn` hands a future to the runtime as an independent **task**, like a lightweight thread. It returns a `JoinHandle` you can `.await` for the result.

```rust
use std::time::Duration;

#[tokio::main]
async fn main() {
    let mut handles = Vec::new();
    for id in 0..5u64 {
        handles.push(tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(50 * (5 - id))).await;
            id * id
        }));
    }
    let mut results = Vec::new();
    for h in handles {
        results.push(h.await.unwrap()); // JoinError if the task panicked
    }
    println!("{results:?}");
}
```

Spawned futures must be `Send + 'static` (the runtime may move them between worker threads), which is why `async move` is common.

## Racing, timeouts and cancellation

`tokio::select!` waits on several futures and runs the branch of whichever finishes first. The others are **dropped**, which cancels them. `tokio::time::timeout` is built the same way.

```rust
use std::time::Duration;
use tokio::time::{sleep, timeout};

async fn slow_lookup() -> &'static str {
    sleep(Duration::from_millis(500)).await;
    "found it"
}

#[tokio::main]
async fn main() {
    tokio::select! {
        r = slow_lookup() => println!("lookup: {r}"),
        _ = sleep(Duration::from_millis(100)) => println!("gave up waiting after 100 ms"),
    }

    match timeout(Duration::from_millis(600), slow_lookup()).await {
        Ok(v) => println!("within the deadline: {v}"),
        Err(_) => println!("timed out"),
    }
}
```

## Do not block the executor

An async task must not call blocking functions (`std::thread::sleep`, a heavy CPU loop, blocking file or socket I/O). While it blocks, every other task on that worker thread is stuck too. Use the async versions (`tokio::time::sleep`, `tokio::net`, `tokio::fs`), and push unavoidable blocking or CPU-heavy work to `tokio::task::spawn_blocking`.

```rust
#[tokio::main]
async fn main() {
    let hash = tokio::task::spawn_blocking(|| {
        // CPU-heavy work runs on a separate thread pool
        (0..5_000_000u64).fold(0u64, |h, x| h.wrapping_mul(31).wrapping_add(x))
    })
    .await
    .unwrap();
    println!("hash {hash:x}");
}
```

## Threads or async?

| Prefer threads when | Prefer async when |
|---|---|
| Work is CPU-bound | Work is I/O-bound: sockets, HTTP, databases |
| You have a handful of concurrent jobs | You have thousands of mostly idle connections |
| You want the simplest code and debugging | You need timeouts, cancellation and select over many sources |

Async Rust needs a **runtime**; the language only defines futures. Tokio is the most widely used; the Ecosystem section compares it with async-std and smol, and the networking track builds a full Tokio server.

:::exercise Fastest mirror
Three "mirrors" answer after different delays. Use `tokio::select!` to print whichever responds first, and `tokio::join!` to print all three in order. Delays: eu 120 ms, us 80 ms, asia 150 ms.

```rust exercise
use std::time::Duration;
use tokio::time::sleep;

async fn mirror(name: &'static str, ms: u64) -> &'static str {
    sleep(Duration::from_millis(ms)).await;
    name
}

#[tokio::main]
async fn main() {
    // first to respond with select!
    // all three with join!
}
```

```rust solution
use std::time::Duration;
use tokio::time::sleep;

async fn mirror(name: &'static str, ms: u64) -> &'static str {
    sleep(Duration::from_millis(ms)).await;
    name
}

#[tokio::main]
async fn main() {
    let first = tokio::select! {
        n = mirror("eu", 120) => n,
        n = mirror("us", 80) => n,
        n = mirror("asia", 150) => n,
    };
    println!("fastest: {first}");

    let (eu, us, asia) = tokio::join!(mirror("eu", 120), mirror("us", 80), mirror("asia", 150));
    println!("all: {eu} {us} {asia}");
}
```
:::

:::quiz
? What happens when you call an `async fn` without `.await`ing or spawning the result?
- It runs in the background
+ Nothing: you get a future that never runs
- It blocks until complete
> Futures are lazy. Something has to poll them.

? What does a future return from `poll` when it cannot make progress yet?
+ `Poll::Pending`, after registering a waker
- `None`
- It blocks the thread until ready
> The waker tells the executor when to poll again.

? Why is `std::thread::sleep` inside an async task a problem?
- It does not compile
+ It blocks the worker thread, stalling every other task on it
- It sleeps for the wrong duration
> Use `tokio::time::sleep(...).await`, which yields to other tasks.

? What does `tokio::select!` do to the branches that lose?
- Lets them keep running
+ Drops them, which cancels them
- Awaits them afterwards
> Dropping a future cancels it at its current `.await` point.
:::

:::checklist
- I can explain why async helps with many I/O-bound tasks
- I know futures are lazy and that `.await` yields while waiting
- I can describe `poll`, `Poll::Pending`, wakers and the executor loop
- I can use `tokio::spawn`, `join!`, `select!` and `timeout`
- I know not to block inside async code and how `spawn_blocking` helps
:::
