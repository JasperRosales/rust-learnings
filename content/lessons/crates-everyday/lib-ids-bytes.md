---
title: IDs and encodings
summary: uuid for identifiers, base64 for compact text, percent-encoding for URLs, and the bytes crate for cheap shared buffers.
nodes: UUID | Base64 | Bytes | Encodings
---

Programs constantly shuttle data across boundaries that only accept text: URLs, JSON, headers, file names, config files. And they constantly need identifiers: session tokens, request IDs, database keys. This lesson covers the three everyday crates for that job — **uuid**, **base64**, and **percent-encoding** — plus **bytes**, the buffer type that sits underneath most network and serialization code.

## UUID: identifiers without a coordinator

**uuid** generates and represents UUIDs (RFC 9562, formerly RFC 4122) — 128-bit values designed to be unique without anyone handing them out. The type is `Uuid`, and the workhorse is a random **version 4** UUID:

```toml
# Cargo.toml — version constructors are behind features
[dependencies]
uuid = { version = "1", features = ["v4"] }
```

```rust
use uuid::Uuid;

fn main() {
    let id = Uuid::new_v4();

    // Default Display: lowercase, hyphenated — the canonical form
    println!("display: {}", id);
    println!("to_string: {}", id.to_string());

    // Other standard string formats
    println!("simple: {}", id.simple()); // no hyphens
    println!("urn:    {}", id.urn());    // urn:uuid:...
    println!("braced: {}", id.braced()); // {...}

    // Bytes + other bases
    println!("hex:    {:x}", id.as_u128());
}
```

Run it a few times: every value is different, and it prints something like `fb4f8ff5-7b07-4bdb-a991-23b1f0575c53`. Same bytes, four renderings — `to_string()` and `{}` both give the canonical hyphenated lowercase form, `simple()` strips the hyphens (compact, still unambiguous), and `urn()` adds the `urn:uuid:` prefix used in XML and some protocols.

:::note
The constructors are feature-gated: `new_v4` needs `features = ["v4"]`, `new_v7` needs `"v7"`, and so on. A bare `uuid = "1"` compiles the `Uuid` type but none of the generators, and you get a confusing "function not found" error.
:::

### Versions, parsing, and constants

"Version" here is a real field inside the UUID: it records *how* the value was made.

| Version | Made from | Constructor | Typical use |
|---|---|---|---|
| v1 | Timestamp + node id | `new_v1` (needs a `Timestamp` and node id) | legacy distributed systems |
| v3 | MD5 hash of namespace + name | `new_v3` | deterministic IDs (prefer v5) |
| v4 | 122 random bits | `new_v4()` | the default: tokens, request IDs |
| v5 | SHA-1 hash of namespace + name | `new_v5` | deterministic IDs from a name |
| v7 | Unix milliseconds + random tail | `new_v7` / `now_v7` | sortable DB keys (see below) |

Parsing is fallible, so it returns a `Result`:

```rust
use uuid::{uuid, Uuid};

fn main() {
    // Parse from text: Result<Uuid, Error>
    match Uuid::parse_str("67e55044-10b1-426f-9247-bb680e5fe0c8") {
        Ok(id) => println!("parsed: {}", id),
        Err(e) => println!("bad input: {e}"),
    }

    match Uuid::parse_str("not-a-uuid") {
        Ok(id) => println!("parsed: {}", id),
        Err(e) => println!("bad input: {e}"), // says which char at which index
    }

    // The nil UUID: all zero bits — a legitimate "no id yet" value
    println!("nil: {}", Uuid::nil());
    println!("nil is zero: {}", Uuid::nil().as_u128() == 0);

    // Compile-time constant from a fixed string (checked when you build)
    const API_NAMESPACE: Uuid = uuid!("67e55044-10b1-426f-9247-bb680e5fe0c8");
    println!("const: {}", API_NAMESPACE);
}
```

The parse error is a `uuid::Error`; its `Display` form points at the first offending character and its index, which is usually all you need in a `map_err`. The `uuid!` macro parses a literal at compile time — a typo is a build error, not a runtime panic — and the result is a `const`, usable where runtime values can't go.

### Version 7: time-sortable IDs

Version 7 puts the current time (Unix milliseconds, big-endian) in the leading 48 bits, then random bits after. Two consequences:

- IDs created later **compare greater** as strings/bytes, so lexicographic order is chronological order — ideal for database primary keys and index locality.
- You still get ~74 random bits, so concurrent generators don't collide.

```toml
# Cargo.toml
[dependencies]
uuid = { version = "1", features = ["v4", "v7"] }
```

