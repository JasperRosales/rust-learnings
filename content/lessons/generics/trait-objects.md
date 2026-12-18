---
title: Trait definitions and implementations
summary: Go deeper into traits. Generic functions versus trait objects, static versus dynamic dispatch, dyn compatibility, supertraits, blanket implementations and the standard conversion traits.
nodes: Trait Definitions & Implementations
---

The Constructs section introduced traits. This lesson is about the two ways to *use* them polymorphically, and the rules that shape trait design.

## Two kinds of polymorphism

```rust
trait Shape {
    fn area(&self) -> f64;
    fn name(&self) -> String {
        "shape".into()
    }
}

struct Circle {
    r: f64,
}
struct Square {
    side: f64,
}

impl Shape for Circle {
    fn area(&self) -> f64 {
        std::f64::consts::PI * self.r * self.r
    }
    fn name(&self) -> String {
        "circle".into()
    }
}
impl Shape for Square {
    fn area(&self) -> f64 {
        self.side * self.side
    }
}

// Static dispatch: one copy of this function is compiled per concrete type.
fn describe_static<T: Shape>(s: &T) -> String {
    format!("{} with area {:.2}", s.name(), s.area())
}

// Dynamic dispatch: one copy; the method is looked up in a vtable at run time.
fn describe_dyn(s: &dyn Shape) -> String {
    format!("{} with area {:.2}", s.name(), s.area())
}

fn main() {
    println!("{}", describe_static(&Circle { r: 1.0 }));
    println!("{}", describe_dyn(&Square { side: 2.0 }));

    // Only dyn lets one Vec hold different types.
    let shapes: Vec<Box<dyn Shape>> = vec![Box::new(Circle { r: 2.0 }), Box::new(Square { side: 3.0 })];
    let total: f64 = shapes.iter().map(|s| s.area()).sum();
    println!("total area {total:.2}");
}
```

Compare what the compiler generates for each:

::viz[dispatch]

| | Generics (`T: Trait`, `impl Trait`) | Trait objects (`dyn Trait`) |
|---|---|---|
| Dispatch | Static, resolved at compile time | Dynamic, through a vtable |
| Speed | Inlinable, zero overhead | One indirect call per method |
| Binary size | One copy per type used | One copy |
| Mixed types in one collection | No | Yes |
| Requirements | Any trait | The trait must be dyn-compatible |

Rule of thumb: start with generics; switch to `dyn` when you need heterogeneous collections, plugin-style extensibility, or smaller binaries and faster compiles.

## Dyn compatibility

A trait can be used as `dyn Trait` only if the vtable can be built. Methods that return `Self` or have their own generic parameters break that, because the caller would need to know the concrete type. (This used to be called "object safety".)

```rust fails
trait Cloner {
    fn duplicate(&self) -> Self; // returns Self: not dyn-compatible
}

impl Cloner for String {
    fn duplicate(&self) -> Self {
        self.clone()
    }
}

fn main() {
    let items: Vec<Box<dyn Cloner>> = vec![Box::new(String::from("x"))];
    println!("{}", items.len());
}
```

The fix is to exclude such methods from the vtable with `where Self: Sized`, or to return a boxed trait object instead (`fn duplicate(&self) -> Box<dyn Cloner>`).

## Supertraits

A trait can require another: implementing `Entity` below requires `Display` too, and `Entity`'s default methods may use it.

```rust
use std::fmt;

trait Entity: fmt::Display {
    fn id(&self) -> u32;
    fn label(&self) -> String {
        format!("#{} {}", self.id(), self) // uses Display from the supertrait
    }
}

struct Player {
    id: u32,
    nick: String,
}

impl fmt::Display for Player {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "{}", self.nick)
    }
}

impl Entity for Player {
    fn id(&self) -> u32 {
        self.id
    }
}

fn main() {
    println!("{}", Player { id: 7, nick: "ferris".into() }.label());
}
```

## Blanket implementations

You can implement a trait for **every** type that satisfies a bound. The standard library does this a lot: `impl<T: Display> ToString for T` is why every displayable type has `.to_string()`.

```rust
trait Describe {
    fn describe(&self) -> String;
}

impl<T: std::fmt::Debug> Describe for T {
    fn describe(&self) -> String {
        format!("<<{self:?}>>")
    }
}

fn main() {
    println!("{}", 42.describe());
    println!("{}", vec!["a", "b"].describe());
    println!("{}", Some(1.5).describe());
}
```

## Associated constants and static methods in traits

