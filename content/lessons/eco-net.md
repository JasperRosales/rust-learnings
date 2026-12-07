---
title: Networking crates
summary: The crates you combine for network programs. HTTP clients with reqwest, servers with hyper, buffers with bytes, framing with tokio-util codecs, low-level sockets with socket2, URLs, TLS, gRPC and QUIC.
nodes: Networking | reqwest | hyper | quinn
---

The standard library gives you TCP and UDP sockets (the networking track covers them in depth). The ecosystem builds every higher layer on top. This lesson is a map of those layers and the crates for each.

| Layer | Crate | What it gives you |
|---|---|---|
| HTTP client | **reqwest** | Ergonomic async or blocking client: JSON, cookies, redirects, TLS, proxies |
| HTTP server/client core | **hyper** | Fast, low-level HTTP/1 and HTTP/2; Axum and reqwest are built on it |
| Buffers | **bytes** | `Bytes` / `BytesMut`: cheap-to-clone, sliceable byte buffers |
| Framing | **tokio-util** (`codec`) | Turn a byte stream into a stream of messages |
| Socket options | **socket2** | Everything `setsockopt` can do: reuse address, buffer sizes, keepalive |
| TLS | **rustls**, **tokio-rustls**, `native-tls` | Encryption for TCP; rustls is pure Rust |
| gRPC | **tonic** | gRPC over HTTP/2 with code generated from `.proto` files |
| QUIC / HTTP/3 | **quinn**, `h3` | UDP-based, multiplexed, encrypted transport |
| WebSockets | `tokio-tungstenite` | Async WebSocket client and server |
| DNS | `hickory-resolver` | Async DNS resolution |
| Parsing | `url`, `httparse`, `nom` | URLs, raw HTTP headers, binary protocols |

## reqwest: an HTTP client

```rust norun nocheck
use serde::Deserialize;

#[derive(Deserialize, Debug)]
struct Release {
    tag_name: String,
    published_at: String,
}

#[tokio::main]
async fn main() -> Result<(), reqwest::Error> {
    let client = reqwest::Client::builder()
        .user_agent("rust-learnings-example")
        .timeout(std::time::Duration::from_secs(10))
        .build()?;

    let latest: Release = client
        .get("https://api.github.com/repos/rust-lang/rust/releases/latest")
        .send()
        .await?
        .error_for_status()?   // turn 4xx/5xx into an Err
        .json()
        .await?;
    println!("{latest:?}");

    let res = client
        .post("https://httpbin.org/post")
        .json(&serde_json::json!({ "hello": "world" }))
        .send()
        .await?;
    println!("status {}", res.status());
    Ok(())
}
```

(The Playground has no internet access, so this example is read-only. Run it locally with `cargo add reqwest --features json`, plus `tokio`, `serde` and `serde_json`.)

## bytes: buffers built for networking

Network code constantly appends incoming data to a buffer, then splits complete messages off the front. `BytesMut` does both without copying, and `Bytes` handles are reference-counted, so passing a message to several tasks is cheap.

```rust
use bytes::{Buf, BufMut, Bytes, BytesMut};

fn main() {
    let mut buf = BytesMut::with_capacity(64);

    // Writing: put_* methods write big-endian by default
    buf.put_u8(1);              // version
    buf.put_u16(5);             // payload length
    buf.put_slice(b"hello");
    buf.put_slice(b"\x01\x00"); // start of the next message, incomplete
    println!("buffer: {:?}", &buf[..]);

    // Reading: split a complete frame off the front without copying
    let header_len = 3;
    let len = u16::from_be_bytes([buf[1], buf[2]]) as usize;
    if buf.len() >= header_len + len {
        let mut frame = buf.split_to(header_len + len).freeze(); // Bytes
        let version = frame.get_u8();
        let n = frame.get_u16();
        println!("version {version}, {n} bytes: {:?}", frame);
    }
    println!("left over: {:?}", &buf[..]);

    let shared = Bytes::from_static(b"broadcast me");
    let a = shared.clone(); // no copy, just a reference count
    let b = shared.slice(0..9);
    println!("{a:?} {b:?}");
}
```

## Codecs: from bytes to messages

`tokio-util`'s `Framed` wraps a socket with a **codec**, giving you a `Stream` of decoded messages and a `Sink` to send them. Here a line-based protocol runs over an in-memory duplex pipe (a socket stand-in that works on the Playground):

