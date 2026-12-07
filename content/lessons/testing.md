---
title: Unit and integration testing
summary: Tests are built into Cargo. Write unit tests next to the code, integration tests in tests/, doctests in your docs, and learn assertions, should_panic, Result-returning tests and test organisation.
nodes: Unit & Integration Testing
---

Rust ships a test framework in the compiler. Mark a function with `#[test]`, run `cargo test`, done. No extra library needed.

## Unit tests

Unit tests live in the same file as the code, in a `tests` module that only compiles for `cargo test` (`#[cfg(test)]`). Because it is a child module, it can test private functions too.

Press **Test** below: the Playground runs the tests and prints the results. One test fails on purpose so you can see what a failure looks like; fix `is_valid_port` to make it pass.

```rust panics
pub fn parse_port(s: &str) -> Option<u16> {
    let p: u16 = s.trim().parse().ok()?;
    is_valid_port(p).then_some(p)
}

fn is_valid_port(p: u16) -> bool {
    p > 1024 // bug? The accepts_1024 test disagrees with this line.
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_plain_numbers() {
        assert_eq!(parse_port("8080"), Some(8080));
    }

    #[test]
    fn trims_whitespace() {
        assert_eq!(parse_port(" 3000\n"), Some(3000));
    }

    #[test]
    fn rejects_garbage() {
        assert_eq!(parse_port("http"), None);
        assert!(parse_port("70000").is_none(), "70000 does not fit in u16");
    }

    #[test]
    fn accepts_1024() {
        assert!(is_valid_port(1024)); // ports below 1024 need root; 1024 does not
    }
}
```

## Assertions

| Macro | Checks |
|---|---|
| `assert!(cond)` | `cond` is true |
| `assert_eq!(a, b)` | `a == b`; prints both values on failure (needs `Debug`) |
| `assert_ne!(a, b)` | `a != b` |
| `debug_assert!(...)` | Like `assert!`, but only in debug builds |
| `matches!(value, pattern)` | Returns bool; use inside `assert!` for enum variants |

All of them accept an optional format message: `assert_eq!(got, want, "for input {input:?}")`.

## Expecting panics and returning Result

```rust
pub struct Ring {
    items: Vec<u32>,
    cap: usize,
}

impl Ring {
    pub fn new(cap: usize) -> Self {
        assert!(cap > 0, "capacity must be positive");
        Ring { items: Vec::new(), cap }
    }
    pub fn push(&mut self, x: u32) {
        if self.items.len() == self.cap {
            self.items.remove(0);
        }
        self.items.push(x);
    }
    pub fn items(&self) -> &[u32] {
        &self.items
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_newest_items() {
        let mut r = Ring::new(2);
        for x in [1, 2, 3] {
            r.push(x);
        }
        assert_eq!(r.items(), &[2, 3]);
    }

    #[test]
    #[should_panic(expected = "capacity must be positive")]
    fn zero_capacity_panics() {
        Ring::new(0);
    }

    #[test]
    fn parsing_works() -> Result<(), std::num::ParseIntError> {
        let n: u32 = "42".parse()?; // ? works in tests that return Result
        assert_eq!(n, 42);
        Ok(())
    }

    #[test]
    #[ignore = "slow: run with cargo test -- --ignored"]
    fn huge_ring() {
        let mut r = Ring::new(1_000_000);
        for x in 0..2_000_000 {
            r.push(x);
        }
    }
}
```

## Running tests

```bash
$ cargo test                      # everything: unit, integration, doctests
$ cargo test ring                 # only tests whose name contains "ring"
$ cargo test -- --nocapture       # show println! output from passing tests
$ cargo test -- --test-threads=1  # run serially (tests run in parallel by default)
$ cargo test -- --ignored         # run the #[ignore] ones
$ cargo test --doc                # only doctests
```

:::warning
Tests run **in parallel** on several threads. Tests that share a file, a port or an environment variable will interfere with each other. Give each test its own temp file, bind to port 0 to get a free port, or run those tests serially.
:::

## Integration tests

Files in a top-level `tests/` folder are compiled as separate crates that use your library like an outside user would: only the public API is visible.

