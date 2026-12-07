---
title: Designing a wire protocol
summary: Put framing, encoding and message types together into a protocol of your own. A versioned binary format with the bytes crate, a reusable tokio-util codec, request IDs for multiplexing many calls over one connection, and the design rules that keep protocols evolvable.
nodes: Protocols | Serialization | Codecs
---

Every networked program speaks a protocol, whether it is HTTP, Redis's RESP or something you invent. This lesson designs one from first principles, using the pieces from earlier lessons: framing (TCP I/O), byte order, serde (Ecosystem), and codecs (Networking crates).

## Questions every protocol must answer

| Question | Typical answers |
|---|---|
| Where does a message end? | Delimiter (`\n`), length prefix, fixed size |
| How is a message encoded? | Text (lines, JSON) or binary (hand-written, bincode, protobuf, MessagePack) |
| Which message is this? | A type tag: a byte, a string field, an enum discriminant |
| Which request does this response answer? | Strict request/response order, or a **request ID** |
| How do versions coexist? | Magic number + version byte, capability negotiation, optional fields |
| How big can a message be? | An explicit maximum, enforced before allocating |
| Is the peer still alive? | Heartbeats (ping/pong) and idle timeouts |
| What happens on error? | Error messages in the protocol; close the connection on framing errors |

Text protocols (Redis, SMTP, HTTP/1.1) are easy to debug with `nc`. Binary protocols (HTTP/2, PostgreSQL, gRPC) are compact and fast to parse. Both are fine; the rules above matter more than the choice.

## A binary format by hand

The frame format:

```text
 0       2       3       4               8
 +-------+-------+-------+---------------+---------------------+
 | magic | ver   | kind  | length (u32)  | payload (length B)  |
 | C4 A7 | 01    | 01-04 | big-endian    |                     |
 +-------+-------+-------+---------------+---------------------+
```

The **magic number** catches peers speaking the wrong protocol (say, a browser hitting your port) on the very first bytes. The **version** lets you change the format later. Strings inside payloads are encoded as a `u16` length plus UTF-8 bytes.

```rust
use bytes::{Buf, BufMut, BytesMut};

const MAGIC: u16 = 0xC4A7;
const VERSION: u8 = 1;
const HEADER: usize = 8;
const MAX_PAYLOAD: usize = 64 * 1024;

#[derive(Debug, PartialEq)]
enum Message {
    Ping { nonce: u64 },
    Pong { nonce: u64 },
    Chat { room: String, text: String },
    Error { code: u16, reason: String },
}

#[derive(Debug, PartialEq)]
enum ProtoError {
    BadMagic(u16),
    UnsupportedVersion(u8),
    UnknownKind(u8),
    TooLarge(usize),
    Truncated,
    BadUtf8,
    TrailingBytes,
}

fn put_str(buf: &mut BytesMut, s: &str) {
    buf.put_u16(s.len() as u16);
    buf.put_slice(s.as_bytes());
}

fn get_u64(p: &mut &[u8]) -> Result<u64, ProtoError> {
    if p.remaining() < 8 { return Err(ProtoError::Truncated); }
    Ok(p.get_u64())
}

fn get_u16(p: &mut &[u8]) -> Result<u16, ProtoError> {
    if p.remaining() < 2 { return Err(ProtoError::Truncated); }
    Ok(p.get_u16())
}

fn get_str(p: &mut &[u8]) -> Result<String, ProtoError> {
    let len = get_u16(p)? as usize;
    if p.remaining() < len { return Err(ProtoError::Truncated); }
    let s = std::str::from_utf8(&p[..len]).map_err(|_| ProtoError::BadUtf8)?.to_string();
    p.advance(len);
    Ok(s)
}

fn encode(msg: &Message, out: &mut BytesMut) {
    let mut payload = BytesMut::new();
    let kind = match msg {
        Message::Ping { nonce } => { payload.put_u64(*nonce); 1 }
        Message::Pong { nonce } => { payload.put_u64(*nonce); 2 }
        Message::Chat { room, text } => { put_str(&mut payload, room); put_str(&mut payload, text); 3 }
        Message::Error { code, reason } => { payload.put_u16(*code); put_str(&mut payload, reason); 4 }
    };
    out.reserve(HEADER + payload.len());
    out.put_u16(MAGIC);
    out.put_u8(VERSION);
    out.put_u8(kind);
    out.put_u32(payload.len() as u32);
    out.put(payload);
}

/// Ok(None): need more bytes. Err: the stream is corrupt; close the connection.
fn decode(buf: &mut BytesMut) -> Result<Option<Message>, ProtoError> {
    if buf.len() < HEADER {
        return Ok(None);
    }
    let magic = u16::from_be_bytes([buf[0], buf[1]]);
    if magic != MAGIC { return Err(ProtoError::BadMagic(magic)); }
    if buf[2] != VERSION { return Err(ProtoError::UnsupportedVersion(buf[2])); }
    let kind = buf[3];
    let len = u32::from_be_bytes([buf[4], buf[5], buf[6], buf[7]]) as usize;
    if len > MAX_PAYLOAD { return Err(ProtoError::TooLarge(len)); } // check before waiting or allocating
    if buf.len() < HEADER + len {
        return Ok(None);
    }
    buf.advance(HEADER);
    let payload = buf.split_to(len);
    let mut p: &[u8] = &payload;
    let msg = match kind {
        1 => Message::Ping { nonce: get_u64(&mut p)? },
        2 => Message::Pong { nonce: get_u64(&mut p)? },
        3 => Message::Chat { room: get_str(&mut p)?, text: get_str(&mut p)? },
        4 => Message::Error { code: get_u16(&mut p)?, reason: get_str(&mut p)? },
        k => return Err(ProtoError::UnknownKind(k)),
    };
    if !p.is_empty() { return Err(ProtoError::TrailingBytes); }
    Ok(Some(msg))
}

fn main() {
    let messages = vec![
        Message::Ping { nonce: 42 },
        Message::Chat { room: "rust".into(), text: "binary is fine 🦀".into() },
        Message::Error { code: 429, reason: "slow down".into() },
    ];
    let mut wire = BytesMut::new();
    for m in &messages {
        encode(m, &mut wire);
    }
    println!("{} bytes on the wire; first frame: {:02x?}", wire.len(), &wire[..16]);

    // Feed the decoder in awkward chunks, exactly like TCP might deliver them.
    let mut inbox = BytesMut::new();
    let mut decoded = vec![];
    for chunk in wire.chunks(5) {
        inbox.extend_from_slice(chunk);
        while let Some(m) = decode(&mut inbox).unwrap() {
            decoded.push(m);
        }
    }
    assert_eq!(decoded, messages);
    println!("decoded all {} messages from 5-byte chunks", decoded.len());

    // A browser connects to our port by mistake:
    let mut http = BytesMut::from(&b"GET / HTTP/1.1\r\n"[..]);
    println!("HTTP bytes -> {:?}", decode(&mut http));
    // A peer lies about the length:
    let mut huge = BytesMut::from(&[0xC4, 0xA7, 1, 3, 0xFF, 0xFF, 0xFF, 0xFF][..]);
    println!("huge frame -> {:?}", decode(&mut huge));
}
```