```rust
use futures::{SinkExt, StreamExt};
use tokio_util::codec::{Framed, LinesCodec};

#[tokio::main]
async fn main() {
    let (client_io, server_io) = tokio::io::duplex(1024);

    let server = tokio::spawn(async move {
        let mut lines = Framed::new(server_io, LinesCodec::new());
        while let Some(Ok(line)) = lines.next().await {
            let reply = match line.as_str() {
                "PING" => "PONG".to_string(),
                other => format!("ECHO {other}"),
            };
            lines.send(reply).await.unwrap();
        }
    });

    let mut client = Framed::new(client_io, LinesCodec::new());
    for msg in ["PING", "hello", "PING"] {
        client.send(msg).await.unwrap();
        println!("{msg:6} -> {}", client.next().await.unwrap().unwrap());
    }
    drop(client);
    server.await.unwrap();
}
```

`LengthDelimitedCodec` does the same for length-prefixed binary frames, and you can write your own by implementing `Decoder` and `Encoder`. The Protocols lesson in the networking track builds one.

## socket2: every socket option

```rust
use socket2::{Domain, Protocol, Socket, Type};
use std::net::SocketAddr;
use std::time::Duration;

fn main() -> std::io::Result<()> {
    let socket = Socket::new(Domain::IPV4, Type::STREAM, Some(Protocol::TCP))?;
    socket.set_reuse_address(true)?;            // restart a server without "address in use"
    socket.set_tcp_nodelay(true)?;              // disable Nagle: send small writes at once
    socket.set_keepalive(true)?;
    socket.set_recv_buffer_size(256 * 1024)?;
    socket.set_read_timeout(Some(Duration::from_secs(5)))?;

    let addr: SocketAddr = "127.0.0.1:0".parse().unwrap();
    socket.bind(&addr.into())?;
    socket.listen(128)?;                        // backlog of pending connections

    let listener: std::net::TcpListener = socket.into(); // back to a std type
    println!("listening on {}", listener.local_addr()?);
    Ok(())
}
```

## url: parse, don't split

```rust
use url::Url;

fn main() {
    let u = Url::parse("https://user@example.com:8443/api/v1/rooms?limit=20&sort=new#top").unwrap();
    println!("scheme {} host {:?} port {:?}", u.scheme(), u.host_str(), u.port_or_known_default());
    println!("path {} fragment {:?}", u.path(), u.fragment());
    for (k, v) in u.query_pairs() {
        println!("  {k} = {v}");
    }
    let joined = u.join("../v2/users").unwrap();
    println!("joined: {joined}");
    println!("{:?}", Url::parse("not a url"));
}
```

## gRPC and QUIC at a glance

```rust norun nocheck
// tonic: define the service in proto/chat.proto, generate code in build.rs,
// then implement the generated trait.
#[tonic::async_trait]
impl Chat for ChatService {
    async fn send(&self, req: Request<Message>) -> Result<Response<Ack>, Status> {
        println!("got {:?}", req.into_inner().text);
        Ok(Response::new(Ack { ok: true }))
    }
}

// quinn: QUIC connections carry many independent streams over one UDP socket.
let conn = endpoint.connect(server_addr, "localhost")?.await?;
let (mut send, mut recv) = conn.open_bi().await?;
send.write_all(b"hello over QUIC").await?;
send.finish()?;
let reply = recv.read_to_end(64 * 1024).await?;
```

:::quiz
? Which crate is the low-level HTTP implementation that Axum and reqwest build on?
- tonic
+ hyper
- bytes
> hyper handles HTTP/1 and HTTP/2 framing; frameworks add routing and ergonomics.

? Why is `Bytes::clone()` cheap?
+ It increments a reference count instead of copying the data
- It copies only the first 64 bytes
- It is a raw pointer
> Many tasks can hold the same message without copying it.

? What does a codec used with `Framed` do?
- Encrypts the connection
+ Converts between a byte stream and a stream of typed messages
- Compresses data
> Framing is how you find message boundaries in TCP's byte stream.
:::

:::checklist
- I can name the crate for each networking layer: client, server, buffers, framing, TLS, gRPC, QUIC
- I can make HTTP requests with reqwest and handle errors and JSON
- I can use `BytesMut` to append data and split complete frames off the front
- I can wrap an async stream in `Framed` with a codec
- I can set socket options with socket2 and parse URLs with url
:::
