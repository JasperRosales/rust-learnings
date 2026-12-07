---
title: Production network services
summary: What separates a demo server from one you can run on the internet. Timeouts everywhere, connection limits and backpressure, rate limiting, retries with backoff and jitter, TLS, graceful shutdown, observability, and deployment details.
nodes: Production | Timeouts | Rate limiting | TLS
---

Your servers so far work when every client is well-behaved and the network is perfect. On the internet neither is true: clients vanish mid-request, send garbage, open ten thousand connections, or simply go slow. This lesson collects the defences, each as a small runnable pattern.

## The checklist

| Threat or failure | Defence |
|---|---|
| Peer goes silent | Read/write/idle **timeouts** on every socket |
| Too many connections | A **connection limit** (semaphore) and OS limits (`ulimit -n`) |
| A fast producer, slow consumer | **Backpressure**: bounded queues and channels |
| Abusive clients | **Rate limiting** per client |
| Huge or malformed input | **Size limits** before allocating; validate everything |
| Flaky dependencies | **Retries** with exponential backoff and jitter, plus timeouts |
| Eavesdropping, tampering | **TLS** |
| Deploys and restarts | **Graceful shutdown**: stop accepting, drain, exit |
| "Why is it slow?" at 3 a.m. | **Observability**: structured logs, metrics, traces |

## Timeouts on everything

A single missing timeout is enough for a slow client to hold a connection (and its memory) forever. That is the "Slowloris" attack: open many connections and send one header byte every few seconds.

```rust
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::time::{timeout, Instant};

const HEADER_DEADLINE: Duration = Duration::from_millis(300);

async fn handle(stream: TcpStream) -> &'static str {
    let (r, mut w) = stream.into_split();
    let mut reader = BufReader::new(r);
    // One deadline for the WHOLE request head, not per line:
    // a per-line timeout still lets a client dribble one line every 299 ms forever.
    let deadline = Instant::now() + HEADER_DEADLINE;
    loop {
        let mut line = String::new();
        match tokio::time::timeout_at(deadline, reader.read_line(&mut line)).await {
            Err(_) => {
                let _ = w.write_all(b"HTTP/1.1 408 Request Timeout\r\nContent-Length: 0\r\n\r\n").await;
                return "timed out";
            }
            Ok(Ok(0)) | Ok(Err(_)) => return "closed",
            Ok(Ok(_)) if line == "\r\n" => break,
            Ok(Ok(_)) => continue,
        }
    }
    let _ = timeout(Duration::from_secs(1), w.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")).await;
    "served"
}

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;
    let server = tokio::spawn(async move {
        let mut results = vec![];
        for _ in 0..2 {
            let (s, _) = listener.accept().await.unwrap();
            results.push(handle(s).await);
        }
        results
    });

    // A normal client
    let mut good = TcpStream::connect(addr).await?;
    good.write_all(b"GET / HTTP/1.1\r\nHost: x\r\n\r\n").await?;

    // A Slowloris client: one header line every 100 ms, never finishing
    let mut slow = TcpStream::connect(addr).await?;
    tokio::spawn(async move {
        for i in 0.. {
            if slow.write_all(format!("X-Pad-{i}: a\r\n").as_bytes()).await.is_err() { break; }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    });

    println!("server results: {:?}", server.await.unwrap());
    Ok(())
}
```

## Connection limits and backpressure

Cap concurrent connections with a `Semaphore`. Acquiring the permit **before** `accept` means that at the limit, the server stops accepting, and new connections wait in the kernel's backlog instead of consuming memory in your process. That is backpressure: slowing the producer instead of buffering without bound.

```rust
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Semaphore;

const MAX_CONNECTIONS: usize = 2;

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;
    let limit = Arc::new(Semaphore::new(MAX_CONNECTIONS));

    tokio::spawn(async move {
        loop {
            // Wait for a free slot BEFORE accepting.
            let permit = limit.clone().acquire_owned().await.unwrap();
            let (mut s, _) = listener.accept().await.unwrap();
            tokio::spawn(async move {
                let _permit = permit; // released when this task ends
                tokio::time::sleep(Duration::from_millis(100)).await; // work
                let _ = s.write_all(b"done").await;
            });
        }
    });

    let start = tokio::time::Instant::now();
    let mut tasks = vec![];
    for i in 0..5 {
        tasks.push(tokio::spawn(async move {
            let mut s = TcpStream::connect(addr).await.unwrap();
            let mut buf = String::new();
            s.read_to_string(&mut buf).await.unwrap();
            (i, (start.elapsed().as_millis() + 50) / 100 * 100) // round to the nearest 100 ms
        }));
    }
    for t in tasks {
        let (i, ms) = t.await.unwrap();
        println!("client {i} finished in the ~{ms} ms wave");
    }
    Ok(())
}
```

