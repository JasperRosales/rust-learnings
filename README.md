# rust-learnings

An interactive course for learning Rust, following the [roadmap.sh Rust roadmap](https://roadmap.sh/rust), plus an extra track on networking and sockets. It is a static web app written in plain HTML, CSS and JavaScript modules. There is no framework and no build step.

**Live site:** https://jasperrosales.github.io/rust-learnings/

## What is inside

- **80 lessons in 18 sections**, from "What is Rust?" to lifetimes, macros, the crate ecosystem and deep dives into the most-used crates, in roadmap order.
- **Networking and sockets track (11 lessons):** IP addresses and ports, TCP with `std::net`, framing and byte order, multi-client servers, UDP, non-blocking I/O with `mio`, async networking with Tokio, an HTTP server written from raw TCP, protocol design with codecs and request multiplexing, production concerns (timeouts, backpressure, rate limiting, TLS, graceful shutdown), and a capstone multi-room chat server.
- **Crate deep-dive series (12 lessons in 3 sections):**
  - *Backend and web* — Tokio in depth, Axum web servers, the Reqwest HTTP client, SQLx async SQL, and structured logging with tracing.
  - *Everyday workhorses* — clap argument parsing, regex pattern matching, chrono dates and times, and ids and encodings (uuid, base64, percent-encoding, bytes).
  - *Mobile, desktop, games* — Rust on mobile with UniFFI, Tauri desktop apps, and the Bevy game engine.
- **More than 400 Rust examples, most of them editable and runnable.** Run (or Ctrl+Enter) sends the code to the official [Rust Playground](https://play.rust-lang.org) and shows the compiler output in the page. Examples marked "does not compile" show real borrow-checker and type errors. Popular crates (tokio, serde, rand, clap, regex, rusqlite, ...) work too.
- **22 interactive visualizations** you can step through or play with: ownership moves, stack and heap, borrow timelines, memory layout, integer bits, UTF-8, `Vec` growth, `Rc` counts, locks, channels, the `?` operator, an async executor, static and dynamic dispatch, a thread race, network layers, the TCP handshake, TCP versus UDP on a lossy link, byte order, message framing, HTTP anatomy and module privacy.
- **Practice in every lesson:** an exercise with a hidden solution, a short quiz that explains each answer, and a checklist of what you should now be able to do.
- **Progress tracking** in your browser's local storage: checklist items, quiz answers and your exercise drafts, with export and import as JSON.
- Search (`/` or Ctrl+K), light and dark themes, keyboard-friendly code editors, and a layout that works on phones.

## Run it locally

Any static file server works. The app uses ES modules and `fetch`, so opening `index.html` directly from disk will not work.

```bash
git clone https://github.com/JasperRosales/rust-learnings.git
cd rust-learnings
python3 -m http.server 8000
# open http://localhost:8000
```

Running examples needs an internet connection (it calls the Rust Playground). Everything else works offline.

## Checking the examples

Every Rust block in the lessons is tested, so the course never shows code that does not behave the way the text says.

```bash
# Build and run every example locally with Cargo (needs Rust; uses the .check/ directory)
node tools/check-examples.mjs            # all lessons
node tools/check-examples.mjs tcp        # only lessons whose id contains "tcp"

# Run examples on the real Rust Playground, with its exact crate versions
node tools/check-playground.mjs          # examples that use crates or sockets
node tools/check-playground.mjs --all    # every runnable example
```

A code block's flags (written after the language) say what to expect:

| Flag | Meaning |
|---|---|
| (none) | Must compile; runs if it has `main` (or tests if it has `#[test]`) and must succeed |
| `fails` | Must **fail** to compile (borrow-checker and type-error demonstrations) |
| `panics` | Must compile; a panic or non-zero exit is expected |
| `norun` | Compile only (for example, a server that listens forever) |
| `nocheck` | Not checked (needs crates the Playground lacks, or is a fragment) |
| `exercise`, `solution` | Exercise starter and its solution |

## Project structure

```text
index.html               app shell
css/                     base tokens, layout, lesson, code editor, roadmap, visualizations
js/app.js                boot, routing (#/learn/<id>), course loading
js/md.js                 the lesson markdown dialect: code flags, callouts, quizzes, checklists, exercises
js/editor.js             editable, runnable code blocks
js/playground.js         Rust Playground client
js/highlight.js          syntax highlighting for Rust, TOML and shell
js/store.js              progress in localStorage
js/views/                home (roadmap), lesson, practice widgets, progress page
js/viz/                  one module per visualization, plus a small SVG kit
content/course.js        sections and lesson order
content/lessons/<section>/*.md   the lessons, one folder per section
tools/                   example checkers
```

### Writing a lesson

Lessons are Markdown files with front matter and a few extensions:

````markdown
---
title: Ownership rules
summary: One sentence shown under the title.
nodes: Ownership Rules | Memory Safety
---

```rust
fn main() { println!("runnable"); }
```

```rust fails
fn main() { let s = String::new(); let t = s; println!("{s}"); }
```

::viz[ownership]

:::note
Callouts: note, help, warning, error.
:::

:::quiz
? Question
- wrong answer
+ right answer
> Explanation shown after answering.
:::

:::checklist
- Something the reader can now do
:::
````

## Credits

- Course structure follows the [Rust roadmap on roadmap.sh](https://roadmap.sh/rust).
- Code runs on the [Rust Playground](https://play.rust-lang.org), operated by the Rust project.
- Fonts: [Atkinson Hyperlegible Next](https://fonts.google.com/specimen/Atkinson+Hyperlegible+Next) and [JetBrains Mono](https://www.jetbrains.com/lp/mono/).

## License

[MIT](LICENSE)
