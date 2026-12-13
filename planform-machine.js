// Planform Machine: send G-code to a GRBL or grblHAL controller over Web Serial (Chrome, Edge and the Planform
// desktop app), from the Make panel of Planform 3D.
//
//   new Streamer({ write, rx })   the protocol, with no serial port in it (tests drive it with a simulated controller)
//     .load(gcode)                cleans the program (comments, blanks, spaces) and keeps each line's number
//     .start() / .pause() / .resume() / .stop()
//     .send(line)                 a one-off command (jog, home, zero) through the same flow control
//     .realtime(byte)             '?', '!', '~', Ctrl-X and the override bytes, which skip the queue
//     .receive(text)              feed it what the controller says, a line at a time or in chunks
//     .on(event, fn)              'status' {state, mpos, wpos, feed, spindle, ov}, 'progress', 'error' {code, text, line,
//                                 source}, 'alarm', 'done', 'log', 'state'
//
// Flow control is GRBL's character counting: the controller's serial receive buffer holds 127 bytes (rx), so a line
// is only sent while the bytes of the lines not yet answered with ok/error, plus this line and its newline, fit.
// Every ok or error frees the oldest line's bytes. An error stops the stream (the line number and GRBL's message
// are reported); an alarm stops it too. Feed hold (!) and cycle start (~) are realtime and need no buffer room.
//
//   connect(opts)  -> Promise<Machine>   asks for a port (navigator.serial), opens it at 115200 baud, polls ? 5 times a second
//   installUI(host)                      the Machine panel: connect, status and position, jog, home, zero, stream, overrides
// No dependencies: window.PlanformMachine, or require() for the Streamer in tests.
(function (root, factory) {
  const m = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformMachine = m;
})(typeof self !== 'undefined' ? self : this, function (root) {
'use strict';

const RX = 127;
// realtime bytes (GRBL 1.1 / grblHAL)
const RT = {
  status: '?', hold: '!', resume: '~', reset: '\x18', jogCancel: '\x85',
  feed100: '\x90', feedUp10: '\x91', feedDown10: '\x92', feedUp1: '\x93', feedDown1: '\x94',
  rapid100: '\x95', rapid50: '\x96', rapid25: '\x97',
  spindle100: '\x99', spindleUp10: '\x9a', spindleDown10: '\x9b', spindleUp1: '\x9c', spindleDown1: '\x9d', spindleStop: '\x9e',
};
const ERRORS = {
  1: 'G-code words consist of a letter and a value. Letter was not found.', 2: 'Missing the expected G-code word value or numeric value format is not valid.',
  3: 'Grbl "$" system command was not recognized or supported.', 4: 'Negative value received for an expected positive value.',
  5: 'Homing cycle failure. Homing is not enabled via settings.', 6: 'Minimum step pulse time must be greater than 3 µs.',
  7: 'An EEPROM read failed. Auto-restoring affected EEPROM to default values.', 8: 'Grbl "$" command cannot be used unless Grbl is IDLE.',
  9: 'G-code commands are locked out during alarm or jog state.', 10: 'Soft limits cannot be enabled without homing also enabled.',
  11: 'Max characters per line exceeded. Received command line was not executed.', 12: 'Grbl "$" setting value causes the step rate to exceed the maximum supported.',
  13: 'Safety door detected as opened and door state initiated.', 14: 'Build info or startup line exceeded EEPROM line length limit.',
  15: 'Jog target exceeds machine travel. Jog command has been ignored.', 16: 'Jog command has no "=" or contains prohibited G-code.',
  17: 'Laser mode requires PWM output.', 20: 'Unsupported or invalid G-code command found in block.',
  21: 'More than one G-code command from same modal group found in block.', 22: 'Feed rate has not yet been set or is undefined.',
  23: 'G-code command in block requires an integer value.', 24: 'More than one G-code command that requires axis words found in block.',
  25: 'Repeated G-code word found in block.', 26: 'No axis words found in block for G-code command or current modal state which requires them.',
  27: 'Line number value is invalid.', 28: 'G-code command is missing a required value word.',
  29: 'G59.x work coordinate systems are not supported.', 30: 'G53 only allowed with G0 and G1 motion modes.',
  31: 'Axis words found in block when no command or current modal state uses them.', 32: 'G2 and G3 arcs require at least one in-plane axis word.',
  33: 'Motion command target is invalid.', 34: 'Arc radius value is invalid.', 35: 'G2 and G3 arcs require at least one in-plane offset word.',
  36: 'Unused value words found in block.', 37: 'G43.1 dynamic tool length offset is not assigned to configured tool length axis.',
  38: 'Tool number greater than max supported value.',
};
const ALARMS = {
  1: 'Hard limit triggered. Position is likely lost; re-home.', 2: 'Soft limit: the move is beyond the machine travel. Position kept; unlock with $X.',
  3: 'Reset while in motion. Position is likely lost; re-home.', 4: 'Probe fail: the probe was not in the expected state before the cycle.',
  5: 'Probe fail: the probe did not touch within the travel.', 6: 'Homing fail: the cycle was reset.', 7: 'Homing fail: the safety door opened.',
  8: 'Homing fail: could not clear the limit switch. Increase pull-off or check wiring.', 9: 'Homing fail: could not find the limit switch within the travel.',
  10: 'Homing fail: second dual-axis switch not found.',
};

// a G-code program -> [{ text, n }]: comments ( ) and ; removed, spaces removed, upper case, blank lines dropped,
// n the 1-based line number in the original program
function clean(gcode) {
  const out = [];
  String(gcode).split(/\r?\n/).forEach((raw, i) => {
    const t = raw.replace(/\([^)]*\)/g, '').replace(/;.*$/, '').replace(/\s+/g, '').replace(/^%$/, '').toUpperCase();
    if (t) out.push({ text: t, n: i + 1 });
  });
  return out;
}

// '<Run|MPos:1.000,2.000,3.000|FS:500,8000|WCO:0,0,0|Ov:100,100,100>' -> { state, mpos, wpos, wco, feed, spindle, ov, buf, rx, pins }
function parseStatus(s, prev = {}) {
  const body = s.trim().replace(/^</, '').replace(/>$/, ''), parts = body.split('|'), st = { state: parts[0].split(':')[0], sub: parts[0].split(':')[1] };
  const nums = v => v.split(',').map(Number);
  for (const p of parts.slice(1)) {
    const [k, v = ''] = p.split(':');
    if (k === 'MPos') st.mpos = nums(v); else if (k === 'WPos') st.wpos = nums(v); else if (k === 'WCO') st.wco = nums(v);
    else if (k === 'FS') { const [f, sp] = nums(v); st.feed = f; st.spindle = sp; } else if (k === 'F') st.feed = +v;
    else if (k === 'Ov') st.ov = nums(v); else if (k === 'Bf') { const [b, r] = nums(v); st.buf = b; st.rx = r; } else if (k === 'Pn') st.pins = v; else if (k === 'Ln') st.ln = +v;
  }
  // GRBL sends WCO only now and then: keep the last one, and work out the position it did not send
  const wco = st.wco || prev.wco || null; st.wco = wco;
  if (st.mpos && !st.wpos && wco) st.wpos = st.mpos.map((v, i) => v - (wco[i] || 0));
  if (st.wpos && !st.mpos && wco) st.mpos = st.wpos.map((v, i) => v + (wco[i] || 0));
  if (st.mpos && !st.wpos) st.wpos = st.mpos.slice();
  if (!st.ov && prev.ov) st.ov = prev.ov;
  return st;
}

class Streamer {
  constructor(o = {}) {
    this.write = o.write || (() => {}); this.rx = o.rx || RX; this.stopOnError = o.stopOnError !== false;
    this.handlers = {}; this.lines = []; this.next = 0; this.sent = []; this.acked = 0;
    this.running = false; this.paused = false; this.status = {}; this.buf = ''; this.errors = [];
  }
  on(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); return this; }
  emit(ev, v) { for (const fn of this.handlers[ev] || []) fn(v); }
  get inflight() { return this.sent.reduce((s, x) => s + x.bytes, 0); }
  load(gcode) {
    if (this.running) throw new Error('A program is running. Stop it first.');
    this.lines = clean(gcode); this.next = 0; this.acked = 0; this.errors = [];
    const long = this.lines.find(l => l.text.length + 1 > this.rx);
    if (long) throw new Error(`Line ${long.n} is ${long.text.length} characters, longer than the controller's ${this.rx}-byte buffer.`);
    return this.lines.length;
  }
  start() { if (!this.lines.length) throw new Error('Load a program first.'); this.running = true; this.paused = false; this.emit('state', 'running'); this.pump(); }
  // pause sends feed hold so the machine stops at once; resume sends cycle start and carries on streaming
  pause() { this.paused = true; this.realtime(RT.hold); this.emit('state', 'paused'); }
  resume() { this.paused = false; this.realtime(RT.resume); this.emit('state', this.running ? 'running' : 'idle'); this.pump(); }
  // stop: stop sending, then soft-reset the controller so nothing it buffered runs (GRBL clears its buffers)
  stop(reset = true) {
    const was = this.running; this.running = false; this.paused = false;
    if (reset) { this.realtime(RT.reset); this.sent = []; }
    if (was) this.emit('state', 'stopped');
  }
  send(line) { const t = clean(line).map(l => l.text); for (const x of t) this.queueCmd(x); this.pump(); }
  queueCmd(text) { (this.cmds = this.cmds || []).push({ text, n: 0, cmd: true }); }
  realtime(b) { this.write(b); }
  // send what fits in the controller's receive buffer: queued commands first, then program lines
  pump() {
    for (;;) {
      let item = null, fromCmd = false;
      if (this.cmds && this.cmds.length) { item = this.cmds[0]; fromCmd = true; }
      else if (this.running && !this.paused && this.next < this.lines.length) item = this.lines[this.next];
      if (!item) break;
      const bytes = item.text.length + 1;
      if (this.inflight + bytes > this.rx) break;
      if (fromCmd) this.cmds.shift(); else this.next++;
      this.sent.push({ n: item.n, text: item.text, bytes, cmd: !!item.cmd });
      this.write(item.text + '\n');
    }
  }
  receive(chunk) {
    this.buf += chunk;
    let i; while ((i = this.buf.search(/\r?\n/)) >= 0) { const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + (this.buf[i] === '\r' ? 2 : 1)); if (line) this.line(line); }
    // a status report may arrive without a newline at the end of a chunk
    if (/^<[^>]*>$/.test(this.buf.trim())) { const l = this.buf.trim(); this.buf = ''; this.line(l); }
  }
  line(l) {
    if (l === 'ok' || /^error:/i.test(l)) {
      const done = this.sent.shift();
      if (/^error:/i.test(l)) {
        const code = +l.split(':')[1], e = { code, text: ERRORS[code] || l, line: done ? done.n : 0, gcode: done ? done.text : '', source: done && done.cmd ? 'command' : 'program' };
        this.errors.push(e); this.emit('error', e);
        if (this.stopOnError && done && !done.cmd && this.running) { this.running = false; this.emit('state', 'error'); }
      }
      if (done && !done.cmd) { this.acked++; this.emit('progress', { done: this.acked, total: this.lines.length, line: done.n }); }
      if (this.running && this.next >= this.lines.length && !this.sent.some(x => !x.cmd)) { this.running = false; this.emit('done', { lines: this.acked, errors: this.errors.length }); this.emit('state', 'idle'); }
      this.pump(); return;
    }
    if (l[0] === '<') { this.status = parseStatus(l, this.status); this.emit('status', this.status); return; }
    if (/^ALARM:/i.test(l)) {
      const code = +l.split(':')[1]; this.running = false; this.sent = [];
      this.emit('alarm', { code, text: ALARMS[code] || l }); this.emit('state', 'alarm'); return;
    }
    if (/^Grbl|^GrblHAL/i.test(l)) { this.sent = []; this.cmds = []; if (this.running) { this.running = false; this.emit('state', 'stopped'); } this.emit('log', l); this.emit('hello', l); return; }
    this.emit('log', l);
  }
}