Five clients, two at a time: they finish in three waves. Use **bounded** channels (`mpsc::channel(n)`, not `unbounded_channel`) inside the server for the same reason: a full channel makes the sender wait, which slows down whoever is producing too fast.

## Rate limiting: the token bucket

A token bucket allows short bursts but limits the average rate. The bucket holds up to `capacity` tokens and refills at `rate` per second; each request takes one token or is rejected (HTTP 429).

```rust
use std::collections::HashMap;
use std::net::IpAddr;
use std::time::{Duration, Instant};

struct TokenBucket {
    capacity: f64,
    tokens: f64,
    rate_per_sec: f64,
    last: Instant,
}

impl TokenBucket {
    fn new(capacity: f64, rate_per_sec: f64, now: Instant) -> Self {
        TokenBucket { capacity, tokens: capacity, rate_per_sec, last: now }
    }
    fn try_take(&mut self, now: Instant) -> bool {
        let elapsed = now.duration_since(self.last).as_secs_f64();
        self.tokens = (self.tokens + elapsed * self.rate_per_sec).min(self.capacity);
        self.last = now;
        if self.tokens >= 1.0 {
            self.tokens -= 1.0;
            true
        } else {
            false
        }
    }
}

struct RateLimiter {
    buckets: HashMap<IpAddr, TokenBucket>,
}

impl RateLimiter {
    fn allow(&mut self, ip: IpAddr, now: Instant) -> bool {
        self.buckets.entry(ip).or_insert_with(|| TokenBucket::new(3.0, 2.0, now)).try_take(now)
    }
}

fn main() {
    let mut rl = RateLimiter { buckets: HashMap::new() };
    let t0 = Instant::now();
    let alice: IpAddr = "10.0.0.1".parse().unwrap();
    let mallory: IpAddr = "10.0.0.66".parse().unwrap();

    // Simulated timeline (ms): mallory hammers, alice is polite.
    let events = [(0, mallory), (10, mallory), (20, mallory), (30, mallory), (40, mallory),
                  (50, alice), (600, mallory), (700, alice), (1200, mallory), (1210, mallory)];
    for (ms, ip) in events {
        let ok = rl.allow(ip, t0 + Duration::from_millis(ms));
        println!("{ms:5} ms {ip:10} -> {}", if ok { "200 OK" } else { "429 Too Many Requests" });
    }
}
```

Passing `now` in makes the limiter deterministic and easy to test; production code passes `Instant::now()`. The `governor` crate and `tower`'s rate-limit layers are ready-made versions. Remember to evict idle buckets, or the map itself becomes a memory leak an attacker can grow.

## Retries with exponential backoff and jitter

Clients of your service (and your service as a client of others) must retry failed calls, carefully:

- Retry only **idempotent** operations, or ones carrying an idempotency key.
- Wait **exponentially** longer between attempts, with a cap.
- Add **random jitter**, so a thousand clients that failed together do not retry together.
- Give up after a deadline.

```rust
use rand::RngExt;
use std::time::Duration;

fn backoff(attempt: u32, base: Duration, cap: Duration) -> Duration {
    let exp = base.saturating_mul(2u32.saturating_pow(attempt)).min(cap);
    // "Full jitter": a random wait between 0 and the exponential value
    let ms = rand::rng().random_range(0..=exp.as_millis() as u64);
    Duration::from_millis(ms)
}

// A pretend remote call that fails three times, then succeeds.
fn flaky_call(attempt: u32) -> Result<&'static str, &'static str> {
    if attempt < 3 { Err("503 Service Unavailable") } else { Ok("200 OK") }
}

fn main() {
    let (base, cap) = (Duration::from_millis(100), Duration::from_secs(5));
    for attempt in 0..6 {
        match flaky_call(attempt) {
            Ok(r) => {
                println!("attempt {attempt}: {r}");
                break;
            }
            Err(e) => {
                let wait = backoff(attempt, base, cap);
                println!("attempt {attempt}: {e}, retrying in {wait:?} (max {:?})", base * 2u32.pow(attempt));
                // std::thread::sleep(wait) or tokio::time::sleep(wait).await in real code
            }
        }
    }
}
```

## TLS

Anything crossing an untrusted network should be encrypted. With Tokio, `tokio-rustls` wraps a `TcpStream` in a TLS stream that implements the same `AsyncRead`/`AsyncWrite` traits, so the rest of your server is unchanged.

```rust norun nocheck
use std::sync::Arc;
use tokio_rustls::rustls::{pki_types::{CertificateDer, PrivateKeyDer}, ServerConfig};
use tokio_rustls::TlsAcceptor;

let certs: Vec<CertificateDer> = load_certs("cert.pem")?;
let key: PrivateKeyDer = load_key("key.pem")?;
let config = ServerConfig::builder().with_no_client_auth().with_single_cert(certs, key)?;
let acceptor = TlsAcceptor::from(Arc::new(config));

loop {
    let (tcp, _) = listener.accept().await?;
    let acceptor = acceptor.clone();
    tokio::spawn(async move {
        let tls = acceptor.accept(tcp).await?;   // the TLS handshake
        handle(tls).await                         // same handler as before
    });
}
```

