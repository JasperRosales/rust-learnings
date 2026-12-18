---
title: Control flow and constructs
summary: if is an expression, loop can return a value, for walks anything iterable, and labels break out of nested loops. Almost everything in Rust produces a value.
nodes: Control Flow and Constructs
---

## Expressions, not just statements

In Rust most constructs are **expressions**: they evaluate to a value. A block `{ ... }` evaluates to its last expression when that expression has no trailing semicolon. This is why `if` can sit on the right of a `let`.

```rust
fn main() {
    let temperature = 31;
    let advice = if temperature > 30 {
        "stay inside"
    } else if temperature > 15 {
        "go for a walk"
    } else {
        "bring a jacket"
    };
    println!("{advice}");

    let area = {
        let w = 4;
        let h = 3;
        w * h // no semicolon: this is the block's value
    };
    println!("area = {area}");
}
```

:::warning
Both branches of an `if` used as a value must have the same type, and the condition must be a `bool`. `if 1 { }` is a compile error: there is no truthiness in Rust.
:::

## loop, while, for

| Loop | Use it when |
|---|---|
| `loop { }` | You loop until something inside decides to `break`. It can return a value. |
| `while cond { }` | A condition controls the loop. |
| `for x in iter { }` | You walk a range, collection or any iterator. This is the most common loop. |

```rust
fn main() {
    // loop returns a value through break
    let mut attempts = 0;
    let result = loop {
        attempts += 1;
        if attempts * attempts > 50 {
            break attempts;
        }
    };
    println!("first square over 50: {result}² = {}", result * result);

    // while
    let mut countdown = 3;
    while countdown > 0 {
        println!("{countdown}...");
        countdown -= 1;
    }

    // for over ranges: 1..4 excludes 4, 1..=4 includes it
    for i in 1..=4 {
        print!("{i} ");
    }
    println!();

    // for over a collection, with indexes
    let crew = ["Ferris", "Corro", "Rustacean"];
    for (i, name) in crew.iter().enumerate() {
        println!("{i}: {name}");
    }

    // reverse and step
    for n in (0..=10).rev().step_by(5) {
        print!("{n} ");
    }
    println!();
}
```

## break, continue and loop labels

`continue` skips to the next iteration. A **label** like `'outer:` lets `break` or `continue` target an outer loop.

```rust
fn main() {
    let grid = [[1, 2, 3], [4, 99, 6], [7, 8, 9]];
    let mut found = None;

    'rows: for (r, row) in grid.iter().enumerate() {
        for (c, &value) in row.iter().enumerate() {
            if value % 2 == 0 {
                continue; // skip even numbers
            }
            if value > 50 {
                found = Some((r, c));
                break 'rows; // leave both loops at once
            }
        }
    }
    println!("first odd value over 50 at {found:?}");
}
```

## match as control flow

`match` compares a value against patterns and runs the first arm that matches. It must be **exhaustive**: every possible value needs an arm. The next lesson but one covers patterns in depth.

```rust
fn main() {
    for code in [200, 301, 404, 503, 999] {
        let meaning = match code {
            200 => "OK",
            300..=399 => "redirect",
            404 => "not found",
            500..=599 => "server error",
            _ => "something else", // the catch-all arm
        };
        println!("{code}: {meaning}");
    }
}
```

## if let and let else

When you only care about one pattern, `if let` is shorter than a full `match`. `let else` binds a pattern or leaves the current block (return, break, continue or panic).

```rust
fn parse_port(text: &str) -> Option<u16> {
    let Ok(port) = text.parse::<u16>() else {
        return None; // the else block must leave the function
    };
    Some(port)
}

fn main() {
    if let Some(p) = parse_port("8080") {
        println!("port {p}");
    }
    if let Some(p) = parse_port("eighty") {
        println!("unreachable {p}");
    } else {
        println!("not a port");
    }
}
```

:::exercise FizzBuzz, the Rust way
Print numbers 1 to 20, but print `Fizz` for multiples of 3, `Buzz` for multiples of 5 and `FizzBuzz` for both. Use `match` on a tuple of remainders instead of an `if` chain.

```rust exercise
fn main() {
    for n in 1..=20 {
        // match (n % 3, n % 5) { ... }
        println!("{n}");
    }
}
```

```rust solution
fn main() {
    for n in 1..=20 {
        let line = match (n % 3, n % 5) {
            (0, 0) => "FizzBuzz".to_string(),
            (0, _) => "Fizz".to_string(),
            (_, 0) => "Buzz".to_string(),
            _ => n.to_string(),
        };
        println!("{line}");
    }
}
```
:::

:::quiz
? What does `let x = { 2 + 3; };` set `x` to?
- `5`
+ `()` (the unit value)
- It does not compile
- `None`
> The semicolon turns `2 + 3` into a statement, so the block has no final expression and evaluates to `()`.

? How many times does `for i in 0..5` run?
- 4
+ 5
- 6
> `0..5` is half-open: 0, 1, 2, 3, 4. Use `0..=5` to include 5.

? Which loop can produce a value with `break value`?
+ `loop`
- `while`
- `for`
- all three
> Only `loop` can, because only `loop` is guaranteed to end through a `break`.
:::

:::checklist
- I can use `if` as an expression and explain why both branches need the same type
- I can choose between `loop`, `while` and `for`, and return a value from `loop`
- I can use ranges (`a..b`, `a..=b`), `.rev()`, `.enumerate()` and `.step_by()`
- I can break out of nested loops with a label
- I can write `if let` and `let else` for single-pattern cases
:::
