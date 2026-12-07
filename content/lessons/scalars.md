---
title: Integers, floats, booleans and characters
summary: The four scalar families, their ranges and sizes, what happens on overflow, why floats need care, and why a char is four bytes.
nodes: Integers | Floats | Boolean | Character
---

## Integers

| Size | Signed | Unsigned | Unsigned range |
|---|---|---|---|
| 8 bits | `i8` | `u8` | 0 to 255 |
| 16 bits | `i16` | `u16` | 0 to 65 535 |
| 32 bits | `i32` | `u32` | 0 to about 4.3 billion |
| 64 bits | `i64` | `u64` | 0 to about 1.8 × 10¹⁹ |
| 128 bits | `i128` | `u128` | 0 to about 3.4 × 10³⁸ |
| pointer size | `isize` | `usize` | 64 bits on 64-bit machines |

Signed types use **two's complement**: the top bit counts as negative. An `i8` therefore covers -128 to 127. Flip some bits below to see how one byte reads as both types.

::viz[int-bits]

### Literals

```rust
fn main() {
    let decimal = 98_222;
    let hex = 0xff;
    let octal = 0o77;
    let binary = 0b1111_0000;
    let byte = b'A';           // u8 only
    let typed = 42u16;         // suffix picks the type
    println!("{decimal} {hex} {octal} {binary} {byte} {typed}");
    println!("i8: {}..={}, u64 max: {}", i8::MIN, i8::MAX, u64::MAX);
}
```

### Overflow is a bug you choose how to handle

In a debug build, arithmetic overflow **panics**. In a release build it wraps around silently. When overflow is possible, say what you want explicitly:

```rust
fn main() {
    let x: u8 = 250;
    println!("{:?}", x.checked_add(10));    // None: tells you it overflowed
    println!("{}", x.wrapping_add(10));     // 4: modular arithmetic, e.g. hashes
    println!("{}", x.saturating_add(10));   // 255: clamps, e.g. volume controls
    println!("{:?}", x.overflowing_add(10)); // (4, true): value plus a flag
}
```

This example overflows on purpose. Run it and read the panic message.

```rust panics
fn main() {
    let mut level: u8 = 254;
    for _ in 0..3 {
        level += 1;
        println!("level {level}");
    }
}
```

:::note
Use `usize` for indexes and lengths (that is what `Vec::len` returns), `u8` for bytes, `i64`/`u64` for counters and IDs that might grow, and `i32` when nothing else applies.
:::

## Floats

`f64` (the default) and `f32` follow IEEE 754. They are approximations, so never compare them with `==` after arithmetic.

```rust
fn main() {
    let a: f64 = 0.1 + 0.2;
    println!("0.1 + 0.2 = {a}");                     // 0.30000000000000004
    println!("== 0.3? {}", a == 0.3);                // false
    println!("close? {}", (a - 0.3).abs() < 1e-9);   // compare with a tolerance

    println!("{}", 1.0_f64 / 0.0);                   // inf, no panic
    let nan = f64::NAN;
    println!("NaN == NaN? {}", nan == nan);          // false! NaN equals nothing
    println!("{:.3}", std::f64::consts::PI);
    println!("{} {} {}", 2.7_f64.floor(), 2.5_f64.round(), 9f64.sqrt());
}
```

Because `NaN != NaN`, floats implement `PartialEq` and `PartialOrd` but not `Eq` or `Ord`. That is why `vec_of_f64.sort()` does not compile; use `sort_by(|a, b| a.total_cmp(b))`.

:::warning
Never store money in floats. Use integer cents (`i64`) or a decimal crate such as `rust_decimal`.
:::

## Booleans

`bool` is `true` or `false` and takes one byte. Conditions must be real booleans: `if 1 {}` does not compile. `&&` and `||` short-circuit.

```rust
fn main() {
    let logged_in = true;
    let is_admin = false;
    let can_delete = logged_in && is_admin;
    println!("can delete: {can_delete}, as number: {}", can_delete as u8);
    let flags = [true, false, true, true];
    println!("{} of {} set", flags.iter().filter(|&&f| f).count(), flags.len());
}
```

## Characters

`char` is a **Unicode scalar value** and is always 4 bytes. It is written with single quotes. Inside a `String`, the same character is stored as 1 to 4 UTF-8 bytes, which the Strings lesson explores.

```rust
fn main() {
    let letters = ['a', 'Z', 'é', '中', '🦀'];
    for c in letters {
        println!(
            "{c}  U+{:04X}  alphabetic={} upper={} utf8 bytes={}",
            c as u32,
            c.is_alphabetic(),
            c.to_uppercase(),
            c.len_utf8()
        );
    }
    println!("digit value of '7': {:?}", '7'.to_digit(10));
    println!("char from u32: {:?}", char::from_u32(0x1F980));
}
```

:::exercise Byte statistics
Given a slice of bytes, print the sum as a `u64` (it would overflow a `u8`), the number of bytes that are ASCII digits, and the checked sum as `u8` to show it overflows.

```rust exercise
fn main() {
    let data: &[u8] = b"port=8080;ttl=255";
    // let total: u64 = ...
    // let digits = ...
    // let as_u8: Option<u8> = ...
}
```

```rust solution
fn main() {
    let data: &[u8] = b"port=8080;ttl=255";
    let total: u64 = data.iter().map(|&b| b as u64).sum();
    let digits = data.iter().filter(|b| b.is_ascii_digit()).count();
    let as_u8 = data.iter().try_fold(0u8, |acc, &b| acc.checked_add(b));
    println!("sum {total}, {digits} digits, as u8: {as_u8:?}");
}
```
:::

:::quiz
? What is the range of `i8`?
- 0 to 255
+ -128 to 127
- -127 to 127
- -255 to 255
> Two's complement gives one more negative value than positive.

? `let x: u8 = 255; let y = x + 1;` in a debug build...
- Gives 0
- Gives 256
+ Panics with "attempt to add with overflow"
- Does not compile
> Debug builds check overflow. (If the compiler can see the overflow at compile time it even rejects it.) Release builds wrap.

? Why can't you call `.sort()` on a `Vec<f64>`?
- Floats are too big
+ `f64` is not `Ord`, because `NaN` breaks total ordering
- Vectors of floats are immutable
> Use `sort_by(|a, b| a.total_cmp(b))` or `partial_cmp` with a fallback.

? How many bytes is a `char`?
- 1
- 2
+ 4
- 1 to 4 depending on the character
> A `char` is always 4 bytes. Encoded in a `String`, a character takes 1 to 4 bytes.
:::

:::checklist
- I can pick a sensible integer type and know when to use `usize`
- I can explain two's complement and read an `i8` from its bits
- I can choose between `checked_`, `wrapping_`, `saturating_` and `overflowing_` operations
- I know why floats should not be compared with `==` and why they are not `Ord`
- I know that a `char` is a 4-byte Unicode scalar value and differs from a UTF-8 byte
:::