Every length is checked against what has arrived and against a maximum, and every read is bounds-checked. A protocol parser is the front door for untrusted input; this is also the code to fuzz (see Mocking and property testing).

## A reusable codec with request IDs

With Tokio, wrap the encode/decode logic in tokio-util's `Decoder` and `Encoder` traits. `Framed` then turns a `TcpStream` into a `Stream` of messages and a `Sink` for sending them.

This example uses JSON payloads in length-prefixed frames (easy to evolve, easy to debug), and adds a **request ID** to every request. The server answers requests **concurrently and out of order**; the client matches each response to its caller through a map of pending `oneshot` channels. This is how database drivers, gRPC and HTTP/2 run many calls over one connection.

```rust
use bytes::{Buf, BufMut, BytesMut};
use futures::{SinkExt, StreamExt};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::collections::HashMap;
use std::io;
use std::marker::PhantomData;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot};
use tokio_util::codec::{Decoder, Encoder, Framed};

// ---------- the codec: u32 length + JSON ----------
struct JsonCodec<In, Out>(PhantomData<(In, Out)>);
impl<In, Out> JsonCodec<In, Out> {
    fn new() -> Self { JsonCodec(PhantomData) }
}

impl<In: DeserializeOwned, Out> Decoder for JsonCodec<In, Out> {
    type Item = In;
    type Error = io::Error;
    fn decode(&mut self, src: &mut BytesMut) -> io::Result<Option<In>> {
        if src.len() < 4 { return Ok(None); }
        let len = u32::from_be_bytes(src[..4].try_into().unwrap()) as usize;
        if len > 1 << 20 { return Err(io::Error::new(io::ErrorKind::InvalidData, "frame too large")); }
        if src.len() < 4 + len {
            src.reserve(4 + len - src.len()); // hint: we know how much is coming
            return Ok(None);
        }
        src.advance(4);
        let body = src.split_to(len);
        serde_json::from_slice(&body).map(Some).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
    }
}

impl<In, Out: Serialize> Encoder<Out> for JsonCodec<In, Out> {
    type Error = io::Error;
    fn encode(&mut self, item: Out, dst: &mut BytesMut) -> io::Result<()> {
        let body = serde_json::to_vec(&item)?;
        dst.reserve(4 + body.len());
        dst.put_u32(body.len() as u32);
        dst.extend_from_slice(&body);
        Ok(())
    }
}

// ---------- the messages ----------
#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
enum Op { Add { a: i64, b: i64 }, Slow { ms: u64 }, Upper { text: String } }

#[derive(Debug, Serialize, Deserialize)]
struct Request { id: u32, #[serde(flatten)] op: Op }

#[derive(Debug, Serialize, Deserialize)]
struct Response { id: u32, result: String }

// ---------- server: handles requests concurrently ----------
async fn serve(stream: TcpStream) {
    let (mut sink, mut source) = Framed::new(stream, JsonCodec::<Request, Response>::new()).split();
    let (tx, mut rx) = mpsc::channel::<Response>(32);
    let writer = tokio::spawn(async move {
        while let Some(resp) = rx.recv().await {
            if sink.send(resp).await.is_err() { break; }
        }
    });
    while let Some(Ok(req)) = source.next().await {
        let tx = tx.clone();
        tokio::spawn(async move {
            let result = match req.op {
                Op::Add { a, b } => (a + b).to_string(),
                Op::Slow { ms } => { tokio::time::sleep(Duration::from_millis(ms)).await; format!("slept {ms} ms") }
                Op::Upper { text } => text.to_uppercase(),
            };
            let _ = tx.send(Response { id: req.id, result }).await;
        });
    }
    drop(tx);
    let _ = writer.await;
}

// ---------- client: many calls in flight on one connection ----------
#[derive(Clone)]
struct Client {
    next_id: Arc<AtomicU32>,
    pending: Arc<Mutex<HashMap<u32, oneshot::Sender<Response>>>>,
    outgoing: mpsc::Sender<Request>,
}

impl Client {
    async fn connect(addr: std::net::SocketAddr) -> io::Result<Client> {
        let stream = TcpStream::connect(addr).await?;
        let (mut sink, mut source) = Framed::new(stream, JsonCodec::<Response, Request>::new()).split();
        let (outgoing, mut rx) = mpsc::channel::<Request>(32);
        tokio::spawn(async move {
            while let Some(req) = rx.recv().await {
                if sink.send(req).await.is_err() { break; }
            }
        });
        let pending: Arc<Mutex<HashMap<u32, oneshot::Sender<Response>>>> = Default::default();
        let p = Arc::clone(&pending);
        tokio::spawn(async move {
            while let Some(Ok(resp)) = source.next().await {
                if let Some(waiter) = p.lock().unwrap().remove(&resp.id) {
                    let _ = waiter.send(resp); // wake the caller that sent this id
                }
            }
        });
        Ok(Client { next_id: Arc::new(AtomicU32::new(1)), pending, outgoing })
    }

    async fn call(&self, op: Op) -> io::Result<String> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, tx);
        self.outgoing.send(Request { id, op }).await.map_err(|_| io::Error::other("connection closed"))?;
        let resp = rx.await.map_err(|_| io::Error::other("no response"))?;
        Ok(format!("#{} {}", resp.id, resp.result))
    }
}

#[tokio::main]
async fn main() -> io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;
    tokio::spawn(async move {
        while let Ok((s, _)) = listener.accept().await {
            tokio::spawn(serve(s));
        }
    });

    let client = Client::connect(addr).await?;
    let start = std::time::Instant::now();
    let (a, b, c, d) = tokio::join!(
        client.call(Op::Slow { ms: 150 }),
        client.call(Op::Add { a: 40, b: 2 }),
        client.call(Op::Slow { ms: 50 }),
        client.call(Op::Upper { text: "multiplexed".into() }),
    );
    println!("{}\n{}\n{}\n{}", a?, b?, c?, d?);
    println!("4 calls on 1 connection in {:?} (the slowest alone takes 150 ms)", start.elapsed());
    Ok(())
}
```

