---
title: Bevy: game engine
summary: Build games in pure Rust with Bevy: the App/plugin architecture, the ECS (components, resources, systems, queries, events), assets, input, UI, and a runnable game-loop sketch.
nodes: Bevy | Games | ECS
---

**Bevy** is a data-driven game engine written entirely in Rust. There is no scripting language: the same language you use to describe a game is the language the engine runs. Bevy is built around three ideas:

- an **Entity Component System (ECS)**: game state lives in plain structs (components); behavior lives in plain functions (systems) that declare what they read and write
- a **plugin architecture**: the engine itself is a stack of plugins, and your game is just another one
- **data-driven design**: assets, scenes and configuration are data the engine loads, not code you recompile

:::warning
Bevy's API churns fast. This lesson targets **Bevy 0.15+** and calls out places the API has moved recently; if something does not compile, check the version the docs are showing you. Every block here is marked `norun nocheck` — the checker and the Playground have no `bevy`, so verify examples locally against your chosen version.
:::

## Bevy vs the alternatives

| | **Bevy** | **Godot** (with gdext) | **macroquad** |
|---|---|---|---|
| Language | Rust only, no scripting | GDScript/C#; Rust via the gdext binding | Rust only |
| Model | ECS: systems over component data | Scene tree of **nodes**, signals | Thin drawing/input layer |
| Editor | None; everything is code | Full graphical editor | None; single-file friendly |
| Hot reload | Code reload (unstable, optional) | First-class | No |
| Footprint | Big compile times, many deps | External engine, external install | Tiny, compiles in seconds |
| Sweet spot | Rust-native games, learning ECS | Teams wanting an editor and tooling | Jams, toys, quick prototypes |

macroquad is what you reach for when you want a `main.rs` and a draw call; Bevy is what you reach for when you want the engine to handle scheduling, assets, input, audio and UI — and to structure your game as data.

## App and plugins

A Bevy program is an `App` with plugins added, then `run()`:

```rust norun nocheck
use bevy::prelude::*;

fn main() {
    App::new()
        .add_plugins(DefaultPlugins) // the full engine
        .insert_resource(ClearColor(Color::srgb(0.1, 0.1, 0.15)))
        .add_systems(Startup, setup)
        .add_systems(Update, (move_balls, bounce_walls))
        .run(); // consumes the app and starts the game loop
}

fn setup(mut commands: Commands) {
    commands.spawn(Camera2d);
}
```

`DefaultPlugins` is not one plugin but a **group**: each entry initializes one subsystem, each with its own settings you can override with `.set(...)`:

| Plugin in the group | What it brings |
|---|---|
| `TaskPoolPlugin` | The thread pools systems run on |
| `WindowPlugin` | OS window creation and the `Window` entity |
| `WinitPlugin` | The event loop (winit) driving everything |
| `RenderPlugin` + `CorePipelinePlugin` | The wgpu renderer and render graph |
| `ImagePlugin` | Texture formats and default samplers |
| `AssetPlugin` | The asset server and file watching |
| `AudioPlugin` | Audio output and mixer |
| `InputPlugin` | Keyboard, mouse, gamepad state |

`.set(...)` returns the group with one plugin's config replaced. (Older tutorials configure the window through `WindowPlugin::default().with_window_builder(|w| w.with_visible(false))`; 0.15+ exposes the `Window` struct directly.) Two shapes that matter for tools and servers:

```rust norun nocheck
use bevy::{app::ScheduleRunnerPlugin, prelude::*, window::WindowPlugin};

// A window, but invisible (renderer still runs — screenshots, tests)
let _ = App::new().add_plugins(DefaultPlugins.set(WindowPlugin {
    primary_window: Some(Window {
        visible: false,
        ..default()
    }),
    ..default()
}));

// Headless: no window, no renderer at all — simulation, bots, CI
let _ = App::new()
    .add_plugins(MinimalPlugins)
    .add_plugins(ScheduleRunnerPlugin::run_loop(Duration::from_secs_f64(1.0 / 60.0)));
```

`MinimalPlugins` swaps the whole stack for just scheduling and time; add back only what you need (say, `AssetPlugin`). With `primary_window: None` you keep rendering and assets but skip the OS window.

