---
title: Pattern matching and destructuring
summary: Patterns take values apart by shape. match is exhaustive, guards add conditions, @ binds while testing, and the same patterns work in let, if let, while let and function parameters.
nodes: Pattern Matching & Destructuring
---

A **pattern** describes the shape of a value. Rust tests values against patterns and, when they match, binds the pieces to names. You will use patterns constantly: in `match`, `let`, `if let`, `while let`, `for` and function parameters.

## match is exhaustive

Every possible value must be covered by some arm. Forget a case and the program does not compile, which is how Rust catches "I forgot to handle that" bugs.

```rust
enum Direction {
    North,
    East,
    South,
    West,
}

fn turn_right(d: Direction) -> Direction {
    match d {
        Direction::North => Direction::East,
        Direction::East => Direction::South,
        Direction::South => Direction::West,
        Direction::West => Direction::North,
    }
}

fn main() {
    let d = turn_right(Direction::West);
    println!("{}", matches!(d, Direction::North));
}
```

Delete one arm above and press **Run**: you get `error[E0004]: non-exhaustive patterns`, with the missing variant named.

## The pattern toolbox

| Pattern | Matches | Example |
|---|---|---|
| Literal | One exact value | `0`, `'a'`, `"yes"`, `true` |
| Range | A range of numbers or chars | `1..=9`, `'a'..='z'` |
| Or | Any of several patterns | `1 \| 2 \| 3` |
| Wildcard | Anything, binds nothing | `_` |
| Binding | Anything, binds it to a name | `x` |
| Tuple / array / slice | By position | `(a, _, c)`, `[first, .., last]` |
| Struct | By field | `Point { x, y: 0 }` |
| Enum | By variant and its data | `Some(n)`, `Err(e)` |
| Reference | Through a reference | `&value` |
| `@` binding | Test and bind at once | `n @ 1..=9` |

```rust
fn describe(n: i32) -> String {
    match n {
        0 => "zero".into(),
        1 | 2 | 3 => "a few".into(),
        d @ 4..=9 => format!("single digit {d}"),
        x if x < 0 => format!("negative {}", -x), // a match guard
        _ => "large".into(),
    }
}

fn main() {
    for n in [0, 2, 7, -5, 40] {
        println!("{n}: {}", describe(n));
    }
}
```

:::note
Arms are tried top to bottom and the first match wins. Put specific patterns before general ones; the compiler warns about arms that can never be reached.
:::

## Destructuring structs, tuples and enums

```rust
struct Point {
    x: i32,
    y: i32,
}

enum Shape {
    Circle { center: Point, radius: u32 },
    Rect(Point, Point),
    Dot(Point),
}

fn describe(s: &Shape) -> String {
    match s {
        Shape::Circle { radius: 0, .. } => "a circle with no size".into(),
        Shape::Circle { center: Point { x, y }, radius } => {
            format!("circle r={radius} at ({x}, {y})")
        }
        Shape::Rect(Point { x: x1, y: y1 }, Point { x: x2, y: y2 }) => {
            format!("rect {}x{}", (x2 - x1).abs(), (y2 - y1).abs())
        }
        Shape::Dot(Point { x: 0, y: 0 }) => "dot at the origin".into(),
        Shape::Dot(p) => format!("dot at ({}, {})", p.x, p.y),
    }
}

fn main() {
    let shapes = [
        Shape::Circle { center: Point { x: 1, y: 2 }, radius: 5 },
        Shape::Rect(Point { x: 0, y: 0 }, Point { x: 4, y: 3 }),
        Shape::Dot(Point { x: 0, y: 0 }),
        Shape::Circle { center: Point { x: 0, y: 0 }, radius: 0 },
    ];
    for s in &shapes {
        println!("{}", describe(s));
    }
}
```

`..` ignores the remaining fields or elements. Field shorthand `Point { x, y }` binds variables named after the fields.

## Slice patterns

