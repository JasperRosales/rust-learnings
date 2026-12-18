---
title: Tracing: structured logging
summary: Structured events, spans and context that survive async — from fmt() basics to #[instrument], EnvFilter and layered subscribers.
nodes: Tracing | Logging
---

**tracing** is the structured logging and diagnostics framework the Rust service ecosystem has standardized on. Where the older **log** crate emits one formatted string per line, tracing records *events* with typed key-value fields and *spans* — named periods of time that nest into a tree and carry context to every event inside them. In a Tokio server, where hundreds of tasks are multiplexed onto a few threads, that context is the difference between a readable trace and interleaved soup.

You write instrumentation once with tracing's macros; the **tracing-subscriber** crate (in the binary, not the library) decides how it is collected, filtered and formatted.

## log vs tracing

| | `log` | `tracing` |
|---|---|---|
| A record is | one string (possibly `format!`ed) | a message plus typed key-value fields (`user_id = 42`) |
| Time model | a point in time only | events in time *and* spans: begin, end, duration, nesting |
| Context | none — each line stands alone | span tree; span data lives in the subscriber, attached to tasks |
| Filtering | level per target (`env_logger`-style) | level + target + *per-span* filtering (`EnvFilter`) |
| Backends | loggers (log4rs, syslog...) | composable **Layers**: console, JSON, files, OpenTelemetry |
| Downstream tools | parse strings | query fields; export spans to distributed tracers |

Two clarifications the table glosses over:

- tracing's "current span" stack is thread-local, but the span *data* is held by the subscriber and a span can be re-entered on any thread. Async code attaches spans to futures (`Instrument`, `#[instrument]`) so the context follows the task, not the thread — the last section covers this.
- The two crates interoperate: tracing has a `log` feature to *forward* events to a `log` logger, and the **tracing-log** crate lets a tracing subscriber *consume* records emitted by `log`-based dependencies.

:::note
tracing-subscriber 0.3's default features include `fmt`, `ansi`, `registry` and `std` — everything in the first half of this lesson. `EnvFilter` (`env-filter`) and JSON output (`json`) are **not** default features; add them in your Cargo.toml. The course checkers/Playground only have the default features, so those blocks are marked `norun nocheck`.
:::

## Setup: the fmt subscriber

A tracing program without a subscriber compiles but records nothing. The quickest one is `fmt()`, which pretty-prints events to **stdout** (unlike `env_logger`, which uses stderr; see the builder table for the stderr option):

```rust
use tracing::{debug, error, info, warn};

fn main() {
    // without with_max_level, fmt() defaults to INFO and debug!/trace! vanish
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::DEBUG)
        .init();

    let user = "ferris";
    info!(user, "service starting");
    warn!("disk almost full: {}%", 92);
    error!(attempt = 3, "giving up after retries");
    debug!(cache_hits = 7, "cache stats");
}
```

Run it (stdout): each line has a timestamp, the padded level, the module path as *target*, the message, then `key=value` fields. Timestamps and the target differ per environment:

```
...Z  INFO  <module>: service starting user="ferris"
...Z  WARN  <module>: disk almost full: 92%
...Z ERROR <module>: giving up after retries attempt=3
...Z DEBUG <module>: cache stats cache_hits=7
```

The field syntax `name = value` is the structured part: local variables work as shorthand (`info!(user, ...)` is `user = user`), and the trailing string becomes the special `message` field. Formatting arguments with `format!` *before* logging throws the structure away — `info!(attempt = 3, "…")` keeps `attempt` a number a log aggregator can query.

`init()` installs the subscriber as the process-wide default. It panics if called twice — set it once, early in `main`. Libraries should never call it; only executables choose a subscriber.

## fmt() builder options

`fmt()` returns a builder; every option is a method chain ending in `.init()` (or `.finish()` if you want to compose it as a layer later):

| Method | Effect |
|---|---|
| `with_max_level(Level::DEBUG)` | raise the ceiling above the default `INFO` |
| `with_target(false)` | hide the module path |
| `with_level(false)` | hide the level |
| `with_file(true)` / `with_line_number(true)` | add source file / line of the macro call |
| `with_thread_ids(true)` / `with_thread_names(true)` | add thread info |
| `without_time()` | drop timestamps (useful in tests) |
| `with_writer(std::io::stderr)` | write to stderr instead of stdout |
| `with_ansi(false)` | disable colors (also auto-off when `NO_COLOR` is set) |
| `compact()` / `pretty()` | terser / fancier formatting |
| `json()` | one JSON object per event — needs the **non-default** `json` feature |

