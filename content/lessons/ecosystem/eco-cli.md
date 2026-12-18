---
title: Command-line tools
summary: Rust is a favourite for CLIs, single fast binaries with no runtime. Parse arguments with clap's derive API, structure subcommands, handle errors and exit codes, read stdin, and polish output.
nodes: CLI Utilities | clap | structopt | termion
---

Many tools you may already use are written in Rust: `ripgrep`, `fd`, `bat`, `eza`, `zoxide`, `starship`, `uv`. A Rust CLI compiles to one static-ish binary that starts instantly. These are the usual building blocks:

| Need | Crates |
|---|---|
| Argument parsing | **clap** (derive or builder), `argh`, `lexopt`, `pico-args` |
| Errors | `anyhow` for the app, `thiserror` for library parts |
| Coloured output | `anstream`/`anstyle` (used by clap), `owo-colors`, `colored` |
| Progress bars and spinners | `indicatif` |
| Prompts | `dialoguer`, `inquire` |
| Full-screen terminal UIs | `ratatui` with `crossterm` (`termion` on Unix only) |
| Config files and dirs | `serde` + `toml`, `directories` |
| Logging | `tracing` / `log` with `env_logger` |

:::note
`structopt` was the original derive-based parser. Its ideas were merged into clap 3 and later, so new code should use `clap` with the `derive` feature.
:::

## clap's derive API

Describe the arguments as a struct; clap generates parsing, validation, `--help` and `--version`.

```rust
use clap::Parser;

/// Ping a host over TCP and report the connect time.
#[derive(Parser, Debug)]
#[command(name = "tping", version, about)]
struct Cli {
    /// Host name or IP address
    host: String,

    /// Port to connect to
    #[arg(short, long, default_value_t = 80)]
    port: u16,

    /// Number of attempts
    #[arg(short = 'n', long, default_value_t = 4, value_parser = clap::value_parser!(u32).range(1..=100))]
    count: u32,

    /// Print more detail (repeat for even more: -vv)
    #[arg(short, long, action = clap::ArgAction::Count)]
    verbose: u8,
}

fn main() {
    // A real program calls Cli::parse(), which reads std::env::args().
    // try_parse_from lets us feed arguments in for the demo.
    for args in [
        vec!["tping", "example.com"],
        vec!["tping", "10.0.0.1", "-p", "443", "-n", "2", "-vv"],
        vec!["tping", "host", "--count", "0"],
        vec!["tping", "--help"],
    ] {
        match Cli::try_parse_from(&args) {
            Ok(cli) => println!("{cli:?}\n"),
            Err(e) => println!("{}\n", e.render()),
        }
    }
}
```

Doc comments become the help text. Invalid input produces a clear error and the right exit code automatically when you use `Cli::parse()`.

## Subcommands

Tools like `git` and `cargo` have subcommands. Model them as an enum:

```rust
use clap::{Parser, Subcommand, ValueEnum};

#[derive(Parser, Debug)]
#[command(version, about = "A tiny chat client")]
struct Cli {
    /// Server address (with clap's `env` feature, add `env = "CHAT_SERVER"` to read it from the environment too)
    #[arg(long, default_value = "127.0.0.1:7878")]
    server: String,

    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand, Debug)]
enum Command {
    /// Join a room and print messages
    Join { room: String },
    /// Send one message and exit
    Send {
        room: String,
        /// Message text (words are joined with spaces)
        #[arg(required = true, num_args = 1..)]
        text: Vec<String>,
    },
    /// List rooms
    Rooms {
        #[arg(long, value_enum, default_value_t = Format::Table)]
        format: Format,
    },
}

#[derive(ValueEnum, Clone, Debug)]
enum Format {
    Table,
    Json,
}

fn main() {
    for args in [
        vec!["chat", "join", "rust"],
        vec!["chat", "--server", "10.0.0.5:9000", "send", "rust", "hello", "there"],
        vec!["chat", "rooms", "--format", "json"],
        vec!["chat", "rooms", "--format", "xml"],
    ] {
        match Cli::try_parse_from(&args) {
            Ok(cli) => match cli.command {
                Command::Join { room } => println!("joining {room} on {}", cli.server),
                Command::Send { room, text } => println!("to {room} via {}: {}", cli.server, text.join(" ")),
                Command::Rooms { format } => println!("listing rooms as {format:?}"),
            },
            Err(e) => println!("{}", e.render()),
        }
    }
}
```

## Errors, exit codes and stdin