```rust
trait Protocol {
    const NAME: &'static str;
    const DEFAULT_PORT: u16;
    fn handshake() -> Vec<u8>; // no self: called as T::handshake()
}

struct Http;
struct Redis;

impl Protocol for Http {
    const NAME: &'static str = "HTTP/1.1";
    const DEFAULT_PORT: u16 = 80;
    fn handshake() -> Vec<u8> {
        b"GET / HTTP/1.1\r\n\r\n".to_vec()
    }
}

impl Protocol for Redis {
    const NAME: &'static str = "RESP";
    const DEFAULT_PORT: u16 = 6379;
    fn handshake() -> Vec<u8> {
        b"*1\r\n$4\r\nPING\r\n".to_vec()
    }
}

fn info<P: Protocol>() -> String {
    format!("{} on port {}, first {} bytes", P::NAME, P::DEFAULT_PORT, P::handshake().len())
}

fn main() {
    println!("{}", info::<Http>());
    println!("{}", info::<Redis>());
}
```

## Conversion traits worth knowing

| Trait | Purpose |
|---|---|
| `From<T>` / `Into<T>` | Infallible conversion. Implement `From`; you get `Into` free |
| `TryFrom<T>` / `TryInto<T>` | Fallible conversion returning `Result` |
| `AsRef<T>` | Cheap reference conversion: accept `&str`, `String`, `PathBuf` alike |
| `Borrow<T>` | Like AsRef, but `Hash`/`Eq` must agree; used by map lookups |
| `FromStr` | Enables `"...".parse::<T>()` |
| `ToOwned` | Generalised `clone` from borrowed to owned (`&str` → `String`) |

```rust
use std::str::FromStr;

#[derive(Debug)]
struct Rgb(u8, u8, u8);

impl FromStr for Rgb {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let hex = s.strip_prefix('#').ok_or("missing #")?;
        if hex.len() != 6 {
            return Err(format!("expected 6 hex digits, got {}", hex.len()));
        }
        let byte = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).map_err(|e| e.to_string());
        Ok(Rgb(byte(0)?, byte(2)?, byte(4)?))
    }
}

fn print_len<S: AsRef<str>>(s: S) {
    println!("{} bytes", s.as_ref().len());
}

fn main() {
    println!("{:?}", "#ff8800".parse::<Rgb>());
    println!("{:?}", "ff8800".parse::<Rgb>());
    print_len("literal");
    print_len(String::from("owned"));
}
```

:::exercise A plugin registry
Define a trait `Command` with `fn name(&self) -> &str` and `fn run(&self, args: &[&str]) -> String`. Implement `Echo` and `Sum` (adds integer args). Store them in a `Vec<Box<dyn Command>>`, and dispatch input lines by the first word.

```rust exercise
fn main() {
    let lines = ["echo hello world", "sum 1 2 39", "nope"];
    for line in lines {
        println!("{line} -> ?");
    }
}
```

```rust solution
trait Command {
    fn name(&self) -> &str;
    fn run(&self, args: &[&str]) -> String;
}

struct Echo;
struct Sum;

impl Command for Echo {
    fn name(&self) -> &str {
        "echo"
    }
    fn run(&self, args: &[&str]) -> String {
        args.join(" ")
    }
}

impl Command for Sum {
    fn name(&self) -> &str {
        "sum"
    }
    fn run(&self, args: &[&str]) -> String {
        let total: i64 = args.iter().filter_map(|a| a.parse::<i64>().ok()).sum();
        total.to_string()
    }
}

fn main() {
    let registry: Vec<Box<dyn Command>> = vec![Box::new(Echo), Box::new(Sum)];
    for line in ["echo hello world", "sum 1 2 39", "nope"] {
        let words: Vec<&str> = line.split_whitespace().collect();
        let out = registry
            .iter()
            .find(|c| c.name() == words[0])
            .map(|c| c.run(&words[1..]))
            .unwrap_or_else(|| format!("unknown command {:?}", words[0]));
        println!("{line} -> {out}");
    }
}
```
:::

:::quiz
? What does a `&dyn Shape` contain?
- Just a pointer to the value
+ A pointer to the value and a pointer to `Shape`'s vtable for its concrete type
- A copy of the value
> Trait objects are fat pointers.

? Why can't `trait T { fn make() -> Self; }` be used as `dyn T`?
+ A method returning `Self` needs the concrete type, which a trait object hides
- Traits with associated functions cannot be implemented
- `Self` is not allowed in traits
> Mark such methods `where Self: Sized` to exclude them from the vtable.

? Where does `.to_string()` on every `Display` type come from?
- Each type implements `ToString` manually
+ A blanket `impl<T: Display> ToString for T`
- The compiler adds it
> Blanket implementations apply a trait to every type meeting a bound.
:::

:::checklist
- I can explain static versus dynamic dispatch and the trade-offs
- I can store different types in `Vec<Box<dyn Trait>>`
- I know what makes a trait dyn-compatible and how to work around it
- I can use supertraits, blanket impls and associated constants
- I can implement `FromStr`, `TryFrom` and accept `AsRef<str>`
:::
