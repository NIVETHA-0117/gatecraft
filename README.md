# GateCraft Lite – Script Wars 2026, Task #05

A vanilla HTML/CSS/JS digital logic simulator (no libraries). Place gates, wire them, and run a double-buffered tick simulation with feedback circuits.

## Setup
Put `index.html`, `style.css`, `script.js`, `README.md` in one folder and open `index.html` (or `npx serve .`). No build step.

## Architecture (all in `script.js`)
| Module | Responsibility |
|---|---|
| `S` | Application state: `gates` Map, `wires` Map, `tick`, `seq`, `sel`, `pending` |
| `Graph` | `addGate`, `connect` (all validation), `removeWire`, `removeGate` (cascade), `toggle`, `pinPos`, `newId` |
| `stepSimulation()` + `Sim` | Tick engine, Play/Pause/Step, speed |
| `Store` | `serialize`, `validate`, `load`, `save`/`restore` (localStorage), export/import |
| `Presets` | `sr()`, `half()` |
| `Render` | Builds SVG from state (never mutates state) |
| `UI` / pointer handlers | Toolbar, inspector, Pointer Events drag, wiring clicks |

## Gate types and pins
| Type | Inputs (`pin` index) | Output |
|---|---|---|
| AND, OR, XOR, NOR | 2 (`0`, `1`) | `out` |
| NOT | 1 (`0`) | `out` |
| INPUT (toggle) | 0 | `out` (the switch state) |
| LED | 1 (`0`) | none (shows `out` = input read last tick) |

NOR is included as an extra gate so the SR-Latch can use the textbook two cross-coupled NORs. Each input pin accepts at most one wire; an output may fan out to many. An unconnected input reads 0.

## Double-buffered tick algorithm (`stepSimulation`)
1. `pinVal` snapshot: `w.value` of every wire, keyed by `to:pin`. These are the previous tick's values.
2. For every gate, compute `nextOut.set(g.id, …)` from `pinVal` only. No gate output or wire is written here.
3. Commit: `g.out = nextOut` for all gates, then `w.value = S.gates.get(w.from).out` for all wires; `S.tick++`.

There is no recursion; cost is O(gates + wires) per tick, so feedback loops cannot overflow the stack or hang. Every gate therefore has a one-tick propagation delay.

## JSON schema
```json
{
  "format": "gatecraft-lite", "version": 1, "tick": 0,
  "gates": [ { "id": "g1", "type": "INPUT", "x": 60, "y": 80, "out": 0 },
             { "id": "g2", "type": "LED",   "x": 300, "y": 80, "out": 0 } ],
  "wires": [ { "id": "w3", "from": "g1", "to": "g2", "pin": 0, "value": 0 } ]
}
```
`Store.validate` checks: format tag, arrays, unique string ids across gates **and** wires, known types, numeric coordinates, bit values, both wire endpoints exist (no dangling), wire doesn't start at an LED, pin in range, no input pin driven twice. Only if it returns `null` does `Store.load` build new Maps and swap them in, so a bad file never touches the current workspace.

## SR-Latch
Preset `Presets.sr()`: `Q = NOR(R, Q̄)` (bottom gate), `Q̄ = NOR(S, Q)` (top gate), toggles S and R, LEDs on Q and Q̄.
- **Initial state:** the gates are seeded `Q.out=0`, `Q̄.out=1` (wires match), which is a stable state. Without seeding, an all-zero start with S=R=0 would oscillate 00→11→00 (real latches are likewise undefined at power-up).
- **Simultaneous changes:** S=R=1 forces both outputs to 0. Releasing both on the same tick leaves a symmetric state that oscillates every tick (the metastability analogue). Release one input first to resolve it.
- **Retention:** set S=1, tick 1: `Q̄`→0; tick 2: `Q`→1. Set S=0: `Q̄ = NOR(0,1)=0`, so Q stays 1 indefinitely.

## README Question 1 – two ticks of the SR-Latch in `stepSimulation`
Start: Q=0, Q̄=1 (`gate.out`), S=1 just toggled (S wire `value`=1), R=0. Wire `Q→Q̄.pin1` = 0, wire `Q̄→Q.pin1` = 1.

**Tick 1:** `pinVal` holds S=1, R=0, Q̄wire=1, Qwire=0. `nextOut`: Q̄ = NOR(1, 0) = 0; Q = NOR(R=0, Q̄wire=1) = 0 (it still sees the *old* Q̄ = 1). Commit: `Q̄.out=0`, `Q.out=0`; wires update: Q̄→Q wire = 0, Q→Q̄ wire = 0. `S.tick=1`.

**Tick 2:** `pinVal`: Q̄wire=0, Qwire=0, S=1, R=0. `nextOut`: Q = NOR(0, 0) = 1; Q̄ = NOR(1, 0) = 0. Commit: Q=1, Q̄=0, so the latch is set; tick 3 onward stays there even with S=0.

**If wires were updated directly** (no `nextOut` buffer): Q̄ would be recomputed and its wire written in tick 1 *before* Q is evaluated, so Q would see the new Q̄=0 and go to 1 in the same tick. Result depends on gate iteration order (Map insertion order), the two NORs would not behave symmetrically, simultaneous S/R release would resolve arbitrarily instead of oscillating, and results would differ between runs/imports with different order. The second buffer makes evaluation order irrelevant.

## README Question 2 – deletion and ID generation
Deleting a gate `X` with three wires: `Graph.removeGate('X')` loops over a copy of `S.wires`, deleting every wire where `w.from === 'X'` or `w.to === 'X'` (all 3), then `S.gates.delete('X')`; it clears `S.sel` and `S.pending` if they referenced `X`. The next `Render.all()` rebuilds `board.innerHTML` from state, so the gate `<g>`, its pins, the three wire paths and their hit areas vanish; the inspector and signal list re-render; `Store.save()` writes the new state. Downstream input pins that lost a driver read 0 (open) on the next tick. No dangling wire can remain.

New IDs come from `Graph.newId(prefix)`: increment `S.seq` and loop until the id is in neither `S.gates` nor `S.wires`. On import, `Store.load` scans every imported id, extracts its digits, and sets `S.seq = Math.max(S.seq, maxNumber)`, so the next gate is above every existing id, and the `do…while` check is a second guard against clashes. Gates (`g#`) and wires (`w#`) share one counter, and `validate` rejects files with duplicate ids.

## Controls
Click a library item to place it; drag gates (snaps to 20px grid); click output pin then input pin to wire (invalid, duplicate, and input→input attempts show an error in the status bar); click a wire to delete it; click a Toggle to flip it; `Del` removes the selected gate; `Esc` cancels a wire.

## Testing checklist (manual)
Place gates → wire → toggle → Play → Pause → Step → load SR-Latch and verify retention → delete a gate with wires → Export → Import → place a new gate (check its id in the inspector) → refresh (localStorage restores). Capture a screenshot or screen recording of this flow and add it as `docs/demo.png` / `docs/demo.mp4`, then reference it here.

## Deploy
**GitHub:** `git init && git add . && git commit -m "GateCraft Lite" && git branch -M main && git remote add origin <repo-url> && git push -u origin main`.
**Netlify:** Add new site → Import from Git (pick the repo, no build command, publish directory `/`), or drag the folder onto app.netlify.com/drop.
