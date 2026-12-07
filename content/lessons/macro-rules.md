---
title: Declarative macros with macro_rules!
summary: Macros write code for you at compile time. Match token patterns with fragment specifiers, repeat with $(...)*, recurse, and know the hygiene and scoping rules.
nodes: Declarative Macros with macro_rules!
---

You have used macros since the first lesson: `println!`, `vec!`, `assert_eq!`, `format!`. A macro call is expanded into ordinary Rust code **before** type checking. Macros can do things functions cannot: take a variable number of arguments, accept syntax that is not an expression (`vec![0; 10]`), or generate items like structs and impls.

## Your first macro

`macro_rules!` defines a macro as a list of **rules**. Each rule is `(pattern) => { expansion }`. The first pattern that matches the input wins.

```rust
macro_rules! square {
    ($x:expr) => {
        $x * $x
    };
}

macro_rules! greet {
    () => {
        println!("hello, world")
    };
    ($name:expr) => {
        println!("hello, {}", $name)
    };
}

fn main() {
    println!("{}", square!(7));
    println!("{}", square!(2 + 3)); // 25: $x is an expression node, not text
    greet!();
    greet!("ferris");
}
```

:::note
`square!(2 + 3)` gives 25, not 11. Unlike C's text-substitution `#define`, Rust macros work on **parsed syntax**: `$x:expr` captures `2 + 3` as one expression and the expansion keeps it grouped.
:::

## Fragment specifiers

`$name:kind` captures one piece of syntax. The kind says what may match.

| Specifier | Matches | Example input |
|---|---|---|
| `expr` | An expression | `a + 1`, `foo()`, `"text"` |
| `ident` | An identifier | `count`, `MyStruct` |
| `ty` | A type | `u32`, `Vec<String>`, `&'a str` |
| `pat` | A pattern | `Some(x)`, `1..=9` |
| `stmt` | A statement | `let x = 1` |
| `block` | A block | `{ ... }` |
| `item` | An item | `fn f() {}`, `struct S;` |
| `path` | A path | `std::io::Error` |
| `literal` | A literal | `42`, `"hi"`, `true` |
| `lifetime` | A lifetime | `'a` |
| `tt` | One token tree: a single token or a `()`/`[]`/`{}` group | anything |

## Repetition

`$( ... ),*` matches zero or more comma-separated repeats; `+` means one or more, `?` means optional. Use the same `$( ... )*` in the expansion to emit code once per repeat.

```rust
use std::collections::HashMap;

macro_rules! hashmap {
    ($($key:expr => $value:expr),* $(,)?) => {{
        let mut map = HashMap::new();
        $(
            map.insert($key, $value);
        )*
        map
    }};
}

macro_rules! max {
    ($x:expr) => { $x };
    ($x:expr, $($rest:expr),+) => {{
        let a = $x;
        let b = max!($($rest),+); // recursion
        if a > b { a } else { b }
    }};
}

fn main() {
    let ports = hashmap! {
        "http" => 80,
        "https" => 443,
        "ssh" => 22,   // trailing comma allowed by $(,)?
    };
    let mut keys: Vec<_> = ports.iter().collect();
    keys.sort();
    println!("{keys:?}");
    println!("max = {}", max!(3, 17, 4, 9));
}
```

The double braces `{{ ... }}` make the expansion a block expression, so the macro can declare local variables and still be used where a value is expected.

## Generating items

Macros shine at removing boilerplate that traits and generics cannot. Here one macro defines a status-code enum, its `Display` and its parser:

```rust
use std::fmt;

macro_rules! status_codes {
    ($($name:ident = $code:literal, $text:literal;)*) => {
        #[derive(Debug, Clone, Copy, PartialEq)]
        enum Status { $($name),* }

        impl Status {
            fn code(self) -> u16 {
                match self { $(Status::$name => $code),* }
            }
            fn from_code(c: u16) -> Option<Status> {
                match c { $($code => Some(Status::$name),)* _ => None }
            }
        }

        impl fmt::Display for Status {
            fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
                match self { $(Status::$name => write!(f, "{} {}", $code, $text)),* }
            }
        }
    };
}

status_codes! {
    Ok = 200, "OK";
    NotFound = 404, "Not Found";
    Teapot = 418, "I'm a teapot";
}

fn main() {
    println!("{}", Status::NotFound);
    println!("{:?} {}", Status::from_code(418), Status::Ok.code());
}
```

