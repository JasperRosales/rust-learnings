---
title: "Capstone: a multi-room chat server"
summary: Put the whole track together. An async TCP chat server with nicknames, rooms, commands and broadcast channels, built on Tokio and a line codec, exercised by scripted clients you can watch, and ready to run for real with netcat.
nodes: Project | Chat server | Async networking
---

Time to build something complete. The chat server below uses nearly everything from this course:

| Feature | Lesson it comes from |
|---|---|
| Async TCP listener and a task per connection | Async networking with Tokio |
| Line framing with a maximum length | Reading and writing over TCP, Networking crates (`LinesCodec`) |
| Rooms as `broadcast` channels | Asynchronous runtimes |
| Shared state in `Arc<Mutex<..>>`, never locked across `.await` | Locks, Serving many clients |
| `select!` between "client sent a line" and "room has a message" | Futures and async/await |
| Commands parsed with `match` on slices | Pattern matching |
| Clean-up when a client disconnects | Ownership and RAII |

## The protocol

Plain text lines, so you can talk to it with `nc`:

| Client sends | Effect |
|---|---|
| (first line) | Your nickname |
| any text | Message to everyone in your room |
| `/join ROOM` | Leave your room, enter another (created on demand) |
| `/nick NAME` | Change nickname |
| `/who` | Who is in your room |
| `/rooms` | All rooms and how many people are in each |
| `/quit` | Disconnect |

Server lines starting with `*` are notices, `!` are errors, and `[#room] nick: text` are chat messages.

## The whole server, plus three scripted users

Press **Run**. Three clients (ada, bob and cy) connect at the same moment and follow scripts with timed commands. Each client's transcript shows what it sent (`>`) and what it received.

