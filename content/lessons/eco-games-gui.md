---
title: Game and GUI development
summary: Bevy and its entity-component-system design, lighter game libraries like macroquad, the wgpu graphics layer, and the GUI toolkits, from Tauri and egui to iced, Slint and gtk-rs.
nodes: Game Development | GUI Development | Bevy | Fyrox | ggez | macroquad | wgpu-rs | Tauri | gtk-rs | relm
---

## Game development

| Crate | What it is | Good for |
|---|---|---|
| **Bevy** | Data-driven engine built around an ECS, 2D and 3D, hot-reloading assets | Larger games, systems-heavy simulations |
| **Fyrox** | Full engine with a scene editor | Teams who want an editor-first workflow |
| **macroquad** | Tiny immediate-mode game library, runs on web and mobile | Game jams, learning, small 2D games |
| **ggez** | Lightweight 2D framework inspired by LÖVE | Simple 2D games |
| **wgpu** | Safe, portable GPU API (Vulkan, Metal, DX12, WebGPU) | Custom renderers; Bevy and many GUIs build on it |
| `rapier`, `avian` | Physics engines | Collisions and rigid bodies |

### The entity-component-system pattern

Most Rust engines favour **ECS** over deep inheritance trees (which Rust does not have anyway):

- **Entities** are IDs.
- **Components** are plain data attached to entities: `Position`, `Velocity`, `Health`.
- **Systems** are functions that run over every entity with a given set of components.

It fits the borrow checker well: each system declares exactly which components it reads and writes, so the engine can run non-conflicting systems in parallel. Here is a toy ECS in plain Rust to show the idea:

```rust
#[derive(Debug, Clone, Copy)]
struct Position(f32, f32);
#[derive(Debug, Clone, Copy)]
struct Velocity(f32, f32);
#[derive(Debug)]
struct Health(i32);

// Components stored in parallel columns; an entity is an index.
#[derive(Default)]
struct World {
    names: Vec<&'static str>,
    positions: Vec<Option<Position>>,
    velocities: Vec<Option<Velocity>>,
    healths: Vec<Option<Health>>,
}

impl World {
    fn spawn(&mut self, name: &'static str, p: Option<Position>, v: Option<Velocity>, h: Option<Health>) -> usize {
        self.names.push(name);
        self.positions.push(p);
        self.velocities.push(v);
        self.healths.push(h);
        self.names.len() - 1
    }
}

// System: everything with Position AND Velocity moves.
fn movement(world: &mut World, dt: f32) {
    for (pos, vel) in world.positions.iter_mut().zip(&world.velocities) {
        if let (Some(p), Some(v)) = (pos, vel) {
            p.0 += v.0 * dt;
            p.1 += v.1 * dt;
        }
    }
}

// System: anything below y = 0 takes damage (lava floor).
fn lava(world: &mut World) {
    for (pos, hp) in world.positions.iter().zip(world.healths.iter_mut()) {
        if let (Some(p), Some(h)) = (pos, hp) {
            if p.1 < 0.0 {
                h.0 -= 10;
            }
        }
    }
}

fn main() {
    let mut w = World::default();
    w.spawn("player", Some(Position(0.0, 2.0)), Some(Velocity(1.0, -1.0)), Some(Health(30)));
    w.spawn("rock", Some(Position(5.0, 0.0)), None, None);
    w.spawn("bird", Some(Position(0.0, 9.0)), Some(Velocity(2.0, 0.0)), Some(Health(5)));

    for frame in 1..=4 {
        movement(&mut w, 1.0);
        lava(&mut w);
        println!("frame {frame}");
        for i in 0..w.names.len() {
            println!("  {:6} {:?} {:?}", w.names[i], w.positions[i], w.healths[i]);
        }
    }
}
```

### The same in Bevy