```rust
fn summary(words: &[&str]) -> String {
    match words {
        [] => "nothing".into(),
        [one] => format!("just {one}"),
        [first, second] => format!("{first} and {second}"),
        [first, .., last] => format!("{first} ... {last} ({} words)", words.len()),
    }
}

fn main() {
    println!("{}", summary(&[]));
    println!("{}", summary(&["tcp"]));
    println!("{}", summary(&["tcp", "udp"]));
    println!("{}", summary(&["ip", "tcp", "tls", "http"]));
}
```

## Patterns outside match

```rust
fn print_coords(&(x, y): &(i32, i32)) {       // pattern in a parameter
    println!("({x}, {y})");
}

fn main() {
    let (a, b, c) = (1, "two", 3.0);          // let destructures
    println!("{a} {b} {c}");
    print_coords(&(3, 4));

    let pairs = vec![("alice", 30), ("bob", 25)];
    for (name, age) in &pairs {               // for destructures each item
        println!("{name} is {age}");
    }

    let mut stack = vec![1, 2, 3];
    while let Some(top) = stack.pop() {       // loop while the pattern matches
        print!("{top} ");
    }
    println!();

    let config = Some("debug");
    if let Some(level @ ("debug" | "trace")) = config {
        println!("verbose logging: {level}");
    }
}
```

## Refutable and irrefutable patterns

A pattern that always matches is **irrefutable** (`x`, `(a, b)`). `let` and function parameters need irrefutable patterns. A pattern that can fail is **refutable** (`Some(x)`), so it needs `if let`, `while let`, `let ... else` or `match`.

```rust fails
fn main() {
    let maybe: Option<i32> = Some(3);
    let Some(n) = maybe; // refutable pattern in a plain let
    println!("{n}");
}
```

:::exercise Command parser
Parse simple commands from a `Vec<&str>` of words using one `match` on a slice. Support `["get", key]`, `["set", key, value]`, `["del", ..]` with at least one key (print how many), and anything else as unknown.

```rust exercise
fn run(words: &[&str]) -> String {
    match words {
        _ => "unknown command".to_string(),
    }
}

fn main() {
    for line in ["get user", "set user ferris", "del a b c", "dance"] {
        let words: Vec<&str> = line.split_whitespace().collect();
        println!("{line:18} -> {}", run(&words));
    }
}
```

```rust solution
fn run(words: &[&str]) -> String {
    match words {
        ["get", key] => format!("reading {key}"),
        ["set", key, value] => format!("{key} = {value}"),
        ["del", keys @ ..] if !keys.is_empty() => format!("deleting {} key(s)", keys.len()),
        _ => "unknown command".to_string(),
    }
}

fn main() {
    for line in ["get user", "set user ferris", "del a b c", "dance"] {
        let words: Vec<&str> = line.split_whitespace().collect();
        println!("{line:18} -> {}", run(&words));
    }
}
```
:::

:::quiz
? What happens if a `match` does not cover every possible value?
- The missing values hit an implicit `_ => ()` arm
- It panics at run time
+ It does not compile (E0004)
> Exhaustiveness is checked at compile time. Add the missing arms or a `_` catch-all.

? In `n @ 1..=9 => ...`, what is `n`?
- A range
+ The matched value, bound only if it is between 1 and 9
- A guard
> `@` binds the value while also testing it against the pattern on its right.

? Which of these is an irrefutable pattern?
- `Some(x)`
+ `(a, b)` for a 2-tuple
- `0..=5`
- `Ok(v)`
> A tuple pattern of plain bindings always matches a tuple of that size.
:::

:::checklist
- I can write an exhaustive `match` and read error E0004
- I can use literals, ranges, `|`, `_`, guards and `@` bindings
- I can destructure structs, tuples, enums and slices, using `..` to skip parts
- I can use patterns in `let`, `for`, function parameters, `if let` and `while let`
- I can tell refutable from irrefutable patterns
:::