Good CLIs print errors to **stderr**, return a non-zero exit code on failure, and read from stdin when given no file, so they work in pipelines.

```rust norun
use anyhow::{Context, Result};
use std::io::{self, BufRead, BufReader, Read};
use std::process::ExitCode;

fn count_lines(input: Box<dyn Read>) -> Result<usize> {
    let mut n = 0;
    for line in BufReader::new(input).lines() {
        line.context("input is not valid UTF-8")?;
        n += 1;
    }
    Ok(n)
}

fn run() -> Result<()> {
    let path = std::env::args().nth(1);
    let input: Box<dyn Read> = match &path {
        Some(p) if p != "-" => Box::new(std::fs::File::open(p).with_context(|| format!("cannot open {p}"))?),
        _ => Box::new(io::stdin()),
    };
    println!("{}", count_lines(input)?);
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("error: {e:#}");
            ExitCode::from(2)
        }
    }
}
```

```bash
$ cat server.log | linecount
1532
$ linecount missing.txt
error: cannot open missing.txt: No such file or directory (os error 2)
$ echo $?
2
```

## Polishing output

- Detect whether stdout is a terminal (`std::io::IsTerminal`) and drop colours and progress bars when it is piped.
- Respect `NO_COLOR`.
- Offer `--json` output for scripts.
- Ship shell completions: `clap_complete` generates them for bash, zsh, fish and PowerShell.

```rust
use std::io::IsTerminal;

fn main() {
    let fancy = std::io::stdout().is_terminal() && std::env::var_os("NO_COLOR").is_none();
    let (green, reset) = if fancy { ("\x1b[32m", "\x1b[0m") } else { ("", "") };
    println!("{green}connected{reset} to 127.0.0.1:7878 (fancy output: {fancy})");
}
```

## Distributing

`cargo install --path .` installs locally; `cargo install your-crate` installs from crates.io; `cargo-dist` builds release archives and installers for every platform from CI; `cargo binstall` downloads prebuilt binaries.

:::exercise A port-range argument
Add a `--ports` argument that accepts a range like `20-25` and parses it into `std::ops::RangeInclusive<u16>` using a custom `value_parser` function. Reject ranges where the start is greater than the end.

```rust exercise
use clap::Parser;

#[derive(Parser, Debug)]
struct Cli {
    host: String,
}

fn main() {
    for args in [vec!["scan", "localhost", "--ports", "20-25"], vec!["scan", "x", "--ports", "90-80"]] {
        match Cli::try_parse_from(&args) {
            Ok(c) => println!("{c:?}"),
            Err(e) => println!("{}", e.render()),
        }
    }
}
```

```rust solution
use clap::Parser;
use std::ops::RangeInclusive;

fn parse_range(s: &str) -> Result<RangeInclusive<u16>, String> {
    let (a, b) = s.split_once('-').ok_or("expected START-END, like 20-25")?;
    let a: u16 = a.parse().map_err(|_| format!("bad start port {a:?}"))?;
    let b: u16 = b.parse().map_err(|_| format!("bad end port {b:?}"))?;
    if a > b {
        return Err(format!("start {a} is greater than end {b}"));
    }
    Ok(a..=b)
}

#[derive(Parser, Debug)]
struct Cli {
    host: String,
    #[arg(long, value_parser = parse_range)]
    ports: RangeInclusive<u16>,
}

fn main() {
    for args in [vec!["scan", "localhost", "--ports", "20-25"], vec!["scan", "x", "--ports", "90-80"]] {
        match Cli::try_parse_from(&args) {
            Ok(c) => println!("{} ports on {}: {:?}", c.ports.clone().count(), c.host, c.ports),
            Err(e) => println!("{}", e.render()),
        }
    }
}
```
:::

:::quiz
? What does `#[derive(Parser)]` generate from your struct?
+ Argument parsing, validation, help and version output
- A configuration file loader
- A terminal UI
> Doc comments on fields become the help text.

? Where should a CLI print error messages?
- stdout
+ stderr, with a non-zero exit code
- A log file only
> That keeps pipelines clean: `tool | other` only passes real output along.

? What replaced `structopt`?
+ clap's derive API
- termion
- argh
> structopt's design became part of clap 3 and later.
:::

:::checklist
- I can define arguments, options and flags with clap's derive API
- I can model subcommands and value enums
- I can write custom value parsers and validators
- I can return proper exit codes, print errors to stderr and read stdin
- I know the crates for colours, progress, prompts and full-screen TUIs
:::
