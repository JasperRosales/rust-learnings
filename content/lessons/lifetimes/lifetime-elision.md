---
title: Lifetime elision rules
summary: Why you rarely write lifetimes. Three rules let the compiler fill them in for most functions and methods, and knowing them tells you exactly when an annotation is required.
nodes: Lifetime Elision Rules
---

Early Rust made you annotate every reference. The team noticed the same patterns over and over and taught the compiler to infer them. These are the **elision rules**. When they produce an unambiguous answer, you write nothing; when they cannot, the compiler asks you.

## The three rules

The rules apply to function and method **signatures**. "Input lifetimes" are on parameters, "output lifetimes" on the return type.

1. **Each elided input lifetime becomes a distinct parameter.** `fn f(a: &str, b: &str)` is `fn f<'a, 'b>(a: &'a str, b: &'b str)`.
2. **If there is exactly one input lifetime, it is assigned to every elided output lifetime.** `fn f(a: &str) -> &str` is `fn f<'a>(a: &'a str) -> &'a str`.
3. **If one of the inputs is `&self` or `&mut self`, its lifetime is assigned to every elided output lifetime.** Methods return borrows of `self` by default.

If, after the rules, an output lifetime is still unknown, you get `error[E0106]: missing lifetime specifier`.

## Rule-by-rule examples

```rust
// Rule 2: one input reference, so the output borrows from it.
fn trim_prefix(s: &str) -> &str {
    s.strip_prefix("> ").unwrap_or(s)
}

// Rule 1 only: two inputs, no reference in the output, nothing to infer.
fn same_len(a: &str, b: &str) -> bool {
    a.len() == b.len()
}

struct Buffer {
    data: Vec<u8>,
}

impl Buffer {
    // Rule 3: output borrows from &self, even though `needle` is also a reference.
    fn find(&self, needle: &[u8]) -> Option<&[u8]> {
        self.data.windows(needle.len()).find(|w| *w == needle)
    }
}

fn main() {
    println!("{}", trim_prefix("> quoted"));
    println!("{}", same_len("tcp", "udp"));
    let b = Buffer { data: b"GET / HTTP/1.1".to_vec() };
    println!("{:?}", b.find(b"HTTP").map(|s| String::from_utf8_lossy(s)));
}
```

## When elision cannot decide

```rust fails
fn pick(a: &str, b: &str) -> &str {
    if a < b { a } else { b }
}

fn main() {
    println!("{}", pick("x", "y"));
}
```

Two input lifetimes, no `self`: rule 2 and rule 3 do not apply, so the output lifetime is unknown. Read the `help:` in the error: it suggests exactly the annotation from the previous lesson.

## When rule 3 picks the wrong one

Rule 3 assumes a method's output borrows from `self`. If it actually borrows from another argument, annotate to override:

```rust
struct Router {
    prefix: String,
}

impl Router {
    // Without annotations, rule 3 would tie the result to &self.
    // It really comes from `path`, so we say so.
    fn strip<'p>(&self, path: &'p str) -> &'p str {
        path.strip_prefix(self.prefix.as_str()).unwrap_or(path)
    }
}

fn main() {
    let rest;
    {
        let router = Router { prefix: "/api".into() };
        rest = router.strip("/api/users");
    } // router dropped; fine, because rest borrows from the string literal
    println!("{rest}");
}
```

## Elision in structs and impl headers

Elision rules apply to function signatures. In type definitions you always declare lifetimes. In `impl` headers and in types used inside signatures, the **anonymous lifetime** `'_` says "there is a lifetime here; infer it":

```rust
use std::fmt;

struct Token<'a> {
    text: &'a str,
}

// '_ means "some lifetime I don't need to name".
impl fmt::Display for Token<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "<{}>", self.text)
    }
}

fn tokens(input: &str) -> Vec<Token<'_>> {
    // '_ here is elided by rule 2: it borrows from input
    input.split_whitespace().map(|text| Token { text }).collect()
}

fn main() {
    for t in tokens("let x = 42 ;") {
        print!("{t} ");
    }
    println!();
}
```

:::note
Writing `Token<'_>` rather than bare `Token` in signatures is recommended (the `elided_lifetimes_in_paths` lint): it shows readers that a borrow is involved.
:::

## Closures and 'static defaults

Two more places lifetimes are filled in for you:

- `Box<dyn Trait>` means `Box<dyn Trait + 'static>`; `&'a dyn Trait` means `&'a (dyn Trait + 'a)`.
- Closures infer their own signatures, but returning a reference from a closure parameter can confuse inference. Annotating the parameter types (`|s: &str| -> &str`) or using a named `fn` usually fixes it.

```rust
fn make_logger() -> Box<dyn Fn(&str) -> String> {
    // the boxed closure must be 'static: it captures only owned data
    let prefix = String::from("[net]");
    Box::new(move |msg| format!("{prefix} {msg}"))
}

fn main() {
    let log = make_logger();
    println!("{}", log("listening on :7878"));
}
```

:::exercise Which need annotations?
For each signature, decide whether it compiles as written. Fix the ones that do not, then run.

```rust exercise fails
fn a(x: &str) -> &str { x }
fn b(x: &str, y: usize) -> &str { &x[..y] }
fn c(x: &str, y: &str) -> &str { if x.is_empty() { y } else { x } }
fn d(x: &[u8], y: &[u8]) -> bool { x == y }
struct S { v: Vec<u8> }
impl S {
    fn e(&self, other: &[u8]) -> &[u8] { if other.is_empty() { &self.v } else { &self.v[..1] } }
}

fn main() {
    let s = S { v: vec![1, 2] };
    println!("{} {} {} {} {:?}", a("a"), b("bee", 1), c("", "c"), d(b"d", b"d"), s.e(b""));
}
```

```rust solution
fn a(x: &str) -> &str { x }                       // rule 2
fn b(x: &str, y: usize) -> &str { &x[..y] }       // rule 2: only one reference input
fn c<'a>(x: &'a str, y: &'a str) -> &'a str {     // needed: two reference inputs
    if x.is_empty() { y } else { x }
}
fn d(x: &[u8], y: &[u8]) -> bool { x == y }       // no reference in the output
struct S { v: Vec<u8> }
impl S {
    fn e(&self, other: &[u8]) -> &[u8] {           // rule 3: borrows from self
        if other.is_empty() { &self.v } else { &self.v[..1] }
    }
}

fn main() {
    let s = S { v: vec![1, 2] };
    println!("{} {} {} {} {:?}", a("a"), b("bee", 1), c("", "c"), d(b"d", b"d"), s.e(b""));
}
```
:::

:::quiz
? Why does `fn f(s: &str) -> &str` need no annotation?
+ Rule 2: one input lifetime is assigned to the output
- Strings are always `'static`
- Outputs never need lifetimes
> One reference in, one reference out: the compiler knows they are linked.

? In `fn get(&self, key: &str) -> &str`, which lifetime does the output get?
- `key`'s
+ `self`'s, by rule 3
- `'static`
- It is an error
> Methods borrow from `self` by default. Annotate if the result really comes from `key`.

? What does `'_` mean in `impl Display for Token<'_>`?
+ An anonymous lifetime the compiler infers
- `'static`
- No lifetime at all
> It acknowledges a lifetime parameter without naming it.
:::

:::checklist
- I can state the three elision rules
- I can predict whether a signature needs explicit lifetimes
- I can override rule 3 when a method's result borrows from an argument
- I can use the anonymous lifetime `'_` in impl headers and return types
- I know `Box<dyn Trait>` implies `'static`
:::