```rust norun nocheck
use bevy::prelude::*;

#[derive(Component)] struct Velocity(Vec2);
#[derive(Component)] struct Health(i32);

fn movement(time: Res<Time>, mut q: Query<(&mut Transform, &Velocity)>) {
    for (mut t, v) in &mut q {
        t.translation += v.0.extend(0.0) * time.delta_secs();
    }
}

fn lava(mut q: Query<(&Transform, &mut Health)>) {
    for (t, mut h) in &mut q {
        if t.translation.y < 0.0 { h.0 -= 10; }
    }
}

fn setup(mut commands: Commands) {
    commands.spawn(Camera2d);
    commands.spawn((Sprite::from_color(Color::WHITE, Vec2::splat(16.0)),
                    Transform::from_xyz(0.0, 2.0, 0.0), Velocity(Vec2::new(1.0, -1.0)), Health(30)));
}

fn main() {
    App::new()
        .add_plugins(DefaultPlugins)
        .add_systems(Startup, setup)
        .add_systems(Update, (movement, lava).chain())
        .run();
}
```

`Query<(&mut Transform, &Velocity)>` is the system's declaration of what it touches; Bevy schedules systems in parallel when their queries do not conflict.

### macroquad: a whole game loop in a screen of code

```rust norun nocheck
use macroquad::prelude::*;

#[macroquad::main("Dodge")]
async fn main() {
    let mut x = screen_width() / 2.0;
    loop {
        if is_key_down(KeyCode::Left) { x -= 300.0 * get_frame_time(); }
        if is_key_down(KeyCode::Right) { x += 300.0 * get_frame_time(); }
        clear_background(BLACK);
        draw_circle(x, screen_height() - 40.0, 16.0, ORANGE);
        next_frame().await
    }
}
```

## GUI development

| Toolkit | Approach | Notes |
|---|---|---|
| **Tauri** | Web front end (HTML/JS or a Rust web framework) + Rust back end in a native webview | Small installers, desktop and mobile |
| **egui** | Immediate mode: redraw the UI from code every frame | Tools, debug panels, quick apps; runs on web too |
| **iced** | Elm architecture: state, messages, `update`, `view` | Native, type-safe, used by System76's COSMIC desktop |
| **Slint** | Declarative `.slint` markup with Rust logic | Desktop and embedded displays |
| **gtk-rs** (gtk4-rs) | Bindings to GTK 4 | Native Linux/GNOME apps |
| **relm4** | Elm-style framework on top of gtk4-rs | GTK apps with a cleaner model |
| `dioxus`, `leptos` | React-like reactive UIs | Web, desktop (webview) and mobile |

The Elm architecture used by iced and relm4 maps neatly onto Rust enums. A framework-free sketch:

```rust
#[derive(Debug, Clone)]
enum Message {
    Increment,
    Decrement,
    Reset,
}

#[derive(Default)]
struct Counter {
    value: i32,
}

impl Counter {
    fn update(&mut self, msg: Message) {
        match msg {
            Message::Increment => self.value += 1,
            Message::Decrement => self.value -= 1,
            Message::Reset => self.value = 0,
        }
    }
    // In iced, view() returns widgets; here it returns text.
    fn view(&self) -> String {
        format!("[ - ]  {}  [ + ]  [reset]", self.value)
    }
}

fn main() {
    let mut app = Counter::default();
    for msg in [Message::Increment, Message::Increment, Message::Decrement, Message::Increment, Message::Reset] {
        app.update(msg.clone());
        println!("{:<10} -> {}", format!("{msg:?}"), app.view());
    }
}
```

:::help
To choose: building a small desktop app and you know web tech? **Tauri**. A developer tool or in-game panel? **egui**. A native app with a clean architecture? **iced** or **Slint**. A GNOME app? **gtk4-rs** with **relm4**.
:::

:::quiz
? In ECS, what is a "system"?
- A struct holding game state
+ A function that runs over all entities having certain components
- The physics engine
> Systems declare the components they read and write, which enables parallel scheduling.

? Which crate is the portable GPU layer many Rust engines and GUIs build on?
+ wgpu
- egui
- Tauri
> wgpu targets Vulkan, Metal, DirectX 12 and WebGPU behind one safe API.

? How does Tauri draw its UI?
+ In the platform's native webview, with HTML/CSS/JS or a Rust web front end
- With its own GPU renderer
- With GTK widgets only
> That is why Tauri installers are small compared to Electron.
:::

:::checklist
- I can compare Bevy, Fyrox, macroquad and ggez
- I can explain entities, components and systems, and why ECS suits Rust
- I can describe immediate-mode (egui) versus Elm-style (iced, relm4) GUIs
- I can choose a GUI toolkit for a given kind of app
:::
