---
title: HTTP from scratch
summary: HTTP/1.1 is text over a TCP socket. Parse request lines and headers, read bodies with Content-Length, write correct responses, route requests, serve JSON, support keep-alive, and write an HTTP client by hand.
nodes: HTTP | Request parsing | Building a web server
---

Every web framework from the Ecosystem section sits on top of what you will build here: a TCP listener that reads bytes in the HTTP format and writes bytes back. Once you have done it by hand, frameworks stop being magic.

## What goes over the wire

A browser and a server exchange plain text (for HTTP/1.1; HTTP/2 and 3 are binary but carry the same information). Click through a real exchange:

::viz[http-anatomy]

The rules you need:

- The request starts with a **request line**: `METHOD SP target SP version CRLF`, e.g. `GET /notes?limit=5 HTTP/1.1\r\n`.
- Then **header lines** `Name: value\r\n`. Names are case-insensitive. `Host` is required in HTTP/1.1.
- An **empty line** (`\r\n`) ends the headers.
- A **body** follows only if `Content-Length` (or `Transfer-Encoding: chunked`) says so. That is how the server knows where the body ends: framing again.
- The response mirrors it: a **status line** `HTTP/1.1 200 OK\r\n`, headers, empty line, body.

## A minimal server

```rust
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;

fn handle(stream: TcpStream) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut writer = stream;

    // 1. Request line
    let mut request_line = String::new();
    reader.read_line(&mut request_line)?;
    let mut parts = request_line.split_whitespace();
    let (method, path) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));

    // 2. Headers until the empty line (we skip them here)
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 || line == "\r\n" {
            break;
        }
    }

    // 3. Response
    let (status, body) = match (method, path) {
        ("GET", "/") => ("200 OK", "<h1>Hello from a hand-written server</h1>"),
        ("GET", "/health") => ("200 OK", "ok"),
        _ => ("404 Not Found", "nothing here"),
    };
    write!(
        writer,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )?;
    Ok(())
}

fn get(addr: std::net::SocketAddr, path: &str) -> std::io::Result<String> {
    let mut s = TcpStream::connect(addr)?;
    write!(s, "GET {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")?;
    let mut response = String::new();
    s.read_to_string(&mut response)?;
    Ok(response)
}

fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            thread::spawn(move || handle(stream));
        }
    });

    for path in ["/", "/missing"] {
        println!("--- GET {path}\n{}\n", get(addr, path)?);
    }
    Ok(())
}
```

Running this outside the Playground with a fixed port such as `127.0.0.1:8080`, you can open it in a real browser or with `curl -v`.

:::note
`Content-Length` counts **bytes**, not characters. `body.len()` on a `&str` is the byte length, which is exactly right; `body.chars().count()` would be wrong for non-ASCII text.
:::

## Parsing properly

A real server must read headers into a structure, handle case-insensitive names, read exactly `Content-Length` bytes of body, and reject malformed or oversized input. Here is a parser with limits, returning a typed `Request`:

