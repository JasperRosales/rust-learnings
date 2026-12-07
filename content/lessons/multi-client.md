---
title: Serving many clients
summary: A server that handles one client at a time is useless. Thread per connection, sharing state with Arc and Mutex, a bounded thread pool, broadcasting between clients, and shutting down cleanly.
nodes: TCP sockets | Concurrency | Thread pool
---

The echo server from the TCP lesson has a fatal flaw: while it is busy with one client, `accept` is not running, so everyone else waits. This lesson walks through the classic fixes, using the threading tools from the Concurrency section.

## The problem, demonstrated

Each client below takes 100 ms to be served. With a sequential server, three clients take about 300 ms in total because they queue:

```rust
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;
use std::time::{Duration, Instant};

fn serve(mut conn: TcpStream) {
    let mut buf = [0u8; 32];
    let n = conn.read(&mut buf).unwrap();
    thread::sleep(Duration::from_millis(100)); // pretend to do slow work
    conn.write_all(&buf[..n]).unwrap();
}

fn run_clients(addr: std::net::SocketAddr) -> Duration {
    let start = Instant::now();
    let clients: Vec<_> = (0..3)
        .map(|i| {
            thread::spawn(move || {
                let mut s = TcpStream::connect(addr).unwrap();
                s.write_all(format!("client {i}").as_bytes()).unwrap();
                let mut reply = String::new();
                s.read_to_string(&mut reply).unwrap();
            })
        })
        .collect();
    for c in clients {
        c.join().unwrap();
    }
    start.elapsed()
}

fn main() {
    // Sequential: one connection at a time
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    thread::spawn(move || {
        for conn in listener.incoming().take(3) {
            serve(conn.unwrap());
        }
    });
    println!("sequential server:   {:?}", run_clients(addr));

    // Thread per connection
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    thread::spawn(move || {
        for conn in listener.incoming().take(3) {
            let conn = conn.unwrap();
            thread::spawn(move || serve(conn)); // each client gets its own thread
        }
    });
    println!("thread per client:   {:?}", run_clients(addr));
}
```

## Thread per connection

Spawning a thread per connection is the simplest concurrent server, and with Rust's ownership it is also safe: the `TcpStream` **moves** into the thread, so no other code can touch it. Each handler is ordinary blocking code.

It scales to hundreds or a few thousand clients. Past that, each thread's stack (2 MiB reserved by default on Linux) and the scheduler's work add up, and an attacker can open connections until you run out of threads. That is why the next sections add limits, and why the Tokio lessons exist.

## Shared state with Arc and Mutex

Clients usually need shared data: a key-value store, a list of users, counters. Wrap it in `Arc<Mutex<T>>` (or `RwLock` when reads dominate) and give each handler a clone of the `Arc`:

```rust
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread;

type Store = Arc<Mutex<HashMap<String, String>>>;

fn handle(stream: TcpStream, store: Store) -> std::io::Result<()> {
    let peer = stream.peer_addr()?;
    let mut out = stream.try_clone()?;
    for line in BufReader::new(stream).lines() {
        let line = line?;
        let reply = match line.split_once(' ') {
            Some(("SET", kv)) => match kv.split_once(' ') {
                Some((k, v)) => {
                    store.lock().unwrap().insert(k.into(), v.into()); // lock held only for this line
                    "OK".to_string()
                }
                None => "ERR usage: SET key value".into(),
            },
            Some(("GET", k)) => store.lock().unwrap().get(k).cloned().unwrap_or_else(|| "NOT_FOUND".into()),
            _ => "ERR unknown command".into(),
        };
        writeln!(out, "{reply}")?;
    }
    println!("server: {peer} left");
    Ok(())
}

fn client(addr: std::net::SocketAddr, name: &str, cmds: &[&str]) -> std::io::Result<Vec<String>> {
    let stream = TcpStream::connect(addr)?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut writer = stream;
    let mut replies = vec![];
    for cmd in cmds {
        writeln!(writer, "{cmd}")?;
        let mut line = String::new();
        reader.read_line(&mut line)?;
        replies.push(format!("{name}: {cmd} -> {}", line.trim_end()));
    }
    Ok(replies)
}

fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;
    let store: Store = Arc::new(Mutex::new(HashMap::new()));

    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let store = Arc::clone(&store);
            thread::spawn(move || {
                if let Err(e) = handle(stream, store) {
                    eprintln!("connection error: {e}");
                }
            });
        }
    });

    // Alice writes, then Bob (a separate connection) reads what she wrote.
    for line in client(addr, "alice", &["SET color orange", "SET lang rust"])? {
        println!("{line}");
    }
    for line in client(addr, "bob", &["GET color", "GET lang", "GET nope"])? {
        println!("{line}");
    }
    thread::sleep(std::time::Duration::from_millis(50)); // let the server log the disconnects
    Ok(())
}
```

