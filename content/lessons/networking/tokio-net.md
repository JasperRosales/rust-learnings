---
title: Async networking with Tokio
summary: The same servers, now async. tokio::net listeners and streams, AsyncRead/AsyncWrite extension traits, splitting a connection into halves, buffered line handling, timeouts, and select! for shutdown signals.
nodes: Async networking | Tokio | tokio::net
---

Tokio gives you async versions of everything in `std::net`. The code looks almost identical to the blocking version, but every `.await` is a point where the task yields, so a few threads can serve thousands of connections. Under the hood it is the mio event loop from the previous lesson.

| `std` | Tokio | Notes |
|---|---|---|
| `std::net::TcpListener` | `tokio::net::TcpListener` | `accept().await` |
| `std::net::TcpStream` | `tokio::net::TcpStream` | Implements `AsyncRead` + `AsyncWrite` |
| `std::net::UdpSocket` | `tokio::net::UdpSocket` | `send_to(..).await`, `recv_from(..).await` |
| `std::io::Read` / `Write` | `AsyncReadExt` / `AsyncWriteExt` | Import them to get `read`, `write_all`, ... |
| `BufReader`, `lines()` | `tokio::io::BufReader`, `AsyncBufReadExt::lines()` | `lines.next_line().await` |
| `thread::spawn` per client | `tokio::spawn` per client | Tasks cost a few hundred bytes, not megabytes |

## An async echo server

```rust
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

async fn handle(mut stream: TcpStream) -> std::io::Result<()> {
    let mut buf = [0u8; 1024];
    loop {
        let n = stream.read(&mut buf).await?; // yields to other tasks while waiting
        if n == 0 {
            return Ok(()); // end of stream, exactly as before
        }
        stream.write_all(&buf[..n]).await?;
    }
}

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;

    tokio::spawn(async move {
        loop {
            let (stream, peer) = listener.accept().await.unwrap();
            tokio::spawn(async move {
                if let Err(e) = handle(stream).await {
                    eprintln!("{peer}: {e}");
                }
            });
        }
    });

    // 100 concurrent clients, each a task, all on the same few threads
    let mut tasks = Vec::new();
    for i in 0..100 {
        tasks.push(tokio::spawn(async move {
            let mut s = TcpStream::connect(addr).await?;
            let msg = format!("client {i}");
            s.write_all(msg.as_bytes()).await?;
            let mut buf = vec![0u8; msg.len()];
            s.read_exact(&mut buf).await?;
            assert_eq!(buf, msg.as_bytes());
            Ok::<_, std::io::Error>(())
        }));
    }
    let mut ok = 0;
    for t in tasks {
        if t.await.unwrap().is_ok() {
            ok += 1;
        }
    }
    println!("{ok} of 100 clients echoed correctly");
    Ok(())
}
```

The structure is the thread-per-connection server, with `tokio::spawn` instead of `thread::spawn`. That is the main appeal of async: scalability without hand-written state machines.

## Lines and splitting

To read and write at the same time (a chat client reading the server while sending user input), split the stream. `into_split()` gives an owned read half and write half that can move into different tasks.

```rust
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;

    // Server: reply to each line, counting words
    tokio::spawn(async move {
        let (stream, _) = listener.accept().await.unwrap();
        let (read_half, mut write_half) = stream.into_split();
        let mut lines = BufReader::new(read_half).lines();
        while let Some(line) = lines.next_line().await.unwrap() {
            let reply = format!("{} words: {line}\n", line.split_whitespace().count());
            write_half.write_all(reply.as_bytes()).await.unwrap();
        }
    });

    let stream = TcpStream::connect(addr).await?;
    let (read_half, mut write_half) = stream.into_split();

    // A reader task prints replies as they arrive...
    let reader = tokio::spawn(async move {
        let mut lines = BufReader::new(read_half).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            println!("reply: {line}");
        }
    });

    // ...while this task keeps writing.
    for msg in ["async rust", "split the stream into halves", "done"] {
        write_half.write_all(format!("{msg}\n").as_bytes()).await?;
    }
    write_half.shutdown().await?; // FIN: the server's loop ends, it closes, our reader ends
    reader.await.unwrap();
    Ok(())
}
```