## ECS in one page

Three kinds of data, three kinds of logic:

| Concept | What it is | You define it with |
|---|---|---|
| **Entity** | An id — "a thing" | `commands.spawn(...)` |
| **Component** | Data attached to one entity | `#[derive(Component)] struct Health(u32)` |
| **Resource** | Global singleton (one per world) | `#[derive(Resource)] struct Score(u32)` |
| **System** | A function the scheduler runs | A plain `fn` with special parameter types |
| **Schedule** | When a system runs | `Startup`, `Update`, `FixedUpdate`, ... |
| **World** | The storage holding all of it | You rarely touch it directly |

Systems declare their parameters and Bevy's scheduler works out what each one touches — which is what lets it run independent systems in parallel. The common parameter types:

| Parameter | Access it gives |
|---|---|
| `Query<Data, Filter>` | Iterate over entities with certain components |
| `Res<T>` / `ResMut<T>` | Read / write a `Resource` (panics if missing) |
| `Commands` | Queue spawns/despawns, component changes |
| `EventWriter<T>` / `EventReader<T>` | Send / receive `Event` data |
| `Local<T>` | Per-system persistent state, initialized from `Default` |
| `&mut World` | Exclusive access — runs alone, nothing in parallel |

Schedules, in run order: `PreStartup`, `Startup` (once), `PreUpdate`, `Update` (every frame), `FixedUpdate` (fixed ticks, for physics), `PostUpdate`, `Last`. `PostUpdate` is where Bevy syncs `Transform` to sprites and UI.

```rust norun nocheck
use bevy::prelude::*;

#[derive(Component)]
struct Player;

#[derive(Component)]
struct Health(u32);

#[derive(Component)]
struct Velocity(Vec2);

#[derive(Resource)]
struct GameRules { gravity: f32, max_speed: f32 }

fn apply_gravity(rules: Res<GameRules>, mut movers: Query<&mut Velocity>) {
    for mut vel in &mut movers {
        vel.0.y -= rules.gravity * 0.016;
    }
}

fn hurt(health: &Health) -> bool {
    health.0 == 0
}

fn main() {
    App::new()
        .add_plugins(MinimalPlugins)
        .insert_resource(GameRules { gravity: 980.0, max_speed: 600.0 })
        .add_systems(Startup, spawn_player)
        .add_systems(FixedUpdate, apply_gravity)
        .run();
}

fn spawn_player(mut commands: Commands) {
    commands.spawn((Player, Health(100), Velocity(Vec2::ZERO)));
}
```

Nothing here is a trait object, a scene file, or a script: components are structs, systems are functions, and the scheduler wires them together.

## Queries: reading the world

`Query` is the workhorse. Its first type argument is the data you want (a tuple for several), the second an optional filter tuple:

```rust norun nocheck
use bevy::prelude::*;

#[derive(Component)] struct Player;
#[derive(Component)] struct Dead;
#[derive(Component)] struct Velocity(Vec2);
#[derive(Component)] struct Health(u32);

fn demo(
    time: Res<Time>,
    // all transforms
    mut all: Query<&mut Transform>,
    // data tuple AND filter tuple, separated by a comma
    mut movers: Query<(&mut Transform, &mut Velocity), (With<Player>, Without<Dead>)>,
    low_health: Query<&Health, Without<Dead>>,
    named: Query<(&Health, Option<&Player>)>,
    one_entity: Query<&Transform, With<Player>>,
) {
    let dt = time.delta_secs();

    // iter(): loop over every match
    for (mut transform, mut vel) in &mut movers {
        transform.translation += vel.0.extend(0.0) * dt;
    }

    // exactly one match expected — single() panics if the count isn't 1.
    // (Bevy 0.16 changed single()/single_mut() to return a Result instead.)
    if let Ok(transform) = one_entity.get_single() {
        println!("player at {:?}", transform.translation);
    }

    // get(entity): access one specific entity; Result because it may not match
    // count(0): just how many match, without borrowing anything
    let alive = low_health.iter().filter(|h| h.0 < 20).count();
    let _ = (named.iter().count(), alive);
}
```

