---
title: Environment setup
summary: Install the toolchain with rustup, create projects with Cargo, set up an editor with rust-analyzer, and know when the Playground is enough.
nodes: Installing Rust and Cargo | IDEs and Rust Toolchains | Rust REPL (Rust Playground)
---

You can follow most of this course in the browser, because every example runs on the Rust Playground. For your own projects, and for the networking lessons where you will run servers and clients on your machine, install the real toolchain.

## Install with rustup

`rustup` is the official installer and version manager. It installs the compiler (`rustc`), the build tool (`cargo`), the standard library, formatter and linter.

```bash
# Linux and macOS
$ curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# then open a new terminal, or load the environment now
$ source "$HOME/.cargo/env"

$ rustc --version
rustc 1.100.1 (20ddd0171 2026-11-25)
$ cargo --version
```

On **Windows**, download `rustup-init.exe` from [rustup.rs](https://rustup.rs). It will offer to install the Visual Studio C++ Build Tools, which Rust needs for linking.

:::note
Linux users also need a C linker. On Debian or Ubuntu that is `sudo apt install build-essential`; on Fedora `sudo dnf install gcc`.
:::

## Toolchains and components

| Command | What it does |
|---|---|
| `rustup update` | Upgrade to the newest stable release (every six weeks) |
| `rustup toolchain install nightly` | Install the nightly compiler alongside stable |
| `rustup override set nightly` | Use nightly in the current directory only |
| `rustup component add clippy rustfmt` | Add the linter and formatter (included by default) |
| `rustup target add wasm32-unknown-unknown` | Add a cross-compilation target |
| `rustup doc --std` | Open the standard library docs offline |

A project can pin its toolchain with a `rust-toolchain.toml` file at the root:

```toml
[toolchain]
channel = "stable"   # or pin an exact version such as "1.100.1"
components = ["rustfmt", "clippy"]
```

## Your first Cargo project

```bash
$ cargo new hello
    Creating binary (application) `hello` package
$ cd hello
$ cargo run
   Compiling hello v0.1.0 (/home/you/hello)
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.42s
     Running `target/debug/hello`
Hello, world!
```

Cargo created this layout:

```text
hello/
├── Cargo.toml      # package name, version, edition, dependencies
├── Cargo.lock      # exact dependency versions (created on first build)
├── src/
│   └── main.rs     # the binary's entry point
└── target/         # build output, never commit this
```

```toml file=Cargo.toml
[package]
name = "hello"
version = "0.1.0"
edition = "2024"

[dependencies]
```

## The Cargo commands you will use daily

| Command | Use it to |
|---|---|
| `cargo run` | Build and run the binary |
| `cargo check` | Type-check without producing a binary. Much faster: use it while editing |
| `cargo build --release` | Optimised build in `target/release/` (use this when measuring speed) |
| `cargo test` | Run unit, integration and doc tests |
| `cargo fmt` | Format the code the standard way |
| `cargo clippy` | Lint for common mistakes and non-idiomatic code |
| `cargo doc --open` | Build HTML docs for your crate and all dependencies |
| `cargo add serde` | Add a dependency to `Cargo.toml` |
| `cargo new --lib name` | Create a library crate instead of a binary |

## Editors and IDEs

The Rust language server, **rust-analyzer**, gives every editor completions, inline types, go-to-definition, refactors and instant error squiggles.

- **VS Code**: install the *rust-analyzer* extension. Add *CodeLLDB* for debugging.
- **RustRover**: JetBrains' Rust IDE, with its own analyzer and debugger built in.
- **Zed, Helix, Neovim, Emacs**: speak LSP, so they use rust-analyzer directly.

:::help
Turn on "check on save with clippy" in your editor (`rust-analyzer.check.command = "clippy"` in VS Code). You get lint suggestions as you type, which is a great way to learn idioms.
:::

## The Playground and REPLs

[play.rust-lang.org](https://play.rust-lang.org) compiles and runs code in a sandbox. It includes the 100 most downloaded crates (tokio, serde, rand, regex and more), can show assembly and LLVM IR, run Clippy and Miri, and share a link to your code. Every **Run** button in this course uses it.

Rust has no built-in REPL because it is compiled, but **evcxr** gives you one, and it also powers Rust in Jupyter notebooks:

```bash
$ cargo install evcxr_repl
$ evcxr
>> let v = vec![1, 2, 3];
>> v.iter().sum::<i32>()
6
```

## Read compiler output

Run this broken program. Read the message top to bottom: the error code, the location, the labels under the code, and the `help:` line that proposes a fix.

```rust fails
fn main() {
    let count = 10;
    count = count + 1;
    println!("{count}");
}
```

Every error code has a long explanation: run `rustc --explain E0384` or search for it in the [error index](https://doc.rust-lang.org/error_codes/error-index.html).

:::exercise Fix the error
Apply the compiler's suggestion so the program compiles and prints 11.

```rust exercise fails
fn main() {
    let count = 10;
    count = count + 1;
    println!("{count}");
}
```

```rust solution
fn main() {
    let mut count = 10; // bindings are immutable unless marked mut
    count = count + 1;
    println!("{count}");
}
```
:::

:::quiz
? Which command type-checks your code fastest without building a binary?
- `cargo build`
+ `cargo check`
- `cargo run --release`
- `rustup check`
> `cargo check` skips code generation, so it is the quickest feedback loop.

? Where does an optimised binary end up?
- `target/debug/`
+ `target/release/`
- `bin/`
- next to `Cargo.toml`
> `cargo build --release` writes to `target/release/`. Debug builds go to `target/debug/`.

? What is rust-analyzer?
- A profiler
- A package registry
+ The language server that powers editor features
- A replacement for cargo
> It implements the Language Server Protocol, so any LSP editor can use it.
:::

:::checklist
- I installed Rust with rustup and can print `rustc --version`
- I created a project with `cargo new` and ran it with `cargo run`
- I know the difference between `cargo check`, `cargo build` and `cargo build --release`
- My editor shows inline errors from rust-analyzer
- I can read a compiler error and find its `help:` suggestion
:::
