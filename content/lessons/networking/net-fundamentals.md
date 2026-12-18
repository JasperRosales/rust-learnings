---
title: Networking fundamentals
summary: Before writing socket code, know what it rides on. The layers of a network, IP addresses and ports, what a socket really is, DNS, and the std::net types Rust uses for all of them.
nodes: Networking | IP addresses and ports | Sockets
---

This track builds network programs from the ground up: raw TCP and UDP sockets first, then non-blocking I/O, async with Tokio, an HTTP server written by hand, protocol design, production concerns, and finally a multi-room chat server. Every example runs: servers and clients start inside one program and talk over the **loopback** interface (`127.0.0.1`), which works right here in the browser through the Playground.

## The layers

Networking is built in layers. Each layer only talks to the ones directly above and below it, and wraps what it is given in its own header. When your program writes bytes to a socket, the operating system does the rest:

| Layer | Unit | Addresses by | Who handles it | Examples |
|---|---|---|---|---|
| Application | Messages | Whatever the protocol says | **Your program** | HTTP, DNS, SSH, your own protocol |
| Transport | Segments / datagrams | **Port** (16-bit number) | OS kernel | TCP, UDP, QUIC (over UDP) |
| Network | Packets | **IP address** | OS kernel, routers | IPv4, IPv6 |
| Link | Frames | MAC address | Driver, network card, switches | Ethernet, Wi-Fi |

Step through what happens to one `write_all` call:

::viz[net-layers]

As a Rust programmer using `std::net`, you work at the boundary between the application and transport layers. You choose TCP or UDP, an address and a port, and you read and write bytes. Everything below is the kernel's job.

## IP addresses

An **IP address** identifies a network interface on a host. IPv4 addresses are 32 bits, usually written as four decimal bytes (`192.168.1.20`). IPv6 addresses are 128 bits, written as eight groups of hex (`2001:db8::1`, where `::` stands for a run of zeros).

Rust has a type for each, and `IpAddr` for "either":

```rust
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

fn main() {
    let home = Ipv4Addr::new(127, 0, 0, 1);
    let lan: Ipv4Addr = "192.168.1.20".parse().unwrap();
    let v6: Ipv6Addr = "2001:db8::1".parse().unwrap();

    println!("{home} loopback? {}", home.is_loopback());
    println!("{lan} private? {}", lan.is_private());
    println!("{v6} has segments {:x?}", v6.segments());
    println!("{lan} as a u32: {}", u32::from(lan));
    println!("octets: {:?}", lan.octets());

    for text in ["10.0.0.7", "::1", "256.1.1.1", "localhost"] {
        match text.parse::<IpAddr>() {
            Ok(ip) => println!("{text:10} -> {ip} (v4? {}, loopback? {})", ip.is_ipv4(), ip.is_loopback()),
            Err(e) => println!("{text:10} -> error: {e}"),
        }
    }
}
```

Note that `"localhost"` is not an IP address; it is a **name** that has to be resolved (see DNS below).

### Special addresses worth knowing

| Address | Meaning |
|---|---|
| `127.0.0.1`, `::1` | **Loopback**: this machine. Traffic never leaves the host. |
| `0.0.0.0`, `::` | **Unspecified**: when binding a server, "every interface on this machine" |
| `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` | **Private** ranges used inside home and office networks, behind NAT |
| `255.255.255.255` | Broadcast to the local network (UDP only) |
| `224.0.0.0/4`, `ff00::/8` | Multicast groups |

### Subnets and CIDR

`192.168.1.0/24` means "the first 24 bits are the network, the remaining 8 bits number hosts". Checking whether an address is inside a subnet is just bit masking:

