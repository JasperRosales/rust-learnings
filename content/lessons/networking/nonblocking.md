---
title: Non-blocking I/O and event loops
summary: Serve many connections from one thread. Non-blocking sockets and WouldBlock, why busy-polling wastes CPU, how epoll and kqueue solve it, and a real event loop with mio, the foundation Tokio is built on.
nodes: Non-blocking I/O | Event loops | mio
---

Threads let a server wait on many sockets at once by giving each socket its own thread to block in. The alternative is to have **one** thread that never blocks: it asks the OS which sockets are ready and only touches those. This is how nginx, Redis, Node.js and Tokio handle tens of thousands of connections.

## Non-blocking sockets

`set_nonblocking(true)` changes what happens when an operation cannot complete immediately. Instead of waiting, it returns `Err` with `ErrorKind::WouldBlock` ("nothing to do right now, try later").

```rust
use std::io::{ErrorKind, Read, Write};
use std::net::{TcpListener, TcpStream};

fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    listener.set_nonblocking(true)?;

    // No client yet: accept returns immediately instead of blocking.
    match listener.accept() {
        Err(e) if e.kind() == ErrorKind::WouldBlock => println!("accept: WouldBlock (no one waiting)"),
        other => println!("accept: {other:?}"),
    }

    let mut client = TcpStream::connect(listener.local_addr()?)?;
    let (mut conn, _) = loop {
        match listener.accept() {
            Ok(pair) => break pair,
            Err(e) if e.kind() == ErrorKind::WouldBlock => std::thread::yield_now(),
            Err(e) => return Err(e),
        }
    };
    conn.set_nonblocking(true)?;

    let mut buf = [0u8; 16];
    match conn.read(&mut buf) {
        Err(e) if e.kind() == ErrorKind::WouldBlock => println!("read: WouldBlock (no data yet)"),
        other => println!("read: {other:?}"),
    }

    client.write_all(b"hi")?;
    loop {
        match conn.read(&mut buf) {
            Ok(n) => {
                println!("read: {n} bytes {:?}", String::from_utf8_lossy(&buf[..n]));
                break;
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => std::thread::yield_now(),
            Err(e) => return Err(e),
        }
    }
    Ok(())
}
```

:::note
Non-blocking writes can also succeed **partially** or return `WouldBlock` when the kernel's send buffer is full. A non-blocking server must keep unsent bytes in a per-connection buffer and retry when the socket becomes writable.
:::

## The naive event loop: polling everything

With non-blocking sockets, one thread can serve many clients by looping over all of them. This works, but notice the problem:

```rust
use std::io::{ErrorKind, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;
use std::time::{Duration, Instant};

fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    listener.set_nonblocking(true)?;
    let addr = listener.local_addr()?;

    // Three clients, each sends two messages over time, then closes.
    let clients: Vec<_> = (0..3)
        .map(|i| {
            thread::spawn(move || {
                let mut s = TcpStream::connect(addr).unwrap();
                for j in 0..2 {
                    thread::sleep(Duration::from_millis(30 + 10 * i));
                    s.write_all(format!("c{i}m{j}").as_bytes()).unwrap();
                }
            })
        })
        .collect();

    let mut conns: Vec<TcpStream> = Vec::new();
    let mut closed = 0;
    let mut spins: u64 = 0;
    let start = Instant::now();
    while closed < 3 && start.elapsed() < Duration::from_secs(2) {
        spins += 1;
        if let Ok((c, _)) = listener.accept() {
            c.set_nonblocking(true)?;
            conns.push(c);
        }
        let mut buf = [0u8; 64];
        conns.retain_mut(|c| match c.read(&mut buf) {
            Ok(0) => {
                closed += 1;
                false // peer closed: remove
            }
            Ok(n) => {
                println!("got {:?}", String::from_utf8_lossy(&buf[..n]));
                true
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => true,
            Err(_) => false,
        });
    }
    for c in clients {
        c.join().unwrap();
    }
    println!("served everything on one thread, but spun the loop {spins} times in {:?}", start.elapsed());
    Ok(())
}
```

That spin count is the problem: the loop burns a whole CPU core asking "anything yet?" millions of times. Adding a `sleep` saves CPU but adds latency. We need the OS to tell us **when** something is ready.

## Readiness APIs: epoll, kqueue, IOCP

Every OS offers a system call that blocks until **any** of a set of sockets is ready:

| OS | API | Model |
|---|---|---|
| Linux | `epoll` (and the newer `io_uring`) | Readiness: "socket 7 is readable" |
| macOS, BSD | `kqueue` | Readiness |
| Windows | IOCP | Completion: "your read on socket 7 finished" |

The loop becomes: register sockets once, then repeatedly **wait for events** (sleeping, using no CPU) and handle only the sockets that are ready. One thread, thousands of connections, no wasted spins.

## mio: a portable event loop

**mio** (metal I/O) wraps epoll, kqueue and IOCP behind one small API. It is the layer directly underneath Tokio. Each socket is registered with a `Token` (your ID for it) and the kinds of readiness you care about.

