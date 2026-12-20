'use strict';
/* ============ CONSTANTS & STATE ============ */
const GRID = 20, W = 80, H = 60, KEY = 'gatecraft.v1';
const PINS = { AND:{in:2}, OR:{in:2}, NOT:{in:1}, XOR:{in:2}, NOR:{in:2}, INPUT:{in:0}, LED:{in:1} };
const LOGIC = { AND:([a,b])=>a&b, OR:([a,b])=>a|b, NOT:([a])=>a^1, XOR:([a,b])=>a^b, NOR:([a,b])=>(a|b)^1 };
const S = { gates:new Map(), wires:new Map(), tick:0, seq:0, sel:null, pending:null, mouse:{x:0,y:0}, timer:null, running:false };
const $ = id => document.getElementById(id);
const board = $('board');

/* ============ GRAPH MANAGEMENT ============ */
const Graph = {
  newId(prefix){ let id; do { id = prefix + (++S.seq); } while (S.gates.has(id) || S.wires.has(id)); return id; },
  addGate(type, x, y, out = 0){
    const g = { id:this.newId('g'), type, x, y, out };
    S.gates.set(g.id, g); return g;
  },
  connect(from, to, pin){
    const a = S.gates.get(from), b = S.gates.get(to);
    if (!a || !b) return 'Unknown gate.';
    if (PINS[a.type] === undefined || a.type === 'LED') return 'LEDs have no output pin.';
    if (pin >= PINS[b.type].in) return 'That component has no such input pin.';
    for (const w of S.wires.values()) {
      if (w.to === to && w.pin === pin) return w.from === from ? 'Duplicate wire.' : 'Input pin already driven.';
    }
    const w = { id:this.newId('w'), from, to, pin, value:a.out };
    S.wires.set(w.id, w); return null;
  },
  removeWire(id){ S.wires.delete(id); },
  removeGate(id){
    for (const [wid, w] of [...S.wires]) if (w.from === id || w.to === id) S.wires.delete(wid);
    S.gates.delete(id);
    if (S.sel === id) S.sel = null;
    if (S.pending === id) S.pending = null;
  },
  clear(){ S.gates.clear(); S.wires.clear(); S.tick = 0; S.sel = null; S.pending = null; },
  toggle(id){
    const g = S.gates.get(id); if (!g || g.type !== 'INPUT') return;
    g.out ^= 1;
    for (const w of S.wires.values()) if (w.from === id) w.value = g.out;
  },
  pinPos(g, i){
    if (i === 'o') return { x:g.x + W, y:g.y + 30 };
    const n = PINS[g.type].in; return { x:g.x, y:g.y + (n === 1 ? 30 : (i ? 40 : 20)) };
  }
};

/* ============ SIMULATION (double-buffered, non-recursive) ============ */
function stepSimulation(){
  // Phase 1: snapshot pin values as they were at the end of the previous tick.
  const pinVal = new Map();
  for (const w of S.wires.values()) pinVal.set(w.to + ':' + w.pin, w.value);
  // Phase 2: compute every gate's next output into a SEPARATE buffer (nextOut).
  const nextOut = new Map();
  for (const g of S.gates.values()) {
    if (g.type === 'INPUT') { nextOut.set(g.id, g.out); continue; }
    const ins = [];
    for (let i = 0; i < PINS[g.type].in; i++) ins.push(pinVal.get(g.id + ':' + i) || 0);
    nextOut.set(g.id, g.type === 'LED' ? ins[0] : LOGIC[g.type](ins));
  }
  // Phase 3: commit gate outputs, then wires. Nothing was changed during phase 2.
  for (const [id, v] of nextOut) S.gates.get(id).out = v;
  for (const w of S.wires.values()) w.value = S.gates.get(w.from).out;
  S.tick++;
}

const Sim = {
  start(){ if (S.running) return; S.running = true; this.loop(); UI.status(); },
  pause(){ S.running = false; clearInterval(S.timer); S.timer = null; UI.status(); },
  loop(){ clearInterval(S.timer); S.timer = setInterval(() => Sim.tick(), 1000 / +$('speed').value); },
  tick(){ stepSimulation(); Store.save(); Render.all(); }
};