```rust norun nocheck
// needs features = ["v4", "v7"]
use uuid::{NoContext, Timestamp, Uuid};

fn main() {
    // Explicit: build the timestamp yourself
    let ts = Timestamp::now(NoContext);
    let a = Uuid::new_v7(ts);

    // Shorthand: same thing in one call
    let b = Uuid::now_v7();

    println!("a = {a}");
    println!("b = {b}");
    // The first 12 hex digits are the unix-ms timestamp, so
    // sorting the strings sorts by creation time:
    let mut ids = vec![b, a];
    ids.sort();
    println!("sorted: {ids:?}");
}
```

`NoContext` says "don't add a counter/node id" — for a single process that's fine. If two v7 IDs land in the same millisecond they differ in the random tail; only at extreme rates (many IDs per millisecond, ordering that matters within the millisecond) do you reach for a `Context` with a counter.

## Base64: binary as text

**base64** encodes arbitrary bytes using only 64 safe ASCII characters. It exists because many channels (JSON strings, HTTP headers, old email) are text-only. The crate is organized around **engines**: a zero-cost configuration of alphabet and padding that you pick once and reuse.

```rust
use base64::{engine::general_purpose, Engine as _};

fn main() {
    let text = b"many hands make light work?";

    // Encode bytes -> String, decode back
    let encoded = general_purpose::STANDARD.encode(text);
    println!("encoded: {encoded}");
    let decoded = general_purpose::STANDARD.decode(&encoded).unwrap();
    println!("decoded: {}", String::from_utf8(decoded).unwrap());

    // Padding is optional
    println!("no pad:  {}", general_purpose::STANDARD_NO_PAD.encode(text));
}
```

The `Engine as _` import brings the `encode`/`decode` methods into scope; which engine you *call them on* decides the alphabet and padding.

| Engine | Alphabet | Padding | Typical use |
|---|---|---|---|
| `STANDARD` | `A–Z a–z 0–9 + /` | `=` | the default; headers, config |
| `STANDARD_NO_PAD` | same | none | compact storage, length known elsewhere |
| `URL_SAFE` | `A–Z a–z 0–9 - _` | `=` | URLs (query values) |
| `URL_SAFE_NO_PAD` | `A–Z a–z 0–9 - _` | none | URLs, file names, tokens (JWT style) |

`STANDARD` and `URL_SAFE` differ only in two characters — `+`/`/` vs `-`/`_` — but that's exactly what matters in a URL, where `+` means "space" and `/` means "path separator":

```rust
use base64::{engine::general_purpose, Engine as _};

fn main() {
    let bytes = [0xfb, 0xff, 0xbf]; // forces both special chars

    let std = general_purpose::STANDARD.encode(bytes);
    let url = general_purpose::URL_SAFE.encode(bytes);
    println!("standard: {std}");
    println!("url-safe: {url}");

    // Round-trip: decode with the same engine you encoded with
    let back = general_purpose::URL_SAFE.decode(&url).unwrap();
    println!("round-trip ok: {}", back == bytes);
}
```

Run it: the standard form is `+/+/`, the URL-safe form is `-_-_` — same bytes, different alphabet.

:::note
Base64 inflates data by ~4/3 (three bytes become four characters), and the `=` padding is awkward in URLs and file names — it needs escaping in query strings and is illegal on some filesystems. That's why tokens and URL parameters use `URL_SAFE_NO_PAD`: no `+`, `/`, or `=` ever appears.
:::

### When decode fails

`decode` returns `Result<Vec<u8>, DecodeError>`, and the error tells you precisely what was wrong:

| Variant | Meaning |
|---|---|
| `InvalidByte(offset, byte)` | a character outside the engine's alphabet, at that offset |
| `InvalidPadding` | length not legal for the engine (e.g. `len % 4 != 0` when padding is required), or `=` where the engine allows none |
| `InvalidLastSymbol(..)` | trailing bits of the last character are non-zero — corrupted input, not just badly padded |
| `InvalidLength(..)` | impossible total length for any base64 layout |

```rust
use base64::{engine::general_purpose, Engine as _};

fn main() {
    // '-' is not in the STANDARD alphabet
    match general_purpose::STANDARD.decode("-_-_") {
        Ok(_) => unreachable!(),
        Err(e) => println!("wrong alphabet: {e}"),
    }

    // 'abc' has length 3 — STANDARD needs a multiple of 4
    match general_purpose::STANDARD.decode("abc") {
        Ok(_) => unreachable!(),
        Err(e) => println!("bad length: {e}"),
    }

    // The same input is fine under URL_SAFE
    println!("url-safe ok: {:?}", general_purpose::URL_SAFE.decode("-_-_"));

    // Trailing bits set: 'Z' decodes with spare bits in the last symbol
    match general_purpose::STANDARD_NO_PAD.decode("ZhZ") {
        Ok(_) => unreachable!(),
        Err(e) => println!("last symbol: {e}"),
    }
}
```

