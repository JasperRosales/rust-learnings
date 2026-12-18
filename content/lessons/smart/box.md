---
title: Box<T>
summary: The simplest smart pointer, a single owner of a value on the heap. Use it for recursive types, trait objects, and moving large values cheaply.
nodes: Box
---

`Box<T>` puts a value on the heap and keeps a pointer to it on the stack. It owns the value: when the box is dropped, the heap memory is freed. It adds no other overhead, and you use it almost like the value itself because it implements `Deref`.

```rust
fn main() {
    let b = Box::new(41);       // the i32 lives on the heap
    let answer = *b + 1;        // * dereferences
    println!("{answer}, box prints as {b}");

    let mut name = Box::new(String::from("ferris"));
    name.push_str("-the-crab"); // methods auto-deref through the box
    println!("{name} ({} bytes)", name.len());
} // both boxes dropped here, heap freed
```

## When you need a Box

### 1. Recursive types

A type cannot contain itself directly: its size would be infinite. Putting the recursive part in a `Box` gives it a fixed size (one pointer).

```rust fails
enum List {
    Cons(i32, List),
    Nil,
}

fn main() {}
```

```rust
#[derive(Debug)]
enum Expr {
    Num(f64),
    Add(Box<Expr>, Box<Expr>),
    Mul(Box<Expr>, Box<Expr>),
    Neg(Box<Expr>),
}

fn eval(e: &Expr) -> f64 {
    match e {
        Expr::Num(n) => *n,
        Expr::Add(a, b) => eval(a) + eval(b),
        Expr::Mul(a, b) => eval(a) * eval(b),
        Expr::Neg(a) => -eval(a),
    }
}

fn main() {
    // (2 + 3) * -4
    let expr = Expr::Mul(
        Box::new(Expr::Add(Box::new(Expr::Num(2.0)), Box::new(Expr::Num(3.0)))),
        Box::new(Expr::Neg(Box::new(Expr::Num(4.0)))),
    );
    println!("{} = {}", "(2 + 3) * -4", eval(&expr));
}
```

Trees, linked lists, abstract syntax trees and JSON values are all built this way.

### 2. Trait objects

A `dyn Trait` value can be any size, so it has to live behind a pointer. `Box<dyn Trait>` is the owned version, letting one collection hold different concrete types.

```rust
trait Handler {
    fn handle(&self, request: &str) -> String;
}

struct Echo;
struct Upper;

impl Handler for Echo {
    fn handle(&self, r: &str) -> String {
        r.to_string()
    }
}

impl Handler for Upper {
    fn handle(&self, r: &str) -> String {
        r.to_uppercase()
    }
}

fn main() {
    let pipeline: Vec<Box<dyn Handler>> = vec![Box::new(Echo), Box::new(Upper)];
    for h in &pipeline {
        println!("{}", h.handle("ping"));
    }
}
```

### 3. Large values you move around

Moving a value copies its stack bytes. Moving a `Box` copies only a pointer, whatever the size of the contents.

```rust
struct Frame {
    pixels: [u8; 64 * 1024],
}

fn process(frame: Box<Frame>) -> usize {
    frame.pixels.iter().filter(|&&p| p > 0).count()
}

fn main() {
    let mut frame = Box::new(Frame { pixels: [0; 64 * 1024] });
    frame.pixels[10] = 255;
    println!("lit pixels: {}", process(frame)); // moves 8 bytes, not 64 KiB
}
```

## Deref and Drop: what makes it "smart"

A smart pointer is a struct that implements `Deref` (so `*` and method calls reach the inner value) and usually `Drop` (so it cleans up). Writing a tiny one shows there is no magic:

```rust
use std::ops::Deref;

struct MyBox<T>(T);

impl<T> Deref for MyBox<T> {
    type Target = T;
    fn deref(&self) -> &T {
        &self.0
    }
}

impl<T> Drop for MyBox<T> {
    fn drop(&mut self) {
        println!("MyBox dropped");
    }
}

fn greet(name: &str) {
    println!("hello {name}");
}

fn main() {
    let b = MyBox(String::from("ferris"));
    greet(&b); // deref coercion: &MyBox<String> -> &String -> &str
    println!("len via auto-deref: {}", b.len());
}
```

**Deref coercion** is why you can pass `&String` where `&str` is expected, and `&Box<T>` where `&T` is expected.

## Box<[T]> and Box<str>

`Vec<T>` and `String` carry a capacity so they can grow. When data is finished growing, `into_boxed_slice()` and `into_boxed_str()` drop the capacity field and any spare memory.

```rust
fn main() {
    let v: Vec<u32> = (1..=5).collect();
    let frozen: Box<[u32]> = v.into_boxed_slice();
    println!("{frozen:?}, {} bytes on the stack", std::mem::size_of_val(&frozen));
}
```

:::exercise A binary search tree
Complete `insert` and `contains` for this tree of `i32`. Each node owns its children through `Option<Box<Node>>`.

```rust exercise
#[derive(Debug)]
struct Node {
    value: i32,
    left: Option<Box<Node>>,
    right: Option<Box<Node>>,
}

impl Node {
    fn new(value: i32) -> Self {
        Node { value, left: None, right: None }
    }
    fn insert(&mut self, v: i32) {
        // go left if v < self.value, right otherwise; create a node in an empty slot
    }
    fn contains(&self, v: i32) -> bool {
        false
    }
}

fn main() {
    let mut root = Node::new(50);
    for v in [30, 70, 20, 40, 60, 80] {
        root.insert(v);
    }
    println!("{} {} {}", root.contains(60), root.contains(65), root.contains(20));
}
```

```rust solution
#[derive(Debug)]
struct Node {
    value: i32,
    left: Option<Box<Node>>,
    right: Option<Box<Node>>,
}

impl Node {
    fn new(value: i32) -> Self {
        Node { value, left: None, right: None }
    }
    fn insert(&mut self, v: i32) {
        let slot = if v < self.value { &mut self.left } else { &mut self.right };
        match slot {
            Some(child) => child.insert(v),
            None => *slot = Some(Box::new(Node::new(v))),
        }
    }
    fn contains(&self, v: i32) -> bool {
        if v == self.value {
            return true;
        }
        let next = if v < self.value { &self.left } else { &self.right };
        next.as_ref().is_some_and(|n| n.contains(v))
    }
}

fn main() {
    let mut root = Node::new(50);
    for v in [30, 70, 20, 40, 60, 80] {
        root.insert(v);
    }
    println!("{} {} {}", root.contains(60), root.contains(65), root.contains(20));
}
```
:::

:::quiz
? Why does `enum List { Cons(i32, List), Nil }` fail to compile?
- Enums cannot hold i32
+ The type would have infinite size; boxing the recursive field fixes it
- `Nil` is a reserved word
> `Box<List>` is one pointer wide, so the size becomes finite.

? What is the size of `Box<[u8; 1_000_000]>` on the stack?
- 1 MB
+ 8 bytes (one pointer)
- 16 bytes
> The array lives on the heap; the box is just a pointer.

? Which trait lets you call `String` methods directly on a `Box<String>`?
- `Drop`
- `Clone`
+ `Deref`
> `Deref` powers `*`, auto-deref on method calls, and deref coercion.
:::

:::checklist
- I can create a `Box`, dereference it and know when it is freed
- I can use `Box` to make recursive types like trees and expression ASTs
- I can store different types behind `Box<dyn Trait>`
- I can explain `Deref`, deref coercion and what makes a pointer "smart"
:::
