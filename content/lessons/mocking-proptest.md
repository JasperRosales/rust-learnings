---
title: Mocking and property-based testing
summary: Replace slow or unpredictable dependencies with test doubles through traits, generate mocks with mockall, and let proptest hunt for inputs that break your invariants.
nodes: Mocking & Property Based Testing
---

## Design for testability with traits

Code that talks directly to the network, the clock or the file system is hard to test: slow, flaky, and impossible to force into error paths. The Rust answer is to depend on a **trait** and pass in an implementation. Production code gets the real thing; tests get a fake.

```rust
use std::cell::RefCell;

// The dependency, as a trait.
trait Clock {
    fn now_secs(&self) -> u64;
}

trait Notifier {
    fn send(&self, to: &str, msg: &str) -> Result<(), String>;
}

// The code under test only knows the traits.
struct Reminder<C: Clock, N: Notifier> {
    clock: C,
    notifier: N,
}

impl<C: Clock, N: Notifier> Reminder<C, N> {
    fn check(&self, user: &str, due_secs: u64) -> Result<bool, String> {
        if self.clock.now_secs() >= due_secs {
            self.notifier.send(user, "your task is due")?;
            return Ok(true);
        }
        Ok(false)
    }
}

// Hand-written test doubles.
struct FixedClock(u64);
impl Clock for FixedClock {
    fn now_secs(&self) -> u64 {
        self.0
    }
}

#[derive(Default)]
struct RecordingNotifier {
    sent: RefCell<Vec<(String, String)>>,
    fail: bool,
}
impl Notifier for RecordingNotifier {
    fn send(&self, to: &str, msg: &str) -> Result<(), String> {
        if self.fail {
            return Err("smtp down".into());
        }
        self.sent.borrow_mut().push((to.into(), msg.into()));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sends_when_due() {
        let r = Reminder { clock: FixedClock(100), notifier: RecordingNotifier::default() };
        assert_eq!(r.check("ada", 90), Ok(true));
        assert_eq!(r.notifier.sent.borrow().len(), 1);
    }

    #[test]
    fn silent_before_due() {
        let r = Reminder { clock: FixedClock(10), notifier: RecordingNotifier::default() };
        assert_eq!(r.check("ada", 90), Ok(false));
        assert!(r.notifier.sent.borrow().is_empty());
    }

    #[test]
    fn reports_notifier_errors() {
        let r = Reminder { clock: FixedClock(100), notifier: RecordingNotifier { fail: true, ..Default::default() } };
        assert_eq!(r.check("ada", 90), Err("smtp down".to_string()));
    }
}
```

Press **Test**: three tests, no real clock, no real email. The error path that is nearly impossible to trigger against a real server is one line in a test.

:::note
Generics (`Reminder<C: Clock>`) cost nothing at run time. `Box<dyn Clock>` also works and keeps type signatures shorter, at the price of a vtable call.
:::

## Generated mocks with mockall

Writing doubles by hand gets tedious for big traits. `mockall` generates a mock type from a trait with `#[automock]`, and lets each test set expectations: what arguments, how many calls, what to return.

```rust nocheck
use mockall::automock;
use mockall::predicate::eq;

#[automock]
trait UserStore {
    fn find(&self, id: u32) -> Option<String>;
}

fn greeting(store: &dyn UserStore, id: u32) -> String {
    match store.find(id) {
        Some(name) => format!("hello {name}"),
        None => "hello stranger".into(),
    }
}

#[test]
fn greets_known_users() {
    let mut store = MockUserStore::new();
    store.expect_find()
        .with(eq(7))
        .times(1)
        .returning(|_| Some("ferris".into()));
    assert_eq!(greeting(&store, 7), "hello ferris");
}
```

(`mockall` is not available on the Playground, so this block is read-only. Add it with `cargo add --dev mockall`.)

:::warning
Mocks test that your code calls things the way you expect, not that the whole system works. Keep some integration tests against real dependencies too: a real local socket, a temporary SQLite file, a containerised database.
:::

