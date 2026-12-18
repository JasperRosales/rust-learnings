---
title: Custom error types and traits
summary: Design error enums that callers can match on, implement std::error::Error with source chains, and know when to reach for thiserror (libraries) or anyhow (applications).
nodes: Custom Error Types and Traits
---

String errors are fine for a quick script, but callers cannot reliably react to them: is "connection refused" retryable? Is "invalid digit" the user's fault? A **custom error type** answers those questions in the type system.

## An error enum by hand

A good error type:

1. is an `enum` with one variant per failure the caller might handle differently,
2. implements `Debug` and `Display` (messages are lowercase, no trailing period),
3. implements `std::error::Error`, returning the underlying cause from `source()`,
4. implements `From` for the lower-level errors it wraps, so `?` works.

```rust
use std::error::Error;
use std::fmt;
use std::num::ParseIntError;

#[derive(Debug)]
pub enum FetchError {
    InvalidUrl(String),
    BadStatus(u16),
    Parse(ParseIntError),
}

impl fmt::Display for FetchError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            FetchError::InvalidUrl(u) => write!(f, "invalid url {u:?}"),
            FetchError::BadStatus(code) => write!(f, "server answered {code}"),
            FetchError::Parse(_) => write!(f, "response body is not a number"),
        }
    }
}

impl Error for FetchError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match self {
            FetchError::Parse(e) => Some(e), // the underlying cause
            _ => None,
        }
    }
}

impl From<ParseIntError> for FetchError {
    fn from(e: ParseIntError) -> Self {
        FetchError::Parse(e)
    }
}

// A pretend HTTP call so the example runs anywhere.
fn fetch_count(url: &str) -> Result<u32, FetchError> {
    if !url.starts_with("http") {
        return Err(FetchError::InvalidUrl(url.to_string()));
    }
    let (status, body) = match url {
        u if u.ends_with("/missing") => (404, ""),
        u if u.ends_with("/garbled") => (200, "forty-two"),
        _ => (200, "42"),
    };
    if status != 200 {
        return Err(FetchError::BadStatus(status));
    }
    Ok(body.parse()?) // ParseIntError -> FetchError via From
}

fn main() {
    for url in ["https://api/count", "ftp://x", "https://api/missing", "https://api/garbled"] {
        match fetch_count(url) {
            Ok(n) => println!("{url}: {n}"),
            Err(FetchError::BadStatus(404)) => println!("{url}: not found, using 0"),
            Err(e) => {
                print!("{url}: error: {e}");
                if let Some(cause) = e.source() {
                    print!(" (caused by: {cause})");
                }
                println!();
            }
        }
    }
}
```

Notice the caller matches `FetchError::BadStatus(404)` specifically. That is the payoff of an enum over a string.

## The Error trait

```rust nocheck
pub trait Error: Debug + Display {
    fn source(&self) -> Option<&(dyn Error + 'static)> { None }
}
```

That is nearly all of it. Because every error implements this trait, code can handle errors generically through `Box<dyn Error>` and walk the chain of causes:

```rust
use std::error::Error;

fn report(e: &dyn Error) {
    eprintln!("error: {e}");
    let mut cause = e.source();
    while let Some(c) = cause {
        eprintln!("  caused by: {c}");
        cause = c.source();
    }
}

fn main() {
    let err = "12a".parse::<u8>().unwrap_err();
    report(&err);
    println!("(the report went to stderr)");
}
```

## thiserror: derive it for libraries

Writing `Display`, `Error` and `From` by hand is repetitive. The `thiserror` crate derives them. Use it in **libraries**, where callers need a precise, matchable type.

```rust
use thiserror::Error;

#[derive(Debug, Error)]
pub enum ConfigError {
    #[error("missing key `{0}`")]
    Missing(String),
    #[error("key `{key}` has invalid value {value:?}")]
    Invalid { key: String, value: String },
    #[error("port is not a number")]
    Port(#[from] std::num::ParseIntError), // generates From and source()
}

fn port(text: &str) -> Result<u16, ConfigError> {
    let value = text
        .strip_prefix("port=")
        .ok_or_else(|| ConfigError::Missing("port".into()))?;
    if value.is_empty() {
        return Err(ConfigError::Invalid { key: "port".into(), value: value.into() });
    }
    Ok(value.parse()?)
}

fn main() {
    for t in ["port=80", "host=x", "port=", "port=eighty"] {
        println!("{t:12} {:?}", port(t).map_err(|e| e.to_string()));
    }
}
```

## anyhow: one error type for applications

