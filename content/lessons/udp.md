---
title: UDP sockets
summary: Datagrams instead of streams. Send and receive with UdpSocket, keep message boundaries for free, deal with loss and reordering yourself, add timeouts and retries, and see where UDP wins (DNS, games, voice, QUIC).
nodes: UDP sockets | UdpSocket | Datagrams
---

UDP is the minimalist transport. It adds ports and a checksum to IP, and nothing else: no connection, no retransmission, no ordering, no flow control. What you get in exchange is **low latency** and **message boundaries**: each `send_to` produces one datagram, and each `recv_from` returns exactly one whole datagram.

Compare the two on a lossy link:

::viz[tcp-vs-udp]

## Sending and receiving

There is no listener and no accept. Both sides just bind a `UdpSocket` and exchange datagrams, each tagged with the sender's address.

```rust
use std::net::UdpSocket;
use std::thread;

fn main() -> std::io::Result<()> {
    let server = UdpSocket::bind("127.0.0.1:0")?;
    let server_addr = server.local_addr()?;

    let handle = thread::spawn(move || -> std::io::Result<()> {
        let mut buf = [0u8; 1500];
        for _ in 0..3 {
            let (n, from) = server.recv_from(&mut buf)?; // one datagram, plus who sent it
            let msg = String::from_utf8_lossy(&buf[..n]);
            println!("server: {n:2} bytes from {from}: {msg:?}");
            server.send_to(msg.to_uppercase().as_bytes(), from)?; // reply to that address
        }
        Ok(())
    });

    let client = UdpSocket::bind("127.0.0.1:0")?; // the client needs an address too
    for msg in ["hello", "datagrams keep", "their boundaries"] {
        client.send_to(msg.as_bytes(), server_addr)?;
        let mut buf = [0u8; 1500];
        let (n, _) = client.recv_from(&mut buf)?;
        println!("client: {:?}", String::from_utf8_lossy(&buf[..n]));
    }
    handle.join().unwrap()
}
```

Unlike TCP, the three messages were never merged or split: three sends, three receives.

## UdpSocket methods

| Method | Does |
|---|---|
| `bind(addr)` | Create a socket on a local address (`0.0.0.0:0` for "any interface, any port") |
| `send_to(buf, addr)` | Send one datagram to `addr`; returns the bytes sent |
| `recv_from(buf)` | Wait for one datagram; returns `(len, sender)` |
| `connect(addr)` | Fix the default peer: enables `send`/`recv` and filters out datagrams from anyone else |
| `peek_from(buf)` | Look at the next datagram without consuming it |
| `set_read_timeout`, `set_nonblocking` | As for TCP |
| `set_broadcast`, `join_multicast_v4` | One-to-many delivery on a local network |

:::warning
If a datagram is bigger than your buffer, the rest is **silently discarded**. Size buffers for the largest datagram your protocol allows. Over the internet, keep datagrams under about 1200 bytes: larger ones get fragmented by IP, and losing one fragment loses the whole datagram.
:::

## Connected UDP sockets

`connect` on a UDP socket sends nothing over the network. It just records a default destination, so you can use `send` and `recv`, and the kernel drops datagrams from other addresses. It also lets the OS report errors like "port unreachable" back to you.

```rust
use std::net::UdpSocket;

fn main() -> std::io::Result<()> {
    let a = UdpSocket::bind("127.0.0.1:0")?;
    let b = UdpSocket::bind("127.0.0.1:0")?;
    let stranger = UdpSocket::bind("127.0.0.1:0")?;

    a.connect(b.local_addr()?)?;
    b.connect(a.local_addr()?)?;

    stranger.send_to(b"spam", a.local_addr()?)?; // a is connected to b: this is filtered out
    b.send(b"from b")?;

    let mut buf = [0u8; 64];
    let n = a.recv(&mut buf)?;
    println!("a received {:?}", String::from_utf8_lossy(&buf[..n]));
    Ok(())
}
```

## Living with loss: timeouts and retries

