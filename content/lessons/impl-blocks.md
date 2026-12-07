---
title: Impl blocks
summary: Attach behaviour to your types. Inherent impls, Self, constructors, associated constants, multiple impl blocks, method chaining and builders.
nodes: Impl Blocks
---

An `impl` block attaches functions to a type. Data lives in the struct or enum definition; behaviour lives in `impl`. You can write as many `impl` blocks for a type as you like, and they can be in different files of the same crate.

## Inherent methods and Self

Inside an `impl`, `Self` is an alias for the type being implemented. Use it for return types and constructors so renaming the type only touches one line.

```rust
#[derive(Debug, Clone, Copy, PartialEq)]
struct Vec2 {
    x: f64,
    y: f64,
}

impl Vec2 {
    const ZERO: Self = Self { x: 0.0, y: 0.0 }; // associated constant

    fn new(x: f64, y: f64) -> Self {
        Self { x, y }
    }

    fn length(&self) -> f64 {
        (self.x * self.x + self.y * self.y).sqrt()
    }

    fn add(self, other: Self) -> Self {
        Self::new(self.x + other.x, self.y + other.y)
    }

    fn scale(self, k: f64) -> Self {
        Self::new(self.x * k, self.y * k)
    }

    fn normalize(&mut self) {
        let len = self.length();
        if len > 0.0 {
            self.x /= len;
            self.y /= len;
        }
    }
}

fn main() {
    let v = Vec2::new(3.0, 4.0);
    println!("length {}", v.length());
    let w = v.add(Vec2::new(1.0, 1.0)).scale(2.0); // chaining works because they return Self
    println!("{w:?}");
    let mut n = v;
    n.normalize();
    println!("{n:?}, origin {:?}", Vec2::ZERO);
}
```

## Several impl blocks, enums too

Any type you define can have methods, including enums. Splitting impls by topic is common in larger code.

```rust
enum Temperature {
    Celsius(f64),
    Fahrenheit(f64),
}

impl Temperature {
    fn celsius(&self) -> f64 {
        match self {
            Temperature::Celsius(c) => *c,
            Temperature::Fahrenheit(f) => (f - 32.0) * 5.0 / 9.0,
        }
    }
}

// A second impl block for the same type: perhaps in another module.
impl Temperature {
    fn is_freezing(&self) -> bool {
        self.celsius() <= 0.0
    }
}

fn main() {
    let readings = [Temperature::Celsius(-3.0), Temperature::Fahrenheit(50.0)];
    for t in &readings {
        println!("{:.1} °C, freezing: {}", t.celsius(), t.is_freezing());
    }
}
```

## The builder pattern

Rust has no default arguments or overloading. When a type has many optional settings, a **builder** collects them with chained methods and validates once at the end.

```rust
#[derive(Debug)]
struct Server {
    host: String,
    port: u16,
    workers: usize,
    tls: bool,
}

struct ServerBuilder {
    host: String,
    port: u16,
    workers: usize,
    tls: bool,
}

impl ServerBuilder {
    fn new(host: &str) -> Self {
        Self { host: host.to_string(), port: 8080, workers: 4, tls: false }
    }
    fn port(mut self, port: u16) -> Self {
        self.port = port;
        self
    }
    fn workers(mut self, n: usize) -> Self {
        self.workers = n;
        self
    }
    fn tls(mut self, on: bool) -> Self {
        self.tls = on;
        self
    }
    fn build(self) -> Result<Server, String> {
        if self.workers == 0 {
            return Err("need at least one worker".into());
        }
        Ok(Server { host: self.host, port: self.port, workers: self.workers, tls: self.tls })
    }
}

fn main() {
    let server = ServerBuilder::new("0.0.0.0").port(443).tls(true).build();
    println!("{server:?}");
    let broken = ServerBuilder::new("localhost").workers(0).build();
    println!("{broken:?}");
}
```

## Where you cannot add an impl

You can only write inherent `impl` blocks for types defined in **your** crate. `impl String { ... }` is an error. To add methods to someone else's type, define a trait (next lesson) or wrap the type in a newtype.

```rust fails
impl String {
    fn shout(&self) -> String {
        self.to_uppercase()
    }
}

fn main() {}
```

:::exercise A stack type
Implement `Stack` with `new`, `push`, `pop -> Option<i32>`, `peek -> Option<&i32>`, `len` and `is_empty`, backed by a `Vec<i32>`. Make `push` return `&mut Self` so calls can chain.

```rust exercise
struct Stack {
    items: Vec<i32>,
}

fn main() {
    // let mut s = Stack::new();
    // s.push(1).push(2).push(3);
    // println!("peek {:?}, len {}", s.peek(), s.len());
    // while let Some(x) = s.pop() { print!("{x} "); }
    // println!("empty: {}", s.is_empty());
}
```

```rust solution
struct Stack {
    items: Vec<i32>,
}

impl Stack {
    fn new() -> Self {
        Self { items: Vec::new() }
    }
    fn push(&mut self, x: i32) -> &mut Self {
        self.items.push(x);
        self
    }
    fn pop(&mut self) -> Option<i32> {
        self.items.pop()
    }
    fn peek(&self) -> Option<&i32> {
        self.items.last()
    }
    fn len(&self) -> usize {
        self.items.len()
    }
    fn is_empty(&self) -> bool {
        self.items.is_empty()
    }
}

fn main() {
    let mut s = Stack::new();
    s.push(1).push(2).push(3);
    println!("peek {:?}, len {}", s.peek(), s.len());
    while let Some(x) = s.pop() {
        print!("{x} ");
    }
    println!("\nempty: {}", s.is_empty());
}
```
:::

:::quiz
? Inside `impl Vec2`, what does `Self` refer to?
+ The type `Vec2`
- The current instance
- The trait being implemented
> `Self` (capital S) is the type; `self` (lowercase) is the instance a method was called on.

? How do you call an associated function that takes no `self`?
- `value.new()`
+ `Type::new()`
- `new(Type)`
> Associated functions are namespaced under the type and called with `::`.

? You want to add a method to `String`. What works?
- `impl String { fn shout(&self) {} }`
+ Define a trait with the method and implement it for `String`
- Use `#[derive(Shout)]`
> Inherent impls are only allowed in the crate that defines the type. Traits are the extension mechanism.
:::

:::checklist
- I can write an `impl` block with constructors, methods and associated constants
- I can use `Self` for return types and constructors
- I can write chainable methods by returning `Self` or `&mut Self`
- I can build a type with the builder pattern
- I know why `impl String {}` is not allowed and what to do instead
:::