```rust
use futures::{SinkExt, StreamExt};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::broadcast;
use tokio::time::Instant;
use tokio_util::codec::{Framed, LinesCodec};

// ============================== server ==============================

#[derive(Clone, Debug)]
struct Event {
    from: String, // a nickname, or "*" for notices
    text: String,
}

#[derive(Default)]
struct Hub {
    rooms: BTreeMap<String, broadcast::Sender<Event>>,
    members: BTreeMap<String, BTreeSet<String>>, // room -> nicknames
    nicks: BTreeSet<String>,
}

impl Hub {
    fn join(&mut self, room: &str, nick: &str) -> broadcast::Receiver<Event> {
        let tx = self.rooms.entry(room.to_string()).or_insert_with(|| broadcast::channel(64).0);
        let rx = tx.subscribe();
        let _ = tx.send(Event { from: "*".into(), text: format!("{nick} joined #{room}") });
        self.members.entry(room.to_string()).or_default().insert(nick.to_string());
        rx
    }

    fn leave(&mut self, room: &str, nick: &str) {
        if let Some(m) = self.members.get_mut(room) {
            m.remove(nick);
        }
        self.notice(room, format!("{nick} left #{room}"));
    }

    fn notice(&self, room: &str, text: String) {
        self.say(room, "*", &text);
    }

    fn say(&self, room: &str, from: &str, text: &str) {
        if let Some(tx) = self.rooms.get(room) {
            let _ = tx.send(Event { from: from.into(), text: text.into() });
        }
    }
}

type Shared = Arc<Mutex<Hub>>;

fn valid_nick(n: &str) -> bool {
    !n.is_empty() && n.len() <= 16 && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

async fn handle(stream: TcpStream, hub: Shared) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let mut lines = Framed::new(stream, LinesCodec::new_with_max_length(512));
    lines.send("* welcome! choose a nickname:").await?;

    // 1. Nickname handshake
    let mut nick = loop {
        let Some(line) = lines.next().await else { return Ok(()) };
        let wanted = line?.trim().to_string();
        let accepted = valid_nick(&wanted) && hub.lock().unwrap().nicks.insert(wanted.clone());
        if accepted {
            break wanted;
        }
        lines.send(format!("! {wanted:?} is invalid or taken, try another:")).await?;
    };

    // 2. Enter the lobby
    let mut room = String::from("lobby");
    let mut rx = hub.lock().unwrap().join(&room, &nick);

    // 3. Main loop: whichever happens first, a line from the client or an event in the room
    loop {
        tokio::select! {
            line = lines.next() => {
                let line = match line {
                    Some(Ok(l)) => l,
                    Some(Err(e)) => { lines.send(format!("! {e}, disconnecting")).await?; break; }
                    None => break, // client hung up
                };
                let reply = {
                    let mut hub = hub.lock().unwrap(); // released at the end of this block, before any .await
                    let words: Vec<&str> = line.split_whitespace().collect();
                    match words.as_slice() {
                        ["/quit"] => break,
                        ["/who"] => {
                            let who: Vec<_> = hub.members[&room].iter().cloned().collect();
                            Some(format!("* in #{room}: {}", who.join(", ")))
                        }
                        ["/rooms"] => {
                            let list: Vec<_> = hub.members.iter()
                                .filter(|(_, m)| !m.is_empty())
                                .map(|(r, m)| format!("#{r} ({})", m.len()))
                                .collect();
                            Some(format!("* rooms: {}", list.join(", ")))
                        }
                        ["/join", target] => {
                            let target = target.trim_start_matches('#');
                            if target == room {
                                Some(format!("! already in #{room}"))
                            } else {
                                hub.leave(&room, &nick);
                                rx = hub.join(target, &nick); // the old receiver is dropped here
                                room = target.to_string();
                                None
                            }
                        }
                        ["/nick", new] if valid_nick(new) && !hub.nicks.contains(*new) => {
                            hub.nicks.remove(&nick);
                            hub.nicks.insert(new.to_string());
                            let members = hub.members.get_mut(&room).unwrap();
                            members.remove(&nick);
                            members.insert(new.to_string());
                            hub.notice(&room, format!("{nick} is now known as {new}"));
                            nick = new.to_string();
                            None
                        }
                        ["/nick", ..] => Some("! usage: /nick NAME (letters, digits, _; must be free)".into()),
                        [cmd, ..] if cmd.starts_with('/') => Some(format!("! unknown command {cmd}")),
                        [] => None,
                        _ => {
                            hub.say(&room, &nick, &line);
                            None
                        }
                    }
                };
                if let Some(r) = reply {
                    lines.send(r).await?;
                }
            }
            event = rx.recv() => match event {
                Ok(ev) if ev.from == nick => {} // do not echo my own messages back
                Ok(ev) if ev.from == "*" => lines.send(format!("* {}", ev.text)).await?,
                Ok(ev) => lines.send(format!("[#{room}] {}: {}", ev.from, ev.text)).await?,
                Err(broadcast::error::RecvError::Lagged(n)) => lines.send(format!("! you missed {n} messages")).await?,
                Err(broadcast::error::RecvError::Closed) => break,
            }
        }
    }

    // 4. Clean up, whatever the reason we left the loop
    {
        let mut hub = hub.lock().unwrap();
        hub.leave(&room, &nick);
        hub.nicks.remove(&nick);
    }
    let _ = lines.send("* bye").await;
    Ok(())
}

async fn run_server(listener: TcpListener) {
    let hub: Shared = Arc::default();
    loop {
        let Ok((stream, _)) = listener.accept().await else { continue };
        let hub = Arc::clone(&hub);
        tokio::spawn(async move {
            if let Err(e) = handle(stream, hub).await {
                eprintln!("connection error: {e}");
            }
        });
    }
}

// ========================= scripted clients =========================

async fn scripted_client(addr: std::net::SocketAddr, script: &[(u64, &str)]) -> Vec<String> {
    let mut conn = Framed::new(TcpStream::connect(addr).await.unwrap(), LinesCodec::new());
    let start = Instant::now();
    let mut log = Vec::new();
    let mut steps = script.iter();
    let mut next = steps.next();
    loop {
        let wake = match next {
            Some((at_ms, _)) => start + Duration::from_millis(*at_ms),
            None => Instant::now() + Duration::from_millis(200),
        };
        tokio::select! {
            msg = conn.next() => match msg {
                Some(Ok(line)) => log.push(format!("    {line}")),
                _ => break, // server closed the connection
            },
            _ = tokio::time::sleep_until(wake) => match next {
                Some((_, cmd)) => {
                    log.push(format!("> {cmd}"));
                    conn.send(*cmd).await.unwrap();
                    next = steps.next();
                }
                None => break,
            },
        }
    }
    log
}

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;
    tokio::spawn(run_server(listener));

    let ada = tokio::spawn(async move {
        scripted_client(addr, &[(0, "ada"), (150, "/join rust"), (350, "hello rustaceans"),
                               (500, "/who"), (650, "/quit")]).await
    });
    let bob = tokio::spawn(async move {
        scripted_client(addr, &[(50, "ada"), (80, "bob"), (250, "/join #rust"), (420, "hi ada!"),
                               (560, "/rooms"), (700, "/nick robert"), (800, "/quit")]).await
    });
    let cy = tokio::spawn(async move {
        scripted_client(addr, &[(100, "cy"), (200, "anyone in the lobby?"), (450, "/dance"), (750, "/quit")]).await
    });

    for (name, task) in [("ada", ada), ("bob", bob), ("cy", cy)] {
        println!("===== {name} =====");
        for line in task.await.unwrap() {
            println!("{line}");
        }
    }
    Ok(())
}
```

## How it works

**One task per connection.** `run_server` accepts forever and spawns `handle` for each client. A slow or stuck client only affects its own task.

**Framing.** `Framed<TcpStream, LinesCodec>` turns the byte stream into a `Stream` of `String` lines and a `Sink` for sending lines. `new_with_max_length(512)` means a client that sends 10 MB without a newline gets an error instead of exhausting memory.

**Rooms are broadcast channels.** Each room owns a `broadcast::Sender<Event>`. Joining a room means calling `subscribe()` to get a fresh `Receiver`. Sending into the room delivers a clone of the event to every receiver. When a client changes room, its old receiver is dropped, which unsubscribes it automatically.

