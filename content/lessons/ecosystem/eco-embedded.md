---
title: Embedded and systems programming
summary: Rust without an operating system. no_std and core, the embedded-hal traits that make drivers portable, peripheral access crates, async firmware with Embassy, flashing with probe-rs, plus rppal and nalgebra for Raspberry Pi and maths.
nodes: Embedded and Systems | embedded-hal | rppal | nalgebra
---

Rust reaches down to microcontrollers with a few kilobytes of RAM: no garbage collector, no runtime, and memory safety where a stray pointer would otherwise corrupt hardware registers.

## no_std: the layers of the standard library

| Crate | Needs | Gives you |
|---|---|---|
| `core` | Nothing | Primitive types, `Option`, `Result`, iterators, slices, `fmt`, atomics |
| `alloc` | A heap allocator | `Vec`, `String`, `Box`, `Rc`, `BTreeMap` |
| `std` | An operating system | Files, threads, networking, `HashMap`, time |

Firmware declares `#![no_std]` and uses only `core` (and optionally `alloc`). Everything you have learned about ownership, traits, enums and iterators still works; only OS services disappear.

```rust norun nocheck
#![no_std]
#![no_main]

use cortex_m_rt::entry;
use panic_halt as _; // what to do on panic: halt the core

#[entry]
fn main() -> ! {
    let dp = stm32f4xx_hal::pac::Peripherals::take().unwrap();
    let gpioa = dp.GPIOA.split();
    let mut led = gpioa.pa5.into_push_pull_output();
    loop {
        led.toggle();
        cortex_m::asm::delay(8_000_000);
    }
}
```

## The layers of an embedded project

1. **PAC** (peripheral access crate): generated from the chip vendor's SVD file; one safe-ish register API per chip.
2. **HAL** (hardware abstraction layer): friendly drivers for GPIO, SPI, I2C, UART on one chip family (`stm32f4xx-hal`, `rp235x-hal`, `esp-hal`, `nrf-hal`).
3. **embedded-hal**: a set of **traits** (`OutputPin`, `SpiBus`, `I2c`, `DelayNs`) that every HAL implements.
4. **Drivers** for sensors and displays, written against those traits, so one driver works on every chip.

That last point is the payoff of traits from earlier lessons. A temperature-sensor driver written once runs on an STM32, an RP2040 and an ESP32. You can even test it on your PC with a mock:

```rust
// A cut-down version of the embedded-hal I2c trait
trait I2c {
    type Error: core::fmt::Debug;
    fn write_read(&mut self, addr: u8, write: &[u8], read: &mut [u8]) -> Result<(), Self::Error>;
}

// A driver that works with ANY I2c implementation
struct Tmp102<I: I2c> {
    bus: I,
    addr: u8,
}

impl<I: I2c> Tmp102<I> {
    fn new(bus: I) -> Self {
        Tmp102 { bus, addr: 0x48 }
    }
    fn celsius(&mut self) -> Result<f32, I::Error> {
        let mut buf = [0u8; 2];
        self.bus.write_read(self.addr, &[0x00], &mut buf)?; // register 0: temperature
        let raw = i16::from_be_bytes(buf) >> 4;              // 12-bit two's complement
        Ok(raw as f32 * 0.0625)
    }
}

// On a PC: a fake bus that returns canned bytes
struct MockBus {
    reply: [u8; 2],
    log: Vec<(u8, Vec<u8>)>,
}

impl I2c for MockBus {
    type Error = ();
    fn write_read(&mut self, addr: u8, write: &[u8], read: &mut [u8]) -> Result<(), ()> {
        self.log.push((addr, write.to_vec()));
        read.copy_from_slice(&self.reply);
        Ok(())
    }
}

fn main() {
    // 0x1910 >> 4 = 0x191 = 401 * 0.0625 = 25.06 C
    let mut sensor = Tmp102::new(MockBus { reply: [0x19, 0x10], log: vec![] });
    println!("{:.2} C", sensor.celsius().unwrap());

    // Negative temperature: 0xE70 (12-bit) = -400 * 0.0625 = -25 C
    let mut cold = Tmp102::new(MockBus { reply: [0xE7, 0x00], log: vec![] });
    println!("{:.2} C", cold.celsius().unwrap());
    println!("bus log: {:?}", sensor.bus.log);
}
```

