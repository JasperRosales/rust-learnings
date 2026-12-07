---
title: Trait bounds and associated types
summary: Constrain generic code with bounds, tidy them with where clauses, return impl Trait, and understand associated types versus generic parameters, the pattern behind Iterator.
nodes: Trait Bounds and Associated Types
---

## Generic functions need bounds

A generic `T` can be anything, so you cannot do anything with it until you say what it supports. A **trait bound** is that promise.

```rust fails
fn largest<T>(items: &[T]) -> &T {
    let mut best = &items[0];
    for x in items {
        if x > best { // error: binary operation `>` cannot be applied to type `&T`
            best = x;
        }
    }
    best
}

fn main() {
    println!("{}", largest(&[3, 9, 2]));
}
```

```rust
fn largest<T: PartialOrd>(items: &[T]) -> &T {
    let mut best = &items[0];
    for x in items {
        if x > best {
            best = x;
        }
    }
    best
}

fn main() {
    println!("{}", largest(&[3, 9, 2]));
    println!("{}", largest(&["tcp", "udp", "quic"]));
    println!("{}", largest(&[1.5, -0.5]));
}
```

## Several bounds and where clauses

Combine bounds with `+`. When signatures get long, move them into a `where` clause.

```rust
use std::collections::HashMap;
use std::fmt::{Debug, Display};
use std::hash::Hash;

fn tally<T>(items: &[T]) -> HashMap<T, usize>
where
    T: Eq + Hash + Clone,
{
    let mut counts = HashMap::new();
    for item in items {
        *counts.entry(item.clone()).or_insert(0) += 1;
    }
    counts
}

fn show_pair<A, B>(a: A, b: B) -> String
where
    A: Display,
    B: Debug,
{
    format!("{a} / {b:?}")
}

fn main() {
    let mut t: Vec<_> = tally(&["get", "post", "get", "get"]).into_iter().collect();
    t.sort();
    println!("{t:?}");
    println!("{}", show_pair(404, Some("not found")));
}
```

## impl Trait

In **argument position**, `impl Trait` is shorthand for an anonymous generic parameter. In **return position**, it means "some concrete type that implements this trait, which I am not naming". That is the only way to return closures and long iterator chains without boxing.

```rust
fn evens(limit: u32) -> impl Iterator<Item = u32> {
    (0..limit).filter(|n| n % 2 == 0)
}

fn make_greeter(greeting: &str) -> impl Fn(&str) -> String {
    let g = greeting.to_string();
    move |name| format!("{g}, {name}!")
}

fn total(xs: impl IntoIterator<Item = u32>) -> u32 {
    xs.into_iter().sum()
}

fn main() {
    println!("{:?}", evens(10).collect::<Vec<_>>());
    let hi = make_greeter("Hi");
    println!("{}", hi("Ferris"));
    println!("{} {}", total(vec![1, 2, 3]), total(evens(7)));
}
```

:::note
A function returning `impl Trait` must return one single concrete type. `if x { a_vec.into_iter() } else { other.iter().copied() }` does not compile; box it (`Box<dyn Iterator<Item = T>>`) or restructure.
:::

## Associated types

Some traits have a type "slot" that each implementation fills in once. `Iterator` is the famous one:

```rust nocheck
pub trait Iterator {
    type Item;                       // associated type
    fn next(&mut self) -> Option<Self::Item>;
}
```

Why not `trait Iterator<T>`? Because a type should have **one** item type. With a generic parameter, a type could implement `Iterator<u8>` and `Iterator<String>` at once, and every call site would need annotations to pick. An associated type says "for this implementing type, the item type is determined".

```rust
trait Decoder {
    type Output;
    type Error: std::fmt::Debug;
    fn decode(&self, bytes: &[u8]) -> Result<Self::Output, Self::Error>;
}

struct U16Be;
struct Utf8Line;

impl Decoder for U16Be {
    type Output = u16;
    type Error = &'static str;
    fn decode(&self, b: &[u8]) -> Result<u16, Self::Error> {
        let arr: [u8; 2] = b.try_into().map_err(|_| "need exactly 2 bytes")?;
        Ok(u16::from_be_bytes(arr))
    }
}

impl Decoder for Utf8Line {
    type Output = String;
    type Error = std::str::Utf8Error;
    fn decode(&self, b: &[u8]) -> Result<String, Self::Error> {
        Ok(std::str::from_utf8(b)?.trim_end().to_string())
    }
}

// Generic code can talk about D::Output without naming it.
fn decode_all<D: Decoder>(d: &D, frames: &[&[u8]]) -> Vec<Result<D::Output, D::Error>> {
    frames.iter().map(|f| d.decode(f)).collect()
}

fn main() {
    println!("{:?}", decode_all(&U16Be, &[&[0x1f, 0x90], &[1]]));
    println!("{:?}", decode_all(&Utf8Line, &[b"PING\r\n", &[0xff]]));
}
```

