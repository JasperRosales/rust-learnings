---
title: Reading and writing over TCP
summary: TCP delivers bytes, not messages. Buffered readers and writers, line-based protocols, byte order for numbers, length-prefixed framing that survives partial reads, and timeouts so a silent peer cannot hang you.
nodes: TCP sockets | Byte streams | Framing | Buffered I/O
---

The previous lesson sent `ping` and got `pong`, and it worked. It worked by luck. TCP guarantees the **bytes** arrive complete and in order, but it says nothing about how they are grouped. Three `write_all` calls on one side can come out of `read` as one chunk, or five, or split in the middle of a word. Real protocols need a way to find where each message ends. That is called **framing**.

::viz[framing]

There are two common framing schemes, and this lesson builds both:

| Scheme | How a message ends | Used by |
|---|---|---|
| **Delimiter** | A special byte sequence, usually `\n` or `\r\n` | HTTP/1.1 headers, SMTP, Redis RESP, IRC, most chat protocols |
| **Length prefix** | A fixed-size header says how many bytes follow | HTTP/2, TLS records, PostgreSQL, gRPC, most binary protocols |

## Buffered I/O

Calling `read` on a socket is a system call. Reading a line byte by byte would be thousands of system calls. `BufReader` reads a large chunk once and serves your small reads from memory; `BufWriter` collects small writes and sends them together.

```rust
use std::io::{BufRead, BufReader, BufWriter, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;

fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;

    let server = thread::spawn(move || -> std::io::Result<()> {
        let (stream, _) = listener.accept()?;
        let reader = BufReader::new(stream.try_clone()?); // read half
        let mut writer = BufWriter::new(stream);           // write half
        for (i, line) in reader.lines().enumerate() {      // one String per \n-terminated line
            let line = line?;
            writeln!(writer, "{}: {}", i + 1, line.to_uppercase())?;
            writer.flush()?;                               // send the reply now, not later
        }
        Ok(())
    });

    let stream = TcpStream::connect(addr)?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut writer = stream;
    for msg in ["hello", "framing by newline", "bye"] {
        writer.write_all(format!("{msg}\n").as_bytes())?;
        let mut reply = String::new();
        reader.read_line(&mut reply)?;
        print!("{reply}");
    }
    drop(writer);
    drop(reader); // both handles gone: connection closes, server's lines() ends
    server.join().unwrap()
}
```

Three details worth copying into every line-based program:

- `try_clone()` gives a second handle to the same socket, so one can be wrapped for reading and the other for writing.
- With `BufWriter`, call `flush()` when a message must go out **now**. Otherwise it sits in the buffer until 8 KiB accumulate or the writer is dropped.
- `lines()` strips the `\n` (and a `\r` before it) and ends at end of stream.

:::warning
`read_line` with no limit lets a client send a gigabyte without a newline and fill your memory. For untrusted peers, limit it: `reader.by_ref().take(8192).read_line(&mut buf)`, then reject lines that hit the limit.
:::

## Numbers on the wire: byte order

Binary protocols send numbers as raw bytes. A `u32` is four bytes, but in which order? **Big-endian** (most significant byte first) is the standard for network protocols, so much so that it is called **network byte order**. Most CPUs store little-endian internally, so you must convert explicitly.

::viz[byte-order]

Rust makes the conversion explicit and free:

```rust
fn main() {
    let port: u16 = 8080;
    let len: u32 = 1_000_000;

    println!("u16 {port} big-endian:    {:02x?}", port.to_be_bytes());
    println!("u16 {port} little-endian: {:02x?}", port.to_le_bytes());
    println!("u32 {len} big-endian: {:02x?}", len.to_be_bytes());

    let wire = [0x00, 0x0f, 0x42, 0x40];
    println!("read back as BE: {}", u32::from_be_bytes(wire));
    println!("read back as LE (wrong!): {}", u32::from_le_bytes(wire));

    // Floats too: IEEE 754 bits in a fixed byte order
    let t = 21.5f32;
    println!("f32 {t} -> {:02x?} -> {}", t.to_be_bytes(), f32::from_be_bytes(t.to_be_bytes()));
}
```

Never send a struct's memory directly (`unsafe` transmutes): padding, field order and endianness are not guaranteed. Encode each field explicitly, or use serde with a binary format.

## Length-prefixed framing

A length prefix is the most robust framing: no escaping needed, any bytes allowed in the payload, and the receiver knows exactly how much memory to expect. Each frame is a 4-byte big-endian length followed by that many bytes.