```rust
use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, Read};

const MAX_HEADER_LINE: u64 = 8 * 1024;
const MAX_HEADERS: usize = 100;
const MAX_BODY: usize = 1024 * 1024;

#[derive(Debug)]
struct Request {
    method: String,
    path: String,
    query: HashMap<String, String>,
    headers: HashMap<String, String>, // names lowercased
    body: Vec<u8>,
}

fn bad(msg: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, msg.to_string())
}

fn read_line_limited(r: &mut impl BufRead) -> io::Result<String> {
    let mut line = String::new();
    let n = r.take(MAX_HEADER_LINE).read_line(&mut line)?;
    if n as u64 == MAX_HEADER_LINE && !line.ends_with('\n') {
        return Err(bad("header line too long"));
    }
    Ok(line.trim_end_matches(['\r', '\n']).to_string())
}

fn parse_request(r: &mut impl BufRead) -> io::Result<Option<Request>> {
    let line = read_line_limited(r)?;
    if line.is_empty() {
        return Ok(None); // connection closed (or an empty line between keep-alive requests)
    }
    let mut parts = line.splitn(3, ' ');
    let method = parts.next().ok_or_else(|| bad("no method"))?.to_string();
    let target = parts.next().ok_or_else(|| bad("no target"))?;
    let version = parts.next().ok_or_else(|| bad("no version"))?;
    if !version.starts_with("HTTP/1.") {
        return Err(bad("unsupported version"));
    }

    let (path, query_str) = target.split_once('?').unwrap_or((target, ""));
    let query = query_str
        .split('&')
        .filter(|p| !p.is_empty())
        .map(|p| {
            let (k, v) = p.split_once('=').unwrap_or((p, ""));
            (k.to_string(), v.to_string())
        })
        .collect();

    let mut headers = HashMap::new();
    loop {
        let line = read_line_limited(r)?;
        if line.is_empty() {
            break;
        }
        if headers.len() >= MAX_HEADERS {
            return Err(bad("too many headers"));
        }
        let (name, value) = line.split_once(':').ok_or_else(|| bad("malformed header"))?;
        headers.insert(name.trim().to_ascii_lowercase(), value.trim().to_string());
    }

    let len: usize = match headers.get("content-length") {
        Some(v) => v.parse().map_err(|_| bad("bad content-length"))?,
        None => 0,
    };
    if len > MAX_BODY {
        return Err(bad("body too large"));
    }
    let mut body = vec![0; len];
    r.read_exact(&mut body)?;

    Ok(Some(Request { method, path: path.to_string(), query, headers, body }))
}

fn main() {
    let raw = "POST /notes?draft=1&tag=net HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: 16\r\n\r\n{\"text\":\"hello\"}GET / HTTP/1.1\r\n";
    let mut reader = BufReader::new(raw.as_bytes());
    let req = parse_request(&mut reader).unwrap().unwrap();
    println!("{} {} query={:?}", req.method, req.path, req.query);
    println!("headers: {:?}", req.headers.get("content-type"));
    println!("body: {}", String::from_utf8_lossy(&req.body));

    let broken = "GET / HTTP/1.1\r\nNoColonHere\r\n\r\n";
    println!("{:?}", parse_request(&mut BufReader::new(broken.as_bytes())).unwrap_err());
}
```

Notice the body is exactly 16 bytes, as `Content-Length` said. The `GET / ...` right after it is the start of the *next* request on the same connection, left in the reader for the next call. That is keep-alive, and it is why reading "until the socket closes" or "a bit more than needed" would corrupt the stream.

## A small JSON API with keep-alive

Putting it together: a router, JSON responses with serde, a shared in-memory store, and a connection loop that serves several requests per connection (`Connection: keep-alive` is the default in HTTP/1.1).

```rust
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread;

#[derive(Serialize, Clone)]
struct Note { id: u32, text: String }

#[derive(Deserialize)]
struct NewNote { text: String }

#[derive(Default)]
struct Db { notes: Vec<Note> }

struct Request { method: String, path: String, headers: HashMap<String, String>, body: Vec<u8> }

fn parse(r: &mut impl BufRead) -> io::Result<Option<Request>> {
    let mut line = String::new();
    if r.read_line(&mut line)? == 0 {
        return Ok(None);
    }
    let mut it = line.split_whitespace();
    let (method, path) = (it.next().unwrap_or("").to_string(), it.next().unwrap_or("").to_string());
    let mut headers = HashMap::new();
    loop {
        let mut h = String::new();
        r.read_line(&mut h)?;
        let h = h.trim_end();
        if h.is_empty() { break; }
        if let Some((k, v)) = h.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    let len = headers.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0usize).min(1 << 20);
    let mut body = vec![0; len];
    r.read_exact(&mut body)?;
    Ok(Some(Request { method, path, headers, body }))
}

fn respond(w: &mut impl Write, status: &str, body: &str, keep_alive: bool) -> io::Result<()> {
    write!(w, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: {}\r\n\r\n{body}",
        body.len(), if keep_alive { "keep-alive" } else { "close" })?;
    w.flush()
}

fn route(req: &Request, db: &Mutex<Db>) -> (&'static str, String) {
    let segments: Vec<&str> = req.path.trim_matches('/').split('/').collect();
    match (req.method.as_str(), segments.as_slice()) {
        ("GET", ["notes"]) => ("200 OK", serde_json::to_string(&db.lock().unwrap().notes).unwrap()),
        ("GET", ["notes", id]) => {
            let id: u32 = match id.parse() { Ok(i) => i, Err(_) => return ("400 Bad Request", r#"{"error":"bad id"}"#.into()) };
            match db.lock().unwrap().notes.iter().find(|n| n.id == id) {
                Some(n) => ("200 OK", serde_json::to_string(n).unwrap()),
                None => ("404 Not Found", r#"{"error":"no such note"}"#.into()),
            }
        }
        ("POST", ["notes"]) => match serde_json::from_slice::<NewNote>(&req.body) {
            Ok(new) => {
                let mut db = db.lock().unwrap();
                let note = Note { id: db.notes.len() as u32 + 1, text: new.text };
                db.notes.push(note.clone());
                ("201 Created", serde_json::to_string(&note).unwrap())
            }
            Err(e) => ("422 Unprocessable Content", serde_json::json!({ "error": e.to_string() }).to_string()),
        },
        (_, ["notes", ..]) => ("405 Method Not Allowed", r#"{"error":"method not allowed"}"#.into()),
        _ => ("404 Not Found", r#"{"error":"no route"}"#.into()),
    }
}

fn serve(stream: TcpStream, db: Arc<Mutex<Db>>) -> io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut writer = stream;
    let mut served = 0;
    while let Some(req) = parse(&mut reader)? {
        let keep_alive = req.headers.get("connection").map(|v| !v.eq_ignore_ascii_case("close")).unwrap_or(true);
        let (status, body) = route(&req, &db);
        respond(&mut writer, status, &body, keep_alive)?;
        served += 1;
        if !keep_alive { break; }
    }
    println!("  (server: connection closed after {served} request(s))");
    Ok(())
}

fn main() -> io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;
    let db = Arc::new(Mutex::new(Db::default()));
    thread::spawn(move || {
        for s in listener.incoming().flatten() {
            let db = Arc::clone(&db);
            thread::spawn(move || serve(s, db));
        }
    });

    // One connection, four pipelined requests; the last one asks to close.
    let mut conn = TcpStream::connect(addr)?;
    let body = r#"{"text":"sockets are files"}"#;
    write!(conn, "POST /notes HTTP/1.1\r\nHost: x\r\nContent-Length: {}\r\n\r\n{body}", body.len())?;
    write!(conn, "GET /notes/1 HTTP/1.1\r\nHost: x\r\n\r\n")?;
    write!(conn, "DELETE /notes/1 HTTP/1.1\r\nHost: x\r\n\r\n")?;
    write!(conn, "GET /notes HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")?;
    let mut all = String::new();
    conn.read_to_string(&mut all)?;
    for resp in all.split("HTTP/1.1 ").filter(|s| !s.is_empty()) {
        let status = resp.lines().next().unwrap_or("");
        let body = resp.split("\r\n\r\n").nth(1).unwrap_or("");
        println!("{status:28} {body}");
    }
    Ok(())
}
```

