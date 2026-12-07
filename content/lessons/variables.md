---
title: Variables, data types and constants
summary: Bindings are immutable unless you say mut. Learn let, mut, shadowing, type inference and annotations, const and static, and the scalar and compound types you will use everywhere.
nodes: Variables, DataTypes and Constants
---

## let creates a binding

`let` binds a name to a value. Bindings are **immutable by default**: once set, the value cannot change. This makes code easier to reason about and is what lets the compiler check sharing so precisely later on.

```rust
fn main() {
    let language = "Rust";
    let year = 2015;
    println!("{language} 1.0 shipped in {year}");
}
```

Add `mut` when a value really needs to change:

```rust
fn main() {
    let mut visitors = 0;
    visitors += 1;
    visitors += 1;
    println!("visitors: {visitors}");
}
```

:::help
Start every binding without `mut`. Add it only when the compiler tells you to. The warning `variable does not need to be mutable` will tell you when you added one you do not need.
:::

## Type inference and annotations

Rust is statically typed, but it infers most types from how values are used. Write a type with `: Type` when inference needs help or when it documents intent.

```rust
fn main() {
    let a = 42;            // i32: the default integer type
    let b = 3.0;           // f64: the default float type
    let c: u8 = 200;       // annotation picks a different type
    let d = 7u64;          // or use a literal suffix
    let big = 1_000_000;   // underscores make numbers readable

    let parsed: i64 = "123".parse().unwrap(); // parse() needs to know the target type
    println!("{a} {b} {c} {d} {big} {parsed}");
}
```

## Shadowing

You can declare a new binding with the same name. The new one **shadows** the old one. Unlike `mut`, shadowing can change the type, and the result is still immutable.

```rust
fn main() {
    let input = "  42  ";
    let input = input.trim();              // &str, trimmed
    let input: u32 = input.parse().unwrap(); // now a number
    let input = input * 2;
    println!("{input}");

    let x = 5;
    {
        let x = x * 10; // shadows only inside this block
        println!("inner x = {x}");
    }
    println!("outer x = {x}");
}
```

## const and static

| | `let` | `const` | `static` |
|---|---|---|---|
| Scope | Block | Anywhere, including global | Anywhere, including global |
| Type annotation | Optional | Required | Required |
| Value known | At run time | At compile time | At compile time |
| Memory | A stack slot (or register) | Inlined at every use | One fixed address for the whole program |
| Mutable | With `mut` | Never | `static mut` exists but needs `unsafe`; prefer atomics or `Mutex` |

```rust
const MAX_PLAYERS: u32 = 8;
const SECONDS_PER_DAY: u64 = 60 * 60 * 24; // computed at compile time
static GREETING: &str = "welcome";

fn main() {
    println!("{GREETING}! up to {MAX_PLAYERS} players, {SECONDS_PER_DAY} s per day");
}
```

Constants use `SCREAMING_SNAKE_CASE`. Variables and functions use `snake_case`. Types use `CamelCase`.

## The scalar types

| Kind | Types | Notes |
|---|---|---|
| Signed integers | `i8` `i16` `i32` `i64` `i128` `isize` | `i32` is the default |
| Unsigned integers | `u8` `u16` `u32` `u64` `u128` `usize` | `usize` is pointer-sized: indexes and lengths |
| Floats | `f32` `f64` | IEEE 754; `f64` is the default |
| Boolean | `bool` | `true` or `false`, one byte |
| Character | `char` | One Unicode scalar value, four bytes: `'a'`, `'é'`, `'🦀'` |

The Data Structures section looks at each of these in depth, including overflow.

## Compound types

```rust
fn main() {
    // Tuple: fixed length, mixed types
    let point: (i32, f64, char) = (3, 4.5, 'p');
    let (x, y, label) = point;          // destructure
    println!("{label}: ({x}, {y}) first={}", point.0);

    // Array: fixed length, one type, on the stack
    let primes = [2, 3, 5, 7, 11];
    let zeros = [0u8; 4];               // [value; count]
    println!("{} primes, last {}, zeros {zeros:?}", primes.len(), primes[4]);
}
```

## Type conversions are explicit

Rust never converts between numeric types silently. Use `as` for primitive casts (which can truncate), or `From`/`TryFrom` for conversions that cannot or might fail.

```rust
fn main() {
    let small: u8 = 250;
    let wide: u32 = small.into();          // lossless: From<u8> for u32
    let back = u8::try_from(300u32);       // might not fit
    let truncated = 300u32 as u8;          // 300 mod 256 = 44, silently
    let float = 7 as f64 / 2.0;

    println!("{wide} {back:?} {truncated} {float}");
}
```

:::warning
`as` between numeric types never fails at run time: it truncates or saturates. Prefer `try_from` when a value might be out of range, so the failure is visible.
:::

:::exercise Temperature table
Declare a `const` for the freezing point of water in Fahrenheit (32.0), then convert three Celsius readings to Fahrenheit and print them. Use shadowing to turn the string `"21.5"` into an `f64` first. Formula: F = C × 9 / 5 + 32.

```rust exercise
fn main() {
    let reading = "21.5";
    // turn reading into an f64 with shadowing

    // print the Fahrenheit value of reading, 0.0 and 100.0
}
```

```rust solution
const FREEZING_F: f64 = 32.0;

fn to_f(c: f64) -> f64 {
    c * 9.0 / 5.0 + FREEZING_F
}

fn main() {
    let reading = "21.5";
    let reading: f64 = reading.parse().unwrap();
    for c in [reading, 0.0, 100.0] {
        println!("{c:>6.1} °C = {:>6.1} °F", to_f(c));
    }
}
```
:::

:::quiz
? What is the type of `x` in `let x = 10;` when nothing else constrains it?
- `u32`
+ `i32`
- `i64`
- `isize`
> Integer literals default to `i32` when inference has no other information.

? Which line compiles?
- `let n = 5; n = 6;`
+ `let n = 5; let n = n + 1;`
- `const N = 5;`
- `let n: u8 = 256;`
> Shadowing makes a new binding. Assigning to an immutable binding fails, `const` needs a type, and 256 does not fit in a `u8`.

? What does `300u32 as u8` produce?
- A compile error
- A panic
+ `44`
- `255`
> `as` truncates to the low 8 bits: 300 − 256 = 44. Use `u8::try_from` to detect it.
:::

:::checklist
- I can explain why bindings are immutable by default and when to add `mut`
- I can use shadowing to change a value's type, and say how it differs from `mut`
- I know the default integer and float types and when to annotate
- I can declare `const` and `static` items and say how they differ
- I can convert between numeric types with `into`, `try_from` and `as`, and know which can lose data
:::
