---
title: Structs
summary: Group related data under one name. Named-field, tuple and unit structs, field init shorthand, update syntax, derives, and how ownership applies to fields.
nodes: Structs
---

A **struct** bundles related values into one type. Where a tuple says "three numbers", a struct says "a colour with red, green and blue", and the compiler keeps the meaning attached.

## Named-field structs

```rust
#[derive(Debug)]
struct User {
    username: String,
    email: String,
    sign_in_count: u64,
    active: bool,
}

fn main() {
    let mut user = User {
        email: String::from("ferris@example.com"),
        username: String::from("ferris"),
        active: true,
        sign_in_count: 1,
    };
    user.sign_in_count += 1; // the whole binding must be mut to change a field
    println!("{} signed in {} times", user.username, user.sign_in_count);
    println!("{user:?}");    // Debug output, thanks to #[derive(Debug)]
    println!("{user:#?}");   // pretty-printed Debug
}
```

:::note
Mutability belongs to the binding, not to individual fields. Either the whole `user` is `mut` or none of it is.
:::

## Init shorthand and update syntax

```rust
#[derive(Debug, Clone)]
struct Config {
    host: String,
    port: u16,
    verbose: bool,
    retries: u8,
}

fn config_for(host: String, port: u16) -> Config {
    Config { host, port, verbose: false, retries: 3 } // shorthand: host, port
}

fn main() {
    let base = config_for("localhost".to_string(), 8080);
    let debug = Config { verbose: true, ..base.clone() }; // copy the rest from base
    println!("{base:?}\n{debug:?}");
}
```

`..other` must come last. It **moves** non-Copy fields out of `other` (here `host`), which is why the example clones `base` first.

## Tuple structs and unit structs

A **tuple struct** has a name but unnamed fields. The *newtype* pattern wraps a single value to give it a distinct type, so you cannot mix up metres and seconds.

```rust
struct Meters(f64);
struct Seconds(f64);
struct Rgb(u8, u8, u8);
struct AlwaysEqual; // unit struct: no data, useful as a marker or for traits

fn speed(d: Meters, t: Seconds) -> f64 {
    d.0 / t.0
}

fn main() {
    let red = Rgb(255, 0, 0);
    let Rgb(r, g, b) = red; // destructure
    println!("rgb({r}, {g}, {b})");
    println!("{:.1} m/s", speed(Meters(100.0), Seconds(9.58)));
    let _marker = AlwaysEqual;
    // speed(Seconds(9.58), Meters(100.0)); // compile error: types swapped
}
```

## Deriving common traits

`#[derive(...)]` generates trait implementations for you.

| Derive | Gives you |
|---|---|
| `Debug` | `{:?}` formatting |
| `Clone` | `.clone()` deep copies |
| `Copy` | Implicit copies (only if every field is `Copy`) |
| `PartialEq`, `Eq` | `==` and `!=` |
| `PartialOrd`, `Ord` | `<`, `>`, sorting (fields compared in order) |
| `Hash` | Use as a `HashMap` key |
| `Default` | `Type::default()` with every field defaulted |

```rust
#[derive(Debug, Clone, Copy, PartialEq, PartialOrd, Default)]
struct Version {
    major: u32,
    minor: u32,
    patch: u32,
}

fn main() {
    let a = Version { major: 1, minor: 80, patch: 0 };
    let b = Version { major: 1, minor: 92, ..Default::default() };
    println!("{a:?} < {b:?}: {}", a < b);
    let c = a; // Copy: a stays usable
    println!("equal: {}", a == c);
}
```

## Structs and ownership

A struct owns its fields. If a field is a `String`, the struct owns that heap memory and frees it when the struct is dropped. Storing a reference (`&str`) in a struct is possible but needs a lifetime annotation, covered in the lifetimes section. While learning, prefer owned fields.

```rust
struct Article {
    title: String,
    words: Vec<String>,
}

impl Article {
    fn word_count(&self) -> usize {
        self.words.len()
    }
}

fn main() {
    let text = "ownership makes memory management predictable";
    let article = Article {
        title: "Why Rust".to_string(),
        words: text.split(' ').map(String::from).collect(),
    };
    println!("{}: {} words", article.title, article.word_count());
    let Article { title, .. } = article; // move the title out; the rest is dropped
    println!("kept {title}");
}
```

:::exercise Rectangles
Give `Rect` a method `area`, a method `can_hold(&self, other: &Rect) -> bool`, and an associated function `square(size: u32) -> Rect`. Derive what you need to print it with `{:?}`.

```rust exercise fails
struct Rect {
    width: u32,
    height: u32,
}

fn main() {
    let big = Rect { width: 30, height: 50 };
    let small = Rect::square(10);
    println!("{big:?} area {}", big.area());
    println!("big holds small: {}", big.can_hold(&small));
    println!("small holds big: {}", small.can_hold(&big));
}
```

```rust solution
#[derive(Debug)]
struct Rect {
    width: u32,
    height: u32,
}

impl Rect {
    fn square(size: u32) -> Rect {
        Rect { width: size, height: size }
    }
    fn area(&self) -> u32 {
        self.width * self.height
    }
    fn can_hold(&self, other: &Rect) -> bool {
        self.width >= other.width && self.height >= other.height
    }
}

fn main() {
    let big = Rect { width: 30, height: 50 };
    let small = Rect::square(10);
    println!("{big:?} area {}", big.area());
    println!("big holds small: {}", big.can_hold(&small));
    println!("small holds big: {}", small.can_hold(&big));
}
```
:::

:::quiz
? How do you make one field of a struct mutable?
- Mark the field `mut` in the struct definition
+ You cannot; make the whole binding `mut`
- Use `pub mut`
> Mutability is a property of the binding. Interior mutability (`Cell`, `RefCell`) is the advanced escape hatch.

? What does `Config { verbose: true, ..base }` do to `base` if `Config` has a `String` field?
- Nothing, `base` is borrowed
+ Moves the `String` field out of `base`, so `base` can no longer be used as a whole
- Clones every field
> Struct update syntax moves fields that are not `Copy`. Clone first if you need `base` afterwards.

? Why use a newtype like `struct Meters(f64)`?
- It is faster than `f64`
+ To make the type checker stop you mixing up values with different meanings
- To store the value on the heap
> A newtype has zero runtime cost and turns unit mix-ups into compile errors.
:::

:::checklist
- I can define and instantiate named-field, tuple and unit structs
- I can use field init shorthand and struct update syntax, and know what update syntax moves
- I can derive `Debug`, `Clone`, `PartialEq` and `Default` and say what each gives me
- I can use the newtype pattern to make types safer
- I can write methods for a struct in an `impl` block
:::
