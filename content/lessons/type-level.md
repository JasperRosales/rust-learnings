---
title: Generics and type-level programming
summary: Make the type system do more work. Const generics, PhantomData, the typestate pattern, zero-sized marker types, and monomorphisation's costs.
nodes: Generics & Type-Level Programming
---

Generics can carry information the compiler checks but the running program never pays for. This lesson shows the patterns that turn whole categories of runtime checks into compile errors.

## Const generics: values in types

Types can be generic over constant values, not just types. `[T; N]` is the built-in example; you can write your own.

```rust
#[derive(Debug, Clone, Copy)]
struct Vector<const N: usize>([f64; N]);

impl<const N: usize> Vector<N> {
    fn dot(&self, other: &Vector<N>) -> f64 {
        self.0.iter().zip(other.0.iter()).map(|(a, b)| a * b).sum()
    }
}

fn first_n<const N: usize>(data: &[u8]) -> Option<[u8; N]> {
    data.get(..N)?.try_into().ok()
}

fn main() {
    let a = Vector([1.0, 2.0, 3.0]);
    let b = Vector([4.0, 5.0, 6.0]);
    println!("dot = {}", a.dot(&b));
    // a.dot(&Vector([1.0, 2.0])); // compile error: Vector<3> vs Vector<2>

    let packet = [0xCA, 0xFE, 0xBA, 0xBE, 0x01];
    let magic: Option<[u8; 4]> = first_n(&packet);
    println!("{magic:02x?}");
}
```

## PhantomData and unit types

A type parameter that appears in no field is an error, because the compiler cannot work out variance or drop behaviour. `PhantomData<T>` is a zero-sized field that says "act as if I hold a `T`". It is the key to **marker types**: distinct types with no data, used purely as labels.

```rust
use std::marker::PhantomData;
use std::ops::Add;

#[derive(Debug, Clone, Copy)]
struct Meters;
#[derive(Debug, Clone, Copy)]
struct Feet;

#[derive(Debug, Clone, Copy)]
struct Length<Unit> {
    value: f64,
    unit: PhantomData<Unit>,
}

impl<U> Length<U> {
    fn new(value: f64) -> Self {
        Length { value, unit: PhantomData }
    }
}

impl<U> Add for Length<U> {
    type Output = Length<U>;
    fn add(self, o: Self) -> Self {
        Length::new(self.value + o.value)
    }
}

impl From<Length<Feet>> for Length<Meters> {
    fn from(f: Length<Feet>) -> Self {
        Length::new(f.value * 0.3048)
    }
}

fn main() {
    let run: Length<Meters> = Length::new(400.0);
    let lap: Length<Feet> = Length::new(1312.0);
    // let wrong = run + lap; // compile error: mismatched units
    let total = run + Length::<Meters>::from(lap);
    println!("{:.1} m, and Length is still {} bytes", total.value, std::mem::size_of::<Length<Meters>>());
}
```

## The typestate pattern

Encode an object's state in its type, so calling a method in the wrong state does not compile. Each transition consumes `self` and returns the value in its new state.

```rust
use std::marker::PhantomData;

struct Disconnected;
struct Connected;
struct Authenticated;

struct Session<State> {
    host: String,
    log: Vec<String>,
    _state: PhantomData<State>,
}

impl Session<Disconnected> {
    fn new(host: &str) -> Self {
        Session { host: host.into(), log: vec![], _state: PhantomData }
    }
    fn connect(mut self) -> Session<Connected> {
        self.log.push(format!("connected to {}", self.host));
        Session { host: self.host, log: self.log, _state: PhantomData }
    }
}

impl Session<Connected> {
    fn login(mut self, user: &str, password: &str) -> Result<Session<Authenticated>, Session<Connected>> {
        if password == "hunter2" {
            self.log.push(format!("logged in as {user}"));
            Ok(Session { host: self.host, log: self.log, _state: PhantomData })
        } else {
            self.log.push("bad password".into());
            Err(self)
        }
    }
}

impl Session<Authenticated> {
    fn send(&mut self, cmd: &str) {
        self.log.push(format!("sent {cmd:?}"));
    }
}

// Methods for every state:
impl<S> Session<S> {
    fn history(&self) -> &[String] {
        &self.log
    }
}

fn main() {
    let s = Session::new("db.internal").connect();
    // s.send("SELECT 1"); // compile error: no method `send` on Session<Connected>
    let mut s = match s.login("admin", "hunter2") {
        Ok(auth) => auth,
        Err(s) => panic!("login failed: {:?}", s.history()),
    };
    s.send("SELECT 1");
    println!("{:#?}", s.history());
}
```

