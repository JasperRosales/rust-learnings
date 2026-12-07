---
title: Option and Result
summary: Rust has no exceptions and no null. Absence is Option<T>, failure is Result<T, E>, and a rich set of combinators lets you handle them without nested matches.
nodes: Option and Result Enumerations
---

Two enums from the standard library carry most of Rust's error handling:

```rust norun
#[allow(dead_code)]
enum Option<T> {
    None,
    Some(T),
}

#[allow(dead_code)]
enum Result<T, E> {
    Ok(T),
    Err(E),
}

fn main() {}
```

(They are already in scope everywhere through the prelude; the definitions above are just for reading.)

| Use | When |
|---|---|
| `Option<T>` | A value may be absent, and absence is normal: a lookup miss, an empty list's first element |
| `Result<T, E>` | An operation can fail and the caller deserves to know why: parsing, I/O, network calls |
| `panic!` | A bug: something that should be impossible happened |

## Handling with match and if let

```rust
fn main() {
    let input = ["42", "-7", "abc", "99999999999"];
    for s in input {
        match s.parse::<i32>() {
            Ok(n) if n < 0 => println!("{s:>12}: negative {n}"),
            Ok(n) => println!("{s:>12}: parsed {n}"),
            Err(e) => println!("{s:>12}: error: {e}"),
        }
    }

    let names = vec!["ada", "grace"];
    if let Some(first) = names.first() {
        println!("first is {first}");
    }
}
```

## Getting the value out

| Method | On `None` / `Err` | Use when |
|---|---|---|
| `unwrap()` | Panic | Tests, prototypes, truly impossible cases |
| `expect("why")` | Panic with your message | Same, but documents the assumption |
| `unwrap_or(default)` | Return `default` | A cheap fallback value |
| `unwrap_or_else(f)` | Call `f` | The fallback is expensive or needs the error |
| `unwrap_or_default()` | `T::default()` | 0, empty string, empty Vec |
| `?` | Return early from the function | Propagate to the caller (next lesson) |

```rust
fn main() {
    let port: u16 = "8080".parse().expect("hard-coded port is valid");
    let timeout: u64 = "".parse().unwrap_or(30);
    let retries: u32 = "x".parse().unwrap_or_default();
    let name = std::env::var("APP_NAME").unwrap_or_else(|_| "rust-learnings".to_string());
    println!("{port} {timeout} {retries} {name}");
}
```

:::warning
`unwrap()` in library or server code is a crash waiting to happen. Every `unwrap` is a claim that failure is impossible; if you cannot justify it in one sentence, handle the error.
:::

## Transforming without unwrapping

Combinators let you work on the value inside while staying in `Option`/`Result`. Think of them as iterator adapters for "zero or one value".

```rust
fn main() {
    let raw = Some("  8080 ");

    let port: Option<u16> = raw
        .map(|s| s.trim())                 // Option<&str>
        .and_then(|s| s.parse().ok())      // Option<u16>, None if parse fails
        .filter(|&p| p >= 1024);           // None if privileged
    println!("{port:?}");

    let doubled: Result<i32, String> = "21".parse::<i32>().map(|n| n * 2).map_err(|e| e.to_string());
    println!("{doubled:?}");

    // Converting between the two
    let maybe: Option<i32> = "7".parse().ok();             // Result -> Option
    let must: Result<i32, &str> = maybe.ok_or("missing");  // Option -> Result
    println!("{maybe:?} {must:?}");

    // Defaults and alternatives
    let primary: Option<&str> = None;
    let host = primary.or(Some("localhost")).unwrap();
    println!("{host}");

    // Checks
    println!("{} {}", Some(3).is_some_and(|n| n > 2), "x".parse::<u8>().is_err());
}
```

| Combinator | `Option` | `Result` |
|---|---|---|
| Transform the success value | `map` | `map` |
| Transform the error | | `map_err` |
| Chain another fallible step | `and_then` | `and_then` |
| Fallback | `or`, `or_else` | `or_else` |
| Keep only if | `filter` | |
| Convert | `ok_or`, `ok_or_else` | `ok`, `err` |
| Borrow the inside | `as_ref`, `as_mut`, `as_deref` | `as_ref`, `as_mut` |

