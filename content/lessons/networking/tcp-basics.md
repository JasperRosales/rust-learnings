---
title: TCP sockets with std::net
summary: Your first server and client. Bind a TcpListener, accept connections, connect with TcpStream, read and write bytes, recognise end-of-stream, and follow the TCP handshake and teardown step by step.
nodes: TCP sockets | TcpListener | TcpStream
---

TCP gives you a **reliable, ordered, two-way byte stream** between two programs. In Rust, a server uses `TcpListener` and gets one `TcpStream` per client; a client creates a `TcpStream` with `connect`. Both sides then use the ordinary `Read` and `Write` traits, the same ones used for files.

## The smallest client and server

The server binds a listener, accepts one connection, reads a message and replies. The client connects, sends `ping` and prints the answer. To keep everything in one runnable program, the server runs in a thread.

```rust
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;

fn main() -> std::io::Result<()> {
    // Port 0: let the OS choose a free port, then ask which one it picked.
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;
    println!("server listening on {addr}");

    let server = thread::spawn(move || -> std::io::Result<()> {
        let (mut conn, peer) = listener.accept()?; // blocks until a client connects
        println!("server: accepted {peer}");
        let mut buf = [0u8; 64];
        let n = conn.read(&mut buf)?; // blocks until bytes arrive
        println!("server: got {:?}", String::from_utf8_lossy(&buf[..n]));
        conn.write_all(b"pong")?;
        Ok(()) // conn dropped: connection closed
    });

    let mut stream = TcpStream::connect(addr)?;
    println!("client: connected from {}", stream.local_addr()?);
    stream.write_all(b"ping")?;

    let mut reply = String::new();
    stream.read_to_string(&mut reply)?; // reads until the server closes
    println!("client: got {reply:?}");

    server.join().unwrap()?;
    Ok(())
}
```

Notice the client's local port: an ephemeral port chosen by the OS. And there is no `close()` anywhere. Dropping a `TcpStream` closes the connection.

## What happens on the wire

Each call above triggers TCP packets between the two kernels. Step through the whole life of a connection, from `bind` to the last `ACK`:

::viz[tcp-handshake]

Three things from that walkthrough matter in everyday code:

1. **`connect` completes the handshake** before returning. `accept` merely picks up a connection the kernel already established.
2. **`read` returning `Ok(0)` means the peer closed** its side. It is not an error and not "no data yet": it is end of stream, and a loop that ignores it spins forever.
3. **Closing is per direction.** `shutdown(Shutdown::Write)` sends FIN ("I'm done sending") but keeps reading. That is how a client says "that was my whole request" and still gets the reply.

## The server side, call by call

| Call | What it does | Can fail with |
|---|---|---|
| `TcpListener::bind(addr)` | Create a socket, bind it to the address, start listening | `AddrInUse`, `PermissionDenied` (ports below 1024) |
| `listener.accept()` | Wait for the next established connection; returns `(TcpStream, SocketAddr)` | Rarely: resource limits like too many open files |
| `listener.incoming()` | An endless iterator of `accept()` results | Same |
| `listener.local_addr()` | The actual bound address (essential after binding port 0) | |

## The client side

| Call | What it does | Can fail with |
|---|---|---|
| `TcpStream::connect(addr)` | Resolve, then handshake with each address until one works | `ConnectionRefused` (nothing listening), `TimedOut`, DNS errors |
| `TcpStream::connect_timeout(&addr, dur)` | Same, with a deadline (takes one `SocketAddr`) | `TimedOut` |
| `stream.peer_addr()` / `local_addr()` | The two ends of the connection | |

## Reading and writing

`TcpStream` implements `Read` and `Write`. The rules are the same as for files, with one twist: a network read returns **whatever has arrived so far**.

| Method | Behaviour |
|---|---|
| `read(&mut buf)` | Waits for at least 1 byte, returns how many it got (1 to `buf.len()`), or `Ok(0)` at end of stream |
| `read_exact(&mut buf)` | Keeps reading until `buf` is full; `UnexpectedEof` if the stream ends first |
| `read_to_end` / `read_to_string` | Reads until the peer closes |
| `write(&buf)` | Writes **some** of the buffer, returns how many bytes |
| `write_all(&buf)` | Keeps writing until everything is sent; use this |
| `flush()` | No-op for a raw `TcpStream` (no user-space buffer), important for `BufWriter` |

:::warning
`write` may accept only part of your buffer, and `read` may return only part of a message. Use `write_all`, and never assume one `read` equals one message. The next lesson is about exactly this.
:::

## A conversation: shutdown and end of stream

Here the client sends several lines, then calls `shutdown(Write)` so the server's read loop sees `Ok(0)` and knows the request is complete. The server replies with a summary and closes.

```rust
use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::thread;

fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;

    let server = thread::spawn(move || -> std::io::Result<()> {
        let (mut conn, _) = listener.accept()?;
        let mut total = 0;
        let mut buf = [0u8; 8]; // deliberately tiny, to show many partial reads
        loop {
            let n = conn.read(&mut buf)?;
            if n == 0 {
                println!("server: end of stream after {total} bytes");
                break;
            }
            println!("server: read {n} bytes: {:?}", String::from_utf8_lossy(&buf[..n]));
            total += n;
        }
        conn.write_all(format!("you sent {total} bytes\n").as_bytes())?;
        Ok(())
    });

    let mut client = TcpStream::connect(addr)?;
    client.write_all(b"hello\nsocket\nworld\n")?;
    client.shutdown(Shutdown::Write)?; // FIN: no more data from us, but we can still read

    let mut reply = String::new();
    client.read_to_string(&mut reply)?;
    print!("client: {reply}");
    server.join().unwrap()
}
```