```text
my-lib/
├── Cargo.toml
├── src/lib.rs
└── tests/
    ├── framing.rs        // each file is its own test crate
    └── common/mod.rs     // shared helpers (not a test file itself)
```

```rust nocheck
// tests/framing.rs
use tiny_frame::{decode, encode};

mod common;

#[test]
fn round_trip() {
    let frame = encode(b"ping");
    let (msg, rest) = decode(&frame).expect("one full frame");
    assert_eq!(msg, b"ping");
    assert!(rest.is_empty());
    common::log("round trip ok");
}
```

Binary crates (only `main.rs`) cannot have integration tests import from them; that is one more reason to put logic in `lib.rs`.

## Testing network code

Bind to `127.0.0.1:0` so the OS picks a free port, run the server in a thread, and talk to it from the test:

```rust
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;

fn start_echo_server() -> std::net::SocketAddr {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let mut writer = stream.try_clone().unwrap();
            for line in BufReader::new(stream).lines().map_while(Result::ok) {
                writeln!(writer, "{line}").unwrap();
            }
        }
    });
    addr
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn echoes_a_line() {
        let addr = start_echo_server();
        let mut conn = TcpStream::connect(addr).unwrap();
        writeln!(conn, "hello").unwrap();
        let mut reply = String::new();
        BufReader::new(conn).read_line(&mut reply).unwrap();
        assert_eq!(reply, "hello\n");
    }
}
```

## Doctests

Code blocks in `///` comments are compiled and run by `cargo test`. They double as documentation that cannot go stale. Lines starting with `# ` are run but hidden from the rendered docs.

```rust nocheck
/// Adds one.
///
/// ```
/// # use my_crate::add_one;
/// assert_eq!(add_one(41), 42);
/// ```
pub fn add_one(x: i32) -> i32 {
    x + 1
}
```

:::exercise Test a function
Write at least four tests for `normalize_path`: plain path, repeated slashes, trailing slash, and `.` segments. One of them will reveal a bug. Fix it.

```rust exercise
pub fn normalize_path(p: &str) -> String {
    let parts: Vec<&str> = p.split('/').filter(|s| !s.is_empty()).collect();
    format!("/{}", parts.join("/"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain() {
        assert_eq!(normalize_path("/a/b"), "/a/b");
    }
}
```

```rust solution
pub fn normalize_path(p: &str) -> String {
    let parts: Vec<&str> = p.split('/').filter(|s| !s.is_empty() && *s != ".").collect();
    format!("/{}", parts.join("/"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain() {
        assert_eq!(normalize_path("/a/b"), "/a/b");
    }

    #[test]
    fn repeated_slashes() {
        assert_eq!(normalize_path("//a///b"), "/a/b");
    }

    #[test]
    fn trailing_slash() {
        assert_eq!(normalize_path("/a/b/"), "/a/b");
    }

    #[test]
    fn dot_segments() {
        assert_eq!(normalize_path("/a/./b/."), "/a/b"); // failed before the fix
    }

    #[test]
    fn root() {
        assert_eq!(normalize_path("/"), "/");
    }
}
```
:::

:::quiz
? What does `#[cfg(test)]` on the `tests` module do?
+ Compiles the module only when running tests
- Marks every function inside as a test
- Makes the module public to integration tests
> It keeps test code out of normal builds.

? Can unit tests call private functions of their parent module?
+ Yes, `use super::*` brings them into scope
- No, only public ones
> Child modules can see their ancestors' private items. Integration tests in `tests/` cannot.

? Two tests both bind port 9000 and fail randomly. Why?
- Ports cannot be reused
+ Tests run in parallel, so they race for the port; bind to port 0 instead
- `#[test]` functions cannot use sockets
> Port 0 asks the OS for any free port; read it back with `local_addr()`.
:::

:::checklist
- I can write unit tests in a `#[cfg(test)]` module and run them with `cargo test`
- I can use `assert!`, `assert_eq!`, `should_panic`, `ignore` and Result-returning tests
- I can filter tests, see their output, and know they run in parallel
- I can write integration tests in `tests/` against the public API
- I can test network code on `127.0.0.1:0` and write doctests
:::