Network protocol clients, builders that require certain fields, and hardware drivers (pins configured as input or output) use this pattern widely. The states are zero-sized, so it costs nothing at run time.

## Zero-sized types and sealed traits

Marker types can also implement traits, letting generic code branch at compile time:

```rust
trait Endian {
    fn read_u32(b: [u8; 4]) -> u32;
}
struct Big;
struct Little;
impl Endian for Big {
    fn read_u32(b: [u8; 4]) -> u32 {
        u32::from_be_bytes(b)
    }
}
impl Endian for Little {
    fn read_u32(b: [u8; 4]) -> u32 {
        u32::from_le_bytes(b)
    }
}

struct Reader<'a, E: Endian> {
    data: &'a [u8],
    _e: std::marker::PhantomData<E>,
}

impl<'a, E: Endian> Reader<'a, E> {
    fn new(data: &'a [u8]) -> Self {
        Reader { data, _e: std::marker::PhantomData }
    }
    fn u32_at(&self, i: usize) -> Option<u32> {
        Some(E::read_u32(self.data.get(i..i + 4)?.try_into().ok()?))
    }
}

fn main() {
    let bytes = [0x00, 0x00, 0x1f, 0x90];
    println!("big: {:?}", Reader::<Big>::new(&bytes).u32_at(0));
    println!("little: {:?}", Reader::<Little>::new(&bytes).u32_at(0));
}
```

To stop other crates from implementing your marker trait (so you can rely on the closed set), use the **sealed trait** pattern: make the trait require a supertrait from a private module.

## Monomorphisation costs

Every distinct instantiation of a generic function is compiled separately (`largest::<i32>`, `largest::<f64>`, ...). That gives top speed but grows binaries and compile times. Two tricks keep it in check:

```rust
use std::path::Path;

// The generic shim is tiny; the real work is compiled once.
pub fn read_config<P: AsRef<Path>>(path: P) -> std::io::Result<String> {
    fn inner(path: &Path) -> std::io::Result<String> {
        std::fs::read_to_string(path)
    }
    inner(path.as_ref())
}

fn main() {
    println!("{:?}", read_config("/nonexistent").is_err());
    println!("{:?}", read_config(String::from("/also/missing")).is_err());
}
```

The other trick is to accept `&dyn Trait` in cold code paths where the dynamic call does not matter.

:::exercise Typestate request builder
Make a `Request<NoUrl>` / `Request<HasUrl>` builder so `send()` only exists once `url()` has been called. `header()` should work in both states.

```rust exercise
fn main() {
    // let r = Request::new().header("Accept", "text/plain").url("http://x/").header("X-Id", "1");
    // println!("{}", r.send());
    // Request::new().send(); // should not compile
}
```

```rust solution
use std::marker::PhantomData;

struct NoUrl;
struct HasUrl;

struct Request<S> {
    url: String,
    headers: Vec<(String, String)>,
    _s: PhantomData<S>,
}

impl Request<NoUrl> {
    fn new() -> Self {
        Request { url: String::new(), headers: vec![], _s: PhantomData }
    }
    fn url(self, url: &str) -> Request<HasUrl> {
        Request { url: url.into(), headers: self.headers, _s: PhantomData }
    }
}

impl<S> Request<S> {
    fn header(mut self, k: &str, v: &str) -> Self {
        self.headers.push((k.into(), v.into()));
        self
    }
}

impl Request<HasUrl> {
    fn send(&self) -> String {
        format!("GET {} with {} header(s)", self.url, self.headers.len())
    }
}

fn main() {
    let r = Request::new().header("Accept", "text/plain").url("http://x/").header("X-Id", "1");
    println!("{}", r.send());
}
```
:::

:::quiz
? What does `PhantomData<T>` cost at run time?
+ Nothing: it is zero-sized
- One pointer
- The size of `T`
> It only informs the compiler about `T` for type checking, variance and drop checking.

? In the typestate pattern, how does `connect()` change the state?
- It sets a `state` field
+ It consumes `self` and returns the same data as a different type
- It uses `unsafe` casting
> Consuming `self` means the old state can never be used again.

? What is a downside of heavy generic use?
- Slower runtime
+ Larger binaries and longer compile times from monomorphisation
- Generics cannot be inlined
> Each instantiation is a separate copy of the code.
:::

:::checklist
- I can write types and functions with const generics
- I can use `PhantomData` and zero-sized marker types to tag values with units or roles
- I can implement the typestate pattern so invalid call orders do not compile
- I can explain monomorphisation and use the inner-function trick to limit code bloat
:::