Filters compose: `With<T>` requires the component, `Without<T>` excludes it, `Added<T>`/`Changed<T>` match components that were just added or mutated (great for "only rebuild the mesh if something moved"), and `Or<(A, B)>` matches either. The borrow checker is satisfied because conflicting accesses show up at system-creation time, not at runtime.

:::note
In 0.15, `single()` panics when the query matches zero or multiple entities; prefer `get_single()` when a wrong count is plausible. In 0.16 `single()` became fallible and `get_single()` was renamed `single()`. This is the churn the warning at the top mentioned.
:::

## Commands: changing the world from inside a system

Systems often need to *create* and *destroy* — but mutating the world mid-frame while other systems iterate it would break parallelism. So you get a `Commands` queue: requests are recorded and applied at the next sync point.

```rust norun nocheck
use bevy::prelude::*;

#[derive(Component)] struct Bullet;
#[derive(Component)] struct Enemy;
#[derive(Component)] struct Health(u32);

fn shoot(mut commands: Commands, query: Query<(Entity, &Transform), With<Enemy>>) {
    // spawn: returns an Entity id you can act on later
    let bullet = commands.spawn((Bullet, Transform::from_xyz(0.0, 0.0, 0.0))).id();

    // insert/remove components on it — including on entities from a query
    commands.entity(bullet).insert(Health(1));

    for (entity, transform) in &query {
        if transform.translation.y < -100.0 {
            // 0.15+ despawn also removes descendants; use try_despawn to ignore
            // entities that are already gone
            commands.entity(entity).despawn();
        }
    }
}

fn spawn_enemies(mut commands: Commands) {
    // spawn_batch: many plain-component entities in one queued command
    commands.spawn_batch((0..100).map(|i| (Enemy, Transform::from_xyz(i as f32, 0.0, 0.0))));
}

fn make_parent(mut commands: Commands) {
    // hierarchy: ChildOf points at the parent, Children is the reverse edge
    commands
        .spawn(Transform::from_xyz(0.0, 2.0, 0.0)) // parent
        .with_children(|parent| {
            parent.spawn(Transform::from_xyz(0.0, 0.0, -1.0)); // child
        });
    // moving the parent moves its children; despawning the parent (0.15+)
    // despawns its children too
}
```

The same `Commands` type can `insert_resource` and `remove_resource`. Everything is deferred until the schedule's apply point, so `commands.spawn(...)` inside a loop never invalidates the queries you are currently iterating.

## Events: decoupled one-shot messages

An **event** is a struct sent this frame, read next — a fire-and-forget broadcast channel with a two-frame buffer. Declare it with `#[derive(Event)]`, register it with `add_event`, and write it from one system, read it in any number of others.

```rust norun nocheck
use bevy::prelude::*;

#[derive(Event)]
struct Collision {
    a: Entity,
    b: Entity,
}

fn main() {
    App::new()
        .add_plugins(MinimalPlugins)
        .add_event::<Collision>() // registers the Event resource
        .add_systems(Update, (detect_collisions, explode_on_collision))
        .run();
}

#[derive(Component)]
struct Ball;

fn detect_collisions(
    mut writer: EventWriter<Collision>,
    query: Query<(Entity, &Transform), With<Ball>>,
) {
    for [(a, ta), (b, tb)] in query.iter_combinations() {
        if ta.translation.distance(tb.translation) < 1.0 {
            writer.send(Collision { a, b });
        }
    }
}

fn explode_on_collision(mut reader: EventReader<Collision>) {
    for Collision { a, b } in reader.read() {
        println!("boom between {a:?} and {b:?}");
        // spawn particles, play a sound, ...
    }
}
```

:::warning
Events are double-buffered and **cleared after two frames**. Read every frame — a system that skips `Update` misses events. `reader.read()` drains what this reader has not seen; `reader.clear()` drops everything pending immediately. If you need data that survives arbitrarily long, that is a resource or a component, not an event.
:::

## Assets: loading files

