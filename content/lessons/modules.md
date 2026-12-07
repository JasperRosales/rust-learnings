---
title: Code organisation and namespacing
summary: Packages contain crates, crates contain a tree of modules. Learn mod, pub, use, paths, the file layout Cargo expects, and how privacy keeps internals internal.
nodes: Code Organization & Namespacing
---

## Packages, crates and modules

| Term | What it is |
|---|---|
| **Package** | A folder with a `Cargo.toml`. Contains one or more crates. |
| **Crate** | One compilation unit: a binary (`src/main.rs`) or a library (`src/lib.rs`). A package has at most one library crate and any number of binaries (`src/bin/*.rs`). |
| **Module** | A namespace inside a crate, declared with `mod`. Modules form a tree rooted at the crate root. |
| **Path** | The name of an item in that tree: `crate::net::tcp::connect`. |

## Modules in one file

```rust
mod net {
    pub mod tcp {
        pub fn connect(addr: &str) -> String {
            format!("connected to {addr} ({})", super::describe())
        }
    }

    fn describe() -> &'static str {
        "private helper in net" // private: visible inside net and its children
    }

    pub struct Endpoint {
        pub host: String, // fields are private unless marked pub
        port: u16,
    }

    impl Endpoint {
        pub fn new(host: &str, port: u16) -> Self {
            Endpoint { host: host.to_string(), port }
        }
        pub fn port(&self) -> u16 {
            self.port
        }
    }
}

use net::tcp; // bring a path into scope

fn main() {
    println!("{}", tcp::connect("10.0.0.1:80"));
    let e = net::Endpoint::new("example.com", 443);
    println!("{}:{}", e.host, e.port());
    // e.port = 80;           // error: field `port` is private
    // net::describe();       // error: function `describe` is private
}
```

## Privacy rules

- Everything is **private by default**.
- A private item is visible in the module where it is defined **and in that module's descendants**. Parents cannot see into their children's private items.
- `pub` makes an item visible to anyone who can see its parent module.
- Struct fields have their own visibility. Enum variants are public if the enum is.
- Finer control: `pub(crate)` (anywhere in this crate), `pub(super)` (the parent module), `pub(in crate::path)`.

Toggle `pub` on the items in this crate and check which ones `main` can reach:

::viz[module-tree]

## Splitting modules into files

`mod name;` (with a semicolon instead of a body) tells the compiler to load the module from a file:

```text
my-server/
├── Cargo.toml
└── src/
    ├── main.rs          // mod config; mod net;
    ├── config.rs        // the `config` module
    └── net/
        ├── mod.rs       // the `net` module (or src/net.rs, the newer style)
        ├── tcp.rs       // `net::tcp`, declared in net/mod.rs with `pub mod tcp;`
        └── udp.rs
```

```rust nocheck
// src/main.rs
mod config;
mod net;

use crate::net::tcp::Listener;

fn main() {
    let cfg = config::load();
    let listener = Listener::bind(&cfg.addr);
    listener.run();
}
```

```rust nocheck
// src/net/mod.rs (or src/net.rs)
pub mod tcp;
mod udp; // private: only `net` and its children can use it

pub use tcp::Listener; // re-export: callers can write net::Listener
```

:::note
`src/net.rs` + `src/net/tcp.rs` (newer style) and `src/net/mod.rs` + `src/net/tcp.rs` (older style) are equivalent. Pick one per project.
:::

## use, paths and re-exports

```rust
use std::collections::{BTreeMap, HashMap}; // several items from one path
use std::fmt::{self, Display};             // the module itself plus an item
use std::io::Result as IoResult;           // rename to avoid a clash

mod shapes {
    pub mod circle {
        pub fn area(r: f64) -> f64 {
            std::f64::consts::PI * r * r
        }
    }
    pub use circle::area as circle_area; // re-export with a nicer path
}

struct Celsius(f64);

impl Display for Celsius {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "{}°C", self.0)
    }
}

fn read() -> IoResult<()> {
    Ok(())
}

fn main() {
    let mut a: HashMap<&str, i32> = HashMap::new();
    let mut b: BTreeMap<&str, i32> = BTreeMap::new();
    a.insert("x", 1);
    b.insert("y", 2);
    println!("{a:?} {b:?} {} {:.2}", Celsius(21.5), shapes::circle_area(1.0));
    read().unwrap();
}
```

| Path start | Means |
|---|---|
| `crate::` | The root of the current crate |
| `self::` | The current module |
| `super::` | The parent module |
| `std::`, `serde::` | An external crate (dependencies are in scope by name) |

Conventions: import **types** directly (`use std::collections::HashMap;`), but import the **parent module of functions** (`use std::fs;` then `fs::read_to_string`), so call sites show where a function comes from.

## Libraries and binaries in one package

A common layout keeps logic in `src/lib.rs` and a thin `src/main.rs` that calls it. The binary uses the library by the package name, exactly as an outside user would, and integration tests can test the library directly.

```rust nocheck
// src/lib.rs
pub mod protocol;
pub fn run(addr: &str) -> std::io::Result<()> { /* ... */ Ok(()) }

// src/main.rs
fn main() -> std::io::Result<()> {
    my_server::run("127.0.0.1:7878") // crate name from Cargo.toml
}
```

## Workspaces

Large projects split into several packages in one **workspace**, sharing one `Cargo.lock` and `target/` directory:

```toml file=Cargo.toml
[workspace]
members = ["server", "client", "protocol"]
resolver = "3"
```

:::exercise Fix the visibility
Make this compile by adding the minimum `pub` keywords. Do not make `secret` public.

```rust exercise fails
mod bank {
    pub struct Account {
        owner: String,
        balance: u64,
    }

    impl Account {
        fn open(owner: &str) -> Self {
            Account { owner: owner.to_string(), balance: secret() }
        }
        fn balance(&self) -> u64 {
            self.balance
        }
    }

    fn secret() -> u64 {
        100
    }
}

fn main() {
    let acc = bank::Account::open("ferris");
    println!("{} has {}", acc.owner, acc.balance());
}
```

```rust solution
mod bank {
    pub struct Account {
        pub owner: String,
        balance: u64,
    }

    impl Account {
        pub fn open(owner: &str) -> Self {
            Account { owner: owner.to_string(), balance: secret() }
        }
        pub fn balance(&self) -> u64 {
            self.balance
        }
    }

    fn secret() -> u64 {
        100
    }
}

fn main() {
    let acc = bank::Account::open("ferris");
    println!("{} has {}", acc.owner, acc.balance());
}
```
:::

:::quiz
? A private function in module `net` can be called from...
- Anywhere in the crate
+ `net` itself and modules nested inside `net`
- Only `net`'s parent
> Privacy flows downward: children can see their ancestors' private items.

? Where does `mod config;` in `src/main.rs` look for the module?
+ `src/config.rs` or `src/config/mod.rs`
- `config/lib.rs`
- `Cargo.toml`
> Module files mirror the module tree.

? What does `pub use inner::Thing;` do?
- Makes `inner` public
+ Re-exports `Thing` so others can reach it through the current module's path
- Copies `Thing` into this module
> Re-exports let you present a tidy public API while keeping the internal layout free.
:::

:::checklist
- I can explain packages, crates, modules and paths
- I can declare modules inline and in separate files
- I can apply privacy rules, including field privacy and `pub(crate)`
- I can use `use`, `as`, `self`, `super`, `crate` and re-exports with `pub use`
- I can lay out a package with `lib.rs` plus a thin `main.rs`
:::