```rust
use std::net::Ipv4Addr;

fn in_subnet(ip: Ipv4Addr, network: Ipv4Addr, prefix: u32) -> bool {
    let mask = if prefix == 0 { 0 } else { u32::MAX << (32 - prefix) };
    (u32::from(ip) & mask) == (u32::from(network) & mask)
}

fn main() {
    let net = Ipv4Addr::new(192, 168, 1, 0);
    for ip in ["192.168.1.20", "192.168.2.20", "10.1.2.3"] {
        let ip: Ipv4Addr = ip.parse().unwrap();
        println!("{ip:14} in 192.168.1.0/24? {}", in_subnet(ip, net, 24));
    }
    let mask = u32::MAX << 8;
    println!("/24 mask = {} = {mask:032b}", Ipv4Addr::from(mask));
}
```

## Ports

One machine runs many network programs at once. A **port** (a `u16`, 0 to 65535) says which program a segment is for. Servers listen on a well-known port; clients get a random **ephemeral** port from the OS for each connection.

| Range | Use |
|---|---|
| 0 | "Any free port, please" when binding (the OS picks one) |
| 1 to 1023 | Well-known services; binding usually needs admin rights (80 HTTP, 443 HTTPS, 22 SSH, 53 DNS) |
| 1024 to 49151 | Registered services (5432 PostgreSQL, 6379 Redis, 8080 alt HTTP) |
| 49152 to 65535 | Ephemeral ports for the client side of connections |

An IP address plus a port is a **socket address**. Rust's `SocketAddr` holds either a `SocketAddrV4` or a `SocketAddrV6`:

```rust
use std::net::{IpAddr, Ipv4Addr, SocketAddr};

fn main() {
    let a: SocketAddr = "127.0.0.1:7878".parse().unwrap();
    let b = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 8080);
    let c: SocketAddr = "[::1]:443".parse().unwrap(); // IPv6 needs brackets

    for addr in [a, b, c] {
        println!("{addr:16} ip={:10} port={:5} v6? {}", addr.ip().to_string(), addr.port(), addr.is_ipv6());
    }
}
```

A TCP **connection** is identified by four values: client IP, client port, server IP, server port. That is how one server port (say 443) can hold thousands of connections at once: each has a different client address or port.

## What is a socket?

A **socket** is the operating system's handle for one endpoint of network communication. Under the hood it is a file descriptor (Unix) or a `SOCKET` handle (Windows), plus kernel buffers for data waiting to be sent or read. Rust wraps it in owned types that close it automatically when dropped:

| Type | Protocol | Role |
|---|---|---|
| `std::net::TcpListener` | TCP | Server: waits for connections, `accept()` yields a `TcpStream` per client |
| `std::net::TcpStream` | TCP | One connection: a reliable, ordered, two-way **byte stream** |
| `std::net::UdpSocket` | UDP | Sends and receives independent **datagrams**, no connection |

The OS calls behind them are the classic BSD socket API (`socket`, `bind`, `listen`, `accept`, `connect`, `send`, `recv`, `close`), the same in every language. Rust just makes them safe: no forgotten `close`, no use after close, and errors as `io::Result`.

## TCP or UDP?

| | TCP | UDP |
|---|---|---|
| Connection | Yes: handshake first | No: just send |
| Delivery | Reliable: lost data is retransmitted | Best effort: datagrams may be lost |
| Order | Bytes arrive in order | Datagrams may arrive out of order or twice |
| Boundaries | None: a stream of bytes | Each datagram arrives whole or not at all |
| Flow and congestion control | Yes | No (your job) |
| Used by | HTTP/1.1 and 2, SSH, databases, email | DNS, games, voice/video, QUIC (HTTP/3) |

The next lessons cover TCP in depth, then UDP.

## DNS: names to addresses

Computers connect to IP addresses; people use names. **DNS** resolves names like `example.com` to addresses. In Rust, anything that implements `ToSocketAddrs` can be passed to `connect` or `bind`: a `SocketAddr`, an `(ip, port)` tuple, or a `"host:port"` string, which is resolved through the system resolver (including `/etc/hosts`).