Assets — images, meshes, sounds, fonts, scenes — live in the `Assets<T>` storage, addressed by a **`Handle<T>`**. The **`AssetServer`** resource loads by path, asynchronously: `load` returns a handle right away, the bytes arrive in the background, and the asset appears when ready.

```rust norun nocheck
use bevy::prelude::*;

fn setup(mut commands: Commands, server: Res<AssetServer>) {
    // load() returns a weak handle immediately; the file loads in the background
    let texture: Handle<Image> = server.load("textures/ball.png");
    let font: Handle<Font> = server.load("fonts/FiraMono-subset.ttf");

    commands.spawn(Camera2d);
    commands.spawn((
        Sprite {
            image: texture.clone(),
            custom_size: Some(Vec2::splat(64.0)),
            ..default()
        },
        Transform::from_xyz(0.0, 0.0, 0.0),
    ));
    // keep the handle (it was cloned) somewhere if you need it again
}

fn watch_loads(mut events: EventReader<AssetEvent<Image>>) {
    for event in events.read() {
        match event {
            AssetEvent::LoadedWithDependencies { id } => {
                println!("texture {id:?} is ready");
            }
            AssetEvent::Modified { .. } => { /* hot-reload while running */ }
            _ => {}
        }
    }
}
```

The path is relative to your `assets/` folder (configurable via `AssetPlugin`). Handles come in two flavors: **weak** handles (what `load` returns) only *reference* an asset, while **strong** handles (from `Assets::add`, or cloning plus `.clone_weak()` to opt out) keep the asset alive — assets whose last strong handle is dropped are unloaded. With the file-watcher feature enabled, editing a texture on disk hot-reloads it in the running game.

## Input: keyboard, mouse, gamepad

Bevy pools input state into `ButtonInput<ButtonType>` resources. The pattern is always the same: `pressed` (held), `just_pressed` (went down this frame), `just_released`. For text-free gameplay logic use `just_pressed`, not `pressed` — otherwise one key tap fires once per frame.

```rust norun nocheck
use bevy::prelude::*;

fn input_demo(
    keys: Res<ButtonInput<KeyCode>>,
    mouse_buttons: Res<ButtonInput<MouseButton>>,
    windows: Query<&Window, With<PrimaryWindow>>,
    // gamepads work the same way: ButtonInput<GamepadButton>, plus axis state
    // in Res<Gamepads> / Res<Axis<GamepadAxis>>
) {
    if keys.just_pressed(KeyCode::Space) {
        println!("jump");
    }
    if keys.pressed(KeyCode::KeyD) {
        println!("moving right");
    }
    if keys.any_just_pressed([KeyCode::KeyW, KeyCode::ArrowUp]) {
        println!("up via W or arrow");
    }
    if mouse_buttons.just_pressed(MouseButton::Left) {
        // 0.15 removed Res<Windows>; query the Window entity instead
        if let Ok(window) = windows.single() {
            if let Some(pos) = window.cursor_position() {
                println!("clicked at ({:.0}, {:.0})", pos.x, pos.y);
            }
        }
    }
}
```

`cursor_position()` is in logical pixels with the origin at the top-left; convert to world coordinates with a `Camera::viewport_to_world_2d` call when you need to place objects under the cursor.

## UI: bevy_ui

`bevy_ui` is a flexbox layout engine drawn by the renderer. Layout lives on a **`Node`** component (`Val::Px`, `Val::Percent`, `Val::Vw`... units, `FlexDirection`, `JustifyContent`, `AlignItems`), appearance on `BackgroundColor`/`BorderColor`, and text on the flat `Text` component with its `TextFont` and `TextColor` companions.

:::note
Bevy 0.15 flattened the old UI bundles: `TextBundle`/`TextSection`/`TextStyle` became the `Text` + `TextFont` + `TextColor` component set, and `NodeBundle`'s `Style` struct merged into the `Node` component. Tutorials written before 0.15 use the bundle names.
:::