## Status codes you will use

| Code | Meaning | When |
|---|---|---|
| 200 OK | Success | Reads and updates |
| 201 Created | A resource was created | Successful POST |
| 204 No Content | Success, empty body | DELETE |
| 301 / 308 | Moved permanently | Redirects (`Location` header) |
| 400 Bad Request | Malformed request | Parse errors |
| 401 / 403 | Not authenticated / not allowed | Auth |
| 404 Not Found | No such resource | Unknown path or id |
| 405 Method Not Allowed | Path exists, method does not | `DELETE /health` |
| 413 Content Too Large | Body over your limit | Oversized uploads |
| 422 Unprocessable Content | Well-formed but invalid data | JSON that fails validation |
| 429 Too Many Requests | Rate limited | Add `Retry-After` |
| 500 / 503 | Server error / temporarily unavailable | Bugs, overload |

## What a production server adds

Your hand-written server is correct for the cases it handles, but real HTTP has many more: chunked transfer encoding, `Expect: 100-continue`, pipelining limits, header size limits per spec, request smuggling defences, compression, TLS, HTTP/2 multiplexing. That is why production code uses `hyper` (directly or through Axum). Now you know what it does for you.

:::exercise Add a DELETE route
Extend the JSON API: `DELETE /notes/<id>` removes the note and replies `204 No Content` with an empty body, or `404` if it does not exist. Copy the server above as your starting point and test with pipelined requests: create two notes, delete note 1, delete it again, list notes.

```rust exercise
fn main() {
    // Start from the keep-alive JSON API above and add the DELETE arm to `route`.
}
```