The first failure prints `Invalid symbol 45, offset 0.` (45 is the ASCII code for `-`), and the length failure prints `Invalid padding` — note the Display strings talk about *symbols* and *padding*, not "characters", because base64 thinks in 6-bit groups. The fix for alphabet mismatch is almost always "decode with the engine you encoded with".

## Percent-encoding: data inside URLs

Where base64 is "any bytes as text", percent-encoding is "text that survives inside a URL". Reserved characters (`&`, `=`, `/`, spaces, non-ASCII, ...) become `%XX` byte escapes. The **percent-encoding** crate is not part of the checker or the Playground, so this block is reference-only — copy it into your own project with `percent-encoding = "2"` in `Cargo.toml`.

```rust norun nocheck
// Cargo.toml: percent-encoding = "2"
use percent_encoding::{
    utf8_percent_encode, percent_decode_str, AsciiSet, CONTROLS, NON_ALPHANUMERIC,
};

fn main() {
    // Encode a query value: safest is "everything except alphanumerics"
    let raw = "search?q=hello world&lang=en";
    let encoded = utf8_percent_encode(raw, NON_ALPHANUMERIC).to_string();
    println!("encoded: {encoded}"); // search%3Fq%3Dhello%20world%26lang%3Den

    // Decode back: bytes -> Result<String, Utf8Error>
    let decoded: String = percent_decode_str(&encoded).decode_utf8().unwrap().into();
    println!("decoded: {decoded}");
    assert_eq!(decoded, raw);

    // Custom sets: start from CONTROLS, then add/remove characters
    const PATH_SET: &AsciiSet = &CONTROLS.add(b' ').remove(b'/');
    let path = utf8_percent_encode("a b/c", PATH_SET).to_string();
    println!("path:    {path}"); // a%20b/c — space escaped, slash kept
}
```

The set is the encoder's configuration: which bytes to escape. The building blocks:

| Fragment | Meaning |
|---|---|
| `NON_ALPHANUMERIC` | escape everything except `A–Z a–z 0–9` — maximally safe |
| `CONTROLS` | the C0 control characters (and space) that URLs can't carry |
| `AsciiSet::add(byte)` | also escape this byte |
| `AsciiSet::remove(byte)` | stop escaping this byte (only safe if the context allows it) |
| `set.fragment()` | derived set matching how a URL fragment is parsed |

`percent_decode_str` returns raw bytes; `.decode_utf8()` turns them into a `Result<Cow<str>, Utf8Error>` because the decoded bytes might not be valid UTF-8. If you're building whole URLs rather than encoding one component, also look at the **url** crate, which uses these sets internally.

## Bytes: cheap shared buffers

**bytes** provides `Bytes` and `BytesMut` — the buffer types used by tokio, hyper, and most of the async ecosystem. The problem they solve: network code constantly hands big buffers around, and you don't want a deep copy every time someone needs to keep a piece.

`Bytes` is a handle into a shared, immutable allocation. Cloning is refcount bumping (O(1), no data copied), and `slice` produces another view into the *same* memory:

```rust
use bytes::Bytes;

fn main() {
    let buf = Bytes::from(vec![10, 20, 30, 40, 50, 60]);

    // Zero-copy slice: shares memory with buf, no copy
    let view = buf.slice(2..5);
    println!("view:   {:?}", view.iter().collect::<Vec<_>>()); // [30, 40, 50]
    println!("shares: {}", view.as_ptr() >= buf.as_ptr());

    // Clone is O(1) — refcount, not memcpy
    let handles: Vec<Bytes> = (0..3).map(|_| view.clone()).collect();
    for h in &handles {
        println!("handle len {} first {}", h.len(), h[0]);
    }

    // All views see the same bytes; equality compares contents
    println!("equal: {}", handles[0] == handles[2]);
    println!("len preserved: {}", buf.len() == 6);
}
```

```toml
# Cargo.toml
[dependencies]
bytes = "1"
```

The mental model is "an `Arc` over a byte range": the original allocation is freed when the *last* handle (including slices) drops. You cannot mutate a `Bytes` — that's what keeps sharing safe and cheap.

:::note
Use `Bytes` when many owners read the same bytes: request/response bodies, broadcast frames, cached payloads. Use plain `Vec<u8>` when one owner builds and consumes a buffer — `Bytes` adds a refcount and indirection you don't need there.
:::

### `BytesMut` and the `Buf`/`BufMut` traits

`BytesMut` is the growable, writable counterpart. The `BufMut` trait gives it typed "put" methods, and `Buf` gives readers typed "get" methods — a little endian-aware cursor protocol:

