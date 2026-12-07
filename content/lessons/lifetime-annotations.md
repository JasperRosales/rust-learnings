---
title: Explicit lifetime annotations
summary: Lifetimes name how long references stay valid. Annotations do not change how long anything lives; they describe relationships so the borrow checker can verify them.
nodes: Explicit Lifetime Annotations
---

Every reference has a **lifetime**: the stretch of code during which it is valid. Usually the compiler works lifetimes out on its own. When a function or struct relates several references, you sometimes have to spell out how they relate. That is what `'a` annotations do.

:::help
Lifetime annotations never make a value live longer. They are labels that let you say "this output borrows from that input", so the compiler can check every caller.
:::

## The problem annotations solve

```rust fails
fn longest(a: &str, b: &str) -> &str {
    if a.len() >= b.len() { a } else { b }
}

fn main() {
    println!("{}", longest("socket", "port"));
}
```

The compiler cannot tell whether the result borrows from `a` or from `b`, so it cannot check whether callers use it safely. You tell it:

```rust
fn longest<'a>(a: &'a str, b: &'a str) -> &'a str {
    if a.len() >= b.len() { a } else { b }
}

fn main() {
    let s1 = String::from("a long string");
    let result;
    {
        let s2 = String::from("short");
        result = longest(&s1, &s2);
        println!("inside: {result}");
    }
    // println!("{result}"); // error: s2 does not live long enough
}
```

`<'a>` declares a lifetime parameter. `&'a str` on both inputs and the output means: the returned reference is valid for **the shorter** of the two input lifetimes. In `main`, that region ends with `s2`, so using `result` after the inner block is rejected. Here are borrows and owners drawn as bars; the last program is exactly this mistake:

::viz[borrow-timeline]

## Only relate what is related

If the output only ever borrows from one parameter, say so. The other parameter gets its own (or an elided) lifetime and callers are freer.

```rust
fn first_word<'a>(text: &'a str, _separators: &str) -> &'a str {
    text.split(' ').next().unwrap_or("")
}

fn main() {
    let text = String::from("hello world");
    let word;
    {
        let seps = String::from(" ,");     // dies early...
        word = first_word(&text, &seps);
    }
    println!("{word}");                    // ...and that is fine: word borrows only text
}
```

## Structs that hold references

A struct storing a reference needs a lifetime parameter: an instance cannot outlive the data it borrows. This is how zero-copy parsers work: they slice the input instead of allocating.

```rust
#[derive(Debug)]
struct Request<'a> {
    method: &'a str,
    path: &'a str,
    headers: Vec<(&'a str, &'a str)>,
}

impl<'a> Request<'a> {
    fn parse(raw: &'a str) -> Option<Request<'a>> {
        let mut lines = raw.lines();
        let mut first = lines.next()?.split_whitespace();
        let method = first.next()?;
        let path = first.next()?;
        let headers = lines
            .take_while(|l| !l.is_empty())
            .filter_map(|l| l.split_once(": "))
            .collect();
        Some(Request { method, path, headers })
    }

    fn header(&self, name: &str) -> Option<&'a str> {
        self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| *v)
    }
}

fn main() {
    let raw = String::from("GET /chat HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\n\r\n");
    let req = Request::parse(&raw).unwrap();
    println!("{} {} host={:?}", req.method, req.path, req.header("host"));
    // drop(raw); // error: cannot move out of `raw` because it is borrowed by `req`
    println!("{req:?}");
}
```

## 'static

`'static` means "valid for the entire run of the program". String literals are `&'static str` because they are baked into the binary. Owned types with no borrowed data (`String`, `Vec<u8>`, `i32`) also satisfy a `T: 'static` bound, which is why `thread::spawn` accepts them.

```rust
fn kind(code: u16) -> &'static str {
    match code {
        200..=299 => "success",
        400..=499 => "client error",
        500..=599 => "server error",
        _ => "other",
    }
}

fn main() {
    let owned = String::from("owned data is 'static as a type");
    let h = std::thread::spawn(move || owned.len()); // T: 'static satisfied
    println!("{} {}", kind(404), h.join().unwrap());
}
```

:::warning
When the compiler suggests adding `'static` to fix an error, it is rarely what you want. It usually means "this reference must live forever". Owning the data (`String` instead of `&str`) is the more common fix.
:::

## Lifetimes and generics together

Lifetime parameters go first in the list, and can appear in bounds: `T: 'a` means "T contains no references shorter than 'a".

```rust
use std::fmt::Display;

fn announce_longest<'a, T: Display>(a: &'a str, b: &'a str, note: T) -> &'a str {
    println!("note: {note}");
    if a.len() >= b.len() { a } else { b }
}

struct Wrapper<'a, T: 'a> {
    items: &'a [T],
}

impl<'a, T> Wrapper<'a, T> {
    fn first(&self) -> Option<&'a T> {
        self.items.first()
    }
}

fn main() {
    println!("{}", announce_longest("tcp", "quic", 42));
    let data = [3, 1, 4];
    let w = Wrapper { items: &data };
    println!("{:?}", w.first());
}
```

:::exercise Zero-copy key-value parser
Write `struct Pair<'a> { key: &'a str, value: &'a str }` and `fn parse_pairs<'a>(input: &'a str) -> Vec<Pair<'a>>` that parses `key=value` lines without allocating any `String`s. Skip lines without `=`.

```rust exercise
fn main() {
    let config = String::from("host=localhost\nport=7878\n# comment\nmode=chat");
    // let pairs = parse_pairs(&config);
    // for p in &pairs { println!("{} -> {}", p.key, p.value); }
}
```

```rust solution
struct Pair<'a> {
    key: &'a str,
    value: &'a str,
}

fn parse_pairs<'a>(input: &'a str) -> Vec<Pair<'a>> {
    input
        .lines()
        .filter_map(|l| l.split_once('='))
        .map(|(key, value)| Pair { key: key.trim(), value: value.trim() })
        .collect()
}

fn main() {
    let config = String::from("host=localhost\nport=7878\n# comment\nmode=chat");
    let pairs = parse_pairs(&config);
    for p in &pairs {
        println!("{} -> {}", p.key, p.value);
    }
}
```
:::

:::quiz
? What does `fn f<'a>(x: &'a str, y: &'a str) -> &'a str` tell the compiler?
+ The result is valid only while both inputs are valid
- The result lives forever
- `x` and `y` must be the same string
> The shared `'a` is the overlap of both input lifetimes.

? Do lifetime annotations change how long values live?
- Yes, they extend them
+ No, they only describe relationships for checking
- Only for `'static`
> Values still drop at the end of their owner's scope.

? A struct `Token<'a> { text: &'a str }` means...
+ A `Token` cannot outlive the string its `text` borrows from
- `text` is copied into the struct
- The struct is stored on the heap
> Struct lifetimes tie instances to the data they reference.
:::

:::checklist
- I can explain what a lifetime is and why the compiler sometimes needs annotations
- I can annotate functions that return references derived from their inputs
- I can relate only the parameters the output actually borrows from
- I can write structs and impls with lifetime parameters, such as a zero-copy parser
- I know what `'static` means and why it is rarely the right fix
:::