| Split method | Halves are | Use when |
|---|---|---|
| `stream.split()` | Borrowed (`ReadHalf<'_>`) | Both halves are used in the same task, e.g. with `select!` |
| `stream.into_split()` | Owned (`OwnedReadHalf`) | Halves move into different tasks |
| `tokio::io::split(stream)` | Owned, for any `AsyncRead + AsyncWrite` | Generic code, TLS streams |

## Timeouts

Wrap any future in `tokio::time::timeout`. If it does not finish in time you get `Err(Elapsed)` and the future is dropped (cancelled).

```rust
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::time::timeout;

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;

    tokio::spawn(async move {
        loop {
            let (stream, peer) = listener.accept().await.unwrap();
            tokio::spawn(async move {
                let (r, mut w) = stream.into_split();
                let mut lines = BufReader::new(r).lines();
                loop {
                    match timeout(Duration::from_millis(200), lines.next_line()).await {
                        Ok(Ok(Some(line))) => {
                            let _ = w.write_all(format!("ok {line}\n").as_bytes()).await;
                        }
                        Ok(_) => break, // closed or error
                        Err(_) => {
                            let _ = w.write_all(b"idle timeout, bye\n").await;
                            println!("server: dropped idle client {peer}");
                            break;
                        }
                    }
                }
            });
        }
    });

    let stream = TcpStream::connect(addr).await?;
    let (r, mut w) = stream.into_split();
    let mut lines = BufReader::new(r).lines();
    w.write_all(b"hello\n").await?;
    println!("client: {:?}", lines.next_line().await?);
    tokio::time::sleep(Duration::from_millis(400)).await; // go quiet
    println!("client: {:?}", lines.next_line().await?);
    println!("client: {:?}", lines.next_line().await?); // None: server closed
    Ok(())
}
```

## select!: accept until told to stop

`tokio::select!` waits on several futures and runs the first branch to complete. A server loop selecting between `accept()` and a shutdown signal can stop cleanly. In a real program the signal is `tokio::signal::ctrl_c()`; here a `watch` channel stands in for it.

```rust
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::watch;
use tokio::task::JoinSet;

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;
    let (shutdown_tx, mut shutdown_rx) = watch::channel(false);

    let server = tokio::spawn(async move {
        let mut connections = JoinSet::new();
        loop {
            tokio::select! {
                accepted = listener.accept() => {
                    let (mut stream, peer) = accepted.unwrap();
                    connections.spawn(async move {
                        tokio::time::sleep(Duration::from_millis(50)).await; // some work
                        let _ = stream.write_all(b"served\n").await;
                        peer
                    });
                }
                _ = shutdown_rx.changed() => {
                    println!("server: shutdown requested, no new connections");
                    break;
                }
            }
        }
        // Drain: let in-flight connections finish.
        let mut n = 0;
        while let Some(done) = connections.join_next().await {
            done.unwrap();
            n += 1;
        }
        println!("server: finished {n} in-flight connections, exiting");
    });

    let mut clients = Vec::new();
    for _ in 0..3 {
        clients.push(TcpStream::connect(addr).await?);
    }
    tokio::time::sleep(Duration::from_millis(10)).await;
    shutdown_tx.send(true).unwrap(); // in production: tokio::signal::ctrl_c().await
    server.await.unwrap();
    println!("new connection after shutdown: {:?}", TcpStream::connect(addr).await.map(|_| ()));
    Ok(())
}
```

`JoinSet` keeps track of spawned tasks so you can wait for all of them, which is the "graceful" part of graceful shutdown.

## Async UDP

