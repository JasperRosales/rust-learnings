---
title: Chrono: dates and times
summary: DateTime, timezones, parsing, arithmetic, timestamps, serde, and std interop with chrono 0.4.
nodes: Chrono | DateTime
---

**Chrono** is the de facto date/time crate in Rust. It provides timezone-aware `DateTime`, naive (no-timezone) dates and times, durations, parsing, formatting, and serde integration.

## Core types at a glance

| Type | Meaning | Timezone |
|---|---|---|
| `DateTime<Utc>` | Full timestamp | UTC (zero offset) |
| `DateTime<Local>` | Full timestamp | System local time |
| `DateTime<FixedOffset>` | Full timestamp | Fixed offset from UTC |
| `NaiveDate` | Calendar date only | None |
| `NaiveTime` | Wall-clock time only | None |
| `NaiveDateTime` | Date + time, no zone | None |
| `Duration` (`chrono::Duration`) | Signed time difference | — |
| `TimeDelta` | Alias for `Duration` (since 0.4.38) | — |

`Utc`, `Local`, and `FixedOffset` implement the `TimeZone` trait. They are used as the `Tz` parameter of `DateTime<Tz>`.

## Constructing datetimes

### Now — aware types

```rust
use chrono::{DateTime, Utc, Local};

fn main() {
    let utc_now: DateTime<Utc> = Utc::now();
    let local_now: DateTime<Local> = Local::now();
    println!("utc_now   = {}", utc_now.to_rfc3339());
    println!("local_now = {}", local_now.to_rfc3339());
}
```

### Fixed datetimes — `with_ymd_and_hms`

```rust
use chrono::{DateTime, Utc, Local, FixedOffset, TimeZone};

fn main() {
    // Utc and Local return LocalResult (handles invalid combos like 2023-02-30)
    let dt_utc = Utc.with_ymd_and_hms(2024, 1, 15, 10, 30, 45).unwrap();
    println!("dt_utc = {}", dt_utc.to_rfc3339());

    // FixedOffset: east/west of UTC in seconds
    let tz = FixedOffset::east_opt(5 * 3600 + 30 * 60).unwrap(); // +05:30
    let dt_fixed = tz.with_ymd_and_hms(2024, 1, 15, 10, 30, 45).unwrap();
    println!("dt_fixed = {}", dt_fixed.to_rfc3339());

    // LocalResult can be Single, Ambiguous (DST), or None
    match Local.with_ymd_and_hms(2024, 3, 10, 2, 30, 0) {
        chrono::LocalResult::Single(dt) => println!("unique: {}", dt.to_rfc3339()),
        chrono::LocalResult::Ambiguous(earliest, latest) => {
            println!("ambiguous DST: {} / {}", earliest.to_rfc3339(), latest.to_rfc3339());
        }
        chrono::LocalResult::None => println!("invalid local time"),
    }
}
```

### Naive types — date, time, datetime without a zone

```rust
use chrono::{NaiveDate, NaiveTime, NaiveDateTime};

fn main() {
    let date = NaiveDate::from_ymd_opt(2024, 2, 29).expect("valid leap day");
    let time = NaiveTime::from_hms_opt(23, 59, 59).expect("valid time");
    let dt = date.and_time(time);           // NaiveDateTime
    let dt2 = NaiveDateTime::new(date, time); // same

    println!("date = {}", date);   // 2024-02-29
    println!("time = {}", time);   // 23:59:59
    println!("dt   = {}", dt);     // 2024-02-29 23:59:59
}
```

### Combining naive with a timezone

```rust
use chrono::{DateTime, NaiveDate, Utc, FixedOffset, TimeZone};

fn main() {
    let naive = NaiveDate::from_ymd_opt(2024, 6, 1).unwrap()
                       .and_hms_opt(12, 0, 0).unwrap();

    // Attach UTC
    let utc_dt: DateTime<Utc> = DateTime::from_naive_utc_and_offset(naive, Utc);
    println!("utc_dt = {}", utc_dt.to_rfc3339());

    // Attach a fixed offset
    let offset = FixedOffset::east_opt(2 * 3600).unwrap();
    let fixed_dt = offset.from_utc_datetime(&naive);
    println!("fixed_dt = {}", fixed_dt.to_rfc3339());
}
```

:::note
Prefer `Utc.with_ymd_and_hms(...).unwrap()` for fixed UTC timestamps. `Local` can return `Ambiguous` or `None` during DST transitions — always handle the `LocalResult`.
:::

## Parsing and formatting

### strftime-style format specifiers