## Hygiene

Variables created inside a macro do not clash with variables at the call site. Each expansion gets its own "syntax context".

```rust
macro_rules! double_it {
    ($e:expr) => {{
        let x = $e; // this `x` is private to the macro
        x * 2
    }};
}

fn main() {
    let x = 10;
    let y = double_it!(x + 1); // the caller's x is untouched
    println!("x = {x}, y = {y}");
}
```

Hygiene applies to local variables and labels. Items (functions, types) and `ident` fragments passed in by the caller are resolved normally, which is how the `status_codes!` macro above can define `Status` for the caller to use.

## Scoping and exporting

- A `macro_rules!` macro can only be used **after** its definition in the file (textual order).
- To use it from other modules, put `#[macro_use]` on the module or, since Rust 2018, refer to it by path after `pub(crate) use my_macro;`.
- To export from a library crate, mark it `#[macro_export]`; it then lives at the crate root (`my_crate::my_macro!`). Inside the macro, refer to your crate's items as `$crate::path` so the expansion works in other crates.

```rust
mod util {
    macro_rules! log {
        ($lvl:literal, $($arg:tt)*) => {
            println!("[{}] {}", $lvl, format!($($arg)*))
        };
    }
    pub(crate) use log; // make the macro nameable by path
}

fn main() {
    util::log!("info", "listening on port {}", 7878);
    util::log!("warn", "{} slow clients", 3);
}
```

`$($arg:tt)*` captures "everything else" as raw tokens, a common trick for forwarding to `format!`.

## Debugging macros

- `cargo expand` (a plugin) prints your code with every macro expanded. It is the best tool for understanding macros, including derive macros.
- The error `no rules expected the token` means no pattern matched: check separators and fragment kinds.
- Keep macros small. If logic gets complex, have the macro call a normal function.

:::exercise A tiny test-table macro
Write `check!` that takes a function and a list of `input => expected` pairs and prints `ok` or `FAIL` for each. Example: `check!(double; 1 => 2, 5 => 10, 3 => 7);`

```rust exercise
fn double(x: i32) -> i32 {
    x * 2
}

fn main() {
    // check!(double; 1 => 2, 5 => 10, 3 => 7);
}
```

```rust solution
macro_rules! check {
    ($f:ident; $($input:expr => $want:expr),+ $(,)?) => {
        $(
            let got = $f($input);
            let status = if got == $want { "ok" } else { "FAIL" };
            println!("{status:4} {}({}) = {got}, expected {}", stringify!($f), $input, $want);
        )+
    };
}

fn double(x: i32) -> i32 {
    x * 2
}

fn main() {
    check!(double; 1 => 2, 5 => 10, 3 => 7);
}
```
:::

:::quiz
? Why does `square!(2 + 3)` give 25 with `$x:expr` and `$x * $x`?
+ `$x` is captured as one parsed expression, so the expansion keeps it grouped
- Rust adds parentheses to every macro argument as text
- Macros evaluate arguments first like functions
> Rust macros operate on syntax trees, not on raw text.

? What does `$($x:expr),*` match?
- Exactly one expression
+ Zero or more comma-separated expressions
- One or more expressions with no separator
> `*` is zero or more, `+` one or more, `?` zero or one.

? Which specifier captures any single token or bracketed group?
- `expr`
- `ident`
+ `tt`
> Token trees are the most flexible capture, often used to forward input to another macro.
:::

:::checklist
- I can write a `macro_rules!` macro with several rules
- I can use the fragment specifiers `expr`, `ident`, `ty`, `literal` and `tt`
- I can match and expand repetitions with `$(...),*`, including recursion
- I can explain macro hygiene and `$crate`
- I can export or share a macro between modules and expand it with `cargo expand`
:::