## Spans

An event is a moment; a **span** is an interval. `span!` (or `info_span!` and friends) creates one, and `enter()` returns a guard that makes it the *current* span until dropped — every event logged while the guard lives inherits the span's context and fields:

```rust
use tracing::{debug, info, info_span, span, Level};

fn main() {
    tracing_subscriber::fmt().with_max_level(Level::DEBUG).init();

    let outer = span!(Level::INFO, "request", method = "GET", path = "/users");
    let _outer_guard = outer.enter(); // RAII: exited when dropped

    info!("handling request"); // inside "request"

    {
        let inner = info_span!("db_query", table = "users");
        let _inner_guard = inner.enter(); // nested: parent is "request"
        debug!("querying users");
    } // inner exited here

    info!("done"); // back inside "request" only
} // outer exited here
```

Spans themselves print nothing by default — only the events inside them do, prefixed with the span chain and its fields:

```
...Z  INFO  request{method="GET" path="/users"}: <module>: handling request
...Z DEBUG request{method="GET" path="/users"}:db_query{table="users"}: <module>: querying users
```

Nesting is automatic: a span created while another is current becomes its child. Use the `%` and `?` sigils on field values to choose `Display` (`%`) or `Debug` (`?`) formatting — the same sigils work on events. A span can also declare a field with `tracing::field::Empty` and fill it later with `span.record("status", &200)` — handy when the value only exists at the end.

:::warning
Never hold an `enter()` guard **across an `.await`**. The guard exits on drop and the current-span stack is thread-local; a task parked at an await point wrongly keeps the span "entered", and if it resumes on a different worker thread the guard's context is on the wrong stack entirely. For async code use `#[instrument]` or `.instrument()` (last section). For sync helpers, `span.in_scope(|| ...)` and `span.entered()` (an owned guard) are tidy alternatives to bare `enter()`.
:::

## #[instrument]

Typing `enter()`/drop pairs everywhere is noisy and easy to get wrong. **`#[tracing::instrument]`** wraps a function so each call creates and enters a span named after it, with the function's arguments recorded as fields:

```rust
use tracing::{info, instrument, warn};

#[derive(Debug)]
struct User {
    id: u32,
    name: String,
}

#[instrument(name = "signup", skip(password))]
fn signup(user: &User, password: &str) -> Result<u32, String> {
    info!(user.id, %user.name, "creating account");
    if password.len() < 8 {
        warn!(len = password.len(), "weak password");
        return Err("password too short".into());
    }
    Ok(user.id)
}

#[instrument]
fn login(user: &User) {
    // span named "login", field `user` recorded via Debug
    info!(%user.name, "logged in");
}

fn main() {
    tracing_subscriber::fmt().init();
    let u = User { id: 7, name: "ferris".to_string() };
    let _ = signup(&u, "short");
    let _ = signup(&u, "long-enough-password");
    login(&u);
}
```

The events land inside the generated spans (stdout, target elided):

```
...Z  INFO  signup{user=User { id: 7, name: "ferris" }}: <module>: creating account user.id=7 user.name=ferris
...Z  WARN  signup{user=User { id: 7, name: "ferris" }}: <module>: weak password len=5
...Z  INFO  login{user=User { id: 7, name: "ferris" }}: <module>: logged in user.name=ferris
```

`password` is deliberately skipped — never record secrets. Common attributes:

| Attribute | Effect |
|---|---|
| `name = "…"` | span name (default: the function path) |
| `level = "debug"` | span level (default `INFO`) |
| `target = "…"` | span target (default: module path) |
| `skip(a, b)` / `skip_all` | exclude arguments from the span fields |
| `err` | also record when the function returns `Err` (next section) |
| `fields(k = v, %x, ?y)` | extra or derived fields; `%` = Display, `?` = Debug |

