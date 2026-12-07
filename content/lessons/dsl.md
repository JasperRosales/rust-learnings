---
title: Domain-specific languages in Rust
summary: Build small languages inside Rust. Fluent builder APIs, operator overloading, and macro-based DSLs that check their input at compile time, with a routing table and a packet description as examples.
nodes: Domain-Specific Languages (DSLs) in Rust
---

A **domain-specific language** is a small language tailored to one job: routes for a web server, a state machine, a query, a binary packet layout. Rust gives you three ways to build one, from least to most magic.

| Technique | Feels like | Checked | Example crates |
|---|---|---|---|
| Builder / fluent API | Method chains | By the type system | `clap` builder, `reqwest` |
| Operator overloading | Maths-like expressions | By the type system | `nalgebra`, query builders |
| Macros | New syntax | At expansion, then by the type system | `html!`, `sqlx::query!`, `nom` combinators |

Prefer the least magical technique that reads well. Plain functions and types give the best error messages and editor support.

## 1. A fluent builder

```rust
#[derive(Debug, Clone, Copy, PartialEq)]
enum Method {
    Get,
    Post,
}

type Handler = fn(&str) -> String;

#[derive(Default)]
struct Router {
    routes: Vec<(Method, String, Handler)>,
}

impl Router {
    fn new() -> Self {
        Router::default()
    }
    fn get(mut self, path: &str, h: Handler) -> Self {
        self.routes.push((Method::Get, path.into(), h));
        self
    }
    fn post(mut self, path: &str, h: Handler) -> Self {
        self.routes.push((Method::Post, path.into(), h));
        self
    }
    fn handle(&self, method: Method, path: &str, body: &str) -> String {
        self.routes
            .iter()
            .find(|(m, p, _)| *m == method && p == path)
            .map(|(_, _, h)| h(body))
            .unwrap_or_else(|| "404 not found".into())
    }
}

fn main() {
    let app = Router::new()
        .get("/", |_| "200 welcome".into())
        .get("/health", |_| "200 ok".into())
        .post("/echo", |body| format!("200 {body}"));

    println!("{}", app.handle(Method::Get, "/health", ""));
    println!("{}", app.handle(Method::Post, "/echo", "ping"));
    println!("{}", app.handle(Method::Get, "/missing", ""));
}
```

## 2. Operator overloading

Implementing `std::ops` traits lets your types use `+`, `&`, `|`, `!` and friends. Here a tiny filter language for packets:

```rust
use std::ops::{BitAnd, BitOr, Not};

#[derive(Debug)]
struct Packet {
    port: u16,
    proto: &'static str,
    len: usize,
}

struct Filter(Box<dyn Fn(&Packet) -> bool>);

impl Filter {
    fn new(f: impl Fn(&Packet) -> bool + 'static) -> Self {
        Filter(Box::new(f))
    }
    fn matches(&self, p: &Packet) -> bool {
        (self.0)(p)
    }
}

impl BitAnd for Filter {
    type Output = Filter;
    fn bitand(self, rhs: Filter) -> Filter {
        Filter::new(move |p| self.matches(p) && rhs.matches(p))
    }
}
impl BitOr for Filter {
    type Output = Filter;
    fn bitor(self, rhs: Filter) -> Filter {
        Filter::new(move |p| self.matches(p) || rhs.matches(p))
    }
}
impl Not for Filter {
    type Output = Filter;
    fn not(self) -> Filter {
        Filter::new(move |p| !self.matches(p))
    }
}

fn port(n: u16) -> Filter {
    Filter::new(move |p| p.port == n)
}
fn proto(s: &'static str) -> Filter {
    Filter::new(move |p| p.proto == s)
}
fn larger_than(n: usize) -> Filter {
    Filter::new(move |p| p.len > n)
}

fn main() {
    // Reads almost like a tcpdump expression:
    let f = (proto("tcp") & (port(80) | port(443))) & !larger_than(1400);

    let packets = [
        Packet { port: 443, proto: "tcp", len: 600 },
        Packet { port: 443, proto: "tcp", len: 1500 },
        Packet { port: 53, proto: "udp", len: 80 },
        Packet { port: 80, proto: "tcp", len: 40 },
    ];
    for p in &packets {
        println!("{:5} {p:?}", f.matches(p));
    }
}
```

## 3. A macro DSL

When method chains get noisy, a `macro_rules!` macro can accept syntax that looks like the domain. This one describes a binary packet layout and generates a struct plus a big-endian parser:

```rust
macro_rules! packet {
    ($name:ident { $($field:ident : $ty:ty),* $(,)? }) => {
        #[derive(Debug)]
        struct $name { $($field: $ty),* }

        impl $name {
            const SIZE: usize = 0 $(+ std::mem::size_of::<$ty>())*;

            fn parse(mut bytes: &[u8]) -> Option<Self> {
                if bytes.len() < Self::SIZE {
                    return None;
                }
                $(
                    let (head, rest) = bytes.split_at(std::mem::size_of::<$ty>());
                    let $field = <$ty>::from_be_bytes(head.try_into().ok()?);
                    bytes = rest;
                )*
                let _ = bytes;
                Some($name { $($field),* })
            }
        }
    };
}

packet!(UdpHeader {
    src_port: u16,
    dst_port: u16,
    length: u16,
    checksum: u16,
});

fn main() {
    let raw = [0xC3, 0x50, 0x00, 0x35, 0x00, 0x1C, 0xAB, 0xCD, /* payload */ 1, 2, 3];
    println!("header is {} bytes", UdpHeader::SIZE);
    println!("{:?}", UdpHeader::parse(&raw));
    println!("{:?}", UdpHeader::parse(&raw[..4]));
}
```