/* ---------------------------------------------------------------- Web Serial */
async function connect(opts = {}) {
  const nav = opts.navigator || root.navigator;
  if (!nav || !nav.serial) throw new Error('This browser has no Web Serial. Use the Planform desktop app, Chrome or Edge.');
  const port = opts.port || await nav.serial.requestPort();
  await port.open({ baudRate: opts.baudRate || 115200 });
  const enc = new TextEncoder(), writer = port.writable.getWriter();
  // realtime bytes 0x80+ are single raw bytes, not UTF-8
  const bytesOf = s => { const out = []; for (const ch of s) { const c = ch.charCodeAt(0); if (c < 0x80) out.push(...enc.encode(ch)); else out.push(c & 0xff); } return new Uint8Array(out); };
  const st = new Streamer({ write: s => { writer.write(bytesOf(s)).catch(e => st.emit('log', 'Write failed: ' + e.message)); }, rx: opts.rx || RX });
  let alive = true; const reader = port.readable.getReader(), dec = new TextDecoder();
  (async () => {
    try { for (;;) { const { value, done } = await reader.read(); if (done) break; st.receive(dec.decode(value, { stream: true })); } }
    catch (e) { if (alive) st.emit('log', 'Connection lost: ' + e.message); }
    finally { if (alive) { alive = false; st.emit('state', 'disconnected'); } }
  })();
  const timer = setInterval(() => { if (alive) st.realtime(RT.status); }, opts.poll || 200);
  st.port = port;
  st.close = async () => {
    alive = false; clearInterval(timer);
    try { await reader.cancel(); } catch (_) {} try { reader.releaseLock(); } catch (_) {}
    try { writer.releaseLock(); } catch (_) {} try { await port.close(); } catch (_) {}
    st.emit('state', 'disconnected');
  };
  setTimeout(() => st.realtime(RT.status), 300);
  return st;
}

