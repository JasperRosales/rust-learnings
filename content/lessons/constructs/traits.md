---
title: Traits
summary: Traits describe shared behaviour. Define them, implement them for your types and others', give them default methods, and use the standard traits like Display, From and Iterator.
nodes: Traits
---

A **trait** is a set of methods a type promises to provide. Traits are how Rust does polymorphism and how libraries plug into each other. If you know interfaces from Java or Go, or protocols from Swift, traits will feel familiar, with some extra powers.

## Define and implement

```rust
trait Describe {
    fn name(&self) -> String;

    // A default method: implementors get it for free and may override it.
    fn describe(&self) -> String {
        format!("this is {}", self.name())
    }
}

struct Dog;
struct Robot {
    model: u32,
}

impl Describe for Dog {
    fn name(&self) -> String {
        "a dog".to_string()
    }
}

impl Describe for Robot {
    fn name(&self) -> String {
        format!("robot #{}", self.model)
    }
    fn describe(&self) -> String {
        format!("BEEP. I AM {}", self.name().to_uppercase())
    }
}

fn main() {
    println!("{}", Dog.describe());
    println!("{}", Robot { model: 9000 }.describe());
}
```

## Traits as parameters

Write `impl Trait` in a parameter to accept any type that implements it. Use `&dyn Trait` when you need a collection of different types. The Traits and Generics section goes deeper into both.

```rust
trait Area {
    fn area(&self) -> f64;
}

struct Circle(f64);
struct Square(f64);

impl Area for Circle {
    fn area(&self) -> f64 {
        std::f64::consts::PI * self.0 * self.0
    }
}

impl Area for Square {
    fn area(&self) -> f64 {
        self.0 * self.0
    }
}

fn report(shape: &impl Area) {
    println!("area {:.2}", shape.area());
}

fn main() {
    report(&Circle(1.0));
    report(&Square(3.0));

    let shapes: Vec<Box<dyn Area>> = vec![Box::new(Circle(2.0)), Box::new(Square(2.0))];
    let total: f64 = shapes.iter().map(|s| s.area()).sum();
    println!("total {total:.2}");
}
```

## Implement standard traits for your types

Implementing the standard library's traits makes your type work with the rest of the ecosystem.

| Trait | Unlocks |
|---|---|
| `Display` | `{}` formatting and `.to_string()` |
| `Debug` | `{:?}` (usually derived) |
| `From<T>` | `Type::from(t)` and `t.into()` |
| `Default` | `Type::default()` |
| `PartialEq`, `Ord`, `Hash` | Comparison, sorting, map keys |
| `Iterator` | `for` loops and every iterator adapter |
| `Add`, `Mul`, ... (`std::ops`) | Operators like `+` and `*` |
| `Drop` | Custom cleanup |

```rust
use std::fmt;
use std::ops::Add;

#[derive(Debug, Clone, Copy, PartialEq)]
struct Money {
    cents: i64,
}

impl fmt::Display for Money {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "${}.{:02}", self.cents / 100, self.cents % 100)
    }
}

impl From<f64> for Money {
    fn from(dollars: f64) -> Self {
        Money { cents: (dollars * 100.0).round() as i64 }
    }
}

impl Add for Money {
    type Output = Money;
    fn add(self, other: Money) -> Money {
        Money { cents: self.cents + other.cents }
    }
}

fn main() {
    let price = Money::from(19.99);
    let tax: Money = 1.6.into(); // From gives us Into for free
    let total = price + tax;
    println!("{price} + {tax} = {total}");
    let label = total.to_string(); // Display gives us ToString for free
    println!("{label:>12}|");
}
```

## Making your own iterator

Implement `Iterator` by providing `next`, and you get dozens of adapters (`map`, `filter`, `take`, `sum`, ...) for free through default methods.

```rust
struct Fibonacci {
    a: u64,
    b: u64,
}

impl Iterator for Fibonacci {
    type Item = u64;
    fn next(&mut self) -> Option<u64> {
        let out = self.a;
        (self.a, self.b) = (self.b, self.a + self.b);
        Some(out)
    }
}

fn main() {
    let fib = Fibonacci { a: 0, b: 1 };
    let evens: Vec<u64> = fib.filter(|n| n % 2 == 0).take(6).collect();
    println!("{evens:?}");
}
```

## Extension traits and the orphan rule

You may implement **your** trait for **any** type, including `String` or `i32`. That is how you add methods to foreign types. What you may not do is implement a foreign trait for a foreign type (say `Display` for `Vec<i32>`): this is the **orphan rule**, and it guarantees two crates can never provide conflicting implementations.

```rust
trait Shout {
    fn shout(&self) -> String;
}

impl Shout for str {
    fn shout(&self) -> String {
        format!("{}!", self.to_uppercase())
    }
}

fn main() {
    println!("{}", "hello sockets".shout());
}
```

:::help
Hit the orphan rule? Wrap the foreign type in a newtype (`struct Pretty(Vec<i32>);`) and implement the trait for the wrapper.
:::

:::exercise Display for a matrix row
Implement `Display` for `Row` so it prints like `[1, 2, 3]`, and implement `From<Vec<i32>>` so `let r: Row = vec![1, 2, 3].into();` works.

```rust exercise fails
struct Row(Vec<i32>);

fn main() {
    let r: Row = vec![1, 2, 3].into();
    println!("{r}");
}
```

```rust solution
use std::fmt;

struct Row(Vec<i32>);

impl fmt::Display for Row {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "[")?;
        for (i, v) in self.0.iter().enumerate() {
            if i > 0 {
                write!(f, ", ")?;
            }
            write!(f, "{v}")?;
        }
        write!(f, "]")
    }
}

impl From<Vec<i32>> for Row {
    fn from(v: Vec<i32>) -> Self {
        Row(v)
    }
}

fn main() {
    let r: Row = vec![1, 2, 3].into();
    println!("{r}");
}
```
:::

:::quiz
? What does a default method in a trait give implementors?
- Nothing until they override it
+ A working implementation they get automatically, which they may override
- A compile error unless overridden
> Default methods can call the trait's required methods, so implementors often write one method and get several.

? Which implementation does the orphan rule forbid in your crate?
- `impl MyTrait for String`
- `impl Display for MyType`
+ `impl Display for Vec<i32>`
> At least one of the trait or the type must be local to your crate.

? Implementing `From<A> for B` also gives you...
+ `Into<B> for A`
- `From<B> for A`
- `Display for B`
> The standard library has a blanket `impl<T, U: From<T>> Into<U> for T`.
:::

:::checklist
- I can define a trait with required and default methods and implement it for my types
- I can accept "any type with this trait" using `impl Trait` and hold mixed types with `dyn Trait`
- I can implement `Display`, `From` and an operator trait for my own type
- I can implement `Iterator` and use adapters on it
- I can explain the orphan rule and work around it with a newtype
:::
