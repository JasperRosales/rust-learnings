---
title: Cryptography
summary: Use vetted crates, never your own primitives. Hashing with sha2, message authentication with hmac, secure randomness, password hashing with argon2, encryption with AEAD ciphers, and TLS with rustls.
nodes: Cryptography | ring | rust-crypto | sodiumoxide
---

:::error
The first rule of cryptography in any language: **do not invent or implement primitives yourself**. Use well-reviewed crates, choose high-level APIs, and follow their documentation exactly. Subtle mistakes (reused nonces, non-constant-time comparisons, weak randomness) break security completely while everything still appears to work.
:::

## The landscape

| Crate family | What it is |
|---|---|
| **RustCrypto** (`sha2`, `hmac`, `aes-gcm`, `chacha20poly1305`, `argon2`, `ed25519-dalek`...) | Pure-Rust implementations, one crate per algorithm, shared traits (`Digest`, `Mac`, `Aead`) |
| **ring** | A small, opinionated, hard-to-misuse library (BoringSSL-derived core); used by rustls historically |
| **aws-lc-rs** | AWS's FIPS-capable library with a ring-compatible API; rustls's default provider today |
| **rustls** | A modern TLS 1.2/1.3 library in Rust |
| `sodiumoxide` | Bindings to libsodium; **deprecated**, prefer RustCrypto or `dryoc` |
| `rand` / `getrandom` | Cryptographically secure random numbers from the OS |

## Hashing

A cryptographic hash turns any input into a fixed-size fingerprint. Changing one bit of input changes the output completely. Use hashes for integrity checks and content addressing, **not** for passwords (see below).

```rust
use sha2::{Digest, Sha256};

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn main() {
    println!("{}", hex(&Sha256::digest(b"hello")));
    println!("{}", hex(&Sha256::digest(b"hellp"))); // one letter changed

    // Hash data that arrives in pieces, like a file or a network stream
    let mut h = Sha256::new();
    for chunk in [&b"GET / HTTP/1.1\r\n"[..], b"Host: example.com\r\n", b"\r\n"] {
        h.update(chunk);
    }
    println!("streamed: {}", hex(&h.finalize()));
}
```

## Message authentication with HMAC

A hash proves nothing about **who** produced data: anyone can recompute it. An **HMAC** mixes in a secret key, so only key holders can produce a valid tag. This is how webhooks, API request signing and session cookies are protected.

```rust
use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;

type HmacSha256 = Hmac<Sha256>;

fn sign(key: &[u8], msg: &[u8]) -> Vec<u8> {
    let mut mac = HmacSha256::new_from_slice(key).expect("HMAC accepts any key length");
    mac.update(msg);
    mac.finalize().into_bytes().to_vec()
}

fn verify(key: &[u8], msg: &[u8], tag: &[u8]) -> bool {
    let mut mac = HmacSha256::new_from_slice(key).unwrap();
    mac.update(msg);
    mac.verify_slice(tag).is_ok() // constant-time comparison
}

fn main() {
    let key = b"server-side secret";
    let body = br#"{"event":"push","repo":"rust-learnings"}"#;
    let tag = sign(key, body);
    println!("tag: {}", tag.iter().map(|b| format!("{b:02x}")).collect::<String>());
    println!("genuine:  {}", verify(key, body, &tag));
    println!("tampered: {}", verify(key, br#"{"event":"push","repo":"evil"}"#, &tag));
    println!("wrong key: {}", verify(b"guess", body, &tag));
}
```

:::warning
Never compare secrets or tags with `==`. A normal comparison stops at the first different byte, and the timing difference leaks how many bytes matched. `verify_slice` and the `subtle` crate compare in constant time.
:::

## Secure randomness

Keys, tokens, nonces and session IDs must come from a cryptographically secure generator. `rand::rng()` is seeded from the operating system and is suitable; seeded or "fast" generators are not.

```rust
use rand::RngExt;

fn main() {
    let key: [u8; 32] = rand::random();                 // 256-bit key
    let session: String = (0..24)
        .map(|_| {
            const CHARS: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
            CHARS[rand::rng().random_range(0..CHARS.len())] as char
        })
        .collect();
    println!("key starts {:02x?}...", &key[..4]);
    println!("session token {session}");
}
```

## Passwords: slow, salted hashing

Password hashes must be **slow** and **salted**, so stolen databases cannot be cracked quickly or with precomputed tables. Use Argon2id (or scrypt, bcrypt). The result is a self-describing string that stores the algorithm, parameters and salt.

```rust norun nocheck
use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};

let salt = SaltString::generate(&mut OsRng);
let stored = Argon2::default().hash_password(b"correct horse", &salt)?.to_string();
// "$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>"

let parsed = PasswordHash::new(&stored)?;
let ok = Argon2::default().verify_password(b"correct horse", &parsed).is_ok();
```

## Encryption: use an AEAD

Modern symmetric encryption is **authenticated encryption with associated data** (AEAD): it encrypts and detects tampering in one step. AES-256-GCM and ChaCha20-Poly1305 are the standard choices. The one rule you must never break: **never reuse a nonce with the same key**.

```rust norun nocheck
use chacha20poly1305::{
    aead::{Aead, AeadCore, KeyInit, OsRng},
    ChaCha20Poly1305,
};

let key = ChaCha20Poly1305::generate_key(&mut OsRng);
let cipher = ChaCha20Poly1305::new(&key);
let nonce = ChaCha20Poly1305::generate_nonce(&mut OsRng); // 96-bit, unique per message
let ciphertext = cipher.encrypt(&nonce, b"meet at the usual socket".as_ref())?;
let plaintext = cipher.decrypt(&nonce, ciphertext.as_ref())?; // Err if modified
```

## TLS

For network traffic, do not encrypt by hand: use **TLS**. `rustls` (with `tokio-rustls` for async) gives you a TLS client or server over any TCP stream, and `reqwest`, `hyper` and `axum-server` integrate with it. Certificates come from Let's Encrypt in production and `rcgen` or `mkcert` in development.

## Which primitive for which job

| Job | Use |
|---|---|
| Detect accidental corruption | SHA-256, BLAKE3 (or CRC32 if not adversarial) |
| Prove a message came from a key holder | HMAC-SHA256 |
| Store passwords | Argon2id |
| Encrypt data | AES-256-GCM or ChaCha20-Poly1305 |
| Sign so anyone can verify | Ed25519 (`ed25519-dalek`) |
| Agree on a key over the network | X25519 (`x25519-dalek`), or just use TLS |
| Secure a connection | TLS 1.3 via rustls |

:::quiz
? Why is SHA-256 alone wrong for storing passwords?
+ It is fast, so attackers can try billions of guesses per second; password hashes must be slow and salted
- It produces outputs that are too short
- It is reversible
> Use Argon2id, which is deliberately expensive and memory-hard.

? What does an HMAC prove that a plain hash does not?
- That the data is encrypted
+ That someone holding the secret key produced the data
- That the data is new
> Anyone can compute a hash; only key holders can compute a valid HMAC.

? What is the critical rule when using AES-GCM or ChaCha20-Poly1305?
+ Never reuse a nonce with the same key
- Always use a 1024-bit key
- Encrypt twice for safety
> Nonce reuse can reveal plaintext and allow forgeries.
:::

:::checklist
- I know never to implement my own cryptographic primitives
- I can hash data with sha2 and authenticate messages with hmac, verifying in constant time
- I can generate secure random keys and tokens
- I can explain why passwords need Argon2id and encryption needs an AEAD with unique nonces
- I can pick the right primitive for a job, and use TLS for connections
:::
