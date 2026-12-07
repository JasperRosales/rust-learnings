---
title: Documenting with rustdoc
summary: Write documentation that lives next to the code, is tested on every cargo test, and is published to docs.rs. Doc comments, the standard sections, doctests, intra-doc links and crate-level docs.
nodes: Documenting with rustdoc
---

`rustdoc` turns comments into a searchable HTML site with the same layout as the standard library docs. Every crate published to crates.io gets its documentation built on **docs.rs** automatically.

```bash
$ cargo doc --open            # your crate's docs plus all dependencies, in the browser
$ cargo doc --no-deps         # just your crate
$ cargo test --doc            # run the examples in your docs
```

## Doc comments

| Syntax | Documents |
|---|---|
| `/// text` | The item that follows (function, struct, field, variant...) |
| `//! text` | The enclosing item, usually the crate (top of `lib.rs`) or a module |

They are Markdown: headings, lists, links, tables and code blocks all work.

```rust
//! # tinyframe
//!
//! Length-prefixed framing for byte streams such as TCP connections.
//! Start with [`Encoder`] and [`decode`].

/// Maximum payload size accepted by [`decode`], in bytes.
pub const MAX_FRAME: usize = 64 * 1024;

/// Writes frames: a big-endian `u32` length followed by the payload.
///
/// # Examples
///
/// ```
/// # use tinyframe::Encoder;
/// let mut enc = Encoder::new();
/// enc.push(b"ping");
/// assert_eq!(enc.bytes(), &[0, 0, 0, 4, b'p', b'i', b'n', b'g']);
/// ```
#[derive(Default)]
pub struct Encoder {
    buf: Vec<u8>,
}

impl Encoder {
    /// Creates an empty encoder.
    pub fn new() -> Self {
        Self::default()
    }

    /// Appends one frame.
    ///
    /// # Panics
    ///
    /// Panics if `payload` is longer than [`MAX_FRAME`].
    pub fn push(&mut self, payload: &[u8]) {
        assert!(payload.len() <= MAX_FRAME, "frame too large");
        self.buf.extend_from_slice(&(payload.len() as u32).to_be_bytes());
        self.buf.extend_from_slice(payload);
    }

    /// The encoded bytes so far.
    pub fn bytes(&self) -> &[u8] {
        &self.buf
    }
}

/// Splits one complete frame off the front of `buf`.
///
/// Returns `Ok(None)` when more bytes are needed, and the payload plus the
/// remaining bytes when a frame is complete.
///
/// # Errors
///
/// Returns [`FrameError::TooLarge`] if the header announces more than [`MAX_FRAME`] bytes.
pub fn decode(buf: &[u8]) -> Result<Option<(&[u8], &[u8])>, FrameError> {
    let Some(header) = buf.get(..4) else { return Ok(None) };
    let len = u32::from_be_bytes(header.try_into().unwrap()) as usize;
    if len > MAX_FRAME {
        return Err(FrameError::TooLarge(len));
    }
    Ok(buf.get(4..4 + len).map(|body| (body, &buf[4 + len..])))
}

/// Errors returned by [`decode`].
#[derive(Debug, PartialEq)]
pub enum FrameError {
    /// The length header exceeds [`MAX_FRAME`]; the connection should be closed.
    TooLarge(usize),
}

fn main() {
    let mut e = Encoder::new();
    e.push(b"hello");
    println!("{:?}", decode(e.bytes()));
    println!("{:?}", decode(&[0, 0, 0, 9, 1]));
    println!("{:?}", decode(&[0xff, 0, 0, 0]));
}
```

(The `main` at the bottom exists only so the example runs on this page.)

## The standard sections

The Rust API guidelines use these headings so readers know where to look:

| Section | When |
|---|---|
| `# Examples` | Always, for public items. The single most useful part of any docs |
| `# Errors` | Functions returning `Result`: which errors, and when |
| `# Panics` | Any way the function can panic |
| `# Safety` | Every `unsafe fn`: what the caller must guarantee |

The first line (up to the first blank line) is the **summary** shown in module listings and search results; keep it to one sentence.

## Doctests

Code blocks in doc comments are compiled and run by `cargo test`. Documentation that does not compile fails the build, so examples never go stale.

- Lines starting with `# ` run but are hidden from readers (setup, imports).
- Use `?` in examples; rustdoc wraps them in a function returning `Result` if you end with `Ok::<(), MyError>(())`.
- Annotations on the code fence change behaviour:

| Word after the opening fence | Behaviour |
|---|---|
| nothing, or `rust` | Compile and run |
| `no_run` | Compile only (for examples that open sockets or files) |
| `should_panic` | Must panic |
| `compile_fail` | Must fail to compile: great for showing what the API prevents |
| `ignore` | Skip (avoid; prefer `no_run`) |
| `text` | Not code at all |

```rust nocheck
/// Connects to a chat server.
///
/// ```no_run
/// # fn main() -> std::io::Result<()> {
/// let conn = tinychat::connect("127.0.0.1:7878")?;
/// # Ok(())
/// # }
/// ```
///
/// A connection cannot be shared mutably between threads:
///
/// ```compile_fail
/// let conn = tinychat::connect("127.0.0.1:7878").unwrap();
/// std::thread::spawn(|| conn.send("hi"));
/// ```
pub fn connect(addr: &str) -> std::io::Result<Connection> { /* ... */ }
```

## Intra-doc links

Put an item's path in square brackets and rustdoc links to it, checking that it exists:

```rust nocheck
/// Wraps a [`TcpStream`](std::net::TcpStream). See also [`Encoder::push`],
/// [`crate::decode`], and the [`MAX_FRAME`] limit.
```

Broken links produce warnings. Turn them, and missing docs, into errors in CI:

```rust nocheck
#![deny(missing_docs)]
#![deny(rustdoc::broken_intra_doc_links)]
```

## Crate-level docs and README

Many crates reuse the README as the crate's front page so they never drift apart:

```rust nocheck
#![doc = include_str!("../README.md")]
```

The examples in the README then run as doctests too.

## Beyond API docs

- `examples/` folder: complete programs runnable with `cargo run --example chat_client`, linked from docs.rs.
- `mdBook`: the tool behind *The Rust Programming Language*, for guides and tutorials.
- `#[doc(hidden)]` hides items that must be public for technical reasons (macro internals).
- `docs.rs` metadata in Cargo.toml can enable features when building docs: `[package.metadata.docs.rs] all-features = true`.

:::quiz
? What is the difference between `///` and `//!`?
+ `///` documents the next item; `//!` documents the enclosing crate or module
- `//!` is for private items
- There is none
> Put `//!` at the top of `lib.rs` for the crate's front page.

? What happens to a code block in a doc comment when you run `cargo test`?
+ It is compiled and run as a test
- Nothing; it is only displayed
- It is spell-checked
> Use `no_run`, `should_panic` or `compile_fail` to change that.

? Which section must every `unsafe fn` document?
- `# Examples`
+ `# Safety`
- `# Errors`
> It states the invariants the caller must uphold.
:::

:::checklist
- I can write item docs with `///` and crate or module docs with `//!`
- I use the standard sections: Examples, Errors, Panics, Safety
- I can write doctests with hidden lines, `no_run` and `compile_fail`
- I can link items with intra-doc links and enforce docs with lints
- I can build docs with `cargo doc` and know docs.rs publishes them
:::
