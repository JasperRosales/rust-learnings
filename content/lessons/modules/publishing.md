---
title: Publishing on crates.io
summary: Prepare a library for the world. Metadata, documentation, a clean public API, semver discipline, and the commands to package, publish and yank.
nodes: Publishing on Crates.io
---

Publishing a crate makes it a dependency anyone can add with one line. Versions are **permanent**: you can never overwrite or delete a published version, only yank it. So it pays to prepare well.

## 1. Metadata in Cargo.toml

crates.io requires a description and a licence; the rest makes your crate discoverable.

```toml file=Cargo.toml
[package]
name = "tiny-frame"
version = "0.1.0"
edition = "2024"
rust-version = "1.85"
description = "Length-prefixed message framing for byte streams"
license = "MIT OR Apache-2.0"     # the Rust ecosystem's usual dual licence
repository = "https://github.com/you/tiny-frame"
documentation = "https://docs.rs/tiny-frame"
readme = "README.md"
keywords = ["framing", "protocol", "tcp", "codec"]   # at most five
categories = ["network-programming", "encoding"]
exclude = ["/.github", "/benches/data"]               # keep the package small
```

Names are first come, first served, and must be unique on crates.io. Check that yours is free first.

## 2. A deliberate public API

Everything `pub` in your crate is a promise. Keep internals private, re-export the important items at the crate root, and document every public item.

```rust
//! # tiny-frame
//!
//! Split a byte stream into messages using a 4-byte big-endian length prefix.

/// Encode `payload` as one frame: a `u32` length (big-endian) followed by the bytes.
///
/// # Examples
///
/// ```
/// let frame = tiny_frame::encode(b"hi");
/// assert_eq!(frame, [0, 0, 0, 2, b'h', b'i']);
/// ```
pub fn encode(payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(4 + payload.len());
    out.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    out.extend_from_slice(payload);
    out
}

/// Try to take one complete frame off the front of `buf`.
///
/// Returns `None` until enough bytes have arrived.
pub fn decode(buf: &[u8]) -> Option<(&[u8], &[u8])> {
    let len = u32::from_be_bytes(buf.get(..4)?.try_into().ok()?) as usize;
    let body = buf.get(4..4 + len)?;
    Some((body, &buf[4 + len..]))
}

fn main() {
    let mut stream = encode(b"hello");
    stream.extend(encode(b"world"));
    let mut rest = &stream[..];
    while let Some((msg, tail)) = decode(rest) {
        println!("{}", String::from_utf8_lossy(msg));
        rest = tail;
    }
}
```

The `///` doc comments become the crate's page on docs.rs, and the code in them runs as **doctests** with `cargo test`. The Documenting with rustdoc lesson covers this in depth. (`main` is only here so the example runs on this page; a real library has no `main`.)

## 3. Check before you publish

```bash
$ cargo fmt --check
$ cargo clippy --all-targets -- -D warnings
$ cargo test
$ cargo doc --no-deps --open        # read your own docs as a user would
$ cargo package --list              # which files will be uploaded
$ cargo publish --dry-run           # build the package exactly as crates.io will
```

## 4. Publish

```bash
$ cargo login                       # paste an API token from crates.io/settings/tokens
$ cargo publish
    Uploading tiny-frame v0.1.0
    Published tiny-frame v0.1.0 at registry `crates-io`
```

Within minutes the crate is on crates.io and docs.rs builds its documentation.

## 5. Releasing new versions

Bump `version` following semver, then publish again.

| Change | 1.x crate | 0.x crate |
|---|---|---|
| Bug fix, no API change | 1.4.**2** → 1.4.**3** | 0.4.**2** → 0.4.**3** |
| New public function, nothing removed | 1.**4**.3 → 1.**5**.0 | 0.4.3 → 0.4.4 (or 0.5.0) |
| Removed or changed public item, raised MSRV a lot | **1**.5.0 → **2**.0.0 | 0.**4**.4 → 0.**5**.0 |

`cargo semver-checks` (a plugin) compares your API against the last release and warns about accidental breaking changes. Marking public enums and structs `#[non_exhaustive]` lets you add variants or fields later without a major bump.

## Yanking

If a release is broken, yank it. Existing `Cargo.lock` files keep working, but no new project will resolve to that version.

```bash
$ cargo yank --version 0.1.1
$ cargo yank --version 0.1.1 --undo
```

:::warning
Yanking does not delete code. If you published a secret (an API key, a password), revoke the secret immediately: it is public forever.
:::

## Not ready for crates.io?

You can depend on crates by `path`, by `git` URL, or publish to a private registry (for example with Cloudsmith, Artifactory, or a self-hosted `kellnr`). Setting `publish = false` in Cargo.toml prevents accidental publishing.

:::quiz
? Can you delete a version after publishing it?
- Yes, with `cargo unpublish`
+ No; you can only yank it, which stops new projects from selecting it
- Yes, within 24 hours
> Published code is permanent so that nobody's build breaks.

? You added a new public function to version 1.4.3. What is the next version?
- 2.0.0
+ 1.5.0
- 1.4.4
> New functionality that does not break callers is a minor bump.

? What does `cargo publish --dry-run` do?
+ Packages and builds the crate as crates.io would, without uploading
- Publishes to a test registry
- Checks the name is free
> Always dry-run first: it catches missing files and metadata.
:::

:::checklist
- I can fill in the Cargo.toml metadata crates.io needs
- I can design a small public API and document it with `///` and `//!`
- I can run the pre-publish checks: fmt, clippy, test, doc, package, dry-run
- I can choose the right semver bump for a change
- I know what yanking does and does not do
:::