UDP may lose your request or the reply, so a client must never wait forever. The standard pattern is **timeout and retry**, with a **request ID** so a late reply to an old attempt is not mistaken for the current one. The server below drops the first two requests on purpose to simulate a bad network.

```rust
use std::io::ErrorKind;
use std::net::UdpSocket;
use std::thread;
use std::time::Duration;

fn main() -> std::io::Result<()> {
    let server = UdpSocket::bind("127.0.0.1:0")?;
    let server_addr = server.local_addr()?;

    thread::spawn(move || {
        let mut buf = [0u8; 512];
        let mut seen = 0;
        loop {
            let Ok((_, from)) = server.recv_from(&mut buf) else { break };
            seen += 1;
            if seen <= 2 {
                println!("  (network drops request #{seen})");
                continue;
            }
            // Echo the 4-byte request id, then the answer.
            let mut reply = buf[..4].to_vec();
            reply.extend_from_slice(format!("time is {}", 1_700_000_000 + seen).as_bytes());
            let _ = server.send_to(&reply, from);
        }
    });

    let client = UdpSocket::bind("127.0.0.1:0")?;
    client.connect(server_addr)?;
    client.set_read_timeout(Some(Duration::from_millis(150)))?;

    let request_id: u32 = 0xC0FFEE;
    for attempt in 1..=5 {
        client.send(&request_id.to_be_bytes())?;
        let mut buf = [0u8; 512];
        match client.recv(&mut buf) {
            Ok(n) if n >= 4 && buf[..4] == request_id.to_be_bytes() => {
                println!("attempt {attempt}: {}", String::from_utf8_lossy(&buf[4..n]));
                break;
            }
            Ok(_) => println!("attempt {attempt}: stale or malformed reply, ignoring"),
            Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                println!("attempt {attempt}: timed out, retrying");
            }
            Err(e) => return Err(e),
        }
    }
    Ok(())
}
```

Real clients add **exponential backoff** (wait 100 ms, 200 ms, 400 ms...) with random jitter, so thousands of clients do not retry in lockstep. DNS clients work exactly like this.

## Detecting loss and reordering

When you need to know what got lost, number your datagrams. The receiver tracks the highest sequence number seen and notices gaps and stragglers. This is the foundation of every reliable protocol built on UDP, from game netcode to QUIC.

```rust
use std::collections::BTreeSet;

#[derive(Default)]
struct Tracker {
    highest: Option<u32>,
    received: BTreeSet<u32>,
    duplicates: u32,
    late: u32,
}

impl Tracker {
    fn on_packet(&mut self, seq: u32) {
        if !self.received.insert(seq) {
            self.duplicates += 1;
            return;
        }
        match self.highest {
            Some(h) if seq < h => self.late += 1, // arrived after a newer one
            _ => self.highest = Some(seq),
        }
    }
    fn missing(&self) -> Vec<u32> {
        let Some(h) = self.highest else { return vec![] };
        (0..=h).filter(|s| !self.received.contains(s)).collect()
    }
}

fn main() {
    // What a receiver might see on a bad Wi-Fi link
    let arrivals = [0, 1, 2, 4, 3, 6, 6, 9, 7];
    let mut t = Tracker::default();
    for seq in arrivals {
        t.on_packet(seq);
    }
    println!("highest {:?}, missing {:?}, late {}, duplicates {}", t.highest, t.missing(), t.late, t.duplicates);
}
```

## When to choose UDP

| Use UDP when | Because |
|---|---|
| Latency beats completeness: games, voice, video | A late packet is useless; retransmitting it only adds delay |
| Messages are small and independent: DNS, NTP, metrics (StatsD) | No handshake: one round trip total |
| One-to-many on a LAN: discovery, broadcast, multicast | TCP is point-to-point only |
| You want custom reliability: QUIC, game netcode | Build exactly the guarantees you need on top |

Otherwise use TCP: retransmission, ordering, flow and congestion control are hard to do well yourself.

## Broadcast discovery (local network)