## Property-based testing

Example-based tests check the cases you thought of. **Property-based** tests state a rule that must hold for *all* inputs, then a library throws hundreds of random inputs at it. When one fails, it **shrinks** the input to the smallest failing case.

Good properties:

- **Round trip**: `decode(encode(x)) == x`
- **Invariant**: sorting keeps the length; a balance never goes negative
- **Oracle**: your fast implementation agrees with a slow obvious one
- **Idempotence**: `normalize(normalize(x)) == normalize(x)`

With the `proptest` crate:

```rust nocheck
use proptest::prelude::*;

fn encode(data: &[u8]) -> Vec<u8> {
    let mut out = (data.len() as u16).to_be_bytes().to_vec();
    out.extend_from_slice(data);
    out
}

fn decode(frame: &[u8]) -> Option<&[u8]> {
    let len = u16::from_be_bytes([*frame.first()?, *frame.get(1)?]) as usize;
    frame.get(2..2 + len)
}

proptest! {
    #[test]
    fn round_trip(data in proptest::collection::vec(any::<u8>(), 0..1000)) {
        prop_assert_eq!(decode(&encode(&data)), Some(&data[..]));
    }
}
```

## A property test without crates

The idea needs no library. Here is a tiny version with a hand-rolled random generator, testing the same round trip. Run it: it finds a real bug. (Hint: what happens to a payload longer than 65 535 bytes?)

```rust panics
fn encode(data: &[u8]) -> Vec<u8> {
    let mut out = (data.len() as u16).to_be_bytes().to_vec();
    out.extend_from_slice(data);
    out
}

fn decode(frame: &[u8]) -> Option<&[u8]> {
    let len = u16::from_be_bytes([*frame.first()?, *frame.get(1)?]) as usize;
    frame.get(2..2 + len)
}

// xorshift: a tiny deterministic pseudo-random generator
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
}

fn main() {
    let mut rng = Rng(0x2545F4914F6CDD1D);
    for case in 0..200 {
        // Mostly small payloads, sometimes huge ones.
        let len = if case % 50 == 49 { 70_000 } else { (rng.next() % 300) as usize };
        let data: Vec<u8> = (0..len).map(|_| rng.next() as u8).collect();
        let frame = encode(&data);
        assert_eq!(decode(&frame), Some(&data[..]), "round trip failed for a payload of {len} bytes");
    }
    println!("all cases passed");
}
```

The fix is to reject payloads that do not fit (`u16::try_from(data.len())`) or to use a `u32` length. This is exactly the kind of edge case property tests are good at finding, and it is a real bug class in network protocols.

## Fuzzing

Fuzzing takes the idea further: `cargo fuzz` (libFuzzer) mutates inputs guided by code coverage, for hours, looking for panics and crashes. It is the standard way to harden parsers for untrusted network data.

:::quiz
? Why do Rust tests usually mock through traits?
+ Code depends on the trait, so tests can pass in a fake implementation
- Traits are faster than structs
- `#[test]` only works with traits
> Dependency injection through traits (or generics) makes the real dependency swappable.

? What does "shrinking" mean in property-based testing?
- Making tests run faster
+ Reducing a failing random input to a minimal failing example
- Removing duplicate tests
> Shrinking turns "this 900-byte input fails" into "an input of length 0 fails".

? Which is a good property for an encoder and decoder?
- `encode(x)` is shorter than `x`
+ `decode(encode(x)) == x` for every `x`
- `encode` never panics on the inputs in the unit tests
> Round-trip properties catch length limits, escaping bugs and off-by-one errors.
:::

:::checklist
- I can put an external dependency behind a trait and write a fake for tests
- I can explain what `mockall` generates and when mocks are not enough
- I can name the common kinds of properties: round trip, invariant, oracle, idempotence
- I can write a property test with `proptest` or a hand-rolled generator
- I know what fuzzing is for
:::