```rust norun nocheck
use bevy::prelude::*;

const NORMAL: Color = Color::srgb(0.15, 0.15, 0.15);
const HOVERED: Color = Color::srgb(0.25, 0.25, 0.25);

#[derive(Component)]
struct PlayButton;

fn spawn_button(mut commands: Commands) {
    commands.spawn(Camera2d);
    commands
        .spawn((
            // Node is the layout: a flex container, centered like a div
            Node {
                width: Val::Px(160.0),
                height: Val::Px(56.0),
                border: UiRect::all(Val::Px(2.0)),
                justify_content: JustifyContent::Center,
                align_items: AlignItems::Center,
                ..default()
            },
            Button,
            BorderColor(Color::BLACK),
            BackgroundColor(NORMAL),
            PlayButton,
        ))
        .with_children(|parent| {
            parent.spawn((
                Text::new("Play"),
                TextFont { font_size: 28.0, ..default() },
                TextColor(Color::WHITE),
            ));
        });
}

fn button_hover(
    mut interaction: Query<(&Interaction, &mut BackgroundColor), Changed<Interaction>, With<PlayButton>>,
) {
    for (state, mut color) in &mut interaction {
        **color = match state {
            Interaction::Pressed => HOVERED,
            Interaction::Hovered => HOVERED,
            Interaction::None => NORMAL,
        };
    }
}
```

`Interaction` is a component Bevy updates for any entity with `Button` + `Node`; pair it with `Changed<Interaction>` so the system only runs for buttons whose state actually moved, and react to `Interaction::Pressed` for clicks.

## A minimal complete game

Putting it together — a ball bouncing inside a fixed arena. This is the shape of every Bevy game: components, a `Startup` spawn, and two `FixedUpdate` systems chained so movement happens before collision:

```rust norun nocheck
use bevy::prelude::*;

const ARENA_W: f32 = 640.0;
const ARENA_H: f32 = 480.0;
const BALL: f32 = 32.0;

#[derive(Component)]
struct Velocity(Vec2);

fn main() {
    App::new()
        .add_plugins(DefaultPlugins)
        // physics at a fixed 60 Hz regardless of render framerate
        .insert_resource(Time::<Fixed>::from_hz(60.0))
        .add_systems(Startup, setup)
        .add_systems(FixedUpdate, (move_balls, bounce_walls).chain())
        .run();
}

fn setup(mut commands: Commands) {
    commands.spawn(Camera2d);
    commands.spawn((
        Sprite::from_color(Color::srgb(0.9, 0.35, 0.2), Vec2::splat(BALL)),
        Transform::from_xyz(-100.0, 50.0, 0.0),
        Velocity(Vec2::new(220.0, 160.0)),
    ));
}

fn move_balls(time: Res<Time>, mut balls: Query<(&mut Transform, &Velocity)>) {
    for (mut transform, velocity) in &mut balls {
        transform.translation += velocity.0.extend(0.0) * time.delta_secs();
    }
}

fn bounce_walls(mut balls: Query<(&mut Transform, &mut Velocity)>) {
    let max_x = ARENA_W / 2.0 - BALL / 2.0;
    let max_y = ARENA_H / 2.0 - BALL / 2.0;
    for (mut transform, mut velocity) in &mut balls {
        if transform.translation.x > max_x {
            transform.translation.x = max_x;
            velocity.0.x = -velocity.0.x;
        }
        if transform.translation.x < -max_x {
            transform.translation.x = -max_x;
            velocity.0.x = -velocity.0.x;
        }
        if transform.translation.y > max_y {
            transform.translation.y = max_y;
            velocity.0.y = -velocity.0.y;
        }
        if transform.translation.y < -max_y {
            transform.translation.y = -max_y;
            velocity.0.y = -velocity.0.y;
        }
    }
}
```

Run `cargo run` in a project with `bevy = "0.16"` (features off is fine; `default-features = false` strips editor conveniences) and a red square ricochets forever. Notice there is no game loop of your own: `App::run()` owns it, and you only contributed systems to schedules.

## Picking a 2D/game engine

| You want... | Pick |
|---|---|
| Rust-first ECS, engine-managed everything, long-term project | **Bevy** |
| An editor, scene tooling, GDScript for designers, Rust as a layer | **Godot** (gdext) |
| A single-file prototype or a game-jam entry tonight | **macroquad** |
| Simple 2D with explicit control, minimal magic, stable API | **ggez** |
| A full-featured engine fully in Rust with an in-engine editor | **fyrox** |

