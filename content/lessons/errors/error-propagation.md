---
title: Propagating errors and the ? operator
summary: The ? operator unwraps success or returns the error early, converting it with From on the way. It keeps fallible code flat and readable, in functions and in main.
nodes: Propagating Errors and `?` Operator
---

Most functions that can fail should not decide what to do about the failure. They should pass it up to a caller who knows more. Writing that by hand with `match` is noisy:

```rust
use std::num::ParseIntError;

fn sum_pair(a: &str, b: &str) -> Result<i32, ParseIntError> {
    let x = match a.parse::<i32>() {
        Ok(v) => v,
        Err(e) => return Err(e),
    };
    let y = match b.parse::<i32>() {
        Ok(v) => v,
        Err(e) => return Err(e),
    };
    Ok(x + y)
}

fn main() {
    println!("{:?} {:?}", sum_pair("2", "3"), sum_pair("2", "three"));
}
```

## The ? operator

`expr?` does exactly that match: on `Ok(v)` it evaluates to `v`, on `Err(e)` it **returns** `Err(From::from(e))` from the current function.

```rust
use std::num::ParseIntError;

fn sum_pair(a: &str, b: &str) -> Result<i32, ParseIntError> {
    Ok(a.parse::<i32>()? + b.parse::<i32>()?)
}

fn main() {
    println!("{:?} {:?}", sum_pair("2", "3"), sum_pair("2", "three"));
}
```

Step through it with three different inputs. Watch the early return and the `From` conversion:

::viz[question-mark]

## ? works on Option too

In a function returning `Option`, `?` on a `None` returns `None` early.

```rust
struct User {
    name: String,
    manager: Option<Box<User>>,
}

fn managers_manager_name(u: &User) -> Option<&str> {
    let m = u.manager.as_ref()?;
    let mm = m.manager.as_ref()?;
    Some(&mm.name)
}

fn main() {
    let ceo = User { name: "Ada".into(), manager: None };
    let vp = User { name: "Grace".into(), manager: Some(Box::new(ceo)) };
    let dev = User { name: "Linus".into(), manager: Some(Box::new(vp)) };
    println!("{:?}", managers_manager_name(&dev));
    println!("{:?}", managers_manager_name(dev.manager.as_ref().unwrap()));
}
```

You cannot mix the two directly: `?` on an `Option` inside a function returning `Result` does not compile. Convert first with `.ok_or(err)?`.

## Error conversion with From

`?` calls `From::from` on the error, so a function can return its own error type while calling functions that return others, as long as the conversions exist.

```rust
use std::fmt;
use std::num::ParseIntError;

#[derive(Debug)]
enum ConfigError {
    Missing(String),
    BadNumber(ParseIntError),
}

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            ConfigError::Missing(k) => write!(f, "missing key: {k}"),
            ConfigError::BadNumber(e) => write!(f, "not a number: {e}"),
        }
    }
}

impl From<ParseIntError> for ConfigError {
    fn from(e: ParseIntError) -> Self {
        ConfigError::BadNumber(e)
    }
}

fn find_key<'a>(text: &'a str, key: &str) -> Result<&'a str, ConfigError> {
    text.lines()
        .filter_map(|l| l.split_once('='))
        .find(|(k, _)| k.trim() == key)
        .map(|(_, v)| v.trim())
        .ok_or_else(|| ConfigError::Missing(key.to_string()))
}

fn read_port(config: &str) -> Result<u16, ConfigError> {
    let value = find_key(config, "port")?;   // already a ConfigError
    let port = value.parse::<u16>()?;        // ParseIntError -> ConfigError via From
    Ok(port)
}

fn main() {
    for cfg in ["port = 8080", "port = http", "host = x"] {
        match read_port(cfg) {
            Ok(p) => println!("{cfg:14} -> listening on {p}"),
            Err(e) => println!("{cfg:14} -> bad config: {e}"),
        }
    }
}
```

## ? in main

`main` may return `Result<(), E>` where `E: Debug`. Returning `Err` prints the error and exits with status 1. Using `Box<dyn std::error::Error>` as the error type accepts any error, which is handy in small programs and examples.

```rust panics
use std::error::Error;

fn main() -> Result<(), Box<dyn Error>> {
    let port: u16 = "7878".parse()?;
    let ratio: f64 = "0.75".parse()?;
    println!("port {port}, ratio {ratio}");
    let bad: u8 = "300".parse()?; // returns Err from main: process exits with code 1
    println!("never printed {bad}");
    Ok(())
}
```

That last example deliberately ends with an error. Run it to see what users of a failing CLI tool would see.

## Adding context

A bare "invalid digit found in string" does not say *which* file or field. Wrap errors with context as they travel up. `map_err` does it by hand; the `anyhow` crate (next lesson) gives you `.context("...")`.

```rust
use std::fs;

fn load(path: &str) -> Result<String, String> {
    fs::read_to_string(path).map_err(|e| format!("reading {path}: {e}"))
}

fn main() {
    match load("/definitely/missing.toml") {
        Ok(text) => println!("{text}"),
        Err(e) => println!("error: {e}"),
    }
}
```

## Panics versus errors, revisited

| Situation | Do |
|---|---|
| Invalid input from a user, file or network peer | Return `Err`; it is expected |
| A contract the caller broke (index out of range they computed) | `panic!` or `assert!` is acceptable |
| Example code, tests, quick scripts | `unwrap` / `expect` is fine |
| A library | Almost never panic on bad input; return `Result` |

:::exercise Sum a file of numbers
Write `sum_lines(text: &str) -> Result<i64, String>` that sums one integer per non-empty line. Use `?` and `map_err` so the error says which line was bad, like `line 3: invalid digit found in string`.

```rust exercise
fn sum_lines(text: &str) -> Result<i64, String> {
    Ok(0)
}

fn main() {
    println!("{:?}", sum_lines("10\n20\n\n30"));
    println!("{:?}", sum_lines("10\n20\nx\n30"));
}
```

```rust solution
fn sum_lines(text: &str) -> Result<i64, String> {
    let mut total = 0;
    for (i, line) in text.lines().enumerate() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let n: i64 = line.parse().map_err(|e| format!("line {}: {e}", i + 1))?;
        total += n;
    }
    Ok(total)
}

fn main() {
    println!("{:?}", sum_lines("10\n20\n\n30"));
    println!("{:?}", sum_lines("10\n20\nx\n30"));
}
```
:::

:::quiz
? In a function returning `Result<T, MyError>`, what does `foo()?` do if `foo()` returns `Err(e)`?
- Panics
+ Returns `Err(MyError::from(e))` from the current function
- Evaluates to `e`
- Ignores the error
> `?` converts with `From` and returns early.

? Can you use `?` on an `Option` inside a function that returns `Result`?
- Yes, None becomes Err(())
+ Not directly; convert with `.ok_or(...)` first
- Only in `main`
> `?` needs the function's return type to be compatible. Option and Result do not mix without converting.

? What happens when `main` returns `Err(e)`?
+ The error's Debug form is printed and the process exits with a non-zero status
- The program panics with a backtrace
- Nothing; the error is ignored
> Returning `Result` from `main` is the clean way to fail a CLI.
:::

:::checklist
- I can replace error-forwarding `match` blocks with `?`
- I can use `?` with `Option` and know how to convert between `Option` and `Result`
- I can implement `From` so `?` converts library errors into my error type
- I can return `Result<(), Box<dyn Error>>` from `main`
- I can add context to errors with `map_err`
:::