:::warning
Never hold a `Mutex` guard while doing network I/O (`writeln!` to a socket, `read_line`). A slow client would block every other client waiting for the lock. Copy what you need out of the guard, drop it, then write.
:::

## A bounded thread pool

To cap resource use, start a fixed number of worker threads and feed them connections through a channel. When all workers are busy, new connections wait in the channel (and, beyond that, in the kernel's listen backlog) instead of creating unbounded threads.

```rust
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;

struct ThreadPool {
    workers: Vec<thread::JoinHandle<()>>,
    sender: Option<mpsc::SyncSender<TcpStream>>,
}

impl ThreadPool {
    fn new(size: usize, handler: fn(usize, TcpStream)) -> Self {
        let (sender, receiver) = mpsc::sync_channel::<TcpStream>(16); // bounded queue
        let receiver = Arc::new(Mutex::new(receiver));
        let workers = (0..size)
            .map(|id| {
                let rx = Arc::clone(&receiver);
                thread::spawn(move || loop {
                    let next = rx.lock().unwrap().recv(); // lock released at end of statement
                    match next {
                        Ok(stream) => handler(id, stream),
                        Err(_) => break, // sender dropped: shut down
                    }
                })
            })
            .collect();
        ThreadPool { workers, sender: Some(sender) }
    }

    fn execute(&self, stream: TcpStream) {
        self.sender.as_ref().unwrap().send(stream).unwrap();
    }
}

impl Drop for ThreadPool {
    fn drop(&mut self) {
        drop(self.sender.take()); // close the queue
        for w in self.workers.drain(..) {
            w.join().unwrap(); // wait for in-flight connections to finish
        }
        println!("pool: all workers stopped");
    }
}

fn echo(worker: usize, stream: TcpStream) {
    let mut out = stream.try_clone().unwrap();
    for line in BufReader::new(stream).lines().map_while(Result::ok) {
        writeln!(out, "worker {worker} echoes {line}").unwrap();
    }
}

fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;

    let server = thread::spawn(move || {
        let pool = ThreadPool::new(2, echo);
        for stream in listener.incoming().take(4).flatten() {
            pool.execute(stream);
        }
        // pool dropped here: graceful shutdown
    });

    for i in 0..4 {
        let s = TcpStream::connect(addr)?;
        let mut reader = BufReader::new(s.try_clone()?);
        writeln!(&s, "hello #{i}")?;
        let mut line = String::new();
        reader.read_line(&mut line)?;
        print!("{line}");
    } // each client disconnects at the end of its iteration
    server.join().unwrap();
    Ok(())
}
```

This is essentially the server from the final chapter of *The Rust Programming Language*, with a bounded queue added.

## Broadcasting between clients

A chat server must send one client's message to everyone else. Each connection gets a reader thread; the server keeps a list of writer handles. A dedicated **broadcaster** thread owns that list and receives messages through a channel, so no lock is held while writing to sockets.

```rust
use std::io::{BufRead, BufReader, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

enum Event {
    Join(SocketAddr, TcpStream),
    Leave(SocketAddr),
    Message(SocketAddr, String),
}

fn broadcaster(events: mpsc::Receiver<Event>) {
    let mut clients: Vec<(SocketAddr, TcpStream)> = Vec::new();
    for event in events {
        match event {
            Event::Join(addr, stream) => clients.push((addr, stream)),
            Event::Leave(addr) => clients.retain(|(a, _)| *a != addr),
            Event::Message(from, text) => {
                // Drop clients whose socket fails instead of crashing the server.
                clients.retain_mut(|(addr, stream)| *addr == from || writeln!(stream, "[{}] {text}", from.port()).is_ok());
            }
        }
    }
}

fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || broadcaster(rx));

    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let tx = tx.clone();
            let peer = stream.peer_addr().unwrap();
            tx.send(Event::Join(peer, stream.try_clone().unwrap())).unwrap();
            thread::spawn(move || {
                for line in BufReader::new(stream).lines().map_while(Result::ok) {
                    tx.send(Event::Message(peer, line)).unwrap();
                }
                tx.send(Event::Leave(peer)).unwrap();
            });
        }
    });

    // Three clients; each prints what it receives.
    let mut readers = vec![];
    let mut writers = vec![];
    for name in ["ada", "bob", "cy"] {
        let s = TcpStream::connect(addr)?;
        s.set_read_timeout(Some(Duration::from_millis(300)))?;
        let r = BufReader::new(s.try_clone()?);
        readers.push(thread::spawn(move || {
            for line in r.lines().map_while(Result::ok) {
                println!("  {name} sees {line}");
            }
        }));
        writers.push(s);
    }
    thread::sleep(Duration::from_millis(50)); // let all joins register
    writeln!(writers[0], "hi everyone")?;
    thread::sleep(Duration::from_millis(30));
    writeln!(writers[2], "hello ada")?;
    for r in readers {
        r.join().unwrap(); // each reader stops after its read timeout
    }
    Ok(())
}
```

The capstone lesson rebuilds this with Tokio, rooms and nicknames.

## Graceful shutdown

`listener.incoming()` blocks forever, so how does a server stop? Common approaches:

- **A shutdown flag plus a wake-up connection.** Set an `AtomicBool`, then connect to yourself so `accept` returns; the loop checks the flag and exits.
- **A non-blocking listener** polled in a loop with a short sleep (next lesson).
- **Async**: `tokio::select!` on `accept()` and a shutdown signal (Tokio lessons).

```rust
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;

fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;
    let stop = Arc::new(AtomicBool::new(false));

    let flag = Arc::clone(&stop);
    let server = thread::spawn(move || {
        let mut served = 0;
        for conn in listener.incoming() {
            if flag.load(Ordering::SeqCst) {
                break; // woken up to notice the flag
            }
            if let Ok(mut c) = conn {
                served += 1;
                let _ = c.write_all(b"hi");
            }
        }
        served
    });

    for _ in 0..3 {
        let mut reply = String::new();
        TcpStream::connect(addr)?.read_to_string(&mut reply)?; // served before we go on
    }
    stop.store(true, Ordering::SeqCst);
    TcpStream::connect(addr)?; // wake the blocked accept()
    println!("server stopped after serving {} clients", server.join().unwrap());
    Ok(())
}
```

:::exercise Connection limit
Modify a thread-per-connection server so that at most 2 clients are served at the same time. A third concurrent client should immediately receive `BUSY\n` and be disconnected. Use an `Arc<AtomicUsize>` counter, and decrement it when a handler ends (a small guard type with `Drop` makes that reliable).

```rust exercise
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;
use std::time::Duration;

fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;

    // Thread per connection, no limit yet: every client gets WELCOME.
    thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            thread::spawn(move || {
                let _ = stream.write_all(b"WELCOME\n");
                thread::sleep(Duration::from_millis(200)); // a long session
            });
        }
    });

    // three clients connect at nearly the same time and each prints its first line
    let clients: Vec<_> = (0..3)
        .map(|i| {
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(20 * i));
                let s = TcpStream::connect(addr).unwrap();
                let mut line = String::new();
                BufReader::new(s).read_line(&mut line).unwrap();
                println!("client {i}: {}", line.trim_end());
            })
        })
        .collect();
    for c in clients {
        c.join().unwrap();
    }
    Ok(())
}
```

```rust solution
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

const LIMIT: usize = 2;

struct Slot(Arc<AtomicUsize>);
impl Drop for Slot {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst); // runs even if the handler panics
    }
}

fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;
    let active = Arc::new(AtomicUsize::new(0));

    thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            if active.fetch_add(1, Ordering::SeqCst) >= LIMIT {
                active.fetch_sub(1, Ordering::SeqCst);
                let _ = stream.write_all(b"BUSY\n");
                continue; // stream dropped: disconnected
            }
            let slot = Slot(Arc::clone(&active));
            thread::spawn(move || {
                let _slot = slot;
                let _ = stream.write_all(b"WELCOME\n");
                thread::sleep(Duration::from_millis(200)); // a long session
            });
        }
    });

    let clients: Vec<_> = (0..3)
        .map(|i| {
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(20 * i));
                let s = TcpStream::connect(addr).unwrap();
                let mut line = String::new();
                BufReader::new(s).read_line(&mut line).unwrap();
                println!("client {i}: {}", line.trim_end());
            })
        })
        .collect();
    for c in clients {
        c.join().unwrap();
    }
    Ok(())
}
```
:::

:::quiz
? Why does a sequential server make clients wait?
+ While it handles one connection, nothing calls `accept()` for the others
- TCP allows only one connection per port
- The kernel refuses extra connections
> The kernel queues them in the backlog until `accept()` runs again.

? What limits thread-per-connection servers?
+ Memory and scheduling cost per thread, and unbounded thread creation under load
- Threads cannot own `TcpStream`s
- Rust forbids more than 100 threads
> Pools bound the threads; async removes the one-thread-per-client model.

? Why should you not write to a socket while holding a shared `Mutex` guard?
- `Mutex` guards cannot be used with I/O
+ A slow client would block every thread waiting for that lock
- It causes a compile error
> Copy the data out, drop the guard, then do I/O.
:::

:::checklist
- I can explain why sequential servers do not scale and measure the difference
- I can write a thread-per-connection server that moves each `TcpStream` into its thread
- I can share state between connections with `Arc<Mutex<T>>` without holding locks during I/O
- I can build a bounded thread pool fed by a channel, with graceful shutdown on `Drop`
- I can broadcast messages between clients through a dedicated thread
:::
