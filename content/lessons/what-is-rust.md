---
title: What is Rust, and why use it?
summary: A compiled systems language with no garbage collector that still guarantees memory safety. Here is what that means, where Rust is used, and what it costs you to learn.
nodes: What is Rust? | Why use Rust?
---

Rust is a general-purpose, compiled programming language focused on three things: **performance**, **reliability** and **productivity**. It compiles to native machine code (through LLVM) like C and C++, has no garbage collector and no runtime to speak of, yet it rules out whole classes of memory bugs before your program ever runs.

## Your first program

Press **Run**. The code is sent to the official Rust Playground, compiled, and the output comes back here. Then change the text and run it again.

```rust
fn main() {
    println!("Hello, world!");
}
```

- `fn main()` is the entry point of every executable.
- `println!` ends in `!` because it is a **macro**, not a function. Macros can take a variable number of arguments and check your format string at compile time.
- Statements end with `;`. Indentation is four spaces by convention (`cargo fmt` enforces it).

## A taste of the language

This short program uses several ideas you will meet in later lessons: immutable-by-default bindings, iterators, closures, `Option`, and `match`.

```rust
fn main() {
    let scores = vec![72, 95, 88, 61, 99];

    // Iterators chain without allocating intermediate vectors.
    let passed: Vec<i32> = scores.iter().copied().filter(|s| *s >= 70).collect();
    let best = scores.iter().max(); // Option<&i32>: the list might be empty

    match best {
        Some(top) => println!("best score: {top}"),
        None => println!("no scores yet"),
    }
    println!("{} of {} passed: {passed:?}", passed.len(), scores.len());
}
```

Notice that `max()` returns an `Option`. Rust has no `null`: a value that might be missing says so in its type, and the compiler makes you handle both cases.

## What makes Rust different

| Idea | What it means for you |
|---|---|
| Ownership and borrowing | Memory is freed automatically and deterministically, without a garbage collector. Use-after-free, double free and data races are compile errors. |
| Zero-cost abstractions | Iterators, closures, generics and traits compile to the same machine code you would write by hand. |
| Strong static types with inference | Types are checked at compile time, but you rarely have to write them out. |
| No null, no exceptions | Absence is `Option<T>`; failure is `Result<T, E>`. Both are ordinary values you must handle. |
| Fearless concurrency | The type system knows which values can cross threads (`Send`) or be shared (`Sync`). |
| Cargo | One tool builds, tests, documents, formats, lints and fetches dependencies. |

## Why people choose Rust

- **Speed without a runtime.** Rust programs start instantly and use predictable memory, which matters for CLIs, servers, games, embedded devices and WebAssembly.
- **Safety at scale.** Microsoft and Google have each reported that roughly 70% of their serious security bugs were memory-safety bugs. Rust removes that category in safe code. Android, Windows, the Linux kernel, Chromium and AWS (Firecracker, the VMM behind Lambda) all ship Rust in production.
- **Refactoring confidence.** If it compiles, a large class of mistakes is already gone. Teams report that change gets cheaper over time.
- **Excellent tooling and errors.** Compiler messages explain the problem and usually suggest the fix. You will practise reading them in almost every lesson here.
- **Networking and systems work.** Rust is a natural fit for the networking track at the end of this course: sockets, protocols, async servers. Tools like Cloudflare's Pingora proxy and Discord's backend services are written in it.

## What it costs

Be honest with yourself about the trade-offs:

- **A steeper start.** Ownership and lifetimes are new ideas for most people. Expect to fight the borrow checker for a few weeks; it gets quiet once the model clicks.
- **Compile times.** Heavy generics and big dependency trees make builds slower than Go's.
- **A younger ecosystem** in some areas (GUI, some enterprise integrations) than Java, C# or Python.

:::note
Rust started in 2006 as Graydon Hoare's side project, was sponsored by Mozilla from 2009, and reached 1.0 in May 2015. It is now governed by the Rust Foundation. New stable versions ship every six weeks, and **editions** (2015, 2018, 2021, 2024) let the language evolve without breaking old code. This course uses the 2024 edition.
:::

## How this course is organised

Lessons follow the [roadmap.sh Rust roadmap](https://roadmap.sh/rust) top to bottom: basics, constructs, data structures, ownership, error handling, modules, testing, concurrency, traits and generics, lifetimes, macros and the ecosystem. A separate networking track builds from IP addresses up to a multi-client chat server.

:::exercise Make it yours
Edit the program so it prints your name and the year you started learning Rust, using variables and inline format arguments like `{name}`.

```rust exercise
fn main() {
    println!("Hello, world!");
}
```

```rust solution
fn main() {
    let name = "Ferris";
    let year = 2026;
    println!("Hello, I am {name} and I started learning Rust in {year}.");
}
```
:::

:::quiz
? Why does `println!` end with an exclamation mark?
- It prints in bold
+ It is a macro, expanded at compile time
- It can panic
- It flushes standard output
> Macros end with `!`. `println!` checks its format string against the arguments while compiling.

? How does Rust free memory?
- With a tracing garbage collector
- You call `free` yourself
+ Automatically, when the owning variable goes out of scope, decided at compile time
- With reference counting on every value
> Ownership lets the compiler insert the cleanup code. There is no collector running alongside your program.

? A function that might not find a value usually returns...
- `null`
+ `Option<T>`
- an exception
- `-1`
> Rust has no null. `Option<T>` is either `Some(value)` or `None`, and you must handle both.
:::

:::checklist
- I can explain what "memory safe without a garbage collector" means
- I can name three kinds of software where Rust is a good fit
- I can name two honest downsides of Rust
- I ran and edited my first Rust program
:::
