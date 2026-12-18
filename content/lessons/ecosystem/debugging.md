---
title: Debugging
summary: Find bugs fast. Read compiler errors properly, use dbg! and structured logging with tracing, get backtraces from panics, step through code with rust-gdb or rust-lldb, and catch undefined behaviour with Miri and sanitizers.
nodes: Debugging | rust-gdb | rust-lldb
---

Rust moves many bugs to compile time, so a lot of "debugging" is reading compiler messages. For the rest, there is a good toolbox.

## 1. Read the whole error

Rust's diagnostics are detailed. Read every part: the **primary label** (what), the secondary labels (where the other borrow or move happened), the `note:` lines (why), and the `help:` lines (a suggested fix, often exactly right). `rustc --explain E0502` prints a long explanation with examples for any error code.

```rust fails
fn main() {
    let mut queue = vec![1, 2, 3];
    let first = &queue[0];
    queue.push(4);
    println!("{first}");
}
```

Press **Compile**: the error points at all three lines involved and explains the conflict. `cargo clippy` adds hundreds of extra lints for likely bugs and unidiomatic code.

## 2. dbg! for quick inspection

`dbg!` prints the file, line, expression and value to **stderr**, then returns the value, so you can wrap it around any expression without restructuring code.

```rust
fn checksum(data: &[u8]) -> u16 {
    let sum: u32 = data.iter().map(|&b| dbg!(b) as u32).sum();
    dbg!(sum);
    (dbg!(sum % 65_536)) as u16
}

fn main() {
    let c = checksum(b"hi!");
    let pair = dbg!((c, c > 200));
    println!("result {pair:?}");
}
```

:::note
`dbg!` output goes to stderr and is easy to forget; `clippy::dbg_macro` can flag leftovers. For anything you want to keep, use logging.
:::

## 3. Logging with tracing

`tracing` gives **structured** logs (key-value fields) and **spans** that show which request or task a message belongs to, which matters in async servers where many requests interleave.

```rust
use tracing::{debug, error, info, info_span, warn};

fn handle(conn_id: u32, line: &str) {
    let span = info_span!("conn", id = conn_id);
    let _enter = span.enter(); // every event below carries conn{id=...}

    debug!(len = line.len(), "received line");
    match line.split_once(' ') {
        Some(("SAY", text)) => info!(%text, "broadcasting"),
        Some((cmd, _)) => warn!(cmd, "unknown command"),
        None => error!("malformed line"),
    }
}

fn main() {
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::DEBUG)
        .with_target(false)
        .without_time()
        .init();

    handle(1, "SAY hello");
    handle(2, "JUMP high");
    handle(1, "garbage");
}
```

In real programs, let users choose the level with `RUST_LOG=debug` (`EnvFilter`), and emit JSON logs in production with `.json()`.

## 4. Panics and backtraces

A panic prints its message and location. Set `RUST_BACKTRACE=1` to see the chain of calls that led there (`full` for every frame):

```bash
$ RUST_BACKTRACE=1 cargo run
thread 'main' panicked at src/protocol.rs:42:18:
index out of bounds: the len is 3 but the index is 7
stack backtrace:
   0: rust_begin_unwind
   ...
   4: chat::protocol::parse_header
             at ./src/protocol.rs:42:18
   5: chat::server::handle_client
             at ./src/server.rs:88:21
```

Read a backtrace from the top down and stop at the first frame in **your** code: that is usually where to look.

```rust panics
fn parse_header(buf: &[u8]) -> u16 {
    u16::from_be_bytes([buf[6], buf[7]]) // assumes at least 8 bytes
}

fn main() {
    let short_packet = [0u8; 3];
    println!("{}", parse_header(&short_packet));
}
```

## 5. Debuggers: rust-gdb and rust-lldb

`rust-gdb` and `rust-lldb` are wrappers shipped with rustup that load pretty-printers, so `Vec`, `String`, `Option` and `HashMap` display readably. Build in debug mode (the default for `cargo build`) for full symbols.

```bash
$ cargo build
$ rust-gdb target/debug/chat-server
(gdb) break chat_server::protocol::parse_header
(gdb) run
(gdb) bt                 # backtrace
(gdb) info locals
(gdb) print buf
$1 = &[u8](size=3) = {0, 0, 0}
(gdb) next / step / continue
```

```bash
$ rust-lldb target/debug/chat-server
(lldb) b protocol.rs:42
(lldb) r
(lldb) frame variable
(lldb) p queue
```

In editors, VS Code with **rust-analyzer** plus **CodeLLDB** (or the Microsoft C/C++ extension on Windows) gives graphical breakpoints; RustRover has a debugger built in.

:::help
To stop when *any* panic happens, break on `rust_panic` (`break rust_panic` in gdb, `b rust_panic` in lldb).
:::

## 6. Catching undefined behaviour

Safe Rust cannot cause undefined behaviour, but `unsafe` code and FFI can. Two tools find it:

- **Miri** interprets your program and reports out-of-bounds accesses, use-after-free, invalid values and data races in `unsafe` code: `rustup +nightly component add miri`, then `cargo +nightly miri test`.
- **Sanitizers** (AddressSanitizer, ThreadSanitizer) instrument compiled code: `RUSTFLAGS="-Zsanitizer=address" cargo +nightly test`.

## 7. Network debugging

For the networking track, these are worth knowing:

| Tool | Use |
|---|---|
| `nc` (netcat) | Connect to your server by hand: `nc 127.0.0.1 7878` |
| `curl -v` | See every HTTP header sent and received |
| `ss -tlnp` / `lsof -i :7878` | Which process is listening on a port |
| Wireshark / `tcpdump -i lo port 7878` | See actual packets, handshakes and resets |
| `tokio-console` | Live view of Tokio tasks: which are busy, idle or stuck |

:::exercise Find the bug
This function should return the average message length in bytes, but the output looks wrong. Use `dbg!` to find out why, then fix it.

```rust exercise
fn average_len(msgs: &[&str]) -> f64 {
    let total: usize = msgs.iter().map(|m| m.len()).sum();
    (total / msgs.len()) as f64
}

fn main() {
    println!("{}", average_len(&["hi", "hello", "hey"])); // expected 3.333...
}
```

```rust solution
fn average_len(msgs: &[&str]) -> f64 {
    let total: usize = msgs.iter().map(|m| m.len()).sum();
    // dbg!(total, total / msgs.len()) shows 10 and 3: integer division happened before the cast
    total as f64 / msgs.len() as f64
}

fn main() {
    println!("{}", average_len(&["hi", "hello", "hey"]));
}
```
:::

:::quiz
? What does `dbg!(expr)` return?
+ The value of `expr`, after printing it with file and line to stderr
- Nothing
- A formatted `String`
> That is why you can wrap it around sub-expressions.

? How do you get a backtrace when a Rust program panics?
- Compile with `--backtrace`
+ Run it with `RUST_BACKTRACE=1`
- Call `panic!` with `bt`
> `RUST_BACKTRACE=full` shows every frame.

? Why use `rust-gdb` instead of plain `gdb`?
+ It loads pretty-printers so Rust types like `Vec` and `Option` display readably
- Plain gdb cannot debug Rust at all
- It compiles faster
> Both work; the wrapper makes the output usable.
:::

:::checklist
- I read the full compiler diagnostic, including notes and help, and use `rustc --explain`
- I can use `dbg!` and know it writes to stderr
- I can add structured logging with spans using `tracing`
- I can get and read a panic backtrace
- I can set breakpoints and inspect variables with rust-gdb or rust-lldb, and know what Miri is for
:::