| Specifier | Meaning | Example |
|---|---|---|
| `%Y` | Year (4 digits) | 2024 |
| `%m` | Month (01–12) | 01 |
| `%d` | Day of month (01–31) | 15 |
| `%H` | Hour 00–23 | 14 |
| `%M` | Minute (00–59) | 05 |
| `%S` | Second (00–59) | 09 |
| `%Z` | Timezone name (or offset) | UTC |
| `%z` | Offset `+HHMM` / `-HHMM` | +0000 |
| `%A` | Weekday name | Monday |
| `%B` | Month name | January |
| `%F` | ISO date `%Y-%m-%d` | 2024-01-15 |
| `%T` | ISO time `%H:%M:%S` | 14:05:09 |
| `%s` | Unix timestamp (seconds) | 1705327509 |

```rust
use chrono::{DateTime, Utc, NaiveDate, TimeZone};

fn main() {
    let dt = Utc.with_ymd_and_hms(2024, 1, 15, 14, 5, 9).unwrap();

    println!("custom:   {}", dt.format("%Y-%m-%d %H:%M:%S %Z"));
    println!("iso date: {}", dt.format("%F"));
    println!("iso time: {}", dt.format("%T"));
    println!("unix ts:  {}", dt.format("%s"));

    // Parsing naive date with a format string
    let parsed = NaiveDate::parse_from_str("2024-01-15", "%Y-%m-%d").unwrap();
    println!("parsed:   {}", parsed);
}
```

### RFC formats (built-in)

```rust
use chrono::{DateTime, Utc, TimeZone};

fn main() {
    let dt = Utc.with_ymd_and_hms(2024, 1, 15, 14, 5, 9).unwrap();

    // RFC3339 / ISO 8601
    println!("rfc3339:       {}", dt.to_rfc3339());
    println!("rfc3339 opts:  {}", dt.to_rfc3339_opts(chrono::SecondsFormat::Secs, true));
    // RFC2822 (email headers)
    println!("rfc2822:       {}", dt.to_rfc2822());

    // Parsing RFC3339 (returns DateTime<FixedOffset>)
    let parsed = DateTime::parse_from_rfc3339("2024-01-15T14:05:09+00:00").unwrap();
    println!("parsed rfc3339: {}", parsed);
    println!("as UTC:         {}", parsed.with_timezone(&Utc));
}
```

## Arithmetic

### Adding/subtracting `Duration` (aka `TimeDelta`)

```rust
use chrono::{DateTime, Utc, Duration, NaiveDate, TimeDelta, TimeZone};

fn main() {
    let dt = Utc.with_ymd_and_hms(2024, 1, 15, 12, 0, 0).unwrap();

    // Duration helpers
    let later = dt + Duration::days(10);
    let earlier = dt - Duration::hours(5);
    let millis = dt + Duration::milliseconds(1_500);

    println!("+10 days:   {}", later.to_rfc3339());
    println!("-5 hours:   {}", earlier.to_rfc3339());
    println!("+1.5 secs:  {}", millis.to_rfc3339());

    // Duration between two datetimes
    let dt1 = Utc.with_ymd_and_hms(2024, 1, 15, 12, 0, 0).unwrap();
    let dt2 = Utc.with_ymd_and_hms(2024, 1, 20, 14, 30, 0).unwrap();
    let diff: Duration = dt2 - dt1; // or dt1.signed_duration_since(dt2)
    println!("diff days:  {}", diff.num_days());
    println!("diff hours: {}", diff.num_hours());
    println!("diff secs:  {}", diff.num_seconds());

    // NaiveDate also has signed_duration_since
    let d1 = NaiveDate::from_ymd_opt(2024, 1, 1).unwrap();
    let d2 = NaiveDate::from_ymd_opt(2024, 1, 31).unwrap();
    println!("date diff days: {}", (d2 - d1).num_days());
}
```

### Calendar months — `Months` (panics on invalid dates)

```rust
use chrono::{DateTime, Utc, Months, TimeZone};

fn main() {
    let dt = Utc.with_ymd_and_hms(2024, 1, 31, 12, 0, 0).unwrap();

    // This panics: Jan 31 + 1 month -> Feb 31 (invalid)
    // let _ = dt + Months::new(1);

    // Use checked_add_months / checked_sub_months
    match dt.checked_add_months(Months::new(1)) {
        Some(next) => println!("next month: {}", next.to_rfc3339()),
        None => println!("invalid date for +1 month"),
    }
    match dt.checked_sub_months(Months::new(1)) {
        Some(prev) => println!("prev month: {}", prev.to_rfc3339()),
        None => println!("invalid date for -1 month"),
    }
}
```