## Talking to hardware registers safely

Registers are memory addresses with side effects. Rust wraps them in types so each field can only be written with valid values. The pattern underneath is `volatile` reads and writes through raw pointers, hidden behind a safe API:

```rust
// Simulated register so this runs anywhere; on hardware the address is fixed.
struct Gpio {
    reg: u32, // bit n = pin n output level
}

impl Gpio {
    fn set_high(&mut self, pin: u8) {
        assert!(pin < 32);
        let p = &mut self.reg as *mut u32;
        unsafe { p.write_volatile(p.read_volatile() | (1 << pin)) };
    }
    fn set_low(&mut self, pin: u8) {
        assert!(pin < 32);
        let p = &mut self.reg as *mut u32;
        unsafe { p.write_volatile(p.read_volatile() & !(1 << pin)) };
    }
}

fn main() {
    let mut gpio = Gpio { reg: 0 };
    gpio.set_high(5);
    gpio.set_high(0);
    gpio.set_low(5);
    println!("{:032b}", gpio.reg);
}
```

Ownership also models hardware: `Peripherals::take()` returns `Some` only once, so two parts of the program cannot both own the same UART. Typestate (from the type-level lesson) stops you reading from a pin configured as an output.

## Async firmware: Embassy

**Embassy** brings async/await to microcontrollers with no heap and no RTOS. Each `async` task is a state machine the compiler sizes at build time, and the executor sleeps the CPU until an interrupt wakes a task.

```rust norun nocheck
#[embassy_executor::main]
async fn main(spawner: Spawner) {
    let p = embassy_rp::init(Default::default());
    let led = Output::new(p.PIN_25, Level::Low);
    spawner.spawn(blink(led)).unwrap();
}

#[embassy_executor::task]
async fn blink(mut led: Output<'static>) {
    loop {
        led.toggle();
        Timer::after_millis(500).await; // CPU sleeps here
    }
}
```

`embassy-net` adds a TCP/IP stack, so the socket concepts from the networking track carry over to a Wi-Fi microcontroller.

## Tools and other crates

| Tool or crate | Purpose |
|---|---|
| `probe-rs` / `cargo embed` | Flash and debug over SWD/JTAG, with `defmt` logging |
| `defmt` | Tiny, deferred-formatting logs for constrained devices |
| `RTIC` | Interrupt-driven concurrency framework with compile-time scheduling |
| `heapless` | `Vec`, `String`, queues with fixed capacity and no allocator |
| **rppal** | GPIO, I2C, SPI, PWM and UART on a Raspberry Pi running Linux |
| **nalgebra** | Linear algebra (vectors, matrices, transforms) for robotics, graphics, physics; works in `no_std` |

```rust norun nocheck
// rppal on a Raspberry Pi (Linux, so std is available)
use rppal::gpio::Gpio;
let mut pin = Gpio::new()?.get(23)?.into_output();
pin.set_high();
```

:::quiz
? What does `#![no_std]` remove?
+ The `std` crate and its OS-dependent parts; `core` remains
- All of Rust's standard types including `Option`
- The borrow checker
> `core` has no OS requirements, so it works on bare metal.

? Why do embedded drivers depend on `embedded-hal` traits instead of a specific chip's HAL?
+ So one driver works on every chip whose HAL implements the traits
- Traits run faster on microcontrollers
- Chip HALs cannot be used by libraries
> It is the same dependency-injection idea as mocking with traits.

? What is Embassy?
- A GUI toolkit
+ An async/await framework and executor for microcontrollers
- A Raspberry Pi GPIO library
> Async tasks become fixed-size state machines, so no heap is needed.
:::

:::checklist
- I can explain `core`, `alloc` and `std`, and what `#![no_std]` means
- I can describe the PAC, HAL, embedded-hal and driver layers
- I can write a hardware driver generic over a trait and test it with a mock bus
- I know what Embassy, probe-rs, defmt, rppal and nalgebra are for
:::