The macro computes the header size at compile time and writes one parsing step per field. Change the field list and the parser updates itself.

## A state machine DSL

Another classic: declare transitions as a table, get an enum and a checked `next` function.

```rust
macro_rules! state_machine {
    (
        $name:ident { $($state:ident),+ $(,)? }
        $($from:ident --$event:ident--> $to:ident),* $(,)?
    ) => {
        #[derive(Debug, Clone, Copy, PartialEq)]
        enum $name { $($state),+ }

        impl $name {
            fn next(self, event: &str) -> Result<Self, String> {
                match (self, event) {
                    $( ($name::$from, stringify!($event)) => Ok($name::$to), )*
                    (s, e) => Err(format!("{s:?} cannot handle {e:?}")),
                }
            }
        }
    };
}

// TCP's connection states, simplified
state_machine! {
    Tcp { Closed, SynSent, Established, FinWait }
    Closed --connect--> SynSent,
    SynSent --synack--> Established,
    Established --close--> FinWait,
    FinWait --ack--> Closed,
}

fn main() {
    let mut s = Tcp::Closed;
    for ev in ["connect", "synack", "close", "close", "ack"] {
        match s.next(ev) {
            Ok(n) => {
                println!("{s:?} --{ev}--> {n:?}");
                s = n;
            }
            Err(e) => println!("rejected: {e}"),
        }
    }
}
```

A typo such as `Establised --close--> FinWait` is a compile error, because the expansion names a variant that does not exist.

## When to build a DSL

- **Do** when the same structure is written many times and the DSL removes real noise (routes, schemas, protocol layouts).
- **Do not** when a few functions would do. Every DSL is something new for readers to learn, and macro errors are harder to read.
- **Validate early**: macros can reject bad input with `compile_error!("...")` in a rule, and proc macros with spanned errors.

:::exercise Add a filter
Extend the operator DSL with a `len_between(a, b)` filter and a filter that matches UDP DNS traffic (`port 53`). Print which packets match `dns | (proto("tcp") & len_between(0, 100))`.

```rust exercise
fn main() {
    // copy the Filter DSL from above, then add len_between and the new expression
}
```

```rust solution
use std::ops::{BitAnd, BitOr};

#[derive(Debug)]
struct Packet {
    port: u16,
    proto: &'static str,
    len: usize,
}

struct Filter(Box<dyn Fn(&Packet) -> bool>);

impl Filter {
    fn new(f: impl Fn(&Packet) -> bool + 'static) -> Self {
        Filter(Box::new(f))
    }
    fn matches(&self, p: &Packet) -> bool {
        (self.0)(p)
    }
}
impl BitAnd for Filter {
    type Output = Filter;
    fn bitand(self, r: Filter) -> Filter {
        Filter::new(move |p| self.matches(p) && r.matches(p))
    }
}
impl BitOr for Filter {
    type Output = Filter;
    fn bitor(self, r: Filter) -> Filter {
        Filter::new(move |p| self.matches(p) || r.matches(p))
    }
}

fn port(n: u16) -> Filter {
    Filter::new(move |p| p.port == n)
}
fn proto(s: &'static str) -> Filter {
    Filter::new(move |p| p.proto == s)
}
fn len_between(a: usize, b: usize) -> Filter {
    Filter::new(move |p| (a..=b).contains(&p.len))
}

fn main() {
    let dns = proto("udp") & port(53);
    let f = dns | (proto("tcp") & len_between(0, 100));
    let packets = [
        Packet { port: 53, proto: "udp", len: 80 },
        Packet { port: 80, proto: "tcp", len: 40 },
        Packet { port: 443, proto: "tcp", len: 900 },
        Packet { port: 123, proto: "udp", len: 48 },
    ];
    for p in &packets {
        println!("{:5} {p:?}", f.matches(p));
    }
}
```
:::

:::quiz
? Which DSL technique gives the best compiler errors and editor support?
+ A builder or fluent API made of ordinary methods
- A procedural macro
- A `macro_rules!` macro with `tt` captures
> Plain functions and types are fully understood by the compiler and IDE.

? How does the `packet!` macro know the header size?
- It measures it at run time
+ It sums `size_of` of every field type in a constant expression
- The user passes it in
> `0 $(+ size_of::<$ty>())*` expands to one constant addition per field.

? Which trait lets `filter_a & filter_b` compile?
- `Add`
+ `BitAnd`
- `And`
> Operators map to traits in `std::ops`: `&` is `BitAnd`, `|` is `BitOr`, `!` is `Not`.
:::

:::checklist
- I can explain what a DSL is and the three ways to build one in Rust
- I can write a fluent builder API
- I can overload operators with `std::ops` traits to build expressions
- I can write a macro DSL that generates types and functions from a declaration
- I can judge when a DSL is worth its learning cost
:::