```rust
use bytes::{Buf, BufMut, Bytes, BytesMut};

fn main() {
    // with_capacity pre-allocates; put_* writes, advancing the cursor
    // (recent bytes versions also accept BytesMut::with(n) as an alias)
    let mut out = BytesMut::with_capacity(64);
    out.put_u16(0x0102);                 // big-endian u16
    out.put_slice(b"hi");
    out.put_u32(0x0000_00ff);
    println!("filled {} bytes", out.len());

    // freeze() converts BytesMut -> Bytes in O(1): no copy, shared allocation
    let frozen: Bytes = out.freeze();
    println!("frozen: {:?}", frozen);

    // Reading back through Buf
    let mut r = frozen.clone();
    let a = r.get_u16();
    let tag = r.copy_to_bytes(2);
    let b = r.get_u32();
    println!("u16={a:#06x} tag={tag:?} u32={b:#x}");
}
```

`freeze()` is the bridge between the mutable and shared worlds: cheap, and exactly what a server does after assembling a response frame it is about to hand to several tasks. There's also `BytesMut::reader()` and `.writer()`, which adapt a buffer to `std::io::{Read, Write}` so you can use it with APIs that expect IO traits (`write_all`, serde's JSON writer, compression streams) without copying.

## Choosing an encoding

| You have / need | Reach for |
|---|---|
| A unique identifier with no coordination | `Uuid::new_v4()` |
| A DB primary key that sorts by time | `Uuid::now_v7()` (feature `v7`) |
| A stable ID derived from a name | `Uuid::new_v5(namespace, name)` |
| Arbitrary bytes as text (headers, JSON fields) | base64 `STANDARD` |
| Bytes inside a URL, file name, or token | base64 `URL_SAFE_NO_PAD` |
| Text inside a URL component | `percent_encoding` with a tight `AsciiSet` |
| Hex (verbose but debuggable, safe everywhere) | `{:x}` on `as_u128`, or the `hex` crate |
| Zero-copy shared byte buffers | `bytes::Bytes` / `BytesMut` |

For putting typed structs *into* those byte buffers and back, that's serde's job — see the [serde](#/learn/eco-serde) lesson.

---

:::exercise Opaque tokens
Session tokens are often "a random UUID, made opaque". Build one: generate a UUID v4, take its 16 raw bytes with `as_bytes()`, encode them with `URL_SAFE_NO_PAD`, and print the token. Then decode the token back and verify you recover exactly the original 16 bytes.

```rust exercise norun
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use uuid::Uuid;

fn make_token() -> (String, [u8; 16]) {
    // generate a v4 UUID, return (token string, original bytes)
    todo!()
}

fn main() {}
```

```rust solution
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use uuid::Uuid;

fn make_token() -> (String, [u8; 16]) {
    let id = Uuid::new_v4();
    let raw: [u8; 16] = *id.as_bytes();
    (URL_SAFE_NO_PAD.encode(raw), raw)
}

fn main() {
    let (token, raw) = make_token();
    println!("token: {token}");

    // No '=' padding, no '+' or '/' — safe in URLs and cookies
    let decoded = URL_SAFE_NO_PAD.decode(&token).unwrap();
    assert_eq!(decoded, raw);
    println!("round-trip ok: {} bytes", decoded.len());
}
```

A v4 UUID is 16 bytes, so the token is always 22 characters (16 bytes → 22 base64 symbols, no padding). Random per call — the printed value will differ every run.
:::

:::quiz
? Which base64 engine should you use for a token that appears in a URL query parameter?
+ `URL_SAFE_NO_PAD`
- `STANDARD`
- `STANDARD_NO_PAD`
> `STANDARD` emits `+`, `/`, and `=`, which are hostile to URLs; the URL-safe alphabet plus no padding avoids all three.

? What does `Uuid::parse_str("hello")` return?
+ `Err` — a `uuid::Error` describing the first invalid character
- A nil UUID
- It panics
> Parsing is fallible and returns `Result`; only the `uuid!` macro checks at compile time, and it fails the build instead.

? Why is `now_v7()` a good fit for database primary keys?
+ The leading 48 bits are the unix timestamp in ms, so lexicographic order matches creation order
- It is shorter than v4
- It is guaranteed globally unique across data centers
> Time-ordered keys keep index inserts local and make range scans by time natural; uniqueness still comes from the random tail.

? What does `Bytes::slice(2..5)` do with the underlying data?
+ Nothing — it returns a view sharing the same allocation
- Copies bytes 2..5 into a new allocation
- Consumes the original buffer
> `Bytes` is a refcounted handle over a byte range; slicing just narrows the range, the data is copied never.
:::

:::checklist
- I can generate UUIDs (`new_v4`, `now_v7`), format them (`simple`, `urn`), and parse them with `parse_str`
- I know which uuid version fits which job, and which Cargo feature each needs
- I can pick the right base64 engine and explain why `URL_SAFE_NO_PAD` for tokens and URLs
- I can read a `DecodeError` and fix the engine or the input
- I can percent-encode a URL component and build a custom `AsciiSet`
- I can share byte buffers cheaply with `Bytes` and build frames with `BytesMut` + `Buf`/`BufMut`
:::