:::warning
`DateTime + Months::new(n)` **panics** if the resulting day doesn't exist (e.g., Jan 31 + 1 month). Always use `checked_add_months` / `checked_sub_months` which return `Option`.
:::

## Timezones

### Converting between zones

```rust
use chrono::{DateTime, Utc, Local, FixedOffset, TimeZone};

fn main() {
    let utc = Utc.with_ymd_and_hms(2024, 6, 15, 12, 0, 0).unwrap();

    // To FixedOffset (+02:00)
    let offset = FixedOffset::east_opt(2 * 3600).unwrap();
    let fixed = utc.with_timezone(&offset);
    println!("fixed:  {}", fixed.to_rfc3339());

    // To Local (system zone)
    let local = utc.with_timezone(&Local);
    println!("local:  {}", local.to_rfc3339());

    // Back to UTC
    let back = fixed.with_timezone(&Utc);
    println!("back:   {}", back.to_rfc3339());

    // TimeZone trait: from_utc_datetime / from_local_datetime
    let from_utc = offset.from_utc_datetime(&utc.naive_utc());
    println!("from_utc: {}", from_utc.to_rfc3339());
}
```

### Creating `FixedOffset`

```rust
use chrono::FixedOffset;

fn main() {
    // east_opt / west_opt take offset in SECONDS
    let plus5_30 = FixedOffset::east_opt(5 * 3600 + 30 * 60).unwrap();
    let minus8 = FixedOffset::west_opt(8 * 3600).unwrap();

    println!("+05:30 = {}", plus5_30);
    println!("-08:00 = {}", minus8);

    // From hours/minutes directly
    let tz = FixedOffset::east_opt(3 * 3600).unwrap(); // +03:00
    println!("+03:00 = {}", tz);
}
```

## Timestamps (Unix time)

```rust
use chrono::{DateTime, Utc, TimeZone};

fn main() {
    let dt = Utc.with_ymd_and_hms(2024, 1, 15, 14, 5, 9).unwrap();

    // Seconds since epoch
    println!("timestamp secs:  {}", dt.timestamp());
    // Milliseconds since epoch
    println!("timestamp millis: {}", dt.timestamp_millis());

    // Reconstruct from timestamp (seconds, nanoseconds)
    let from_secs = DateTime::from_timestamp(1705327509, 0).unwrap();
    println!("from secs:       {}", from_secs.to_rfc3339());

    let from_ms = DateTime::from_timestamp(1705327509, 500_000_000).unwrap();
    println!("from ms (nanos): {}", from_ms.to_rfc3339());

    // Out of range returns None
    println!("out of range:    {:?}", DateTime::from_timestamp(i64::MAX, 0));
}
```

## Serde integration

Enable the `serde` feature on `chrono` and `derive` on `serde`:

```toml
# Cargo.toml
[dependencies]
chrono = { version = "0.4", features = ["serde"] }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
```

By default, `DateTime<Utc>` serializes as an RFC 3339 string. The `chrono::serde` module provides Unix-timestamp formats: `ts_seconds`, `ts_milliseconds`, and `_option` variants (e.g. `ts_seconds_option`) for `Option<DateTime<Utc>>`.

```rust
use chrono::{DateTime, TimeZone, Utc};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Debug, PartialEq)]
struct Event {
    name: String,
    // default: RFC 3339 string
    created_at: DateTime<Utc>,
    // explicit: Unix timestamp in whole seconds
    #[serde(with = "chrono::serde::ts_seconds")]
    happens_at: DateTime<Utc>,
}

#[test]
fn roundtrips_through_json() {
    let dt = Utc.with_ymd_and_hms(2024, 1, 15, 14, 5, 9).unwrap();
    let event = Event {
        name: "launch".to_string(),
        created_at: dt,
        happens_at: dt,
    };

    let json = serde_json::to_string(&event).unwrap();
    println!("json: {json}");
    // {"name":"launch","created_at":"2024-01-15T14:05:09Z","happens_at":1705327509}

    let back: Event = serde_json::from_str(&json).unwrap();
    assert_eq!(back, event);
}
```

## Std interop

### `SystemTime` ↔ `DateTime<Utc>`

```rust
use chrono::{DateTime, Utc, TimeZone};
use std::time::SystemTime;

fn main() {
    let dt = Utc.with_ymd_and_hms(2024, 1, 15, 14, 5, 9).unwrap();

    // DateTime -> SystemTime
    let sys: SystemTime = dt.into();
    println!("system: {:?}", sys);

    // SystemTime -> DateTime<Utc>
    let back: DateTime<Utc> = sys.into();
    println!("back:   {}", back.to_rfc3339());
}
```

### `Instant` — measuring elapsed time (not calendar)