```text
+--------+--------+--------+--------+----------------------------+
|        length (u32, big-endian)   |   payload (length bytes)   |
+--------+--------+--------+--------+----------------------------+
```

`read_exact` does the hard part: it loops over partial reads until the buffer is full. To prove it, the client below writes its frames **one byte at a time** with pauses, the worst case a network can produce, and the server still decodes every message intact.

```rust
use std::io::{self, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;
use std::time::Duration;

const MAX_FRAME: u32 = 1024 * 1024; // refuse absurd lengths from a bad or hostile peer

fn write_frame(w: &mut impl Write, payload: &[u8]) -> io::Result<()> {
    let len = u32::try_from(payload.len()).map_err(|_| io::Error::other("frame too large"))?;
    w.write_all(&len.to_be_bytes())?;
    w.write_all(payload)
}

/// Ok(None) means the peer closed cleanly between frames.
fn read_frame(r: &mut impl Read) -> io::Result<Option<Vec<u8>>> {
    let mut header = [0u8; 4];
    match r.read_exact(&mut header) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e),
    }
    let len = u32::from_be_bytes(header);
    if len > MAX_FRAME {
        return Err(io::Error::new(io::ErrorKind::InvalidData, format!("frame of {len} bytes")));
    }
    let mut payload = vec![0u8; len as usize];
    r.read_exact(&mut payload)?; // loops over partial reads for us
    Ok(Some(payload))
}

/// A writer that sends one byte per write call, slowly: the worst-case network.
struct Dribble(TcpStream);
impl Write for Dribble {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        thread::sleep(Duration::from_micros(200));
        self.0.write(&buf[..1])
    }
    fn flush(&mut self) -> io::Result<()> {
        self.0.flush()
    }
}

fn main() -> io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;

    let server = thread::spawn(move || -> io::Result<()> {
        let (mut conn, _) = listener.accept()?;
        while let Some(frame) = read_frame(&mut conn)? {
            println!("server got {} bytes: {:?}", frame.len(), String::from_utf8_lossy(&frame));
        }
        println!("server: peer closed");
        Ok(())
    });

    let mut client = Dribble(TcpStream::connect(addr)?);
    for msg in ["first", "", "a message\nwith a newline inside", "last"] {
        write_frame(&mut client, msg.as_bytes())?;
    }
    drop(client);
    server.join().unwrap()
}
```

Notice the empty message and the embedded newline both survive: a length prefix carries any bytes. Also note `MAX_FRAME`: without it, a peer could send a header claiming 4 GiB and make you allocate it.

## Typed messages on top of frames

Frames carry bytes; your program wants structs. Put a serializer between them. Here each frame holds one JSON-encoded message:

```rust
use serde::{Deserialize, Serialize};
use std::io::{self, BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Request {
    Add { a: i64, b: i64 },
    Echo { text: String },
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Response {
    Sum { value: i64 },
    Echo { text: String },
    Error { message: String },
}

fn main() -> io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;

    thread::spawn(move || -> io::Result<()> {
        let (stream, _) = listener.accept()?;
        let mut out = stream.try_clone()?;
        // JSON Lines: one JSON document per line (serde_json never emits raw newlines)
        for line in BufReader::new(stream).lines() {
            let reply = match serde_json::from_str::<Request>(&line?) {
                Ok(Request::Add { a, b }) => Response::Sum { value: a + b },
                Ok(Request::Echo { text }) => Response::Echo { text },
                Err(e) => Response::Error { message: e.to_string() },
            };
            writeln!(out, "{}", serde_json::to_string(&reply)?)?;
        }
        Ok(())
    });

    let stream = TcpStream::connect(addr)?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut writer = stream;
    let requests = [
        r#"{"type":"add","a":40,"b":2}"#,
        r#"{"type":"echo","text":"hi"}"#,
        r#"{"type":"divide","a":1}"#,
    ];
    for req in requests {
        writeln!(writer, "{req}")?;
        let mut line = String::new();
        reader.read_line(&mut line)?;
        let resp: Response = serde_json::from_str(&line)?;
        println!("{req:32} -> {resp:?}");
    }
    Ok(())
}
```

## Timeouts

By default `read` waits forever. A peer that connects and then goes silent (crashed, unplugged, or malicious) would hang that read for good. Always set timeouts on sockets that talk to the outside world:

