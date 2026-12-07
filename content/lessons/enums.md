---
title: Enums
summary: A value that is exactly one of several variants, each able to carry its own data. With match, enums make invalid states unrepresentable.
nodes: Enums
---

A struct says "this AND that". An **enum** says "this OR that". Each variant can carry different data, and `match` forces you to handle every one. Rust's enums are what other languages call tagged unions, sum types or algebraic data types.

## Variants with and without data

```rust
#[derive(Debug)]
enum Message {
    Quit,                         // no data
    Move { x: i32, y: i32 },      // named fields, like a struct
    Write(String),                // one value
    ChangeColor(u8, u8, u8),      // several values
}

impl Message {
    fn describe(&self) -> String {
        match self {
            Message::Quit => "quit".to_string(),
            Message::Move { x, y } => format!("move to ({x}, {y})"),
            Message::Write(text) => format!("write {text:?}"),
            Message::ChangeColor(r, g, b) => format!("colour #{r:02x}{g:02x}{b:02x}"),
        }
    }
}

fn main() {
    let inbox = vec![
        Message::Write("hello".into()),
        Message::Move { x: 3, y: -1 },
        Message::ChangeColor(255, 128, 0),
        Message::Quit,
    ];
    for m in &inbox {
        println!("{}", m.describe());
    }
}
```

## Make invalid states unrepresentable

Compare two ways to model a network connection:

```rust
// With a struct, nothing stops nonsense like connected == false with a session id.
#[allow(dead_code)]
struct LooseConnection {
    connected: bool,
    session_id: Option<u64>,
    error: Option<String>,
}

// With an enum, each state carries exactly the data that makes sense for it.
#[derive(Debug)]
enum Connection {
    Disconnected,
    Connecting { attempt: u32 },
    Connected { session_id: u64 },
    Failed { reason: String },
}

fn next(state: Connection) -> Connection {
    match state {
        Connection::Disconnected => Connection::Connecting { attempt: 1 },
        Connection::Connecting { attempt } if attempt >= 3 => Connection::Failed {
            reason: format!("gave up after {attempt} attempts"),
        },
        Connection::Connecting { attempt } if attempt == 2 => Connection::Connected { session_id: 42 },
        Connection::Connecting { attempt } => Connection::Connecting { attempt: attempt + 1 },
        done => done, // Connected and Failed stay as they are
    }
}

fn main() {
    let mut state = Connection::Disconnected;
    for _ in 0..4 {
        state = next(state);
        println!("{state:?}");
    }
}
```

This is how the networking lessons will model protocol states.

## Option: Rust's answer to null

The standard library defines `enum Option<T> { None, Some(T) }`. A value that might be absent has type `Option<T>`, and you cannot use it as a `T` until you have checked.

```rust
fn find_user(id: u32) -> Option<&'static str> {
    match id {
        1 => Some("ferris"),
        2 => Some("corro"),
        _ => None,
    }
}

fn main() {
    for id in [1, 7] {
        match find_user(id) {
            Some(name) => println!("user {id} is {name}"),
            None => println!("no user {id}"),
        }
    }
    // Handy methods instead of a full match:
    let name = find_user(7).unwrap_or("guest");
    let len = find_user(2).map(|n| n.len());
    println!("{name} {len:?}");
}
```

`Result<T, E>` (`Ok(T)` or `Err(E)`) works the same way for operations that can fail. Both get a full lesson in Error Handling.

## C-like enums

Variants without data can have explicit integer values, which is useful for protocol codes and flags.

```rust
#[derive(Debug, Clone, Copy, PartialEq)]
#[repr(u8)]
enum Opcode {
    Ping = 0x01,
    Pong = 0x02,
    Data = 0x10,
}

impl Opcode {
    fn from_byte(b: u8) -> Option<Opcode> {
        match b {
            0x01 => Some(Opcode::Ping),
            0x02 => Some(Opcode::Pong),
            0x10 => Some(Opcode::Data),
            _ => None,
        }
    }
}

fn main() {
    let byte = Opcode::Data as u8;
    println!("Data is 0x{byte:02x}, back again: {:?}", Opcode::from_byte(byte));
    println!("unknown byte: {:?}", Opcode::from_byte(0xff));
}
```

## How big is an enum?

An enum is as large as its biggest variant plus a tag that says which variant it holds. Pick a type below and look at its layout. Note `Option<Box<T>>`: the compiler stores `None` as a null pointer, so the option costs nothing.

::viz[memory-layout]

:::exercise Traffic light
Model a traffic light as an enum with `Red`, `Yellow` and `Green`. Write `next(self) -> Self` and `seconds(&self) -> u32` (Red 30, Yellow 5, Green 25), then simulate one full cycle starting at Red.

```rust exercise
enum Light {
    Red,
}

fn main() {
    let light = Light::Red;
    // print each light and its duration for one full cycle
}
```

```rust solution
#[derive(Debug, Clone, Copy, PartialEq)]
enum Light {
    Red,
    Yellow,
    Green,
}

impl Light {
    fn next(self) -> Self {
        match self {
            Light::Red => Light::Green,
            Light::Green => Light::Yellow,
            Light::Yellow => Light::Red,
        }
    }
    fn seconds(&self) -> u32 {
        match self {
            Light::Red => 30,
            Light::Yellow => 5,
            Light::Green => 25,
        }
    }
}

fn main() {
    let mut light = Light::Red;
    loop {
        println!("{light:?} for {} s", light.seconds());
        light = light.next();
        if light == Light::Red {
            break;
        }
    }
}
```
:::

:::quiz
? What is the main difference between a struct and an enum?
- Enums cannot hold data
+ A struct holds all of its fields at once; an enum value is exactly one of its variants
- Enums are always stored on the heap
> Structs are product types (A and B), enums are sum types (A or B).

? Why does Rust use `Option<T>` instead of null?
- It is faster
+ The type system then forces you to handle the missing case before using the value
- Null is reserved for unsafe code
> You cannot call a method of `T` on an `Option<T>`; you have to match, unwrap or map first.

? How large is `Option<Box<u64>>` on a 64-bit machine?
- 16 bytes
- 9 bytes
+ 8 bytes
> A `Box` is never null, so `None` is encoded as the null pointer (the niche optimisation).
:::

:::checklist
- I can define enums whose variants carry no data, tuple data or named fields
- I can match on every variant and pull the data out
- I can model a state machine so that invalid states cannot be built
- I can use `Option<T>` with `match`, `unwrap_or` and `map`
- I can give C-like enums explicit discriminants and convert them to and from integers
:::