```rust solution
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread;

#[derive(Serialize, Clone)]
struct Note { id: u32, text: String }
#[derive(Deserialize)]
struct NewNote { text: String }
#[derive(Default)]
struct Db { notes: Vec<Note>, next: u32 }
struct Request { method: String, path: String, headers: HashMap<String, String>, body: Vec<u8> }

fn parse(r: &mut impl BufRead) -> io::Result<Option<Request>> {
    let mut line = String::new();
    if r.read_line(&mut line)? == 0 { return Ok(None); }
    let mut it = line.split_whitespace();
    let (method, path) = (it.next().unwrap_or("").to_string(), it.next().unwrap_or("").to_string());
    let mut headers = HashMap::new();
    loop {
        let mut h = String::new();
        r.read_line(&mut h)?;
        let h = h.trim_end();
        if h.is_empty() { break; }
        if let Some((k, v)) = h.split_once(':') { headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string()); }
    }
    let len = headers.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0usize).min(1 << 20);
    let mut body = vec![0; len];
    r.read_exact(&mut body)?;
    Ok(Some(Request { method, path, headers, body }))
}

fn route(req: &Request, db: &Mutex<Db>) -> (&'static str, String) {
    let seg: Vec<&str> = req.path.trim_matches('/').split('/').collect();
    match (req.method.as_str(), seg.as_slice()) {
        ("GET", ["notes"]) => ("200 OK", serde_json::to_string(&db.lock().unwrap().notes).unwrap()),
        ("POST", ["notes"]) => match serde_json::from_slice::<NewNote>(&req.body) {
            Ok(n) => {
                let mut db = db.lock().unwrap();
                db.next += 1;
                let note = Note { id: db.next, text: n.text };
                db.notes.push(note.clone());
                ("201 Created", serde_json::to_string(&note).unwrap())
            }
            Err(e) => ("422 Unprocessable Content", serde_json::json!({ "error": e.to_string() }).to_string()),
        },
        ("DELETE", ["notes", id]) => {
            let Ok(id) = id.parse::<u32>() else { return ("400 Bad Request", r#"{"error":"bad id"}"#.into()) };
            let mut db = db.lock().unwrap();
            let before = db.notes.len();
            db.notes.retain(|n| n.id != id);
            if db.notes.len() < before { ("204 No Content", String::new()) } else { ("404 Not Found", r#"{"error":"no such note"}"#.into()) }
        }
        _ => ("404 Not Found", r#"{"error":"no route"}"#.into()),
    }
}

fn serve(stream: TcpStream, db: Arc<Mutex<Db>>) -> io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut w = stream;
    while let Some(req) = parse(&mut reader)? {
        let close = req.headers.get("connection").is_some_and(|v| v.eq_ignore_ascii_case("close"));
        let (status, body) = route(&req, &db);
        write!(w, "HTTP/1.1 {status}\r\nContent-Length: {}\r\n\r\n{body}", body.len())?;
        if close { break; }
    }
    Ok(())
}

fn main() -> io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;
    let db = Arc::new(Mutex::new(Db::default()));
    thread::spawn(move || {
        for s in listener.incoming().flatten() {
            let db = Arc::clone(&db);
            thread::spawn(move || serve(s, db));
        }
    });

    let mut c = TcpStream::connect(addr)?;
    for text in ["first", "second"] {
        let body = format!(r#"{{"text":"{text}"}}"#);
        write!(c, "POST /notes HTTP/1.1\r\nContent-Length: {}\r\n\r\n{body}", body.len())?;
    }
    write!(c, "DELETE /notes/1 HTTP/1.1\r\n\r\n")?;
    write!(c, "DELETE /notes/1 HTTP/1.1\r\n\r\n")?;
    write!(c, "GET /notes HTTP/1.1\r\nConnection: close\r\n\r\n")?;
    let mut all = String::new();
    c.read_to_string(&mut all)?;
    for resp in all.split("HTTP/1.1 ").filter(|s| !s.is_empty()) {
        println!("{:24} {}", resp.lines().next().unwrap_or(""), resp.split("\r\n\r\n").nth(1).unwrap_or(""));
    }
    Ok(())
}
```
:::

:::quiz
? How does an HTTP/1.1 server know where a request's headers end?
+ At the first empty line (`\r\n\r\n`)
- When the connection closes
- After a fixed number of bytes
> Then `Content-Length` tells it how many body bytes follow.

? What does `Content-Length` count?
+ Bytes of the body
- Characters of the body
- Lines of the body
> For UTF-8 text with non-ASCII characters these differ.

? With keep-alive, what is left in the buffered reader after reading a body of exactly `Content-Length` bytes?
+ Possibly the beginning of the next request on the same connection
- Nothing; the connection always closes
- The response
> Reading more than `Content-Length` would swallow the next request.

? Which status code fits valid JSON that fails validation?
- 400
+ 422
- 500
> 400 is for malformed requests; 422 for well-formed but semantically invalid ones.
:::

:::checklist
- I can describe the request line, headers, blank line and body of HTTP/1.1
- I can write a TCP server that parses requests and writes correct responses with Content-Length
- I can parse headers case-insensitively, read bodies with `read_exact`, and enforce size limits
- I can route by method and path and return JSON with appropriate status codes
- I can support keep-alive and explain what a production HTTP library adds
:::