/* ============ PERSISTENCE ============ */
const Store = {
  serialize(){
    return { format:'gatecraft-lite', version:1, tick:S.tick,
      gates:[...S.gates.values()].map(g => ({ id:g.id, type:g.type, x:g.x, y:g.y, out:g.out })),
      wires:[...S.wires.values()].map(w => ({ id:w.id, from:w.from, to:w.to, pin:w.pin, value:w.value })) };
  },
  validate(d){
    const bit = v => v === 0 || v === 1;
    if (!d || typeof d !== 'object' || d.format !== 'gatecraft-lite') return 'Not a GateCraft file.';
    if (!Array.isArray(d.gates) || !Array.isArray(d.wires)) return 'Missing gates/wires arrays.';
    const ids = new Set(), pins = new Set(), gt = new Map();
    for (const g of d.gates) {
      if (!g || typeof g.id !== 'string' || !g.id) return 'Gate without a valid id.';
      if (ids.has(g.id)) return 'Duplicate id: ' + g.id;
      if (!PINS[g.type]) return 'Unknown gate type: ' + g.type;
      if (!Number.isFinite(g.x) || !Number.isFinite(g.y)) return 'Bad coordinates on ' + g.id;
      if (!bit(g.out)) return 'Bad output value on ' + g.id;
      ids.add(g.id); gt.set(g.id, g);
    }
    for (const w of d.wires) {
      if (!w || typeof w.id !== 'string' || ids.has(w.id)) return 'Wire id missing or duplicated.';
      ids.add(w.id);
      const a = gt.get(w.from), b = gt.get(w.to);
      if (!a || !b) return 'Dangling wire ' + w.id;
      if (a.type === 'LED') return 'Wire ' + w.id + ' starts at an LED.';
      if (!Number.isInteger(w.pin) || w.pin < 0 || w.pin >= PINS[b.type].in) return 'Bad pin on ' + w.id;
      const k = w.to + ':' + w.pin; if (pins.has(k)) return 'Input pin driven twice: ' + k; pins.add(k);
      if (w.value !== undefined && !bit(w.value)) return 'Bad wire value on ' + w.id;
    }
    if (d.tick !== undefined && !(Number.isInteger(d.tick) && d.tick >= 0)) return 'Bad tick.';
    return null;
  },
  load(d){ // call only after validate() succeeded: replaces workspace atomically
    const gates = new Map(), wires = new Map(); let max = 0;
    for (const g of d.gates) { gates.set(g.id, { id:g.id, type:g.type, x:g.x, y:g.y, out:g.out }); }
    for (const w of d.wires) { wires.set(w.id, { id:w.id, from:w.from, to:w.to, pin:w.pin, value:w.value ?? gates.get(w.from).out }); }
    for (const id of [...gates.keys(), ...wires.keys()]) { const n = parseInt(id.replace(/\D+/g, ''), 10); if (n > max) max = n; }
    S.gates = gates; S.wires = wires; S.tick = d.tick || 0; S.sel = null; S.pending = null;
    S.seq = Math.max(S.seq, max); // new ids always start above every imported id
  },
  save(){ try { localStorage.setItem(KEY, JSON.stringify(this.serialize())); } catch (e) { /* storage full/blocked */ } },
  restore(){
    try { const d = JSON.parse(localStorage.getItem(KEY) || 'null'); if (d && !this.validate(d)) { this.load(d); return true; } } catch (e) {}
    return false;
  },
  exportFile(){
    const url = URL.createObjectURL(new Blob([JSON.stringify(this.serialize(), null, 2)], { type:'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'gatecraft-circuit.json'; a.click(); URL.revokeObjectURL(url);
  },
  importFile(file){
    const r = new FileReader();
    r.onload = () => {
      let d; try { d = JSON.parse(r.result); } catch (e) { return UI.msg('Import failed: invalid JSON.', true); }
      const err = this.validate(d); if (err) return UI.msg('Import rejected: ' + err, true);
      Sim.pause(); this.load(d); this.save(); Render.all(); UI.msg('Imported ' + S.gates.size + ' components, ' + S.wires.size + ' wires.');
    };
    r.readAsText(file);
  }
};

/* ============ PRESETS ============ */
const Presets = {
  sr(){
    Sim.pause(); Graph.clear();
    const s = Graph.addGate('INPUT', 60, 80), r = Graph.addGate('INPUT', 60, 260);
    const q = Graph.addGate('NOR', 300, 240, 0), qn = Graph.addGate('NOR', 300, 80, 1); // seeded: Q=0, Q̄=1
    const lq = Graph.addGate('LED', 520, 240), lqn = Graph.addGate('LED', 520, 80);
    Graph.connect(r.id, q.id, 0); Graph.connect(qn.id, q.id, 1);
    Graph.connect(s.id, qn.id, 0); Graph.connect(q.id, qn.id, 1);
    Graph.connect(q.id, lq.id, 0); Graph.connect(qn.id, lqn.id, 0);
    S.tick = 0; Render.all(); Store.save();
    UI.msg('SR-Latch loaded (top gate = Q̄, bottom = Q; S on top, R below). Press Play, toggle S then release.');
  },
  half(){
    Sim.pause(); Graph.clear();
    const a = Graph.addGate('INPUT', 60, 80), b = Graph.addGate('INPUT', 60, 220);
    const x = Graph.addGate('XOR', 280, 80), n = Graph.addGate('AND', 280, 220);
    const ls = Graph.addGate('LED', 500, 80), lc = Graph.addGate('LED', 500, 220);
    Graph.connect(a.id, x.id, 0); Graph.connect(b.id, x.id, 1);
    Graph.connect(a.id, n.id, 0); Graph.connect(b.id, n.id, 1);
    Graph.connect(x.id, ls.id, 0); Graph.connect(n.id, lc.id, 0);
    Render.all(); Store.save(); UI.msg('Half Adder loaded: top LED = SUM (XOR), bottom LED = CARRY (AND).');
  }
};

/* ============ RENDERING ============ */
const Render = {
  path(p1, p2){ const dx = Math.max(40, Math.abs(p2.x - p1.x) / 2); return `M${p1.x} ${p1.y}C${p1.x + dx} ${p1.y} ${p2.x - dx} ${p2.y} ${p2.x} ${p2.y}`; },
  body(g){
    const OR = 'M10 6Q40 6 62 30Q40 54 10 54Q26 30 10 6Z';
    switch (g.type) {
      case 'AND': return '<path d="M10 6H34A24 24 0 0 1 34 54H10Z"/>';
      case 'OR': return `<path d="${OR}"/>`;
      case 'NOR': return `<path d="${OR}"/><circle class="body" cx="66" cy="30" r="4"/>`;
      case 'XOR': return `<path d="${OR}"/><path class="ln" d="M3 6Q19 30 3 54"/>`;
      case 'NOT': return '<path d="M12 8L56 30L12 52Z"/><circle class="body" cx="60" cy="30" r="4"/>';
      case 'INPUT': return `<rect x="14" y="14" width="50" height="32" rx="16"/><circle class="knob" cx="${g.out ? 49 : 29}" cy="30" r="11"/>`;
      default: return '<circle class="led" cx="40" cy="30" r="18"/>';
    }
  },
  gate(g){
    const pv = new Map(); for (const w of S.wires.values()) pv.set(w.to + ':' + w.pin, w.value);
    const outStart = g.type === 'NOT' || g.type === 'NOR' ? 72 : g.type === 'INPUT' ? 64 : 62;
    const inEnd = g.type === 'LED' ? 22 : 14;
    let s = `<g class="gate${g.id === S.sel ? ' sel' : ''}${(g.type === 'INPUT' || g.type === 'LED') && g.out ? ' on' : ''}" data-gate="${g.id}" transform="translate(${g.x} ${g.y})">`;
    s += `<rect x="0" y="0" width="${W}" height="${H}" fill="transparent" stroke="none"/>`;
    for (let i = 0; i < PINS[g.type].in; i++) {
      const y = Graph.pinPos(g, i).y - g.y, v = pv.get(g.id + ':' + i) || 0;
      s += `<line class="${v ? 'hi' : ''}" x1="0" y1="${y}" x2="${inEnd}" y2="${y}"/>`;
    }
    s += this.body(g);
    if (g.type !== 'LED') s += `<line class="${g.out ? 'hi' : ''}" x1="${outStart}" y1="30" x2="${W}" y2="30"/>`;
    s += `<text x="40" y="${g.type === 'LED' || g.type === 'INPUT' ? 56 : 34}" ${g.type === 'LED' || g.type === 'INPUT' ? '' : 'dy="0"'}>${g.type === 'INPUT' ? 'IN' : g.type}</text>`;
    for (let i = 0; i < PINS[g.type].in; i++) {
      const y = Graph.pinPos(g, i).y - g.y, v = pv.get(g.id + ':' + i) || 0;
      s += `<circle class="pin${v ? ' hi' : ''}" data-pin="${g.id}:${i}" cx="0" cy="${y}" r="6"/>`;
    }
    if (g.type !== 'LED') s += `<circle class="pin${g.out ? ' hi' : ''}${S.pending === g.id ? ' pend' : ''}" data-pin="${g.id}:o" cx="${W}" cy="30" r="6"/>`;
    return s + '</g>';
  },
  all(){
    let s = '';
    for (const w of S.wires.values()) {
      const d = this.path(Graph.pinPos(S.gates.get(w.from), 'o'), Graph.pinPos(S.gates.get(w.to), w.pin));
      s += `<g><path class="wire${w.value ? ' hi' : ''}" d="${d}"/><path class="hit" data-wire="${w.id}" d="${d}"/></g>`;
    }
    for (const g of S.gates.values()) s += this.gate(g);
    if (S.pending && S.gates.has(S.pending)) s += `<path class="wire temp" d="${this.path(Graph.pinPos(S.gates.get(S.pending), 'o'), S.mouse)}"/>`;
    board.innerHTML = s;
    UI.inspect();
  }
};

/* ============ UI ============ */
const UI = {
  msg(t, err){ const m = $('msg'); m.textContent = t; m.classList.toggle('err', !!err); },
  status(){
    const el = $('status'); el.textContent = S.running ? 'RUNNING' : 'PAUSED'; el.classList.toggle('run', S.running);
  },
  inspect(){
    $('tick').textContent = S.tick;
    const g = S.gates.get(S.sel), p = $('props');
    if (!g) p.innerHTML = '<span class="v0">Nothing selected</span>';
    else {
      const ins = []; for (let i = 0; i < PINS[g.type].in; i++) { const w = [...S.wires.values()].find(w => w.to === g.id && w.pin === i); ins.push(`<div><span>in${i}</span><span class="v${w ? w.value : 0}">${w ? w.value : '– (open→0)'}</span></div>`); }
      p.innerHTML = `<div><span>id</span><span>${g.id}</span></div><div><span>type</span><span>${g.type}</span></div><div><span>x,y</span><span>${g.x},${g.y}</span></div>${ins.join('')}<div><span>out</span><span class="v${g.out}">${g.out}</span></div><button id="btnDel" class="danger">Delete component</button>`;
      $('btnDel').onclick = () => UI.del(g.id);
    }
    $('signals').innerHTML = [...S.gates.values()].map(g => `<div><span>${g.id} ${g.type}</span><span class="v${g.out}">${g.out ? 'HIGH 1' : 'LOW 0'}</span></div>`).join('') || '<span class="v0">Empty board</span>';
  },
  del(id){ Graph.removeGate(id); Store.save(); Render.all(); UI.msg('Component and its wires deleted.'); }
};

/* ============ INTERACTION ============ */
const pt = e => { const r = board.getBoundingClientRect(); return { x:e.clientX - r.left, y:e.clientY - r.top }; };
let drag = null;

function pinClick(key){
  const [id, p] = key.split(':');
  if (!S.pending) {
    if (p !== 'o') return UI.msg('Start from an OUTPUT pin (right side), then click an input pin.', true);
    S.pending = id; UI.msg('Now click an input pin.'); return Render.all();
  }
  if (p === 'o') { S.pending = id; UI.msg(id === S.pending ? 'Output selected. Click an input pin.' : ''); return Render.all(); }
  const err = Graph.connect(S.pending, id, +p);
  S.pending = null;
  if (err) UI.msg(err, true); else { UI.msg('Wire created.'); Store.save(); }
  Render.all();
}

board.addEventListener('pointerdown', e => {
  const t = e.target.closest('[data-pin],[data-wire],[data-gate]'), p = pt(e);
  if (!t) { S.sel = null; S.pending = null; return Render.all(); }
  if (t.dataset.pin) return pinClick(t.dataset.pin);
  if (t.dataset.wire) { Graph.removeWire(t.dataset.wire); Store.save(); UI.msg('Wire deleted.'); return Render.all(); }
  const g = S.gates.get(t.dataset.gate); S.sel = g.id; S.pending = null;
  drag = { g, ox:p.x - g.x, oy:p.y - g.y, sx:p.x, sy:p.y, moved:false };
  Render.all();
});
window.addEventListener('pointermove', e => {
  const p = pt(e); S.mouse = p;
  if (drag) {
    if (!drag.moved && Math.hypot(p.x - drag.sx, p.y - drag.sy) < 4) return;
    drag.moved = true;
    drag.g.x = Math.max(0, Math.min(2300, Math.round((p.x - drag.ox) / GRID) * GRID));
    drag.g.y = Math.max(0, Math.min(1300, Math.round((p.y - drag.oy) / GRID) * GRID));
    Render.all();
  } else if (S.pending) Render.all();
});
window.addEventListener('pointerup', () => {
  if (!drag) return;
  if (!drag.moved && drag.g.type === 'INPUT') Graph.toggle(drag.g.id);
  drag = null; Store.save(); Render.all();
});
window.addEventListener('keydown', e => {
  if ((e.key === 'Delete' || e.key === 'Backspace') && S.sel && !/INPUT/.test(document.activeElement.tagName)) { e.preventDefault(); UI.del(S.sel); }
  if (e.key === 'Escape') { S.pending = null; Render.all(); }
});

/* ============ BOOT ============ */
const LABELS = { AND:'AND', OR:'OR', NOT:'NOT', XOR:'XOR', NOR:'NOR', INPUT:'Toggle', LED:'LED' };
for (const t of Object.keys(LABELS)) {
  const b = document.createElement('button'); b.textContent = LABELS[t]; b.title = 'Place ' + LABELS[t];
  b.onclick = () => {
    const n = S.gates.size;
    const g = Graph.addGate(t, 60 + (n % 8) * 120, 60 + Math.floor(n / 8) * 100);
    S.sel = g.id; Store.save(); Render.all();
  };
  $('library').appendChild(b);
}
$('btnPlay').onclick = () => Sim.start();
$('btnPause').onclick = () => Sim.pause();
$('btnStep').onclick = () => { Sim.pause(); Sim.tick(); };
$('speed').oninput = e => { $('speedOut').textContent = e.target.value + ' t/s'; if (S.running) Sim.loop(); };
$('btnExport').onclick = () => Store.exportFile();
$('btnImport').onclick = () => $('file').click();
$('file').onchange = e => { if (e.target.files[0]) Store.importFile(e.target.files[0]); e.target.value = ''; };
$('btnClear').onclick = () => { Sim.pause(); Graph.clear(); Store.save(); Render.all(); UI.msg('Board cleared.'); };
$('preSR').onclick = () => Presets.sr();
$('preHA').onclick = () => Presets.half();
if (Store.restore()) UI.msg('Restored previous session from localStorage.');
Render.all(); UI.status();
