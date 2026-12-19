# THE VOID

A first-person 3D cosmic sandbox in an unknown artificial universe. You wake on the Threshold with a gravity well in one hand and a resonance sensor in the other. Shape matter, attune what the builders left behind, and cross the rifts into three other dimensions.

Everything is generated in code: geometry, textures (there are none), and sound. There are no image, model, music or sound files in this project.

Built with **Three.js**, **TypeScript**, **Vite**, the **Web Audio API** and plain **CSS**. Saves live in `localStorage`.

## Screenshots

| | |
| --- | --- |
| ![Origin Core on the Threshold](docs/screenshots/origin-core.png) | ![Crimson Reach](docs/screenshots/crimson-reach.png) |
| ![Violet Lattice](docs/screenshots/violet-lattice.png) | ![Cyan Fold](docs/screenshots/cyan-fold.png) |
| ![Discovery journal](docs/screenshots/journal.png) | ![Settings](docs/screenshots/settings.png) |

Captured from the running dev build in Chromium with software WebGL at reduced resolution.

---

## Quick start

Requirements: Node.js 20 or newer (tested on Node 24) and a WebGL2-capable browser.

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-checks, then writes dist/
npm run preview    # serves dist/ on http://localhost:4173
npm run typecheck  # tsc --noEmit only
```

Dependencies are deliberately few: `three` at runtime, plus `vite` and `typescript` for development.

---

## Controls

| Action | Default key |
| --- | --- |
| Move | `W` `A` `S` `D` |
| Sprint | `L-Shift` |
| Jump | `Space` |
| Look | Mouse (click the view to lock the pointer) |
| Use ability / open gravity field | Left mouse button (hold for gravity and harvest) |
| Interact (attune, listen, enter a rift) | `E` |
| Cycle ability | `Q` (`Shift+Q` cycles backward) |
| Cycle gravity mode (attract / repel / orbit) | `R` |
| Gravity force up / down | `X` / `Z` |
| Field radius up / down | `V` / `C` |
| Discovery journal | `J` (toggles) |
| Pause / back / close | `Esc` |

All of these keys except `Esc` and the mouse can be rebound in Settings. Mouse 1 is always "use ability". Audio starts on your first click or key press; browsers do not allow sound before a user gesture.

---

## What you can do

### Gravity well (`G-01`)
Hold the left mouse button to open a field at the point you are aiming at. The field applies real accelerations to every matter body in range.

- **Attract** pulls bodies toward the field centre.
- **Repel** pushes them away and lifts them slightly.
- **Orbit** (unlocked by attuning the Origin Core) steers bodies into a tangential path.

Force (`10–60`) and radius (`4–22 m`) are adjustable on the fly. The field costs 5 energy per second. Keep a dormant body inside the field for about a second and it becomes **resonant**: it changes colour, is stored in your save, and pays back +6 energy.

### Harvest (`H-02`)
Hold the button to draw nearby motes into your reserve. Normal motes give 8 energy; temporary motes from shattered matter give 5. Harvest has no energy cost. It does nothing if no mote is in range.

### Forge (`F-03`)
Unlocks at 3 discoveries. Condenses a new, persistent matter body at the aimed point for 18 energy. Forged bodies are saved per dimension and reload with your save. The matter pool holds 48 bodies per kind (crystal, shard, orb).

### Disrupt (`D-04`)
Unlocks at 5 discoveries. Shatters the aimed matter body for 16 energy. It spawns loose temporary motes (about 4 + 3) and the destroyed body stays destroyed in that save. Matter fields have a finite capacity, and the HUD tells you when one is saturated.

### Discoveries, insight and progression
- **Origin Core** (Threshold): attune it for the first lore fragment and the **orbit** mode.
- **Landmarks** (one per outer dimension): larger relics with three lore fragments each.
- **Anomalies**: visible signals, plus **hidden echoes** that only manifest when you walk close to them. The sensor at the top of the screen points toward the nearest unresolved signal and labels it (`UNRESOLVED SIGNAL`, `FAINT RESONANCE`, `LANDMARK`).
- Each discovery grants insight, energy and a toast with its lore text. Insight raises your Resonance Level. Total possible: 18 signals, 11 origin fragments.
- 10 achievements track first discovery, field time, hidden echoes, forge/disrupt use, visiting every dimension and more.
- Capacity is 100 energy, +25 for every two discoveries, capped at 200. Passive regeneration is slow and speeds up briefly during a Resonance Surge event.

### Dimensions and rifts
Four hand-tuned, procedurally populated dimensions, each with its own gravity constant (20), preset geometry kit, far-rim colour, stars, fog, lights, ambient audio bed and ambient signature:

| Code | Dimension | Preset kit | Gates out |
| --- | --- | --- | --- |
| D-00 | **Threshold** — The Still Point | Monolith Field | Crimson Reach, Violet Lattice, Cyan Fold |
| D-01 | **Crimson Reach** — The Unfinished Fire | Shard Archipelago | Threshold (return), Violet Lattice |
| D-02 | **Violet Lattice** — Distance Folded | Orbital Lattice | Threshold (return), Cyan Fold |
| D-03 | **Cyan Fold** — The Last Silence | Fractured Ring | Threshold (return) |

Stand near a rift, look at it and press `E`. It charges for about a second, the veil closes, the new dimension is generated asynchronously, and you arrive at its return gate. Each gate you cross is recorded as a discovery. Dimensions keep their own world state: destroyed, transformed and forged matter, collected motes, attuned signals.

The **Origin Core** sits at the centre of Threshold. Portals are large ring gates on dedicated pads on the outer ring.

### A living universe
- Matter drifts slowly with damping; motes bob and orbit their anchor points.
- Every 26–48 seconds an environmental event fires: a gravity tide (lighter or heavier, with visual and audio shift), a Resonance Surge (faster passive regeneration for 12 seconds) or a Spatial Drift (loose matter shifts slightly).
- Ambient dust, a shader sky, drifting stars, a breathing core and pulsing environment lights keep each dimension in motion even when you stand still.
- Loose matter that falls off the edge respawns at its anchor. If you fall, you respawn at the main spawn point.

### Seed and generation
The universe generator has four kits (**Monolith Field**, **Shard Archipelago**, **Orbital Lattice**, **Fractured Ring**) and four parameters: structure density, anomaly frequency, drift speed and matter density. The same seed + preset + parameters always compose the same universe: same matter and mote layout, same anomalies (including hidden ones), same gates and the same architecture. After the first seconds, bodies settle under their own physics.

Seed rules: 3–24 characters of `A–Z`, `0–9` and `-`. Spaces and other characters are stripped; an empty seed picks a random one.

---

## Screens

- **Main menu** — Continue (latest slot), New Universe, Load Universe, Settings, Credits. The backdrop is a live generated Threshold scene with a slow orbital camera.
- **Genesis** — seed, reroll, preset cards, four parameter sliders and a composition summary. A free slot is assigned automatically; when all three slots are full the button is disabled and explains why.
- **Controls briefing** — shown on first start and whenever you continue a save. It lists the current key bindings and enters the game with one click.
- **HUD** — dimension code and name, seed, session clock, energy reserve with regeneration rate and gain/loss flash, active ability panel with mode/force/radius, resonance sensor, reticle, contextual interaction hint, ability feedback, portal charge bar, compact key hints and toast notifications.
- **Discovery journal** (`J`) — resonance level and insight progress, ability list (unlocked/locked/active), gravity modes, achievements, and all discoveries grouped by dimension with lore text.
- **Pause menu** (`Esc`) — Resume, Save Universe, World Info, Settings, Save & Return to Menu. Opening pause autosaves the current slot.
- **World info** — seed, preset, location, reserve, resonance, generation parameters, field-record statistics and a per-dimension list of unresolved signals. Includes **Regenerate from this seed**, which asks for confirmation and resets the run.
- **Save / Load** — three slots with date, seed + preset, dimension, reserve, signal count, elapsed time and achievements. Load and Delete per slot. Delete asks for confirmation. Saving over an existing slot writes a backup first.
- **Settings** — graphics quality (Auto, Low, Medium, High, Ultra), FOV 65–100, mouse sensitivity 0.2–3×, invert Y, mute, master/ambient/effect volume, rebindable keys, Restore Defaults. Changes apply immediately and persist.

---

## Saves, validation and recovery

- Save collection: `localStorage["the-void:saves:v1"]`, shape `{ version: 1, slots: [...] }`. Maximum three slots (`slot-1` … `slot-3`).
- Preferences: `localStorage["the-void:prefs:v1"]` (quality, FOV, sensitivity, invert Y, volumes, mute, key bindings, briefing-seen flag).
- Each save carries its own `version` and is validated field by field on read: seed format, config ranges, dimension, progression, energy against capacity, abilities and modes against what discoveries allow, world state, position, statistics.
- Out-of-range or wrong-typed fields are repaired into a valid save, with a notice shown in the main menu.
- A slot that fails validation (for example a wrong `version` or a non-object) is **not deleted**. Its raw data is copied to `localStorage["the-void:backup:<timestamp>:<random>"]` alongside the raw text, removed from the active list, and the menu reports: *"1 damaged save was set aside in a backup. Other saves are intact."*
- If the whole collection is unreadable JSON or the wrong shape, the raw text is copied to the same backup prefix and the list is reset, with a notice saying so.
- If `localStorage` is unavailable (private mode, blocked storage), the game falls back to in-memory saves and says that progress will last only for the tab.
- Autosave: every 20 seconds while playing and on pausing, with an earlier save (about 10 seconds later) triggered by discoveries. The Continue entry on the main menu shows the active slot and seed.
- Persisted in each slot: seed and generation config, dimension, position and look angles, energy and max energy, selected ability, gravity mode/strength/radius, discoveries, insight, unlocked abilities and modes, achievements, statistics, per-dimension world state (destroyed, transformed, forged matter, collected motes, visited), current slot, audio/control preferences live in their own key and are shared across slots.
- Overwriting a slot keeps a backup of the previous record under `the-void:backup:*`.

---

## Audio

All sound is synthesized at runtime through the Web Audio API:

- An ambient bed per dimension (layered detuned drones, filtered noise and slow LFOs) that cross-fades when you change dimension.
- A gravity hum that follows the active field and changes tone with the mode.
- One-shot effects for UI, harvest, mote collection, gravity start/stop, forge, disrupt, resonance, portal charge/entry, discovery, unlock, world events, respawn, footsteps and attuning.
- Master, ambient and effect buses plus mute, all adjustable in Settings. The context is created lazily on the first pointer or key gesture and resumed on later gestures.

---

## Rendering and quality

- `WebGLRenderer` with ACES tone mapping, sRGB output, soft shadows and a restrained bloom. Medium quality adds a 1K shadow map and bloom; High adds SSAO (EffectComposer + SSAOPass + UnrealBloom + OutputPass) and 2K shadows; Ultra adds 4x MSAA and 4K shadows; Low skips post-processing entirely.
- Auto picks a starting level from device memory, core count and mobile detection, then lowers the internal resolution scale when the frame rate stays low and raises it again when there is headroom.
- If WebGL2 is unavailable, the boot screen shows a fatal explanation instead of a blank canvas.

---

## Project structure

```
src/
  core/        Game, GameLoop, GameState, EventSystem, Renderer
  player/      PlayerController, CameraController, PlayerInteraction
  physics/     PhysicsWorld, GravitySystem, MatterSystem
  world/       UniverseGenerator, DimensionManager, EnvironmentManager, AnomalySystem, DimensionConfigs
  gameplay/    AbilityManager, ProgressionManager, DiscoveryManager, PortalSystem
  audio/       AudioManager, ProceduralAudio
  ui/          MainMenu, GameHUD, Settings, DiscoveryJournal, dom helpers
  persistence/ SaveManager
  effects/     ParticleEngine, VisualEffects
  styles/      base.css, menu.css, hud.css, journal.css
  main.ts      boot, WebGL2 check, fatal error UI