```rust
use std::time::{Duration, Instant};

fn main() {
    let start = Instant::now();
    std::thread::sleep(Duration::from_millis(50));
    let elapsed = start.elapsed();
    println!("elapsed: {:.2?}", elapsed); // ~50ms
}
```

:::note
Use `Instant` (or `tokio::time::Instant`) for timeouts, benchmarks, and intervals. `DateTime`/`SystemTime` are for **calendar** time — they can jump backwards (NTP, DST, leap seconds).
:::

## Common gotchas

| Gotcha | Why it bites | Fix |
|---|---|---|
| `NaiveDateTime` vs `DateTime<Tz>` | Naive has no zone; comparing or formatting assumes local | Attach a zone with `TimeZone::from_utc_datetime` or `.with_timezone()` |
| `LocalResult::Ambiguous` / `None` | DST transitions create duplicate or missing local times | Match on `LocalResult`; store UTC instead |
| `DateTime + Months::new(n)` panics | Jan 31 + 1 month → Feb 31 (invalid) | Use `checked_add_months` / `checked_sub_months` |
| `Duration` vs `std::time::Duration` | Different types; `chrono::Duration` is signed, larger range | Use `chrono::Duration` for calendar math, `std::time::Duration` for `Instant` |
| `timestamp()` truncates | Returns whole seconds; loses sub-second precision | Use `timestamp_millis()` / `timestamp_nanos()` / `timestamp_subsec_*()` |

---

:::exercise Meeting scheduler
Parse two RFC3339 strings (`start`, `end`) into `DateTime<Utc>`. If `end` is before `start`, return an error. Otherwise add a 15-minute buffer before and after (`Duration::minutes(15)` — month arithmetic doesn't apply here) and return the buffered `(start, end)` pair as a `Result`, mapping any parse failure to a `String` error.

```rust exercise norun
use chrono::{DateTime, Duration, Utc};

fn schedule(start_rfc: &str, end_rfc: &str) -> Result<(DateTime<Utc>, DateTime<Utc>), String> {
    // Parse both, validate end >= start, add the buffer, return the pair
    todo!()
}

fn main() {}
```

```rust solution
use chrono::{DateTime, Duration, Utc};

fn schedule(start_rfc: &str, end_rfc: &str) -> Result<(DateTime<Utc>, DateTime<Utc>), String> {
    let start = DateTime::parse_from_rfc3339(start_rfc)
        .map_err(|e| format!("invalid start: {e}"))?
        .with_timezone(&Utc);
    let end = DateTime::parse_from_rfc3339(end_rfc)
        .map_err(|e| format!("invalid end: {e}"))?
        .with_timezone(&Utc);

    if end < start {
        return Err("end before start".into());
    }

    let buffer = Duration::minutes(15);
    Ok((start - buffer, end + buffer))
}

fn main() {
    let (buf_start, buf_end) = schedule(
        "2024-06-15T10:00:00Z",
        "2024-06-15T11:00:00Z",
    ).unwrap();
    println!("buffered start: {}", buf_start.to_rfc3339());
    println!("buffered end:   {}", buf_end.to_rfc3339());
}
```
:::

:::quiz
? What does `Utc.with_ymd_and_hms(2024, 2, 30, 12, 0, 0)` return?
+ `LocalResult::None` (Feb 30 doesn't exist)
- `LocalResult::Single(...)` with a valid datetime
- A `DateTime<Utc>` directly
> `with_ymd_and_hms` returns `LocalResult` which is `None` for invalid calendar dates.

? Which method safely adds calendar months without panicking on Jan 31 + 1 month?
+ `checked_add_months(Months::new(1))`
- `Duration::days(31)`
- `+ Months::new(1)`
> `DateTime + Months` panics on invalid dates; `checked_add_months` returns `Option`.

? How do you serialize a `DateTime<Utc>` as a Unix timestamp (seconds) with serde?
+ `#[serde(with = "chrono::serde::ts_seconds")]`
- `#[serde(serialize_with = "timestamp")]`
- Default serialization already does this
> The `ts_seconds` module (and `ts_milliseconds`, `ts_seconds_option`) provide the common timestamp formats.
:::

:::checklist
- I can construct `DateTime<Utc>`, `DateTime<Local>`, `FixedOffset`, and naive types correctly
- I can parse and format with strftime, RFC3339, and RFC2822
- I can do calendar arithmetic with `Duration` and `Months` (using `checked_*` variants)
- I can convert between timezones with `with_timezone` and the `TimeZone` trait
- I can round-trip `DateTime<Utc>` through serde (RFC3339 or timestamp)
- I know when to use `Instant` vs `DateTime`/`SystemTime`
:::