All four calls share one TCP connection, finish in about 150 ms total, and each caller gets its own answer even though responses arrive in a different order than the requests.

## Keeping a protocol evolvable

- **Version from day one.** A version byte or a `hello` message costs nothing now and saves you later.
- **Additive changes only** within a version: new optional fields (`#[serde(default)]`), new message kinds that old peers can reject with an error message rather than crash on.
- **Ignore unknown fields** when reading (serde's default), unless strictness is a security requirement.
- **Never reuse** a message kind number or field name with a different meaning.
- **Errors are messages.** Reply with an `Error { code, reason }` for bad requests; close the connection only when framing is broken and you can no longer find message boundaries.
- **Heartbeats.** If a connection can be idle, send `Ping` every N seconds and drop peers that miss several. TCP alone may not notice a vanished peer for a long time.

| If you need | Consider |
|---|---|
| Typed RPC between services, many languages | gRPC with `tonic` (protobuf over HTTP/2) |
| Rust on both ends, maximum speed | `bincode` or `postcard` in length-prefixed frames |
| Browser clients | WebSockets with JSON |
| Human-debuggable | Line-based text, like Redis or SMTP |

:::exercise Add a Join message
Extend the binary format with `Message::Join { room: String, nick: String }` as kind 5. Then check: encoding a `Join` and decoding it gives the same value, and a frame with kind 9 gives `UnknownKind(9)`.

```rust exercise
fn main() {
    // Copy the binary codec from above, add the Join variant to Message, encode and decode.
}
```

```rust solution
use bytes::{Buf, BufMut, BytesMut};

const MAGIC: u16 = 0xC4A7;
const VERSION: u8 = 1;
const HEADER: usize = 8;

#[derive(Debug, PartialEq)]
enum Message {
    Ping { nonce: u64 },
    Join { room: String, nick: String },
}

#[derive(Debug, PartialEq)]
enum ProtoError { BadMagic(u16), UnknownKind(u8), Truncated, BadUtf8, TrailingBytes }

fn put_str(buf: &mut BytesMut, s: &str) {
    buf.put_u16(s.len() as u16);
    buf.put_slice(s.as_bytes());
}

fn get_str(p: &mut &[u8]) -> Result<String, ProtoError> {
    if p.remaining() < 2 { return Err(ProtoError::Truncated); }
    let len = p.get_u16() as usize;
    if p.remaining() < len { return Err(ProtoError::Truncated); }
    let s = std::str::from_utf8(&p[..len]).map_err(|_| ProtoError::BadUtf8)?.to_string();
    p.advance(len);
    Ok(s)
}

fn encode(msg: &Message, out: &mut BytesMut) {
    let mut payload = BytesMut::new();
    let kind = match msg {
        Message::Ping { nonce } => { payload.put_u64(*nonce); 1 }
        Message::Join { room, nick } => { put_str(&mut payload, room); put_str(&mut payload, nick); 5 }
    };
    out.put_u16(MAGIC);
    out.put_u8(VERSION);
    out.put_u8(kind);
    out.put_u32(payload.len() as u32);
    out.put(payload);
}

fn decode(buf: &mut BytesMut) -> Result<Option<Message>, ProtoError> {
    if buf.len() < HEADER { return Ok(None); }
    let magic = u16::from_be_bytes([buf[0], buf[1]]);
    if magic != MAGIC { return Err(ProtoError::BadMagic(magic)); }
    let kind = buf[3];
    let len = u32::from_be_bytes([buf[4], buf[5], buf[6], buf[7]]) as usize;
    if buf.len() < HEADER + len { return Ok(None); }
    buf.advance(HEADER);
    let payload = buf.split_to(len);
    let mut p: &[u8] = &payload;
    let msg = match kind {
        1 => {
            if p.remaining() < 8 { return Err(ProtoError::Truncated); }
            Message::Ping { nonce: p.get_u64() }
        }
        5 => Message::Join { room: get_str(&mut p)?, nick: get_str(&mut p)? },
        k => return Err(ProtoError::UnknownKind(k)),
    };
    if !p.is_empty() { return Err(ProtoError::TrailingBytes); }
    Ok(Some(msg))
}

fn main() {
    let join = Message::Join { room: "rust".into(), nick: "ferris".into() };
    let mut buf = BytesMut::new();
    encode(&join, &mut buf);
    println!("{:02x?}", &buf[..]);
    assert_eq!(decode(&mut buf).unwrap(), Some(join));

    let mut bad = BytesMut::from(&[0xC4, 0xA7, 1, 9, 0, 0, 0, 0][..]);
    println!("{:?}", decode(&mut bad));
    println!("round trip ok");
}
```
:::

:::quiz
? Why start every frame with a magic number?
+ To reject peers speaking a different protocol immediately, on the first bytes
- To encrypt the frame
- TCP requires it
> A browser or port scanner hitting your port fails fast instead of being misparsed.

? How does a client match out-of-order responses to their requests?
+ Each request carries an ID that the response echoes; the client keeps a map from ID to waiting caller
- Responses always arrive in request order
- By comparing payload sizes
> Request IDs enable multiplexing many calls over one connection.

? When should a server close the connection instead of replying with an error message?
+ When framing is broken and message boundaries can no longer be found
- On any invalid request
- Never
> A bad request in a valid frame deserves an error reply; a corrupt stream cannot be recovered.
:::

:::checklist
- I can list the questions a protocol design must answer
- I can encode and decode a versioned binary format with `bytes`, checking every length
- I can implement tokio-util `Decoder` and `Encoder` and use `Framed`
- I can multiplex concurrent requests over one connection with request IDs and `oneshot`
- I know the rules for evolving a protocol without breaking old peers
:::
