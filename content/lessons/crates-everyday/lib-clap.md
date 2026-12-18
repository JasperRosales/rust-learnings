---
title: Clap: argument parsing
summary: clap 4 in depth: derive vs builder APIs, argument types and actions, value parsing and validation, subcommands, env fallbacks, and graceful error handling.
nodes: clap | CLI Utilities
---

**clap** is the argument parser most Rust CLIs use. The [Command-line tools](#/learn/eco-cli) lesson showed the whole CLI ecosystem; this one goes deep on clap 4 itself — every knob from a lone flag to nested subcommands with typed validation.

All examples use the **derive API** with `features = ["derive"]`. Because clap parses `std::env::args()` by default, runnable examples here call **`parse_from([...])`** with a literal argv array instead of `Cli::parse()`. That makes them runnable anywhere — including a Playground, where there is no meaningful command line.

## Derive vs builder

clap 4 has two APIs that build the exact same thing — a `clap::Command` describing your arguments:

| | Derive | Builder |
|---|---|---|
| Style | A struct/enum + `#[derive(Parser)]` | Chain `Command::new(...).arg(...)` calls |
| Best for | Almost every CLI; the type *is* the parsed result | Dynamic CLIs (args from config at runtime), codegen, wrappers |
| Cost | One proc-macro compile pass | More verbose; you fetch values back by string key |

```rust
use clap::{Arg, ArgAction, Command};

fn main() {
    let matches = Command::new("serve")
        .version("0.1.0")
        .about("Builder-style CLI")
        .arg(
            Arg::new("port")
                .short('p')
                .long("port")
                .value_parser(clap::value_parser!(u16))
                .default_value("8080"),
        )
        .arg(Arg::new("verbose").short('v').long("verbose").action(ArgAction::Count))
        .arg(Arg::new("names").long("name").action(ArgAction::Append))
        .get_matches_from(["serve", "--port", "9090", "-vv", "--name", "a", "--name", "b"]);

    println!("port={} v={} names={:?}",
        matches.get_one::<u16>("port").unwrap(),
        matches.get_count("verbose"),
        matches.get_many::<String>("names").unwrap().collect::<Vec<_>>());
}
```

Notice the friction the derive API removes: string keys (`"port"`) with no compile-time check, and manual `.get_one::<u16>(...)` plumbing back into real types. The rest of this lesson uses derive; reach for the builder when the argument set is not known at compile time.

## `#[derive(Parser)]` basics

Put `#[derive(Parser)]` on a struct; each field becomes an argument. Doc comments on the struct and fields become `about` and per-argument help text:

```rust
use clap::{CommandFactory, Parser};

/// A tool that greps things.
#[derive(Parser)]
#[command(name = "grep-lite", version = "2.0.0", author = "Me <me@example.test>")]
#[derive(Debug)]
struct Cli {
    /// Pattern to search for
    pattern: String,

    /// Case-insensitive
    #[arg(short, long)]
    ignore_case: bool,

    /// Files to search
    files: Vec<String>,
}

fn main() {
    let mut cmd = Cli::command();
    cmd.build();
    let mut help = Vec::new();
    cmd.write_help(&mut help).unwrap();
    println!("{}", String::from_utf8(help).unwrap());

    let cli = Cli::parse_from(["grep-lite", "foo", "-i", "a.rs", "b.rs"]);
    println!("{cli:?}");
}
```

The help output shows what the derive generated for free:

```text
A tool that greps things

Usage: grep-lite [OPTIONS] <PATTERN> [FILES]...

Arguments:
  <PATTERN>   Pattern to search for
  [FILES]...  Files to search

Options:
  -i, --ignore-case  Case-insensitive
  -h, --help         Print help
  -V, --version      Print version
```

then `Cli { pattern: "foo", ignore_case: true, files: ["a.rs", "b.rs"] }` — the parse result is your struct, fully typed.

Attributes on the struct level (in `#[command(...)]`):

| Attribute | Effect |
|---|---|
| `name = "grep-lite"` | Program name (defaults to the crate/binary name) |
| `version = "2.0.0"` or bare `version` | Adds `-V, --version`; bare `version` pulls it from `CARGO_PKG_VERSION` |
| `author = "..."` | Stored on the command — note clap 4 does **not** show it in default help |
| `about = "..."` | One-line description (the doc comment fills this) |
| `long_about = "..."` | Longer text shown by `--help` instead of `--help`'s short form |
| `propagate_version = true` | Every subcommand inherits `version` (do this whenever you have subcommands) |
| `override_usage = "..."` | Hand-written usage line |

## Argument types

The field type decides the argument's shape:

| Field type | Meaning |
|---|---|
| `String` / `u16` / `PathBuf` / ... | Required positional (optional only with `Option<T>`) |
| `Option<String>` | Optional flag with a value, `--tag <TAG>` |
| `Option<T>` where `T: FromStr` | Same, but parsed into `T` |
| `Vec<String>` | Repeatable multi-value; one flag may appear many times |
| `bool` | A switch with `SetTrue` action, no value (`-i`) |
| `T: ValueEnum` | Flag whose value must be one of an enum's variants |

Names and short flags are controllable per field:

```rust
use clap::Parser;

#[derive(Parser, Debug)]
#[command(name = "webfetch")]
struct Cli {
    /// URL to fetch (positional, required)
    url: String,

    /// Port — custom short and long spellings
    #[arg(short = 'p', long = "port", default_value_t = 443)]
    port: u16,

    /// Also accepted as --header; shows as --header in help
    #[arg(long, alias = "header")]
    header: Option<String>,

    /// Shorthand for the verbose flag
    #[arg(short, long, default_value_t = false)]
    quiet: bool,

    /// Repeatable positional list
    paths: Vec<String>,
}

fn main() {
    let cli = Cli::parse_from([
        "webfetch", "https://example.test", "--port", "8443", "-q", "a", "b",
    ]);
    println!("{cli:?}");

    // the alias works too
    let cli = Cli::parse_from([
        "webfetch", "https://example.test", "--header", "X-Token: abc",
    ]);
    println!("header = {:?}", cli.header);
}
```

Run it: the first parse prints the struct with `port: 8443` and `paths: ["a", "b"]`; the second shows the alias `--header` filling the same `header` field. `#[arg(short)]` derives the first letter of the field name (`quiet` → `-q`); `#[arg(long)]` derives the kebab-case long name. Aliases are hidden extra long names — handy for renames and backwards compatibility.

## Actions: how a flag consumes values

Every argument has an **`ArgAction`**. The derive picks one from the field type, and you can override it:

| Action | Field type | Behavior |
|---|---|---|
| `Set` (default) | `T`, `Option<T>` | One value only; a repeat is an error (`ArgumentConflict`) |
| `Append` | `Vec<T>` | Every occurrence is collected |
| `SetTrue` / `SetFalse` | `bool` | Switch, no value |
| `Count` | `u8` (with `default_value_t = 0`) | `-vvv` → 3 |
| `Help` / `Version` | — | The `-h/--help` and `-V/--version` built-ins |

```rust
use clap::{ArgAction, Parser};

#[derive(Parser, Debug)]
#[command(name = "cfgtool")]
struct Cli {
    /// Repeat -v to increase verbosity
    #[arg(short = 'v', long = "verbose", action = ArgAction::Count, default_value_t = 0)]
    verbose: u8,

    /// Takes one or two values after the flag
    #[arg(long, num_args = 1..=2)]
    pair: Vec<String>,

    /// Set: repeating it is an error
    #[arg(long)]
    dest: Option<String>,

    /// Self-override: repeating it keeps the last value
    #[arg(long, action = ArgAction::Set, overrides_with = "last_dest")]
    last_dest: Option<String>,
}

fn main() {
    let cli = Cli::parse_from([
        "cfgtool", "-vvv", "--pair", "a", "b", "--last-dest", "one", "--last-dest", "two",
    ]);
    println!("verbose={} pair={:?} last_dest={:?}", cli.verbose, cli.pair, cli.last_dest);

    let e = Cli::try_parse_from(["cfgtool", "--dest", "one", "--dest", "two"]).unwrap_err();
    println!("repeated --dest: {} ({:?})", e.kind(), e.kind());
}
```

Output: `verbose=3 pair=["a", "b"] last_dest=Some("two")`, then the repeated `--dest` line reporting `ArgumentConflict` (the debug form shows just the kind; the user-facing `render()` gives the full sentence). The count action needs `default_value_t = 0` so that no `-v` at all parses to `0` instead of being required. `num_args` controls how many values a single occurrence consumes — here `--pair x` or `--pair x y` both work, and `--pair x y z` is an error. And note the `Set` trap: unlike some parsers, clap 4 does **not** silently keep the last value — repeating a `Set` argument is an error. If you *want* last-wins (a common pattern for `--config` overrides), add `overrides_with = "<own-long-name>"` and clap drops earlier occurrences.

## Value parsing and validation

The derive gives you typed values for free, because clap turns `FromStr` implementations into `value_parser`s automatically. You can go further:

| Attribute | Effect |
|---|---|
| `default_value_t = expr` | Default from an expression; must match the field type |
| `default_value = "8080"` | Default from a string (parsed by the value parser) |
| `value_parser = clap::value_parser!(u16)` | Explicit typed parser |
| `value_parser = clap::value_parser!(u16).range(1024..)` | Typed parser **plus a range check** |
| `value_parser = ["debug", "info"]` | Allow-list of strings |
| `value_enum` + `#[derive(ValueEnum)]` | Field must be one of the enum variants |

```rust
use clap::{Parser, ValueEnum};

#[derive(Clone, Copy, Debug, ValueEnum)]
enum Mode {
    /// Pick automatically
    Auto,
    /// Always on
    Manual,
    /// Dry-run only
    Test,
}

#[derive(Parser, Debug)]
#[command(name = "deployer")]
struct Cli {
    /// Port must be 1024 or higher
    #[arg(long, value_parser = clap::value_parser!(u16).range(1024..))]
    port: u16,

    /// Mode is one of the enum variants
    #[arg(long, value_enum, default_value_t = Mode::Auto)]
    mode: Mode,
}

fn main() {
    let cli = Cli::parse_from(["deployer", "--port", "8080", "--mode", "test"]);
    println!("{cli:?}");

    for argv in [
        vec!["deployer", "--port", "80"],           // below the range
        vec!["deployer", "--port", "8080", "--mode", "yolo"], // not a variant
    ] {
        match Cli::try_parse_from(&argv) {
            Ok(_) => println!("{argv:?}: ok"),
            Err(e) => println!("{argv:?}: {}", e.render()),
        }
    }
}
```

Run it to see both validation layers fire: `--port 80` fails the range check (`invalid value '80' for '--port <PORT>': 80 is not in 1024..u64::MAX`) and `--mode yolo` fails the enum check with a list of `[possible values: auto, manual, test]`. The derive also renders `Mode::Test` in help as kebab-case `test` — a doc comment on each variant becomes its help line.

## Subcommands

Model a subcommand as an enum with `#[derive(Subcommand)]`. Each variant is a command; variant fields are that command's arguments. Make the subcommand field `Option<Cmd>` to allow running with no subcommand at all.

```rust
use clap::{Args, Parser, Subcommand};

#[derive(Parser, Debug)]
#[command(name = "todo", version, propagate_version = true)]
struct Cli {
    /// Run against a specific file
    #[arg(long, default_value = "todo.txt")]
    file: String,

    #[command(subcommand)]
    cmd: Option<Commands>,
}

#[derive(Debug, Subcommand)]
enum Commands {
    /// Add an item
    Add {
        /// The item text (positional)
        text: String,
        /// Mark it important
        #[arg(short, long)]
        urgent: bool,
    },
    /// List items
    List {
        /// Extra filters, shared via a flattened struct
        #[command(flatten)]
        filter: Filter,
        #[command(subcommand)]
        sort: Option<Sort>,
    },
}

#[derive(Debug, Args)]
struct Filter {
    /// Only unfinished items
    #[arg(long)]
    open: bool,
    /// Only urgent items
    #[arg(long)]
    urgent: bool,
}

#[derive(Debug, Subcommand)]
enum Sort {
    /// Sort by priority
    Priority,
    /// Sort by date added
    Date,
}

fn main() {
    let cli = Cli::parse_from([
        "todo", "--file", "work.txt", "list", "--open", "priority",
    ]);
    println!("file = {:?}", cli.file);
    match cli.cmd {
        Some(Commands::Add { text, urgent }) => println!("add {text:?} urgent={urgent}"),
        Some(Commands::List { filter, sort }) => {
            println!("filter open={} urgent={}", filter.open, filter.urgent);
            match sort {
                Some(Sort::Priority) => println!("sorted by priority"),
                Some(Sort::Date) => println!("sorted by date"),
                None => println!("default order"),
            }
        }
        None => println!("no subcommand; print help or default action"),
    }
}
```

This prints `file = "work.txt"`, then the `List` branch with `--open` set and `Sort::Priority` chosen from the *nested* subcommand. Three things to note:

- `propagate_version = true` gives every subcommand its own `-V` showing the same version.
- `#[command(flatten)]` pulls a shared `Args` struct into the variant — reuse `Filter` across several subcommands instead of duplicating fields. (The same attribute on a top-level field merges shared *global* args into the `Parser` struct.)
- A nested `Option<Sort>` subcommand under `list` works exactly like a top-level one; nest as deep as makes sense.

:::warning
Inside a subcommand variant, a bare `bool` field is treated as a *positional* that takes no value, and clap panics on startup in debug builds. Always write `#[arg(long)]` (or `short`) on bool fields in variants.
:::

## Conflicts and groups

For argument relationships, clap has pairwise rules on `#[arg(...)]` and named groups:

| Attribute | Effect |
|---|---|
| `conflicts_with = "other"` | Error if both are present |
| `requires = "other"` | Error if this one appears without the other |
| `#[group(required = false, multiple = false)]` on a flattened struct | At most one of the group's args |

```rust
use clap::{Args, Parser};

#[derive(Parser, Debug)]
#[command(name = "nettool")]
struct Cli {
    /// Send one packet and stop
    #[arg(long, conflicts_with = "listen")]
    ping: bool,

    /// Wait for incoming packets
    #[arg(long)]
    listen: bool,

    /// Turbo mode (requires ping)
    #[arg(long, requires = "ping")]
    turbo: bool,

    /// Output format (needs a --format to make sense of)
    #[arg(long, requires = "format")]
    pretty: bool,

    /// Output format name
    #[arg(long, default_value = "json")]
    format: String,
}

fn main() {
    for argv in [
        vec!["nettool", "--ping", "--listen"],
        vec!["nettool", "--turbo"],
        vec!["nettool", "--pretty"],
        vec!["nettool", "--turbo", "--ping", "--pretty", "--format", "csv"],
    ] {
        match Cli::try_parse_from(&argv) {
            Ok(cli) => println!("{argv:?}: ok {cli:?}"),
            Err(e) => println!("{argv:?}: {}", e.render()),
        }
    }
}
```

Run it: the first line errors with `ArgumentConflict` ("the argument '--ping' cannot be used with '--listen'"), the second errors because `--turbo` was used without its required `--ping`, the third because `--pretty` needs `--format` (a default value does *not* count as the user providing it), and the fourth succeeds — all constraints satisfied.

For bigger sets, put `#[group(required = false, multiple = false)]` on a `#[command(flatten)]`ed `Args` struct (as in the [custom parsers](#custom-value-parsers) example's alternative) — then `--listen --connect` together is one group error instead of a pile of pairwise conflicts.

## Env variables

With the `env` feature (`features = ["derive", "env"]` — it is **not** in the default set), an argument falls back to an environment variable when the flag is absent. The variable name appears in `--help` as `[env: APP_PORT=]`:

```rust norun nocheck
use clap::Parser;

#[derive(Parser, Debug)]
#[command(name = "envdemo")]
struct Cli {
    /// Port, falling back to $APP_PORT
    #[arg(long, env = "APP_PORT", default_value_t = 8080)]
    port: u16,

    /// Log level, falling back to $RUST_LOG
    #[arg(long, env = "RUST_LOG", default_value = "info")]
    log_level: String,
}

// with APP_PORT=3000 in the environment:
let cli = Cli::parse_from(["envdemo"]);
assert_eq!(cli.port, 3000);          // env wins over default_value_t

let cli = Cli::parse_from(["envdemo", "--port", "9999"]);
assert_eq!(cli.port, 9999);          // explicit flag wins over env
```

Precedence: explicit flag > env var > default. This block is non-runnable only because the checker installs clap without the `env` feature; in your own project it compiles as-is.

## Custom value parsers

Anything with the signature `fn(&str) -> Result<T, E>` (where `E: Into<Box<dyn Error + Send + Sync>>`) can be a value parser — use it for types `FromStr` can't express, or to enforce domain rules at parse time:

```rust
use std::time::Duration;
use clap::Parser;

fn parse_timeout(s: &str) -> Result<Duration, String> {
    let ms: u64 = s.parse().map_err(|_| format!("'{s}' is not a number"))?;
    if ms == 0 {
        Err("timeout must be greater than zero".into())
    } else {
        Ok(Duration::from_millis(ms))
    }
}

#[derive(Parser, Debug)]
#[command(name = "fetcher")]
struct Cli {
    /// Network timeout in milliseconds
    #[arg(long, value_parser = parse_timeout, default_value = "5000")]
    timeout: Duration,

    /// Output paths
    outputs: Vec<String>,
}

fn main() {
    let cli = Cli::parse_from(["fetcher", "--timeout", "250", "a.out"]);
    println!("timeout = {:?}, outputs = {:?}", cli.timeout, cli.outputs);

    for argv in [
        vec!["fetcher", "--timeout", "abc"],
        vec!["fetcher", "--timeout", "0"],
    ] {
        if let Err(e) = Cli::try_parse_from(&argv) {
            println!("{}", e.render());
        }
    }
}
```

The two invalid argvs render as `invalid value 'abc' for '--timeout <TIMEOUT>': 'abc' is not a number` and `... timeout must be greater than zero` — your `String` error becomes the `error:` line, no extra code. Return `clap::Error`-style failures from a parser only for *value* problems; relationships between arguments (like `--pretty` needing `--format` above) belong in `requires`/`conflicts_with`, and anything needing the whole picture happens **after** parsing:

```rust
use clap::Parser;

#[derive(Parser, Debug)]
#[command(name = "fetcher")]
struct Cli {
    /// Byte limit
    #[arg(long, default_value_t = 1024)]
    max_bytes: u64,

    /// Number of parallel fetches
    #[arg(short = 'j', long, default_value_t = 1)]
    jobs: u32,
}

fn main() -> Result<(), String> {
    let cli = Cli::parse_from(["fetcher", "-j", "4"]);
    // cross-field rule: total buffered bytes must stay under 64 KiB
    if cli.jobs as u64 * cli.max_bytes > 64 * 1024 {
        return Err(format!(
            "-j {} with --max-bytes {} would buffer over 64 KiB",
            cli.jobs, cli.max_bytes
        ));
    }
    println!("ok: {cli:?}");
    Ok(())
}
```

Returning `Err(String)` from `main` prints `Error: ...` to stderr and exits with code 1 — a clean "validation after parse" pattern that keeps clap for syntax and your code for semantics.

## Error handling

`Parser::parse()` and `parse_from()` **exit the process** on any problem (including `--help`), which is what you want at the top of `main`. When you need control — a REPL re-parsing lines, a test harness, custom reporting — use **`try_parse`**/`try_parse_from`, which return `Result<Cli, clap::Error>`:

```rust
use clap::{error::ErrorKind, Parser};

#[derive(Parser, Debug)]
#[command(name = "repltool", version = "1.0.0")]
struct Cli {
    /// Value to operate on
    #[arg(long, value_parser = clap::value_parser!(u16))]
    port: u16,
}

fn main() {
    // --help is an Err too: kind DisplayHelp, exit code 0, printed to stdout
    let e = Cli::try_parse_from(["repltool", "--help"]).unwrap_err();
    println!("--help: kind={:?} exit={} stderr={}", e.kind(), e.exit_code(), e.use_stderr());

    let e = Cli::try_parse_from(["repltool", "--version"]).unwrap_err();
    println!("--version: kind={:?}", e.kind());

    let e = Cli::try_parse_from(["repltool", "--port", "http"]).unwrap_err();
    println!("bad value: kind={:?} exit={}", e.kind(), e.exit_code());

    let e = Cli::try_parse_from(["repltool"]).unwrap_err();
    println!("missing arg: kind={:?} exit={}", e.kind(), e.exit_code());

    // graceful handling: render some errors, silently continue on others
    let inputs: [&[&str]; 3] = [
        &["repltool", "--port", "8080"],
        &["repltool", "--port", "http"],
        &["repltool", "--bogus"],
    ];
    for argv in inputs {
        match Cli::try_parse_from(argv) {
            Ok(cli) => println!("{argv:?} -> {cli:?}"),
            // a bad value is worth showing to the user in full
            Err(e) if e.kind() == ErrorKind::ValueValidation => eprint!("{}", e.render()),
            // anything else: note it and keep going
            Err(e) => println!("{argv:?} -> {:?}, ignoring", e.kind()),
        }
    }
}
```

Key facts about **`clap::Error`**:

| Member | Meaning |
|---|---|
| `.kind()` | `ErrorKind` enum: `DisplayHelp`, `DisplayVersion`, `ValueValidation`, `InvalidValue`, `ArgumentConflict`, `MissingRequiredArgument`, `UnknownArgument`, `Io`, ... |
| `.exit_code()` | `0` for help/version, `2` for user errors |
| `.use_stderr()` | Help/version go to stdout, errors to stderr — respect this |
| `.render()` | The formatted, coloured message users see |
| `.print()` | Writes the message to the right stream without exiting |
| `.exit()` | Prints to the right stream and calls `process::exit` with the right code |

`e.exit()` is therefore the exact behavior of `parse()` — so `Cli::try_parse().unwrap_or_else(|e| e.exit())` reproduces the default while giving you a hook for extra logic in between.

## Shell completions

The **clap_complete** companion crate generates completion scripts from your `Command`. Add it with the matching `clap` version and expose a hidden subcommand (Playground and the checker don't install `clap_complete`, so this is display-only):

```rust norun nocheck
// Cargo.toml: clap = { version = "4", features = ["derive"] }, clap_complete = "4"
use clap::{CommandFactory, Parser};
use clap_complete::{generate, shells};

#[derive(Parser)]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(clap::Subcommand)]
enum Cmd {
    /// Emit a completion script: myapp completions bash
    Completions {
        #[arg(value_enum)]
        shell: shells::Shell,
    },
}

// inside main, after parsing:
// let mut cmd = Cli::command();
// generate(shell, &mut cmd, "myapp", &mut std::io::stdout());
```

Users run `myapp completions bash >> ~/.bashrc` once and get tab-completion for every flag and subcommand, generated from the same definitions as the help text.

:::exercise Todo CLI, finished
Build the argument parser for a todo CLI named `todo`. Requirements:

- Top-level `--file <FILE>` option with default `"todo.txt"`.
- `add` subcommand taking a required `text` positional and an `--urgent` flag.
- `list` subcommand with `--open` and `--urgent` flags, plus an optional `--sort <priority|date>` choice.
- `--port`-style strictness is not needed, but `-V` must work on every subcommand.

Parse `["todo", "add", "buy milk", "--urgent"]` and `["todo", "list", "--sort", "date"]`, printing what was parsed for each.

```rust exercise
use clap::{Parser, Subcommand};

fn main() {
    // TODO: define the Cli struct and Commands enum, then parse both argvs
}
```

```rust solution
use clap::{Parser, Subcommand, ValueEnum};

#[derive(Parser, Debug)]
#[command(name = "todo", version, propagate_version = true)]
struct Cli {
    /// Which todo file to use
    #[arg(long, default_value = "todo.txt")]
    file: String,

    #[command(subcommand)]
    cmd: Commands,
}

#[derive(Debug, Subcommand)]
enum Commands {
    /// Add an item
    Add {
        /// The item text
        text: String,
        /// Mark it important
        #[arg(short, long)]
        urgent: bool,
    },
    /// List items
    List {
        /// Sort order
        #[arg(long, value_enum, default_value_t = Sort::Date)]
        sort: Sort,
        /// Only unfinished items
        #[arg(long)]
        open: bool,
    },
}

#[derive(Clone, Copy, Debug, ValueEnum)]
enum Sort {
    Priority,
    Date,
}

fn main() {
    let cli = Cli::parse_from(["todo", "add", "buy milk", "--urgent"]);
    println!("file = {:?}", cli.file);
    match &cli.cmd {
        Commands::Add { text, urgent } => {
            println!("add {text:?} urgent={urgent}");
        }
        Commands::List { .. } => unreachable!(),
    }

    let cli = Cli::parse_from(["todo", "list", "--sort", "date", "--open"]);
    println!("file = {:?}", cli.file);
    match &cli.cmd {
        Commands::List { sort, open } => {
            println!("list sort={sort:?} open={open}");
        }
        Commands::Add { .. } => unreachable!(),
    }
}
```

:::

:::quiz
? How do you make a clap example runnable on the Playground, where there is no real command line?
+ Call `Cli::parse_from(["prog", "--flag", "x"])` with a literal argv array
- Set `std::env::args` before calling `Cli::parse()`
- Derive `Parser` with `#[command(no_std)]`
> `parse_from` feeds argv explicitly, bypassing `std::env::args()`, so the same code runs anywhere.

? A user passes `--verbose` three times and you want the count. What do you need?
+ `action = ArgAction::Count` on a `u8` field with `default_value_t = 0`
- A `Vec<bool>` field
- `num_args = 3`
> `Count` increments per occurrence; the default of 0 makes zero occurrences valid too.

? What does `Cli::try_parse()` return for `--help`?
+ `Err(clap::Error)` with kind `DisplayHelp`, exit code 0, targeting stdout
- `Ok` with a help string
- Nothing; it prints help and never returns
> Help and version are modeled as errors so `e.exit()` reproduces clap's default behavior.
:::

:::checklist
- I can choose between clap's derive and builder APIs and generate help, version and completions from one definition
- I can model positional args, options, repeatable lists, counts and bool flags with the right field types and actions
- I can validate values with `value_parser`, ranges, `ValueEnum` and custom parser functions
- I can structure CLIs with subcommands, nested subcommands and `#[command(flatten)]` shared args
- I can handle errors gracefully with `try_parse`, `ErrorKind`, `render()` and correct exit codes
:::