**`select!` is the heart of each connection.** A client task waits for two things at once: the next line from its socket, or the next event in its room. Whichever arrives first is handled; the other keeps waiting. Without `select!` you would need two tasks per client and a way for them to share the room receiver.

**The lock is never held across `.await`.** All state changes happen inside the `let reply = { ... }` block, which takes the `Mutex`, decides what to do, and releases it. Only afterwards does the task `.await` a socket write. A `std::sync::Mutex` held across an `.await` would also make the future non-`Send`, and `tokio::spawn` would refuse it at compile time: the type system enforces the rule for you.

**Slow readers.** Broadcast channels have a fixed capacity (64 here). If a client cannot keep up, its receiver skips ahead and reports `Lagged(n)`, which the server turns into a notice. One slow client never slows down the room.

**Clean-up is unconditional.** Whether the client typed `/quit`, closed the connection, or sent an over-long line, the loop ends and the clean-up block runs: leave the room, free the nickname.

## Run it for real

Create a project and copy the server part (everything above the scripted clients) into `src/main.rs`, with this `main`:

```toml file=Cargo.toml
[dependencies]
tokio = { version = "1", features = ["full"] }
tokio-util = { version = "0.7", features = ["codec"] }
futures = "0.3"
```

```rust norun nocheck
#[tokio::main]
async fn main() -> std::io::Result<()> {
    let addr = std::env::var("CHAT_ADDR").unwrap_or_else(|_| "0.0.0.0:7878".into());
    let listener = TcpListener::bind(&addr).await?;
    println!("chat server listening on {addr}");
    run_server(listener).await;
    Ok(())
}
```

```bash
$ cargo run --release
chat server listening on 0.0.0.0:7878

# in two or more other terminals (or from other machines on your network):
$ nc 127.0.0.1 7878
* welcome! choose a nickname:
ferris
* ferris joined #lobby
/join rust
* ferris joined #rust
```

On Windows without `nc`, use `telnet 127.0.0.1 7878`, or `ncat` from the Nmap installer.

## Where to take it next

Each of these is a good exercise, and each uses a lesson from the track:

1. **Private messages**: `/msg NICK text`. Give each connection its own `mpsc` channel and keep `nick -> Sender` in the hub.
2. **History**: keep the last 20 messages per room in a `VecDeque` and replay them on join.
3. **Idle timeout and heartbeats**: disconnect clients silent for 5 minutes (Production services).
4. **Rate limiting**: a token bucket per connection so nobody floods a room.
5. **A typed protocol**: replace text lines with JSON or the binary format from Designing a wire protocol, and write a matching client.
6. **Persistence**: store messages in SQLite with rusqlite (Databases), using `spawn_blocking`.
7. **A web front end**: an Axum WebSocket endpoint that joins the same hub, so browser and `nc` users chat together.

:::exercise Add /me actions
Add a `/me ACTION` command: `/me waves` should show `* ada waves` to everyone in the room, including the sender. Only the `match` inside `handle` needs a new arm. Copy the program above, add the arm, and add a `/me` command to one of the scripts.

```rust exercise
fn main() {
    // Copy the chat server, add an arm before the catch-all:
    // ["/me", ..] => { ... }
}
```

```rust solution nocheck
// The new arm, placed before `[cmd, ..] if cmd.starts_with('/')`:
["/me", ..] => {
    let action = line.trim_start_matches("/me").trim();
    if action.is_empty() {
        Some("! usage: /me ACTION".into())
    } else {
        // A notice (from "*") is delivered to everyone, the sender included.
        hub.notice(&room, format!("{nick} {action}"));
        None
    }
}

// And in a script, for example ada's:
// (420, "/me waves at bob")
```
:::

:::quiz
? Why does each room use a `broadcast` channel rather than an `mpsc` channel?
+ Every subscriber must receive every message; `mpsc` delivers each message to only one receiver
- `broadcast` is faster
- `mpsc` cannot carry strings
> Joining is `subscribe()`, leaving is dropping the receiver.

? What would happen if `handle` held the `std::sync::Mutex` guard across `lines.send(..).await`?
+ The future would not be `Send`, so `tokio::spawn` would reject it at compile time
- It would work but be slow
- The server would deadlock immediately
> Rust's type system turns a classic async bug into a compile error.

? A client cannot read fast enough and its receiver falls 100 messages behind. What happens?
- The whole room slows down to its pace
+ Its receiver reports `Lagged(n)` and skips ahead; other clients are unaffected
- The server crashes
> Bounded broadcast channels protect the room from slow consumers.

? Why does the client loop use `select!` instead of reading and then checking the room?
+ It must react to whichever happens first: input from its socket or a message in its room
- `select!` uses fewer threads
- Reading lines requires `select!`
> Waiting on one would block delivery of the other.
:::

:::checklist
- I can explain the server's architecture: listener, task per connection, hub, broadcast rooms
- I can explain why the `Mutex` is never held across `.await` and how the compiler enforces it
- I can trace a message from one client's socket to every other client in the room
- I can run the server locally and chat with it using `nc` or `telnet`
- I have extended the server with at least one feature from the list
:::