```rust
use std::io::{ErrorKind, Read};
use std::net::{TcpListener, TcpStream};
use std::thread;
use std::time::{Duration, Instant};

fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;

    // A "client" that connects and then says nothing for a while.
    let silent = thread::spawn(move || {
        let _s = TcpStream::connect(addr).unwrap();
        thread::sleep(Duration::from_millis(600));
    });

    let (mut conn, _) = listener.accept()?;
    conn.set_read_timeout(Some(Duration::from_millis(250)))?;
    conn.set_write_timeout(Some(Duration::from_secs(5)))?;

    let start = Instant::now();
    let mut buf = [0u8; 16];
    match conn.read(&mut buf) {
        Ok(n) => println!("read {n} bytes"),
        // Unix reports WouldBlock, Windows TimedOut
        Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
            println!("timed out after {:?}, dropping the connection", start.elapsed());
        }
        Err(e) => return Err(e),
    }
    silent.join().unwrap();
    Ok(())
}
```

## Nagle's algorithm and small messages

By default TCP may hold back a small write for a few milliseconds hoping to combine it with the next one (Nagle's algorithm). For interactive protocols (games, chat, request/response), call `stream.set_nodelay(true)` to send small writes immediately, and batch your own writes with `BufWriter` instead.

:::exercise A key-value protocol
Implement a line-based server: `SET key value` stores a value and replies `OK`, `GET key` replies `VALUE <v>` or `NOT_FOUND`, anything else replies `ERR unknown command`. The client sends the commands in `main` and prints each reply.

```rust exercise
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;

fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;
    // spawn a server thread here

    let commands = ["SET lang rust", "GET lang", "GET missing", "SET port 7878", "GET port", "JUMP"];
    // connect, send each command with a newline, print each reply line
    Ok(())
}
```

```rust solution
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;

fn handle(line: &str, store: &mut HashMap<String, String>) -> String {
    let mut parts = line.splitn(3, ' ');
    match (parts.next(), parts.next(), parts.next()) {
        (Some("SET"), Some(k), Some(v)) => {
            store.insert(k.to_string(), v.to_string());
            "OK".into()
        }
        (Some("GET"), Some(k), None) => match store.get(k) {
            Some(v) => format!("VALUE {v}"),
            None => "NOT_FOUND".into(),
        },
        _ => "ERR unknown command".into(),
    }
}

fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;

    thread::spawn(move || -> std::io::Result<()> {
        let (stream, _) = listener.accept()?;
        let mut out = stream.try_clone()?;
        let mut store = HashMap::new();
        for line in BufReader::new(stream).lines() {
            writeln!(out, "{}", handle(&line?, &mut store))?;
        }
        Ok(())
    });

    let stream = TcpStream::connect(addr)?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut writer = stream;
    for cmd in ["SET lang rust", "GET lang", "GET missing", "SET port 7878", "GET port", "JUMP"] {
        writeln!(writer, "{cmd}")?;
        let mut reply = String::new();
        reader.read_line(&mut reply)?;
        println!("{cmd:14} -> {}", reply.trim_end());
    }
    Ok(())
}
```
:::

:::quiz
? A client calls `write_all(b"hello")` then `write_all(b"world")`. What can one `read` on the server return?
- Always `hello`
+ Any split: `hello`, `helloworld`, `hel`, and so on
- Always `helloworld`
> TCP preserves order, not message boundaries.

? Why is big-endian called network byte order?
+ Internet protocol headers and most network protocols send the most significant byte first
- Network cards are big-endian
- It is faster to send
> Convert with `to_be_bytes` / `from_be_bytes` explicitly.

? What does `read_exact` do when a read returns fewer bytes than needed?
+ Keeps reading until the buffer is full, or fails with `UnexpectedEof`
- Returns the partial data
- Pads the buffer with zeros
> That makes it the natural tool for length-prefixed frames.

? Why cap the length in a length-prefixed protocol?
- TCP cannot carry more than 1 MiB
+ A peer could announce a huge length and make you allocate gigabytes
- Big-endian numbers overflow
> Validate every length before allocating.
:::

:::checklist
- I can explain why TCP needs framing and name the two common schemes
- I can use `BufReader`/`BufWriter`, `lines`, `read_line`, `try_clone` and `flush`
- I can encode numbers in network byte order with `to_be_bytes`/`from_be_bytes`
- I can write and read length-prefixed frames with `read_exact` and a size limit
- I can set read and write timeouts and handle the timeout error kinds
:::
