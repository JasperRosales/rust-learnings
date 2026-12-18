---
title: Channels
summary: Do not communicate by sharing memory; share memory by communicating. mpsc channels move values between threads, sync channels add backpressure, and closing is automatic when senders drop.
nodes: Channels
---

A **channel** is a queue with a sending end and a receiving end. One thread sends values, another receives them, and ownership of each value moves through the channel. No locks in your code, no shared state to get wrong.

The standard library's `std::sync::mpsc` stands for **multiple producer, single consumer**: you can clone the `Sender` as often as you like, but there is one `Receiver`.

## Your first channel

```rust
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

fn main() {
    let (tx, rx) = mpsc::channel();

    thread::spawn(move || {
        for word in ["socket", "bind", "listen", "accept"] {
            tx.send(word.to_string()).unwrap(); // the String moves into the channel
            thread::sleep(Duration::from_millis(50));
        }
    }); // tx dropped here: the channel closes

    for msg in rx {
        // iterating blocks for each message and ends when every Sender is gone
        println!("got {msg}");
    }
    println!("channel closed");
}
```

Play with the channel below: send from both producers, receive, and drop the senders. Notice when `recv` blocks and when it returns an error.

::viz[channels]

## Several producers

Clone the sender for each producer. The receiver sees messages interleaved in arrival order.

```rust
use std::sync::mpsc;
use std::thread;

fn main() {
    let (tx, rx) = mpsc::channel::<(usize, u64)>();

    for worker in 0..3 {
        let tx = tx.clone();
        thread::spawn(move || {
            let sum: u64 = (worker as u64 * 1000..(worker as u64 + 1) * 1000).sum();
            tx.send((worker, sum)).unwrap();
        });
    }
    drop(tx); // drop the original, or the loop below would wait forever

    let mut results: Vec<_> = rx.iter().collect();
    results.sort();
    for (w, s) in &results {
        println!("worker {w}: {s}");
    }
    println!("grand total: {}", results.iter().map(|r| r.1).sum::<u64>());
}
```

:::warning
The most common channel bug: keeping an unused `Sender` alive (often the original `tx` in `main`). The receiver then never sees the channel close and `for msg in rx` hangs.
:::

## Bounded channels and backpressure

`mpsc::channel()` is unbounded: a fast producer can fill memory if the consumer is slow. `mpsc::sync_channel(n)` holds at most `n` messages; `send` blocks when it is full. That **backpressure** naturally slows the producer to the consumer's pace. With `sync_channel(0)`, every send waits for a matching receive (a rendezvous).

```rust
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

fn main() {
    let (tx, rx) = mpsc::sync_channel::<u32>(2);
    let start = Instant::now();

    let producer = thread::spawn(move || {
        for i in 1..=5 {
            tx.send(i).unwrap(); // blocks while 2 items are waiting
            println!("{:>4} ms  sent {i}", start.elapsed().as_millis());
        }
    });

    for v in rx {
        thread::sleep(Duration::from_millis(100)); // slow consumer
        println!("{:>4} ms  handled {v}", start.elapsed().as_millis());
    }
    producer.join().unwrap();
}
```

## recv, try_recv and recv_timeout

| Method | Behaviour |
|---|---|
| `recv()` | Block until a message arrives; `Err` once all senders are dropped |
| `try_recv()` | Never block; `Err(Empty)` or `Err(Disconnected)` |
| `recv_timeout(d)` | Block up to `d`; `Err(Timeout)` or `Err(Disconnected)` |
| `iter()` / `for x in rx` | Loop until disconnected |
| `try_iter()` | Drain what is there now, without blocking |

```rust
use std::sync::mpsc::{self, RecvTimeoutError};
use std::thread;
use std::time::Duration;

fn main() {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(150));
        tx.send("late reply").unwrap();
    });

    loop {
        match rx.recv_timeout(Duration::from_millis(50)) {
            Ok(msg) => println!("received: {msg}"),
            Err(RecvTimeoutError::Timeout) => println!("still waiting..."),
            Err(RecvTimeoutError::Disconnected) => {
                println!("sender gone");
                break;
            }
        }
    }
}
```

## Request and response

To get an answer back, send a reply channel along with the request. This is the shape of many actor-style systems and of the chat server in the networking track.

```rust
use std::sync::mpsc::{self, Sender};
use std::thread;

enum Command {
    Get { key: String, reply: Sender<Option<u32>> },
    Set { key: String, value: u32 },
}

fn main() {
    let (tx, rx) = mpsc::channel::<Command>();

    // One thread owns the data; everyone else talks to it.
    let store = thread::spawn(move || {
        let mut data = std::collections::HashMap::new();
        for cmd in rx {
            match cmd {
                Command::Set { key, value } => {
                    data.insert(key, value);
                }
                Command::Get { key, reply } => {
                    let _ = reply.send(data.get(&key).copied());
                }
            }
        }
    });

    tx.send(Command::Set { key: "port".into(), value: 7878 }).unwrap();
    let (reply_tx, reply_rx) = mpsc::channel();
    tx.send(Command::Get { key: "port".into(), reply: reply_tx }).unwrap();
    println!("port = {:?}", reply_rx.recv().unwrap());

    drop(tx);
    store.join().unwrap();
}
```

:::note
For heavier use, the `crossbeam-channel` crate adds multi-consumer channels and `select!` over several channels, and `tokio::sync::mpsc`, `broadcast` and `oneshot` are the async equivalents you will use in the networking track.
:::

:::exercise Pipeline
Build a two-stage pipeline: stage 1 sends the numbers 1 to 10, stage 2 receives them, squares the odd ones and sends them on, and `main` sums what arrives. Each stage runs in its own thread.

```rust exercise
use std::sync::mpsc;
use std::thread;

fn main() {
    let (tx1, rx1) = mpsc::channel::<u64>();
    let (tx2, rx2) = mpsc::channel::<u64>();
    // stage 1 and stage 2 threads here
    let total: u64 = 0;
    println!("sum of odd squares: {total}");
}
```

```rust solution
use std::sync::mpsc;
use std::thread;

fn main() {
    let (tx1, rx1) = mpsc::channel::<u64>();
    let (tx2, rx2) = mpsc::channel::<u64>();

    thread::spawn(move || {
        for n in 1..=10 {
            tx1.send(n).unwrap();
        }
    });
    thread::spawn(move || {
        for n in rx1 {
            if n % 2 == 1 {
                tx2.send(n * n).unwrap();
            }
        }
    });

    let total: u64 = rx2.iter().sum();
    println!("sum of odd squares: {total}"); // 1 + 9 + 25 + 49 + 81 = 165
}
```
:::

:::quiz
? What does mpsc stand for?
+ Multiple producer, single consumer
- Message passing synchronous channel
- Mutex-protected shared cell
> Clone the `Sender` for many producers; there is one `Receiver`.

? A `for msg in rx` loop never ends. What is the likely cause?
- The channel is full
+ Some `Sender` (often the original `tx`) is still alive
- `recv` is non-blocking
> The iterator ends only when every Sender has been dropped.

? What does `sync_channel(2)` change?
- Messages are sent twice
+ `send` blocks when two messages are already waiting, giving backpressure
- Only two senders are allowed
> Bounded channels stop a fast producer from outrunning a slow consumer.
:::

:::checklist
- I can create a channel, send from one thread and receive in another
- I can use several producers by cloning the `Sender`
- I know a channel closes when all senders drop, and why a stray `tx` causes hangs
- I can use `sync_channel` for backpressure and `recv_timeout` / `try_recv`
- I can build request/response with a reply channel
:::