In an **application** (a CLI, a server's main loop) you usually just want to bubble errors up with context and print them. `anyhow::Error` wraps any error, and `.context()` adds a human-readable layer at each step.

```rust
use anyhow::{bail, Context, Result};

fn parse_listen(addr: &str) -> Result<(String, u16)> {
    let (host, port) = addr.split_once(':').context("expected host:port")?;
    let port: u16 = port.parse().with_context(|| format!("bad port in {addr:?}"))?;
    if port < 1024 {
        bail!("refusing privileged port {port}");
    }
    Ok((host.to_string(), port))
}

fn main() {
    for a in ["0.0.0.0:8080", "localhost", "db:http", "web:80"] {
        match parse_listen(a) {
            Ok(v) => println!("{a:14} ok {v:?}"),
            Err(e) => println!("{a:14} error: {e:#}"), // {:#} prints the whole chain
        }
    }
}
```

| | `thiserror` | `anyhow` |
|---|---|---|
| For | Libraries, and modules with a stable API | Applications, binaries, tests |
| Error type | Your own enum | `anyhow::Error`, one type for everything |
| Callers can match on variants | Yes | Only by downcasting |
| Adding context | Add fields or variants | `.context("...")` |

Many projects use both: `thiserror` in the library crates, `anyhow` in `main`.

## Design guidelines

- One variant per thing a caller would **handle differently**, not one per line that can fail.
- Keep messages lowercase without a trailing period, so they compose: `error: reading config: missing key "port"`.
- Do not repeat the source's message in your own; return it from `source()` and let the reporter print the chain.
- Mark public error enums `#[non_exhaustive]` so adding a variant later is not a breaking change.
- Errors must be `Send + Sync + 'static` to cross threads and async tasks easily.

:::exercise Errors for a tiny protocol
Define `ProtoError` with variants `Empty`, `UnknownCommand(String)` and `BadArgument { command: String, source: ParseIntError }` using `thiserror`. Then make `parse_line` return it. Commands: `PING` (no argument) and `SLEEP <ms>`.

```rust exercise
use std::num::ParseIntError;

#[derive(Debug)]
enum Command {
    Ping,
    Sleep(u64),
}

fn parse_line(line: &str) -> Result<Command, String> {
    Err("todo".into())
}

fn main() {
    for l in ["PING", "SLEEP 250", "SLEEP soon", "JUMP", ""] {
        println!("{l:12} {:?}", parse_line(l));
    }
}
```

```rust solution
use std::num::ParseIntError;
use thiserror::Error;

#[derive(Debug)]
enum Command {
    Ping,
    Sleep(u64),
}

#[derive(Debug, Error)]
enum ProtoError {
    #[error("empty line")]
    Empty,
    #[error("unknown command {0:?}")]
    UnknownCommand(String),
    #[error("bad argument for {command}")]
    BadArgument { command: String, source: ParseIntError },
}

fn parse_line(line: &str) -> Result<Command, ProtoError> {
    let mut parts = line.split_whitespace();
    let cmd = parts.next().ok_or(ProtoError::Empty)?;
    match cmd {
        "PING" => Ok(Command::Ping),
        "SLEEP" => {
            let arg = parts.next().unwrap_or("");
            let ms = arg
                .parse()
                .map_err(|source| ProtoError::BadArgument { command: cmd.into(), source })?;
            Ok(Command::Sleep(ms))
        }
        other => Err(ProtoError::UnknownCommand(other.into())),
    }
}

fn main() {
    for l in ["PING", "SLEEP 250", "SLEEP soon", "JUMP", ""] {
        match parse_line(l) {
            Ok(c) => println!("{l:12} {c:?}"),
            Err(e) => println!("{l:12} error: {e}"),
        }
    }
}
```
:::

:::quiz
? Why prefer an error enum over `String` errors in a library?
- Enums are smaller
+ Callers can match on specific variants and react differently
- Strings cannot implement `Error`
> A caller can retry on `Timeout` but give up on `InvalidUrl` only if those are distinguishable.

? What does `Error::source()` return?
+ The underlying error that caused this one, if any
- The file and line where the error happened
- The error message
> Sources form a chain that reporters walk.

? Where does `anyhow` fit best?
- Public library APIs
+ Applications, where you mostly add context and report
- `no_std` firmware
> Libraries usually want a precise `thiserror` enum instead.
:::

:::checklist
- I can write an error enum with `Display`, `Error` and `From` implementations by hand
- I can return a cause from `source()` and print a chain of causes
- I can derive the same with `thiserror`, including `#[from]`
- I can use `anyhow::Result`, `.context()` and `bail!` in an application
- I can explain when to use `thiserror` versus `anyhow`
:::
