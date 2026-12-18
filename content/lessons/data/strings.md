---
title: Strings
summary: String owns growable UTF-8 text on the heap; &str borrows text from anywhere. Learn when to use each, why you cannot index by position, and the methods you will use daily.
nodes: String
---

Rust has two main string types, and knowing which to use removes most string confusion:

| | `String` | `&str` |
|---|---|---|
| What | An owned, growable buffer of UTF-8 bytes | A borrowed view of UTF-8 bytes |
| Lives | Heap (pointer, length, capacity on the stack) | Anywhere: in the binary, in a `String`, in a buffer |
| Can change | Yes, if `mut` | No |
| Use for | Building and storing text, struct fields | Function parameters, literals, slices of text |

```rust
fn main() {
    let literal: &str = "hello";              // baked into the binary
    let mut owned: String = String::from("hello");
    owned.push_str(", world");                // grows on the heap
    owned.push('!');

    let view: &str = &owned[0..5];            // borrow part of the String
    println!("{literal} | {owned} | {view}");

    let a = "Rust".to_string();               // &str -> String (allocates)
    let b: &str = a.as_str();                 // String -> &str (free)
    println!("{a} {b}");
}
```

:::help
Take `&str` in function parameters. A `&String` converts to `&str` automatically (deref coercion), so a `&str` parameter accepts both literals and Strings.
:::

## Strings are UTF-8 bytes

A `String` is a `Vec<u8>` that is guaranteed to hold valid UTF-8. ASCII characters take one byte, but `é` takes two and `🦀` takes four. That is why `len()` counts **bytes**, and why you cannot write `s[0]`: a byte index might land in the middle of a character. Type into the box and move the slider.

::viz[utf8]

```rust
fn main() {
    let s = "héllo 🦀";
    println!("len (bytes): {}", s.len());
    println!("chars: {}", s.chars().count());

    for (i, c) in s.char_indices() {
        print!("{i}:{c} ");
    }
    println!();

    println!("first char: {:?}", s.chars().next());
    println!("bytes: {:?}", &s.as_bytes()[..3]);
    println!("safe slice: {:?}", s.get(0..2)); // None: byte 2 is inside 'é'
}
```

```rust fails
fn main() {
    let s = String::from("hello");
    let first = s[0]; // error[E0277]: the type `str` cannot be indexed by `{integer}`
    println!("{first}");
}
```

## Building strings

```rust
fn main() {
    let name = "Ferris";
    let age = 9;

    let a = format!("{name} is {age}");               // most flexible
    let b = String::from("con") + "cat" + "enation";  // + takes String + &str
    let mut c = String::with_capacity(32);            // pre-allocate
    for word in ["socket", "bind", "listen"] {
        if !c.is_empty() {
            c.push_str(", ");
        }
        c.push_str(word);
    }
    let d = ["a", "b", "c"].join("-");
    let e = "ab".repeat(3);
    println!("{a}\n{b}\n{c}\n{d}\n{e}");
}
```

## Everyday methods

```rust
fn main() {
    let line = "  GET /index.html HTTP/1.1  ";
    let t = line.trim();
    println!("[{t}]");
    println!("starts with GET: {}", t.starts_with("GET"));
    println!("contains html: {}", t.contains("html"));
    println!("lowercase: {}", t.to_lowercase());
    println!("replace: {}", t.replace("1.1", "2"));

    let parts: Vec<&str> = t.split_whitespace().collect();
    println!("parts: {parts:?}");

    if let Some((key, value)) = "Host: example.com".split_once(": ") {
        println!("header {key} = {value}");
    }

    let csv = "10,20,x,40";
    let numbers: Vec<i32> = csv.split(',').filter_map(|p| p.parse().ok()).collect();
    println!("numbers: {numbers:?}");

    for (n, l) in "one\ntwo\nthree".lines().enumerate() {
        println!("{n}: {l}");
    }
}
```

## Formatting cheatsheet

| Spec | Example | Output |
|---|---|---|
| `{}` | `format!("{}", 3.5)` | `3.5` |
| `{:?}` | `format!("{:?}", "a")` | `"a"` |
| `{:>8}` / `{:<8}` / `{:^8}` | `format!("{:>5}", "ab")` | `   ab` |
| `{:08.3}` | `format!("{:08.3}", 3.14159)` | `0003.142` |
| `{:x}` `{:X}` `{:b}` `{:o}` | `format!("{:x}", 255)` | `ff` |
| `{:#x}` `{:#b}` | `format!("{:#b}", 5)` | `0b101` |
| `{:e}` | `format!("{:e}", 1500.0)` | `1.5e3` |
| `{name}` | `format!("{name}")` | inline variable |
| `{0} {0}` | `format!("{0}{0}", "ab")` | `abab` |

## Bytes, OsString and friends

For network data you often hold raw bytes (`Vec<u8>`, `&[u8]`) and convert when you know they are text:

```rust
fn main() {
    let raw: &[u8] = b"PING\r\n";
    let text = std::str::from_utf8(raw).expect("valid utf-8");
    println!("{:?}", text.trim_end());

    let bad = vec![0x66, 0x6f, 0xff];
    println!("{:?}", String::from_utf8(bad.clone()).is_err());
    println!("{}", String::from_utf8_lossy(&bad)); // replaces invalid bytes with �
}
```

`OsString`/`OsStr` (file names, environment variables) and `CString`/`CStr` (C interop) exist because those worlds are not always valid UTF-8.

:::exercise Word frequency
Count words in the text case-insensitively, ignoring punctuation (keep only alphabetic characters), and print the three most common words. You can use `std::collections::HashMap`.

```rust exercise
fn main() {
    let text = "The socket binds. The socket listens; the client connects to the socket!";
    // normalise, count, sort, print top 3
}
```

```rust solution
use std::collections::HashMap;

fn main() {
    let text = "The socket binds. The socket listens; the client connects to the socket!";
    let mut counts: HashMap<String, usize> = HashMap::new();
    for word in text.split_whitespace() {
        let clean: String = word.chars().filter(|c| c.is_alphabetic()).collect::<String>().to_lowercase();
        if !clean.is_empty() {
            *counts.entry(clean).or_insert(0) += 1;
        }
    }
    let mut ranked: Vec<(String, usize)> = counts.into_iter().collect();
    ranked.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    for (word, n) in ranked.iter().take(3) {
        println!("{word}: {n}");
    }
}
```
:::

:::quiz
? What does `"héllo".len()` return?
- 5
+ 6
- 10
> `len()` counts bytes. `é` is two bytes in UTF-8.

? Which parameter type accepts both `"literal"` and `&my_string`?
- `String`
- `&String`
+ `&str`
> `&String` coerces to `&str`, so `&str` is the most flexible choice.

? What does `&s[0..1]` do if the first character of `s` is `é`?
+ Panics, because byte 1 is not a char boundary
- Returns `"é"`
- Returns the first byte as a string
> Slicing must land on character boundaries. Use `s.get(0..1)` for an `Option`, or iterate with `chars()`.
:::

:::checklist
- I can explain the difference between `String` and `&str` and convert both ways
- I know that strings are UTF-8 and why `len()` counts bytes and `s[0]` is not allowed
- I can iterate with `chars()`, `bytes()` and `char_indices()`
- I can build strings with `format!`, `push_str`, `+` and `join`
- I can parse text with `trim`, `split`, `split_once`, `lines` and `parse`
:::