The sigils: every argument is recorded automatically using its `Debug` impl (that's why the spans show `user=User { … }`), `?value` is the explicit Debug form, and `%value` switches to `Display` — how `user.name` prints as plain `ferris` in the message fields. Both sigils also work in plain events and `span!` calls.

## #[instrument(err)]

Add `err` and an `Err` return also emits an `ERROR`-level event with an `error` field — the failure is logged *with the span's context* even if the caller swallows it:

```rust
use std::num::ParseIntError;
use tracing::{info, instrument};

#[instrument(err)]
fn parse_port(raw: &str) -> Result<u16, ParseIntError> {
    let port: u16 = raw.parse()?;
    info!(port, "parsed");
    Ok(port)
}

fn main() {
    tracing_subscriber::fmt().init();

    parse_port("8080").ok();
    if let Err(e) = parse_port("not-a-number") {
        println!("caller saw: {e}"); // the error still flows to the caller
    }
}
```

The second call logs an error event inside the failing span, then the `Err` is returned normally:

```
...Z  INFO  parse_port{raw="8080"}: <module>: parsed port=8080
...Z ERROR parse_port{raw="not-a-number"}: <module>: error=invalid digit found in string
caller saw: invalid digit found in string
```

By default the error is recorded with its `Display`; write `#[instrument(err(Debug))]` for the `Debug` form instead. `err` requires the return type to be a `Result` (or `Option`, which records on `None`).

## EnvFilter and RUST_LOG

`with_max_level` is a blunt instrument. **`EnvFilter`** reads the `RUST_LOG` environment variable and combines level, target and even span-based directives — which target gets which level, and which levels only apply inside which spans:

```rust norun nocheck
use tracing_subscriber::EnvFilter;

fn main() {
    // EnvFilter needs tracing-subscriber's non-default "env-filter" feature,
    // which is why this block is not compile-checked in this course
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::from_default_env()) // reads RUST_LOG
        .init();

    tracing::info!("visible only if RUST_LOG allows info");
}
```

`RUST_LOG` syntax (comma-separated directives; the most specific matching target wins):

| `RUST_LOG` value | Meaning |
|---|---|
| `info` | global default level |
| `my_crate=debug` | `debug` for target `my_crate`, `info` elsewhere |
| `my_crate::db=trace` | submodule targets can be narrower |
| `info,my_crate=debug,hyper=warn` | combine: quiet dependencies, verbose own code |
| `my_crate` | bare target means `my_crate=trace` |
| `[request]=debug` | `debug` only for events *inside* a span named `request` |
| `my_crate[request]=debug` | …but only when that span's target is `my_crate` |

`EnvFilter::new("info,my_crate=debug")` builds the same filter from a literal instead of the environment. In production this is how you flip one noisy dependency down without a rebuild.

## Layers and the Registry

`fmt()` alone is one monolithic subscriber. For anything fancier, build a **`Registry`** — a subscriber that only stores span data — and attach **Layers**, each adding one behavior: a format, a filter, a file sink, an exporter. Layers stack with `.with(...)`:

```rust norun nocheck
use tracing_subscriber::{
    filter::LevelFilter, fmt, prelude::*, EnvFilter,
};

fn main() {
    // layer 1: RUST_LOG-filtered events to stdout, no module path
    let main_layer = fmt::layer()
        .with_target(false)
        .with_filter(EnvFilter::from_default_env());

    // layer 2: everything ERROR and worse, to stderr, regardless of RUST_LOG
    let errors_layer = fmt::layer()
        .with_writer(std::io::stderr)
        .with_filter(LevelFilter::ERROR);

    // the Registry holds span data; each layer reacts to it independently
    tracing_subscriber::registry()
        .with(main_layer)
        .with(errors_layer)
        .init();

    tracing::info!("handled by whichever layers accept it");
}
```

Note `.with_filter(...)` — filtering a *single layer* — versus `EnvFilter` installed on the whole subscriber. Per-layer filters are how "log my code at debug to the console, but everything to JSON files at trace" is built.

The ecosystem supplies layers for the rest:

| Crate | Layer |
|---|---|
| **tracing-appender** | Rolling file appender (`rolling::daily("logs", "app.log")`) plus a `non_blocking` writer so logging never stalls async workers |
| **tracing-opentelemetry** | Exports spans to OpenTelemetry collectors (Jaeger, Tempo, Datadog...) for distributed tracing |
| **tracing-log** | Converts records from `log`-based dependencies into tracing events (the `fmt` subscriber already does this via its default `tracing-log` feature) |
| **tower-http** | `TraceLayer` for axum/tower services: a span per HTTP request with method, path and status fields — the standard entry point for request context |

## Spans across .await

This is where tracing earns its keep in async code — and where naive span use breaks. The fix is built into the macros you already know: **`#[instrument]` on an async fn** wraps the *whole future*, so the span is re-entered on every poll, whichever worker thread polls it:

```rust
use std::time::Duration;
use tracing::{info, info_span, instrument, Instrument};

#[instrument]
async fn worker(id: u32, ms: u64) {
    info!(id, "starting");
    tokio::time::sleep(Duration::from_millis(ms)).await; // may resume on another thread
    info!("finished"); // still inside worker{id} — the span travels with the future
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt().init();

    // .instrument(): attach any span to any future, the same way
    let span = info_span!("supervisor", batch = 1);
    tokio::spawn(worker(1, 30).instrument(span.clone()));
    tokio::spawn(worker(2, 10).instrument(span));

    tokio::time::sleep(Duration::from_millis(60)).await;
}
```

Every event carries the full span chain — `supervisor{batch=1}:worker{id=1}` — even though the two workers interleave, sleep across awaits and hop between Tokio's worker threads. That is the property the string-based `log` crate cannot give you.

Two extra notes for real codebases:

- `#[instrument]` on methods records `self` as a field (add `skip(self)` if it doesn't implement `Debug`). It also works on **async-trait** trait-implementation methods and on native `async fn` in traits, so trait objects keep their spans.
- Spawning detaches context by default: a `tokio::spawn`ed task's events are root spans unless you `.instrument(...)` the future (as above) or pass a `Span` and re-enter it. `Span::current()` grabs the span to hand over.

:::exercise Declined checkout
Two functions model a checkout: `charge(user_id, total_cents)` must fail with `Err` when `total_cents > 100_000`, and `checkout(user_id, total_cents)` calls it. Instrument them so that:

- `checkout` gets a span (default name is fine) recording `user_id` and `total_cents`;
- `charge` gets its own nested span and an `err` attribute, so declines log an `ERROR` event with the error;
- `charge` logs a `debug!` line before charging;
- `main` inits the subscriber at `DEBUG` and calls `checkout` twice — once under the limit, once over.

```rust exercise
use tracing::{debug, info, instrument};

fn charge(user_id: u32, total_cents: u64) -> Result<String, String> {
    // TODO: add #[instrument(err)] and a debug! line, then return
    // Err("declined: exceeds limit".into()) when total_cents > 100_000
    Ok(format!("charged {total_cents} cents"))
}

fn checkout(user_id: u32, total_cents: u64) -> Result<String, String> {
    // TODO: add #[instrument] and call charge, propagating its Result
    Ok("not implemented".into())
}

fn main() {
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::DEBUG)
        .init();
    // TODO: call checkout twice — one accepted, one declined
    let _ = (42u32, 4_200u64);
}
```

```rust solution
use tracing::{debug, info, instrument};

#[instrument(err)]
fn charge(user_id: u32, total_cents: u64) -> Result<String, String> {
    debug!(user_id, total_cents, "charging card");
    if total_cents > 100_000 {
        return Err("declined: exceeds limit".into());
    }
    Ok(format!("charged {total_cents} cents"))
}

#[instrument]
fn checkout(user_id: u32, total_cents: u64) -> Result<String, String> {
    let receipt = charge(user_id, total_cents)?;
    info!(user_id, "checkout complete");
    Ok(receipt)
}

fn main() {
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::DEBUG)
        .init();
    checkout(42, 4_200).ok();
    checkout(42, 500_000).ok();
}
```

The failing run logs `charge`'s debug line inside `checkout{user_id=42 total_cents=500000}:charge{...}`, then an `ERROR` event with `error=declined: exceeds limit` — while `checkout` itself returns the `Err` to the caller unharmed. Plain `#[instrument]` records both arguments automatically, so no `fields(...)` is needed.
:::

:::quiz
? Why must a `Span::enter()` guard never be held across an `.await`?
+ The current-span stack is thread-local; the task keeps the span entered while parked and may resume on another thread
- The guard would be cloned for each poll
- Spans are not allowed inside async functions at all
> The guard belongs to a thread's span stack, not to the task — use `#[instrument]` or `.instrument()` instead.

? What do you need before `tracing_subscriber::EnvFilter` compiles?
+ The non-default `env-filter` feature of tracing-subscriber
- Nothing, it ships with the default features
- The `json` feature
> Default features give you `fmt`/`registry`/`ansi`; `env-filter` and `json` must be opted into.

? In `info!(?err, "failed")`, what does the `?` sigil do?
+ Records the `err` field using its `Debug` implementation (`%` would use `Display`)
- Marks the field as optional
- Escapes the value for JSON output
> Bare values use `Debug`; `?` is the explicit Debug form and `%` switches to Display.
:::

:::checklist
- I can set up a subscriber with `tracing_subscriber::fmt()` and tune it with the builder options
- I can create and nest spans with `span!`/`info_span!` and know why guards must not cross `.await`
- I can turn functions into spans with `#[instrument]`, using `skip`, `name`, `level`, `err` and the `%`/`?` sigils
- I can control verbosity per target and per span with `RUST_LOG` and `EnvFilter`
- I can compose a custom subscriber from a `Registry` and multiple layers, including appender and OTel layers
:::