```

Design notes:

- The player uses a small analytic collision world (oriented boxes and cylinders) with `movePlayer`, grounded checks, wall sliding and step-up. Ray casts for aiming use the same colliders; disrupt ray casts instance matter directly.
- Matter and motes are drawn with `InstancedMesh` pools. Gravity forces are integrated per body in `GravitySystem.applyField` after `MatterSystem` applies base gravity and drag.
- Portals are runtime lit gates with a custom shader disc. On activation they fade the veil, dispose the current dimension's objects, materials and geometries, build the next one asynchronously in slices, then place the player at the arrival gate.
- `Game` orchestrates everything through a small typed event bus; HUD, audio, particles and journal subscribe to events.
- `window.__VOID__` exposes the running game for debugging and automated checks (`debugSnapshot`, `debugTeleport`, `debugAimAt`, `debugInteract`, `debugAbility`, and related helpers). It is a diagnostics aid, not part of the game loop.

---

## Known limitations

- **Single player, offline.** No accounts, no cloud sync, no multiplayer, no network calls.
- **Three save slots, one universe per slot.** There is no export/import of save files yet; backups exist in `localStorage` but there is no UI to browse or restore them.
- **Pointer lock is required for mouse look.** If a browser denies pointer lock (for example inside some restricted iframes), the game shows "Click the view to capture the mouse" and you cannot turn the camera until it is granted. Keyboard play still works.
- **No gamepad or touch controls.** A keyboard and mouse are assumed; the HUD adapts to narrow windows but touch input is not mapped.
- **Auto quality is a heuristic.** It reacts to frame rate but cannot know the exact GPU. On software WebGL (as in the test VM) the first seconds at High can run at only a few frames per second until the adaptive scale settles or you pick a lower quality in Settings.
- **Bodies settle over time.** Seeded generation is deterministic (layout, ids, kinds, anomalies, gates, architecture), but floating matter moves under physics, so positions differ by small amounts seconds after two runs start.
- **Bloom can blow out white at close range.** Standing directly in front of a rift or the Origin Core overexposes the brightest discs. It is a style choice, not a defect, but it hides surface detail at that distance.
- **Audio depends on browser autoplay rules.** Before the first gesture the game is silent by design. The context is not restored automatically after tab discard except on the next gesture.
- **No test suite is shipped.** Verification was performed manually through automated browser checks (see below); there are no unit tests in the repository.
- **Content is finite.** Four dimensions, 18 signals, 10 achievements and a fixed ability set. After the lore is collected there is no endless mode beyond free sandbox play.

---

## Testing checklist

The following was exercised on the dev server in a real browser (Chromium via Playwright, software WebGL) during development:

- [x] Boot to main menu with live 3D backdrop; no console errors; `WebGL2` check and fatal screen code path present
- [x] New Universe: custom seed, preset card, three parameter sliders, saved into the next free slot, controls briefing shown
- [x] Enter the void: pointer lock, WASD movement, sprint flag, jump (rise and land), collision against the Origin Core plinth, fall off the edge and respawn at spawn
- [x] Origin Core: aim hint, `E` attune, discovery toast, lore, orbit mode unlock, achievement, energy/capacity update
- [x] Anomalies: visible signal attune, hidden anomaly manifests on approach and attunes, discovery count and insight update
- [x] Gravity well: field starts, drains energy, attract moves matter, in-field timer accumulates, matter becomes resonant at about 1.05 s, +6 energy, resonance stored in world state
- [x] Harvest: motes in range are pulled in and collected, count and mote pool decrease, "no motes in range" feedback otherwise
- [x] Forge: unlocks at 3 discoveries, costs 18 energy, spawns a persistent body, records it in world state, works repeatedly within cooldown
- [x] Disrupt: unlocks at 5 discoveries, costs 16 energy, destroys the aimed body, spawns temporary motes, records it as destroyed
- [x] Portals: Threshold → Crimson → Violet → Cyan → Threshold; veil, async load, arrival, gate discovery, visited/portal statistics; per-dimension world state restored on return (forged, transformed, collected, bodies count)
- [x] Journal (`J` toggles): level, insight, ability states, modes, achievements, discoveries grouped by dimension, scrolling
- [x] Pause (`Esc`): autosave, Resume, World Info (statistics, unresolved counts, regenerate with confirmation), Save & Return to Menu
- [x] Save/Load: save to a second slot, load a slot from the menu, saved position/dimension/discoveries/abilities/energy restored
- [x] Settings: quality change applies live, master volume live, mute sets master gain to 0 and back, journal rebind shows "PRESS A KEY…" then the new key, binding labels render, values persist in `localStorage`, Restore Defaults and Done
- [x] Determinism: regenerate with the same seed/preset/parameters gives identical config, mote layout, anomalies, gates, collider count and scene structure; body ids/kinds identical
- [x] Save recovery: wrong-typed fields repaired with notice; wrong `version` in one slot quarantined to a backup while the other slot stays intact; unreadable collection backed up raw and the list reset
- [x] Audio: context starts on first gesture, reaches `running`, buses exist, volume and mute respond
- [x] World events: gravity tide fires with toast and gravity multiplier change
- [x] `npm run build` passes and writes `dist/`

Not verified in a real GPU browser or by a human:

- [ ] Sustained frame rate and visual smoothness on real GPUs at High/Ultra
- [ ] Actual sound quality of the synthesized beds and effects (only the audio graph state was checked; the test VM has no audible output)
- [ ] Pointer lock behaviour in all browsers (Chrome, Firefox, Safari) and in embedded iframes
- [ ] Visual appearance of the Ultra MSAA path and SSAO tuning on different screens
- [ ] Real touch devices and small-window layouts beyond CSS breakpoints
- [ ] Long sessions (multi-hour play, storage quota pressure, many backups accumulating in `localStorage`)

---

## Credits

THE VOID is a self-contained, offline experiment. Rendering by Three.js. Language: TypeScript in strict mode. Build tool: Vite. No UI framework. All geometry, lighting, particles and audio are generated in code.