## Collecting many results

An iterator of `Result`s can be collected into a `Result` of a collection: it stops at the first error. The same works for `Option`.

```rust
fn main() {
    let good = ["1", "2", "3"];
    let bad = ["1", "two", "3"];

    let a: Result<Vec<i32>, _> = good.iter().map(|s| s.parse::<i32>()).collect();
    let b: Result<Vec<i32>, _> = bad.iter().map(|s| s.parse::<i32>()).collect();
    println!("{a:?}");
    println!("{b:?}");

    // Or keep the successes and drop the failures:
    let only_ok: Vec<i32> = bad.iter().filter_map(|s| s.parse().ok()).collect();
    println!("{only_ok:?}");
}
```

## Panics are for bugs

`panic!` unwinds the current thread (running destructors) and, if it is the main thread, ends the program. Out-of-bounds indexing, `unwrap` on `None`, integer overflow in debug builds and explicit `panic!`, `unreachable!`, `todo!` all panic.

```rust panics
fn checked_div(a: i32, b: i32) -> Option<i32> {
    if b == 0 { None } else { Some(a / b) }
}

fn main() {
    println!("{:?}", checked_div(10, 2));
    println!("{:?}", checked_div(10, 0));
    let x = checked_div(1, 0).expect("divisor was checked to be non-zero");
    println!("{x}");
}
```

:::exercise Parse a host:port pair
Write `parse_addr(s: &str) -> Result<(String, u16), String>` using `split_once`, `ok_or`, `parse` and `map_err`, without `unwrap` or `match`. Return helpful error messages.

```rust exercise
fn parse_addr(s: &str) -> Result<(String, u16), String> {
    Err("todo".to_string())
}

fn main() {
    for s in ["localhost:8080", "example.com", "db:port", "10.0.0.1:99999"] {
        println!("{s:16} -> {:?}", parse_addr(s));
    }
}
```

```rust solution
fn parse_addr(s: &str) -> Result<(String, u16), String> {
    let (host, port) = s.split_once(':').ok_or(format!("missing ':' in {s:?}"))?;
    let port = port.parse::<u16>().map_err(|e| format!("bad port {port:?}: {e}"))?;
    Ok((host.to_string(), port))
}

fn main() {
    for s in ["localhost:8080", "example.com", "db:port", "10.0.0.1:99999"] {
        println!("{s:16} -> {:?}", parse_addr(s));
    }
}
```
:::

:::quiz
? Which return type fits "find a user by id, which may not exist"?
+ `Option<User>`
- `Result<User, ()>`
- `User` with a null check
> Absence is normal here, not an error with a cause.

? What does `"x".parse::<u8>().ok()` evaluate to?
- `Err`
+ `None`
- A panic
- `Some(0)`
> `.ok()` turns `Err(_)` into `None` and drops the error.

? What does `some_option.and_then(f)` do when the option is `Some(v)`?
- Returns `Some(f(v))`
+ Returns `f(v)`, where `f` itself returns an `Option`
- Always returns `None`
> `and_then` is for chaining steps that can each fail; `map` is for steps that cannot.

? Collecting `["1", "x"].iter().map(|s| s.parse::<i32>())` into `Result<Vec<i32>, _>` gives...
- `Ok(vec![1])`
+ `Err(ParseIntError)` for `"x"`
- `Ok(vec![1, 0])`
> It short-circuits at the first error.
:::

:::checklist
- I can choose between `Option`, `Result` and `panic!` for a situation
- I can handle both with `match`, `if let` and `let else`
- I can use `unwrap_or`, `unwrap_or_else`, `expect` deliberately and avoid stray `unwrap`
- I can chain `map`, `and_then`, `map_err`, `ok_or` and `filter`
- I can collect an iterator of `Result`s into a `Result<Vec<_>, _>`
:::