```rust
use mio::net::{TcpListener, TcpStream};
use mio::{Events, Interest, Poll, Token};
use std::collections::HashMap;
use std::io::{ErrorKind, Read, Write};
use std::thread;
use std::time::Duration;

const SERVER: Token = Token(0);

fn main() -> std::io::Result<()> {
    let mut poll = Poll::new()?;
    let mut events = Events::with_capacity(128);

    let mut listener = TcpListener::bind("127.0.0.1:0".parse().unwrap())?;
    let addr = listener.local_addr()?;
    poll.registry().register(&mut listener, SERVER, Interest::READABLE)?;

    // Blocking std clients in other threads, so the example is self-contained.
    let clients: Vec<_> = (0..3)
        .map(|i| {
            thread::spawn(move || {
                let mut s = std::net::TcpStream::connect(addr).unwrap();
                thread::sleep(Duration::from_millis(20 * i));
                s.write_all(format!("hello from client {i}\n").as_bytes()).unwrap();
                let mut reply = String::new();
                s.read_to_string(&mut reply).unwrap();
                print!("client {i} got: {reply}");
            })
        })
        .collect();

    let mut conns: HashMap<Token, TcpStream> = HashMap::new();
    let mut next = 1;
    let mut served = 0;
    let mut wakeups = 0;

    while served < 3 {
        poll.poll(&mut events, Some(Duration::from_secs(2)))?; // sleeps until something is ready
        wakeups += 1;
        for event in events.iter() {
            match event.token() {
                SERVER => loop {
                    // Accept everything that is waiting (edge-triggered: drain until WouldBlock).
                    match listener.accept() {
                        Ok((mut stream, peer)) => {
                            let token = Token(next);
                            next += 1;
                            poll.registry().register(&mut stream, token, Interest::READABLE)?;
                            println!("server: {peer} is {token:?}");
                            conns.insert(token, stream);
                        }
                        Err(e) if e.kind() == ErrorKind::WouldBlock => break,
                        Err(e) => return Err(e),
                    }
                },
                token => {
                    let mut done = false;
                    if let Some(stream) = conns.get_mut(&token) {
                        let mut buf = [0u8; 256];
                        loop {
                            match stream.read(&mut buf) {
                                Ok(0) => {
                                    done = true;
                                    break;
                                }
                                Ok(n) => {
                                    let text = String::from_utf8_lossy(&buf[..n]).to_uppercase();
                                    stream.write_all(text.as_bytes())?; // small reply: fits the send buffer
                                    done = true; // one request per connection in this demo
                                    break;
                                }
                                Err(e) if e.kind() == ErrorKind::WouldBlock => break,
                                Err(e) => return Err(e),
                            }
                        }
                    }
                    if done {
                        if let Some(mut s) = conns.remove(&token) {
                            poll.registry().deregister(&mut s)?;
                            served += 1;
                        } // dropping the stream closes it
                    }
                }
            }
        }
    }
    for c in clients {
        c.join().unwrap();
    }
    println!("served 3 clients on one thread with only {wakeups} wake-ups");
    Ok(())
}
```

Compare the wake-up count with the millions of spins before. The thread slept until the kernel had work for it.

:::warning
mio's events are **edge-triggered**: you are told once when a socket *becomes* ready. Always read (or accept) in a loop until `WouldBlock`, or you may never be told about the remaining data.
:::

## From event loops to async

A real event-loop server needs, per connection, a state machine: "reading the header", "reading the body", "writing the reply, 312 bytes left"... Writing those by hand is laborious and error-prone. That is exactly what `async fn` automates: the compiler turns straight-line code with `.await` points into such a state machine, and Tokio's runtime is a mio event loop that polls those futures when their sockets become ready.

| Layer | You write |
|---|---|
| Blocking + threads | Straight-line code, one thread per connection |
| mio event loop | Explicit state machines and buffers per connection, one thread |
| Tokio (async) | Straight-line code with `.await`, a few threads, thousands of tasks |

The next lesson moves to Tokio.

:::quiz
? What does a non-blocking `read` return when no data is available?
- `Ok(0)`
+ `Err` with `ErrorKind::WouldBlock`
- It blocks anyway
> `Ok(0)` still means end of stream; `WouldBlock` means "try later".

? Why is a loop that polls every non-blocking socket in turn a bad server design?
+ It burns a CPU core spinning when nothing is ready, or adds latency if it sleeps
- Non-blocking sockets cannot be used in loops
- It can only serve one client
> Readiness APIs let the thread sleep until something actually happens.

? What does mio provide?
+ A portable wrapper over epoll, kqueue and IOCP readiness events
- An async runtime with tasks
- An HTTP server
> Tokio builds its reactor on mio.

? With edge-triggered readiness, what must you do when a socket becomes readable?
+ Read in a loop until `WouldBlock`
- Read exactly once
- Re-register the socket every time
> You are only notified on the transition to ready.
:::

:::checklist
- I can put listeners and streams into non-blocking mode and handle `WouldBlock`
- I can explain why busy-polling is wasteful and what epoll, kqueue and IOCP do
- I can write a single-threaded server with mio: register, poll, handle events, deregister
- I understand edge-triggered readiness and partial writes
- I can explain how async/await and Tokio relate to event loops
:::