## Bounding associated types

You can constrain an associated type in a bound: "any iterator whose items are displayable".

```rust
use std::fmt::Display;

fn join_all<I>(items: I, sep: &str) -> String
where
    I: IntoIterator,
    I::Item: Display,
{
    let mut out = String::new();
    for (i, item) in items.into_iter().enumerate() {
        if i > 0 {
            out.push_str(sep);
        }
        out.push_str(&item.to_string());
    }
    out
}

fn main() {
    println!("{}", join_all([80, 443, 8080], ", "));
    println!("{}", join_all(vec!["GET", "/"], " "));
    println!("{}", join_all("abc".chars(), "-"));
}
```

`Iterator<Item = u32>` (equality on an associated type) and `I::Item: Display` (a bound on it) are the two forms you will see most.

## Generic structs and impls

```rust
#[derive(Debug)]
struct Pair<T> {
    a: T,
    b: T,
}

impl<T> Pair<T> {
    fn new(a: T, b: T) -> Self {
        Pair { a, b }
    }
    fn swap(self) -> Self {
        Pair { a: self.b, b: self.a }
    }
}

// Methods that exist only when T supports comparison:
impl<T: PartialOrd + Copy> Pair<T> {
    fn max(&self) -> T {
        if self.a > self.b { self.a } else { self.b }
    }
}

fn main() {
    let p = Pair::new(3, 8);
    println!("max {}", p.max());
    println!("{:?}", p.swap());
    let words = Pair::new(String::from("x"), String::from("y")); // no max(): String is not Copy
    println!("{:?}", words.swap());
}
```

:::exercise A generic cache
Write `Cache<K, V>` wrapping a `HashMap`, with `get_or_insert_with(&mut self, key: K, f: impl FnOnce() -> V) -> &V`. Put the right bounds on the `impl`. Count how many times the expensive function runs.

```rust exercise
use std::collections::HashMap;

struct Cache<K, V> {
    map: HashMap<K, V>,
}

fn main() {
    let mut calls = 0;
    // let mut cache = Cache { map: HashMap::new() };
    // for key in ["a", "b", "a", "a", "c"] {
    //     let v = cache.get_or_insert_with(key, || { calls += 1; key.len() * 100 });
    //     println!("{key} -> {v}");
    // }
    println!("expensive calls: {calls}");
}
```

```rust solution
use std::collections::HashMap;
use std::hash::Hash;

struct Cache<K, V> {
    map: HashMap<K, V>,
}

impl<K: Eq + Hash, V> Cache<K, V> {
    fn get_or_insert_with(&mut self, key: K, f: impl FnOnce() -> V) -> &V {
        self.map.entry(key).or_insert_with(f)
    }
}

fn main() {
    let mut calls = 0;
    let mut cache = Cache { map: HashMap::new() };
    for key in ["a", "b", "a", "a", "c"] {
        let v = cache.get_or_insert_with(key, || {
            calls += 1;
            key.len() * 100
        });
        println!("{key} -> {v}");
    }
    println!("expensive calls: {calls}");
}
```
:::

:::quiz
? Why does `fn largest<T>(xs: &[T]) -> &T` fail when it uses `>`?
+ Nothing says `T` supports comparison; add `T: PartialOrd`
- Generic functions cannot return references
- `>` only works on integers
> Bounds are the contract that lets generic code use a capability.

? What does `fn f() -> impl Iterator<Item = u8>` promise?
- It returns a `Box<dyn Iterator>`
+ It returns one specific iterator type, unnamed, that yields `u8`
- It can return different iterator types on different calls
> Return-position `impl Trait` is a single hidden concrete type.

? Why is `Iterator::Item` an associated type rather than a generic parameter?
+ Each iterator type has exactly one item type, so callers never need to pick one
- Associated types are faster
- Generic traits cannot have methods
> Use a generic parameter only when one type may sensibly implement the trait several times.
:::

:::checklist
- I can add trait bounds with `:`, `+` and `where` clauses
- I can use `impl Trait` in argument and return position and know its limits
- I can define and use traits with associated types
- I can bound associated types (`I::Item: Display`, `Iterator<Item = T>`)
- I can write impl blocks that exist only for some type parameters
:::