Bevy's costs are real: long compile times, fast-moving APIs, and no stable editor. Its payoff is that your entire game is idiomatic Rust with the best scheduler in the space.

:::exercise Score counter
Add a score to the bouncing-ball game: a `Score(u32)` **resource**, a UI `Text` node showing `Score: 0`, and a system that increments the score when Space is `just_pressed` and updates the text. Re-use the `input_demo`/UI patterns from this lesson.

```rust exercise norun nocheck
use bevy::prelude::*;

#[derive(Resource)]
struct Score(u32);

#[derive(Component)]
struct ScoreText;

fn main() {
    App::new()
        .add_plugins(DefaultPlugins)
        .insert_resource(Score(0))
        .add_systems(Startup, setup_score_ui)
        .add_systems(Update, (add_score, update_score_text))
        .run();
}

fn setup_score_ui(mut commands: Commands) {
    // 1. spawn Camera2d
    // 2. spawn a Text node "Score: 0" with TextFont/TextColor and the ScoreText marker
    // 3. increment Score on Space (add_score)
    // 4. rewrite the text when Score changes (update_score_text)
}

fn add_score(_keys: Res<ButtonInput<KeyCode>>, _mut score: ResMut<Score>) {
    // just_pressed(KeyCode::Space) => score.0 += 1
}
```

:::

:::solution
```rust solution norun nocheck

#[derive(Component)]
struct ScoreText;

fn main() {
    App::new()
        .add_plugins(DefaultPlugins)
        .insert_resource(Score(0))
        .add_systems(Startup, setup_score_ui)
        .add_systems(Update, (add_score, update_score_text))
        .run();
}

fn setup_score_ui(mut commands: Commands) {
    commands.spawn(Camera2d);
    commands.spawn((
        Text::new("Score: 0"),
        TextFont { font_size: 40.0, ..default() },
        TextColor(Color::WHITE),
        ScoreText,
    ));
}

fn add_score(keys: Res<ButtonInput<KeyCode>>, mut score: ResMut<Score>) {
    if keys.just_pressed(KeyCode::Space) {
        score.0 += 1;
    }
}

fn update_score_text(score: Res<Score>, mut texts: Query<&Text, With<ScoreText>>) {
    if score.is_changed() {
        if let Ok(mut text) = texts.single_mut() {
            **text = format!("Score: {}", score.0);
        }
    }
}
```

`Res::is_changed` keeps the rewrite off the hot path: the text is only rebuilt on frames where the resource was actually mutated. In Bevy 0.16 `single_mut()` returns a `Result` too, so the `if let Ok` already matches both.
:::

:::quiz
? How does Bevy avoid borrow-checker conflicts between systems?
+ Systems declare their accesses (Query, Res, ResMut) up front, and the scheduler runs non-conflicting systems in parallel
- All systems run on one thread in declaration order
- Components are behind a global Mutex
> The scheduler reads each system's parameter types as an access list and only parallelizes disjoint ones.

? Why is a `Commands` spawn not visible to systems running later in the same schedule?
+ Commands are queued and only applied at the next sync point between systems
- Spawns are delayed one full frame by design
- The entity exists but its components are hidden until Startup
> Deferring mutations is what lets Bevy keep iterating queries safely while you request changes.

? What happens to events that a system fails to read?
+ They are dropped after two frames — the event buffer is double-buffered and cleared
- They stay in the queue until read
- They are converted into resources
> Events are for this-frame/next-frame messaging; durable state belongs in resources or components.
:::

:::checklist
- I can assemble an `App` from plugins, override plugin config with `.set(...)`, and run headless with `MinimalPlugins`
- I can model game state with components and resources, and drive it with systems in Startup/Update/FixedUpdate
- I can write queries with data and filter tuples (`With`, `Without`, `Changed`) and use `iter`/`single`/`get` correctly
- I can mutate the world with `Commands`, build hierarchies with `ChildOf`, and decouple systems with events
- I can load assets through `AssetServer`/`Handle<T>`, read input from `ButtonInput`, and build a `bevy_ui` button and score display
:::