/* ---------------------------------------------------------------- the Machine panel */
const CSS = `.mc{border-top:1px solid var(--rule);margin-top:8px;padding-top:6px;font-size:12.5px}
.mc h3{margin:2px 0 6px;font-size:13px}.mc .row{display:flex;gap:4px;flex-wrap:wrap;align-items:center;margin:4px 0}
.mc .btn{font-size:12px;padding:2px 8px}.mc .st{font-weight:600}.mc .st.alarm,.mc .st.error{color:var(--err)}.mc .st.run{color:var(--ok)}
.mc .dro{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;font-family:var(--f-mono,monospace);font-variant-numeric:tabular-nums}
.mc .dro div{border:1px solid var(--rule);border-radius:3px;padding:2px 5px;background:var(--paper)}.mc .dro b{color:var(--muted);font-weight:500;margin-right:4px}
.mc .jog{display:grid;grid-template-columns:repeat(4,34px);gap:3px}.mc .jog .btn{padding:3px 0}
.mc progress{width:100%}.mc .log{max-height:90px;overflow:auto;font-family:var(--f-mono,monospace);font-size:11px;color:var(--muted);white-space:pre-wrap}
.mc .log .e{color:var(--err)}.mc select{font-size:12px}`;

// host: { box (element), gcode() -> { text, name } | null, toast(msg, bad), esc }
function installUI(host) {
  const box = host.box, esc = host.esc || (s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]));
  if (!box) return null;
  if (!document.getElementById('mc-css')) { const c = document.createElement('style'); c.id = 'mc-css'; c.textContent = CSS; document.head.appendChild(c); }
  let m = null, state = 'disconnected', prog = null, log = [], stepXY = 1, stepZ = 0.1, feed = 1000, prog_name = '';
  const say = (t, cls) => { log.push({ t, cls }); if (log.length > 60) log.shift(); paintLog(); };
  const fx = v => (v == null || isNaN(v) ? '—' : v.toFixed(3));
  function render() {
    const s = m ? m.status : {}, w = s.wpos || [], ov = s.ov || [100, 100, 100], on = !!m, busy = state === 'running' || state === 'paused';
    box.innerHTML = `<div class="mc"><h3>Machine <span class="scount">GRBL / grblHAL over USB</span></h3>
<div class="row">${on ? '<button class="btn" data-m="disconnect">Disconnect</button>' : '<button class="btn primary" data-m="connect">Connect…</button>'}
<span class="st ${/alarm|error/i.test(s.state || state) ? 'alarm' : s.state === 'Run' ? 'run' : ''}">${esc(on ? (s.state || 'Connected') : 'Not connected')}</span>${s.state === 'Alarm' || state === 'alarm' ? '<button class="btn" data-m="unlock" title="$X: clear the alarm lock">Unlock</button>' : ''}</div>
${on ? `<div class="dro"><div><b>X</b>${fx(w[0])}</div><div><b>Y</b>${fx(w[1])}</div><div><b>Z</b>${fx(w[2])}</div></div>
<div class="row" style="color:var(--muted)">Feed ${s.feed ?? '—'} mm/min · spindle ${s.spindle ?? '—'} rpm · overrides F${ov[0]} % R${ov[1]} % S${ov[2]} %</div>
<div class="row"><div class="jog">
<span></span><button class="btn" data-j="Y" data-s="1">Y+</button><span></span><button class="btn" data-j="Z" data-s="1">Z+</button>
<button class="btn" data-j="X" data-s="-1">X−</button><button class="btn" data-m="jogcancel" title="Stop jogging">■</button><button class="btn" data-j="X" data-s="1">X+</button><span></span>
<span></span><button class="btn" data-j="Y" data-s="-1">Y−</button><span></span><button class="btn" data-j="Z" data-s="-1">Z−</button></div>
<div style="display:flex;flex-direction:column;gap:3px;margin-left:6px">
<label>XY step <select data-v="stepXY">${[0.1, 1, 10, 50].map(v => `<option${v === stepXY ? ' selected' : ''}>${v}</option>`).join('')}</select> mm</label>
<label>Z step <select data-v="stepZ">${[0.01, 0.1, 1, 5].map(v => `<option${v === stepZ ? ' selected' : ''}>${v}</option>`).join('')}</select> mm</label>
<label>Jog feed <select data-v="feed">${[200, 500, 1000, 3000].map(v => `<option${v === feed ? ' selected' : ''}>${v}</option>`).join('')}</select></label></div></div>
<div class="row"><button class="btn" data-m="home" ${busy ? 'disabled' : ''}>Home ($H)</button><button class="btn" data-m="zeroxy" ${busy ? 'disabled' : ''}>Zero X Y</button><button class="btn" data-m="zeroz" ${busy ? 'disabled' : ''}>Zero Z</button><button class="btn" data-m="gozero" ${busy ? 'disabled' : ''}>Go to X0 Y0</button></div>
<div class="row"><button class="btn${busy ? '' : ' primary'}" data-m="run" ${busy ? 'disabled' : ''}>Send G-code</button>${state === 'paused' ? '<button class="btn primary" data-m="resume">Resume (~)</button>' : `<button class="btn" data-m="pause" ${state === 'running' ? '' : 'disabled'}>Pause (!)</button>`}<button class="btn" data-m="stop" ${busy ? '' : 'disabled'}>Stop</button></div>
${prog ? `<div class="row" style="display:block"><progress max="${prog.total}" value="${prog.done}"></progress> ${prog.done} / ${prog.total} lines${prog_name ? ' of ' + esc(prog_name) : ''}${prog.line ? ` (line ${prog.line})` : ''}</div>` : ''}
<div class="row">Feed <button class="btn" data-o="feedDown10">−10 %</button><button class="btn" data-o="feed100">100 %</button><button class="btn" data-o="feedUp10">+10 %</button>
 Spindle <button class="btn" data-o="spindleDown10">−10 %</button><button class="btn" data-o="spindle100">100 %</button><button class="btn" data-o="spindleUp10">+10 %</button></div>` : '<p class="smsg">Connect a GRBL or grblHAL machine by USB to jog it, set zero and send the G-code made above. Check the program in a simulator first; keep a hand near the emergency stop.</p>'}
<div class="log"></div></div>`;
    paintLog();
  }
  function paintLog() { const el = box.querySelector('.mc .log'); if (el) { el.innerHTML = log.map(l => `<div class="${l.cls || ''}">${esc(l.t)}</div>`).join(''); el.scrollTop = el.scrollHeight; } }
  let rT = 0; const soon = () => { if (!rT) rT = setTimeout(() => { rT = 0; render(); }, 120); };
  async function doConnect() {
    try {
      m = await connect();
      m.on('status', soon).on('state', s => { state = s; if (s === 'disconnected') { m = null; } soon(); })
        .on('progress', p => { prog = p; soon(); })
        .on('error', e => { say(e.source === 'program' ? `error:${e.code} at line ${e.line} (${e.gcode}): ${e.text}` : `error:${e.code} for ${e.gcode}: ${e.text}`, 'e'); if (host.toast) host.toast(`Machine error ${e.code}${e.line ? ' at line ' + e.line : ''}: ${e.text}`, true); })
        .on('alarm', a => { say(`ALARM:${a.code} ${a.text}`, 'e'); if (host.toast) host.toast(`Machine alarm ${a.code}: ${a.text}`, true); })
        .on('done', d => { say(`Finished: ${d.lines} lines sent${d.errors ? `, ${d.errors} errors` : ''}.`); if (host.toast) host.toast('The machine has finished the program.'); })
        .on('log', l => say(l));
      state = 'idle'; say('Connected.'); render();
    } catch (e) { if (e && e.name === 'NotFoundError') return; if (host.toast) host.toast(e.message, true); }
  }
  box.addEventListener('change', e => { const v = e.target.dataset.v; if (!v) return; const x = +e.target.value; if (v === 'stepXY') stepXY = x; else if (v === 'stepZ') stepZ = x; else feed = x; });
  box.addEventListener('click', async e => {
    const b = e.target.closest('[data-m],[data-j],[data-o]'); if (!b) return;
    if (b.dataset.o) { if (m) m.realtime(RT[b.dataset.o]); return; }
    if (b.dataset.j) { if (!m) return; const ax = b.dataset.j, d = (ax === 'Z' ? stepZ : stepXY) * +b.dataset.s; m.send(`$J=G91G21${ax}${d}F${ax === 'Z' ? Math.min(feed, 500) : feed}`); return; }
    const a = b.dataset.m;
    try {
      if (a === 'connect') return doConnect();
      if (!m) return;
      if (a === 'disconnect') { if (state === 'running' && !confirm('A program is running. Stop it and disconnect?')) return; m.stop(state === 'running'); await m.close(); m = null; state = 'disconnected'; render(); return; }
      if (a === 'unlock') m.send('$X'); else if (a === 'home') m.send('$H'); else if (a === 'jogcancel') m.realtime(RT.jogCancel);
      else if (a === 'zeroxy') m.send('G10L20P0X0Y0'); else if (a === 'zeroz') m.send('G10L20P0Z0'); else if (a === 'gozero') m.send('G90G0X0Y0');
      else if (a === 'pause') m.pause(); else if (a === 'resume') m.resume();
      else if (a === 'stop') { m.stop(true); say('Stopped: soft reset sent. Re-home or check zero before running again.'); }
      else if (a === 'run') {
        const g = host.gcode && host.gcode(); if (!g || !g.text) { if (host.toast) host.toast('Make a toolpath and its G-code first (G-code button above).', true); return; }
        const n = m.load(g.text); prog_name = g.name || ''; prog = { done: 0, total: n, line: 0 };
        if (!confirm(`Send ${n} lines of ${prog_name || 'G-code'} to the machine now? Check zero, the tool and the clamps first.`)) { prog = null; return; }
        m.start(); say(`Streaming ${n} lines.`);
      }
    } catch (err) { if (host.toast) host.toast(err.message, true); }
    render();
  });
  render();
  return { render, get machine() { return m; } };
}

return { RX, RT, ERRORS, ALARMS, clean, parseStatus, Streamer, connect, installUI };
});