Often you terminate TLS in front of your service instead (a load balancer, Caddy, nginx, or a platform such as Fly.io or Cloud Run), and the Rust service speaks plain TCP on a private network.

## Graceful shutdown

On deploy, the platform sends `SIGTERM`. A well-behaved server:

1. Stops accepting new connections (and fails its readiness check, so the load balancer stops sending traffic).
2. Tells existing connections to finish (a `watch` or `CancellationToken` from tokio-util).
3. Waits for them with a deadline (`JoinSet` plus `timeout`), then exits.

```rust norun
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::signal;
use tokio::task::JoinSet;
use tokio_util::sync::CancellationToken;

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("0.0.0.0:7878").await?;
    let token = CancellationToken::new();
    let mut conns = JoinSet::new();

    loop {
        tokio::select! {
            Ok((stream, _)) = listener.accept() => {
                let token = token.child_token();
                conns.spawn(async move {
                    tokio::select! {
                        _ = serve(stream) => {}
                        _ = token.cancelled() => { /* send a goodbye message, flush, close */ }
                    }
                });
            }
            _ = signal::ctrl_c() => break, // on Unix also listen for SIGTERM via signal::unix
        }
    }
    drop(listener);                 // 1. stop accepting
    token.cancel();                 // 2. ask connections to wrap up
    let _ = tokio::time::timeout(Duration::from_secs(10), async {
        while conns.join_next().await.is_some() {}
    }).await;                       // 3. drain with a deadline
    Ok(())
}

async fn serve(_stream: tokio::net::TcpStream) {}
```

## Observability

Use `tracing` with one **span per connection** (peer address, connection ID) and per request, so every log line carries context. Export metrics (active connections, requests per second, latency histograms, errors by kind) with the `metrics` crate or OpenTelemetry. `tokio-console` shows live task states when debugging stalls.

```rust
use tracing::{info, info_span, warn, Instrument};

async fn handle_conn() {
    info!("accepted");
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    warn!(bytes = 70_000, "request too large, rejecting");
    info!("closed");
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt().with_target(false).without_time().init();
    let mut tasks = vec![];
    for (id, peer) in [(1, "10.0.0.5:51000"), (2, "10.0.0.9:42311")] {
        let span = info_span!("conn", id, %peer);
        tasks.push(tokio::spawn(handle_conn().instrument(span))); // every event inside carries conn{id, peer}
    }
    for t in tasks {
        t.await.unwrap();
    }
}
```

## Deployment details

- **Bind address:** `127.0.0.1` is only reachable from the same machine; in containers bind `0.0.0.0` (or `[::]`).
- **Ports and config** from environment variables (`PORT`), not hard-coded.
- **File descriptor limits:** each socket is a file descriptor; raise `ulimit -n` (or `LimitNOFILE` in systemd) for many connections.
- **`SO_REUSEADDR`** (socket2, or Tokio's `TcpSocket::set_reuseaddr`) lets a restarted server bind immediately while old connections sit in TIME_WAIT.
- **TCP keepalive** (`socket2::TcpKeepalive`) detects dead peers on long idle connections, alongside your own application-level heartbeats.
- **Health endpoints:** `/healthz` (process alive) and `/readyz` (ready for traffic) for orchestrators.

:::quiz
? Why acquire a connection permit before calling `accept`?
+ At the limit, unaccepted connections wait in the kernel backlog instead of consuming memory in your process
- `accept` fails without a permit
- It makes `accept` faster
> That is backpressure: the server slows its intake instead of buffering without bound.

? Why add random jitter to retry delays?
+ So many clients that failed at the same moment do not all retry at the same moment
- To make debugging harder for attackers
- Because timers are imprecise anyway
> Synchronised retries can knock a recovering service straight back down.

? Why use one deadline for a whole HTTP request head instead of a timeout per line?
+ A client could send one line just before each per-line timeout and hold the connection forever
- Per-line timeouts are not supported by Tokio
- It uses less memory
> That slow-drip pattern is the Slowloris attack.

? What should a server do first when it receives SIGTERM?
+ Stop accepting new connections, then let in-flight work finish within a deadline
- Exit immediately
- Close all connections at once
> Graceful shutdown avoids failing requests during deploys.
:::

:::checklist
- I put timeouts on every network read, write and request, including whole-request deadlines
- I can limit concurrent connections with a semaphore and explain backpressure
- I can implement a token-bucket rate limiter per client
- I can write retries with exponential backoff, full jitter and a cap
- I know how TLS, graceful shutdown, tracing spans and deployment settings fit into a production service
:::
