---
title: Dependency management with Cargo
summary: Declare dependencies in Cargo.toml, understand semantic version requirements and Cargo.lock, use features, dev-dependencies and workspaces, and keep your dependency tree healthy.
nodes: Dependency Management with Cargo
---

Cargo downloads, builds and links your dependencies (called **crates**) from [crates.io](https://crates.io), the community registry. You describe what you need in `Cargo.toml`; Cargo works out a compatible set of versions and records them in `Cargo.lock`.

## Adding a dependency

```bash
$ cargo add serde --features derive
$ cargo add tokio --features full
$ cargo add --dev pretty_assertions
$ cargo remove pretty_assertions
```

Those commands edit `Cargo.toml` for you:

```toml file=Cargo.toml
[package]
name = "chat-server"
version = "0.1.0"
edition = "2024"
rust-version = "1.85"        # minimum supported Rust version

[dependencies]
serde = { version = "1.0", features = ["derive"] }
tokio = { version = "1", features = ["full"] }
anyhow = "1"
my-protocol = { path = "../protocol" }                          # a local crate
fancy-log = { git = "https://github.com/example/fancy-log", tag = "v0.3.0" }

[dev-dependencies]             # only for tests, examples and benchmarks
pretty_assertions = "1"

[build-dependencies]           # only for build.rs scripts
cc = "1"
```

Then use the crate by name in code; no extra import step is needed:

```rust
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
struct Message {
    from: String,
    body: String,
}

fn main() {
    let m = Message { from: "ferris".into(), body: "hi".into() };
    let json = serde_json::to_string(&m).unwrap();
    println!("{json}");
    let back: Message = serde_json::from_str(&json).unwrap();
    println!("{back:?}");
}
```

## Version requirements are semver ranges

Crates follow **semantic versioning**: `MAJOR.MINOR.PATCH`. A breaking change bumps MAJOR (or MINOR while below 1.0). A plain version string in Cargo.toml is a **caret** requirement: "this version or any compatible newer one".

| Requirement | Allows | Notes |
|---|---|---|
| `"1.2.3"` (same as `"^1.2.3"`) | `>=1.2.3, <2.0.0` | The default and usually right |
| `"0.4.2"` | `>=0.4.2, <0.5.0` | Below 1.0, the minor number is the breaking one |
| `"~1.2.3"` | `>=1.2.3, <1.3.0` | Patch updates only |
| `"=1.2.3"` | exactly 1.2.3 | Rarely needed; hurts compatibility |
| `">=1.2, <1.5"` | a custom range | |
| `"*"` | anything | Not allowed when publishing |

## Cargo.lock

The first build resolves every requirement to an exact version and writes `Cargo.lock`. Later builds use exactly those versions until you run `cargo update`. That is what makes builds reproducible.

- **Commit `Cargo.lock`** for applications and, since 2023, Cargo's guidance is to commit it for libraries too.
- `cargo update` moves to the newest versions your requirements allow. `cargo update -p serde` updates one crate.
- `cargo tree` prints the full dependency graph; `cargo tree -d` shows crates included at two different versions.

```bash
$ cargo tree --depth 1
chat-server v0.1.0
├── anyhow v1.0.100
├── serde v1.0.228
└── tokio v1.48.0
```

## Features

Crates expose optional functionality as **features**, so you only compile what you use. Enable them per dependency, and define your own:

```toml file=Cargo.toml
[dependencies]
tokio = { version = "1", default-features = false, features = ["net", "rt", "macros"] }
serde_json = { version = "1", optional = true } # an optional dependency becomes a feature

[features]
default = ["json"]
json = ["dep:serde_json"]
tls = []
```

```rust nocheck
#[cfg(feature = "json")]
pub fn to_json(msg: &Message) -> String {
    serde_json::to_string(msg).unwrap()
}

#[cfg(feature = "tls")]
pub mod tls;
```

```bash
$ cargo build --no-default-features --features tls
```

Features must be **additive**: turning one on should never break code that compiled without it, because Cargo unifies features across the whole graph.

## Build profiles

```toml file=Cargo.toml
[profile.release]
opt-level = 3
lto = "thin"        # link-time optimisation across crates
codegen-units = 1   # slower build, faster binary
strip = true        # remove symbols for a smaller binary
panic = "abort"     # smaller, no unwinding

[profile.dev.package."*"]
opt-level = 2       # optimise dependencies even in debug builds
```

## Keeping dependencies healthy

| Tool | What it does |
|---|---|
| `cargo tree` | See who pulls in what |
| `cargo update` | Take compatible bug fixes |
| `cargo outdated` (plugin) | List newer major versions |
| `cargo audit` (plugin) | Check `Cargo.lock` against the RustSec advisory database |
| `cargo deny` (plugin) | Enforce licence, source and duplicate-version policies |
| `cargo machete` / `cargo udeps` (plugins) | Find unused dependencies |

:::help
Before adding a crate, check its download count, recent releases, open issues and number of dependencies on crates.io or lib.rs. Every dependency is code you ship and trust.
:::

:::exercise Read a Cargo.toml
Answer the questions about this manifest by editing the comments in the program and running it.

```rust exercise
// [dependencies]
// rand = "0.8.5"
// regex = "~1.10"
// uuid = { version = "1", features = ["v4"] }
// log = "=0.4.20"

fn main() {
    // 1. Can Cargo pick rand 0.9.0? (yes/no)
    let q1 = "?";
    // 2. Can Cargo pick regex 1.11.0?
    let q2 = "?";
    // 3. Can Cargo pick uuid 1.18.1?
    let q3 = "?";
    // 4. Can Cargo pick log 0.4.21?
    let q4 = "?";
    println!("{q1} {q2} {q3} {q4}");
}
```

```rust solution
fn main() {
    let q1 = "no";  // 0.8.5 means >=0.8.5, <0.9.0: below 1.0 the minor is breaking
    let q2 = "no";  // ~1.10 means >=1.10.0, <1.11.0
    let q3 = "yes"; // 1 means >=1.0.0, <2.0.0
    let q4 = "no";  // =0.4.20 pins exactly
    println!("{q1} {q2} {q3} {q4}");
}
```
:::

:::quiz
? What does `serde = "1.0.150"` allow?
+ Any version from 1.0.150 up to, but not including, 2.0.0
- Exactly 1.0.150
- Any 1.0.x patch only
> Plain requirements are caret requirements.

? What is `Cargo.lock` for?
- It stops other people editing Cargo.toml
+ It records the exact resolved versions so builds are reproducible
- It caches downloaded source code
> `cargo update` rewrites it; normal builds respect it.

? Where do test-only crates go?
- `[dependencies]` with `optional = true`
+ `[dev-dependencies]`
- `[features]`
> Dev-dependencies are not compiled into your library for users.
:::

:::checklist
- I can add, remove and configure dependencies with `cargo add` and Cargo.toml
- I can read caret, tilde and exact version requirements, including the pre-1.0 rule
- I understand what `Cargo.lock` does and how `cargo update` changes it
- I can enable features on dependencies and define my own optional features
- I can inspect the dependency graph with `cargo tree` and audit it
:::