```rust
use std::net::{SocketAddr, ToSocketAddrs};

fn main() -> std::io::Result<()> {
    // A name can resolve to several addresses, IPv4 and IPv6.
    for addr in "localhost:7878".to_socket_addrs()? {
        println!("localhost -> {addr}");
    }

    // Tuples and SocketAddr values are already resolved.
    let v: Vec<SocketAddr> = ("127.0.0.1", 80).to_socket_addrs()?.collect();
    println!("{v:?}");

    // Failure is an io::Error, like any other network error.
    match "no-such-host.invalid:80".to_socket_addrs() {
        Ok(mut it) => println!("resolved? {:?}", it.next()),
        Err(e) => println!("lookup failed: {e}"),
    }
    Ok(())
}
```

:::note
`to_socket_addrs` **blocks** while it asks the resolver. In async code use `tokio::net::lookup_host`, or the `hickory-resolver` crate for full control over DNS.
:::

## Seeing your network from the terminal

| Command | Shows |
|---|---|
| `ip addr` (Linux), `ipconfig` (Windows), `ifconfig` (macOS) | Your interfaces and IP addresses |
| `ss -tlnp` (Linux), `netstat -an` | Listening sockets and open connections |
| `dig example.com`, `nslookup example.com` | DNS answers |
| `ping`, `traceroute` / `tracert` | Reachability and the route packets take |
| `nc -l 7878` and `nc 127.0.0.1 7878` | A raw TCP server and client in one line each |

:::exercise Classify addresses
Write `classify(addr: &str) -> String` that parses a socket address and reports: IPv4 or IPv6, whether it is loopback, private (IPv4 only), or unspecified, and whether its port is well-known (below 1024), ephemeral (49152 and up), or other. Return an error message for invalid input.

```rust exercise panics
fn classify(addr: &str) -> String {
    todo!()
}

fn main() {
    for a in ["127.0.0.1:22", "192.168.0.10:8080", "[::1]:50000", "0.0.0.0:80", "8.8.8.8:53", "nope"] {
        println!("{a:20} {}", classify(a));
    }
}
```

```rust solution
use std::net::{IpAddr, SocketAddr};

fn classify(addr: &str) -> String {
    let sa: SocketAddr = match addr.parse() {
        Ok(sa) => sa,
        Err(e) => return format!("invalid: {e}"),
    };
    let family = if sa.is_ipv4() { "IPv4" } else { "IPv6" };
    let scope = match sa.ip() {
        ip if ip.is_loopback() => "loopback",
        ip if ip.is_unspecified() => "unspecified (all interfaces)",
        IpAddr::V4(v4) if v4.is_private() => "private",
        _ => "public",
    };
    let port = match sa.port() {
        0..=1023 => "well-known port",
        49152.. => "ephemeral port",
        _ => "registered port",
    };
    format!("{family}, {scope}, {port}")
}

fn main() {
    for a in ["127.0.0.1:22", "192.168.0.10:8080", "[::1]:50000", "0.0.0.0:80", "8.8.8.8:53", "nope"] {
        println!("{a:20} {}", classify(a));
    }
}
```
:::

:::quiz
? Which layer do ports belong to?
- Network (IP)
+ Transport (TCP and UDP)
- Link (Ethernet)
> IP addresses find the machine; ports find the program on it.

? A server binds to `0.0.0.0:8080`. What does that mean?
+ Listen on port 8080 on every network interface of the machine
- Listen on no interface until a client connects
- Connect to any machine on port 8080
> Binding `127.0.0.1` instead would accept only local connections.

? How can one server port hold thousands of TCP connections at once?
+ Each connection is identified by client IP, client port, server IP and server port together
- Each connection gets its own server port automatically
- TCP multiplexes them over one connection
> The server port is shared; the client side of the four values differs.

? What does `"example.com:80".to_socket_addrs()` do?
- Parses the string without any network access
+ Resolves the name through the system resolver, possibly to several addresses
- Opens a connection
> It may block while DNS answers, and it can fail.
:::

:::checklist
- I can name the four network layers and what each one adds
- I can parse and inspect `Ipv4Addr`, `Ipv6Addr`, `IpAddr` and `SocketAddr`
- I know the special addresses: loopback, unspecified, private ranges
- I can explain ports, ephemeral ports and the four values identifying a TCP connection
- I can explain what a socket is and resolve names with `ToSocketAddrs`
:::