```rust
use tokio::net::UdpSocket;

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let server = UdpSocket::bind("127.0.0.1:0").await?;
    let addr = server.local_addr()?;
    tokio::spawn(async move {
        let mut buf = [0u8; 512];
        loop {
            let (n, from) = server.recv_from(&mut buf).await.unwrap();
            server.send_to(&buf[..n], from).await.unwrap();
        }
    });

    let client = UdpSocket::bind("127.0.0.1:0").await?;
    client.connect(addr).await?;
    for word in ["one", "two", "three"] {
        client.send(word.as_bytes()).await?;
        let mut buf = [0u8; 512];
        let n = client.recv(&mut buf).await?;
        println!("echo: {}", String::from_utf8_lossy(&buf[..n]));
    }
    Ok(())
}
```

## Common pitfalls

- **Blocking inside a task.** `std::thread::sleep`, blocking file I/O, or a CPU-heavy loop stall every task on that worker thread. Use `tokio::time::sleep`, `tokio::fs`, or `spawn_blocking`.
- **Holding a `std::sync::Mutex` guard across `.await`.** Either restructure so the guard drops first, or use `tokio::sync::Mutex`.
- **Unbounded spawning.** `tokio::spawn` per connection is fine, but cap total connections with a `Semaphore` (see Production concerns).
- **Forgetting cancellation.** When `select!` or `timeout` drops a future, it stops at its current `.await`. Make sure that cannot leave shared state half-updated.

:::exercise Async line counter service
Write an async server where each client sends lines and, when it shuts down its write half, receives `"<lines> lines, <bytes> bytes\n"`. Spawn three clients concurrently with different inputs and print their replies.

```rust exercise
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;
    // accept loop with a task per connection

    // three concurrent clients
    Ok(())
}
```

```rust solution
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;

    tokio::spawn(async move {
        loop {
            let (stream, _) = listener.accept().await.unwrap();
            tokio::spawn(async move {
                let (r, mut w) = stream.into_split();
                let mut lines = BufReader::new(r).lines();
                let (mut count, mut bytes) = (0, 0);
                while let Ok(Some(line)) = lines.next_line().await {
                    count += 1;
                    bytes += line.len();
                }
                let _ = w.write_all(format!("{count} lines, {bytes} bytes\n").as_bytes()).await;
            });
        }
    });

    let inputs = ["a\nb\nc\n", "only one line\n", "x\n\ny\n"];
    let mut tasks = Vec::new();
    for (i, input) in inputs.into_iter().enumerate() {
        tasks.push(tokio::spawn(async move {
            let mut s = TcpStream::connect(addr).await.unwrap();
            s.write_all(input.as_bytes()).await.unwrap();
            s.shutdown().await.unwrap();
            let mut reply = String::new();
            s.read_to_string(&mut reply).await.unwrap();
            format!("client {i}: {}", reply.trim_end())
        }));
    }
    for t in tasks {
        println!("{}", t.await.unwrap());
    }
    Ok(())
}
```
:::

:::quiz
? What must you import to call `.read()` and `.write_all()` on a `tokio::net::TcpStream`?
+ `tokio::io::AsyncReadExt` and `AsyncWriteExt`
- `std::io::Read` and `Write`
- Nothing; they are inherent methods
> The extension traits provide the async convenience methods.

? When do you need `into_split()` rather than `split()`?
+ When the read and write halves must move into different tasks
- Always for TCP
- Only for UDP
> `split()` borrows the stream, so both halves must stay in one task.

? What happens to the inner future when `tokio::time::timeout` expires?
- It keeps running in the background
+ It is dropped, which cancels it at its current `.await`
- It panics
> Cancellation by dropping is how timeouts and `select!` work.
:::

:::checklist
- I can write an async TCP server with `TcpListener::accept().await` and a task per connection
- I can use `AsyncReadExt`, `AsyncWriteExt` and `AsyncBufReadExt::lines`
- I can split streams with `split`/`into_split` to read and write concurrently
- I can add idle timeouts and shut a server down gracefully with `select!` and `JoinSet`
- I can avoid blocking calls and locks held across `.await` in async network code
:::