## Errors you will meet

Every socket operation returns `io::Result`. Match on `e.kind()` to react to specific failures:

```rust
use std::io::ErrorKind;
use std::net::{TcpListener, TcpStream};
use std::time::Duration;

fn main() {
    // 1. Nothing is listening on this port: refused immediately
    let free_port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap(); // bound, then dropped
    match TcpStream::connect(free_port) {
        Err(e) if e.kind() == ErrorKind::ConnectionRefused => println!("refused: {e}"),
        other => println!("unexpected: {other:?}"),
    }

    // 2. Port already taken by another listener
    let first = TcpListener::bind("127.0.0.1:0").unwrap();
    let taken = first.local_addr().unwrap();
    match TcpListener::bind(taken) {
        Err(e) if e.kind() == ErrorKind::AddrInUse => println!("in use: {e}"),
        other => println!("unexpected: {other:?}"),
    }

    // 3. A timeout on connect (TEST-NET address that will not answer)
    let unroutable = "192.0.2.1:9".parse().unwrap();
    match TcpStream::connect_timeout(&unroutable, Duration::from_millis(200)) {
        Err(e) => println!("connect_timeout: {:?} ({e})", e.kind()),
        Ok(_) => println!("connected?!"),
    }
}
```

| `ErrorKind` | Typical cause |
|---|---|
| `ConnectionRefused` | No program listening on that port (the host sent a RST) |
| `AddrInUse` | Another socket already bound to that address and port |
| `TimedOut` / `WouldBlock` | A timeout expired (which one depends on the platform) |
| `ConnectionReset` | The peer crashed or closed abruptly (RST) |
| `BrokenPipe` | Writing to a connection the peer already closed |
| `UnexpectedEof` | `read_exact` hit end of stream before the buffer was full |

## Try it outside the browser

Save this as `src/main.rs` in a new Cargo project and run it; then connect from another terminal with `nc 127.0.0.1 7878` (or `telnet`) and type lines.

```rust norun
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;

fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:7878")?;
    println!("echo server on 127.0.0.1:7878, Ctrl+C to stop");
    for stream in listener.incoming() {
        let stream = stream?;
        let peer = stream.peer_addr()?;
        println!("{peer} connected");
        let mut writer = stream.try_clone()?; // a second handle to the same socket
        for line in BufReader::new(stream).lines() {
            let line = line?;
            writeln!(writer, "echo: {line}")?;
        }
        println!("{peer} disconnected");
    }
    Ok(())
}
```

This server handles **one client at a time**: a second `nc` waits until the first disconnects. The Multiple clients lesson fixes that.

:::exercise An uppercase server
Write a server that accepts one connection, reads everything until end of stream, and replies with the text uppercased. The client sends `"tcp is a byte stream"`, shuts down writing, and prints the reply.

```rust exercise
use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::thread;

fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;
    // spawn the server, then connect as the client
    Ok(())
}
```

```rust solution
use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::thread;

fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;

    let server = thread::spawn(move || -> std::io::Result<()> {
        let (mut conn, _) = listener.accept()?;
        let mut text = String::new();
        conn.read_to_string(&mut text)?; // until the client's shutdown(Write)
        conn.write_all(text.to_uppercase().as_bytes())?;
        Ok(())
    });

    let mut client = TcpStream::connect(addr)?;
    client.write_all(b"tcp is a byte stream")?;
    client.shutdown(Shutdown::Write)?;
    let mut reply = String::new();
    client.read_to_string(&mut reply)?;
    println!("{reply}");
    server.join().unwrap()
}
```
:::

:::quiz
? What does `read()` returning `Ok(0)` mean on a `TcpStream`?
- No data has arrived yet; try again
+ The peer closed its sending side: end of stream
- The buffer was empty
> Every read loop must treat `Ok(0)` as "done".

? Why bind to `127.0.0.1:0` in tests and examples?
+ The OS picks a free port, so parallel runs never collide; read it back with `local_addr()`
- Port 0 is faster
- It accepts connections from any machine
> Hard-coded ports cause "address in use" failures.

? A client connects, but the server's `accept()` has not been called yet. Is the TCP handshake done?
+ Yes: the kernel completes it and queues the connection until `accept()`
- No: the handshake starts when `accept()` is called
- The connection is refused
> The listen backlog holds established connections waiting to be accepted.

? Why prefer `write_all` over `write`?
- `write` is deprecated
+ `write` may send only part of the buffer; `write_all` loops until everything is written
- `write_all` is non-blocking
> Partial writes are normal on sockets, especially with large buffers.
:::

:::checklist
- I can write a TCP server with `TcpListener::bind`, `accept` and `incoming`
- I can write a TCP client with `TcpStream::connect` and `connect_timeout`
- I can read and write with `read`, `read_exact`, `read_to_string` and `write_all`
- I know `Ok(0)` means end of stream and can use `shutdown(Shutdown::Write)`
- I can follow the handshake and teardown, and handle `ConnectionRefused`, `AddrInUse` and `ConnectionReset`
:::