```rust norun
use std::net::UdpSocket;
use std::time::Duration;

// "Is there a chat server on this LAN?" Every server listening on port 9999 answers.
fn main() -> std::io::Result<()> {
    let socket = UdpSocket::bind("0.0.0.0:0")?;
    socket.set_broadcast(true)?;
    socket.set_read_timeout(Some(Duration::from_secs(1)))?;
    socket.send_to(b"DISCOVER chat", "255.255.255.255:9999")?;

    let mut buf = [0u8; 256];
    while let Ok((n, from)) = socket.recv_from(&mut buf) {
        println!("found {from}: {}", String::from_utf8_lossy(&buf[..n]));
    }
    Ok(())
}
```

:::exercise A UDP heartbeat monitor
Three "sensors" each send a datagram `"<name> <seq>"` to a monitor every 20 ms, five times. Sensor `c` skips sequence number 2. The monitor reads for 300 ms (use a read timeout to stop), then prints each sensor's received count and missing sequence numbers.

```rust exercise
use std::collections::HashMap;
use std::net::UdpSocket;
use std::thread;
use std::time::Duration;

fn main() -> std::io::Result<()> {
    let monitor = UdpSocket::bind("127.0.0.1:0")?;
    let addr = monitor.local_addr()?;
    // spawn the sensors, then receive until the timeout and report
    Ok(())
}
```

```rust solution
use std::collections::HashMap;
use std::net::UdpSocket;
use std::thread;
use std::time::Duration;

fn main() -> std::io::Result<()> {
    let monitor = UdpSocket::bind("127.0.0.1:0")?;
    let addr = monitor.local_addr()?;

    for name in ["a", "b", "c"] {
        thread::spawn(move || {
            let s = UdpSocket::bind("127.0.0.1:0").unwrap();
            for seq in 0..5 {
                if !(name == "c" && seq == 2) {
                    s.send_to(format!("{name} {seq}").as_bytes(), addr).unwrap();
                }
                thread::sleep(Duration::from_millis(20));
            }
        });
    }

    monitor.set_read_timeout(Some(Duration::from_millis(300)))?;
    let mut seen: HashMap<String, Vec<u32>> = HashMap::new();
    let mut buf = [0u8; 64];
    while let Ok((n, _)) = monitor.recv_from(&mut buf) {
        let text = String::from_utf8_lossy(&buf[..n]);
        if let Some((name, seq)) = text.split_once(' ') {
            if let Ok(seq) = seq.parse() {
                seen.entry(name.to_string()).or_default().push(seq);
            }
        }
    }

    let mut names: Vec<_> = seen.keys().cloned().collect();
    names.sort();
    for name in names {
        let got = &seen[&name];
        let missing: Vec<u32> = (0..5).filter(|s| !got.contains(s)).collect();
        println!("{name}: received {}, missing {missing:?}", got.len());
    }
    Ok(())
}
```
:::

:::quiz
? What does one `recv_from` call on a UDP socket return?
+ Exactly one datagram (or its first part, if the buffer is too small)
- Whatever bytes have arrived, like TCP
- All datagrams waiting in the queue
> UDP preserves message boundaries.

? What does `connect` do on a `UdpSocket`?
- Performs a handshake with the peer
+ Sets a default destination and filters incoming datagrams to that peer; nothing is sent
- Makes delivery reliable
> UDP has no connections; `connect` is purely local bookkeeping.

? Why should a UDP request carry an ID?
+ So a late reply to an earlier attempt is not mistaken for the reply to the current one
- The kernel requires it
- To make the datagram bigger
> With retries, several replies for "the same" request can arrive.

? Why is UDP preferred for real-time voice?
+ A late packet is useless, so retransmitting it only adds delay
- UDP is encrypted
- UDP guarantees delivery
> Codecs conceal a small loss far better than they handle a pause.
:::

:::checklist
- I can send and receive datagrams with `UdpSocket::bind`, `send_to` and `recv_from`
- I know UDP keeps message boundaries but may lose, duplicate or reorder datagrams
- I can use `connect` on a UDP socket and explain what it does
- I can implement timeout-and-retry with request IDs, and detect loss with sequence numbers
- I can decide when UDP is a better fit than TCP
:::
