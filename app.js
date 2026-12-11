import { Chess } from 'chess.js';
import { Chessground } from 'chessground';

// ---------- config ----------
const MODEL_FILE = 'maia3_5m.onnx';
// A copy next to index.html is used first (optional), then Hugging Face.
const MODEL_SOURCES = [
  './' + MODEL_FILE,
  'https://huggingface.co/cemoss17/maia3-onnx/resolve/main/' + MODEL_FILE,
];
const MODEL_CACHE = 'maia-model-v1';
const MAIA_FLOOR = 1000;   // lowest rating passed to the model; below it the bot is weakened by hand
const STORE = 'maia-chess-v1';
const $ = (id) => document.getElementById(id);

// ---------- state ----------
const defaults = { botElo: 1500, userElo: 1500, playAs: 'white', style: 'human', autoQueen: false };
let saved = {};
try { saved = JSON.parse(localStorage.getItem(STORE) || '{}'); } catch {}
const settings = { ...defaults, ...(saved.settings || {}) };
let color = saved.color === 'black' ? 'black' : 'white';   // user's colour in the current game
let orientation = color;
let moves = Array.isArray(saved.moves) ? saved.moves : [];  // UCI moves from start
let outlook = typeof saved.outlook === 'number' ? saved.outlook : null;
let thinking = false;
let gameId = 0;

const chess = new Chess();
for (const u of moves) { try { chess.move(uciToObj(u)); } catch { break; } }
moves = chess.history({ verbose: true }).map(objToUci);

function save() {
  try { localStorage.setItem(STORE, JSON.stringify({ settings, color, moves, outlook })); } catch {}
}
function uciToObj(u) { return { from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined }; }
function objToUci(m) { return m.from + m.to + (m.promotion || ''); }
const sideToMove = () => (chess.turn() === 'w' ? 'white' : 'black');

// ---------- board ----------
const cg = Chessground($('board'), {
  orientation,
  coordinates: true,
  animation: { enabled: true, duration: 180 },
  highlight: { lastMove: true, check: true },
  premovable: { enabled: false },
  draggable: { enabled: true, showGhost: true },
  movable: { free: false, showDests: true, events: { after: onUserMove } },
});
new ResizeObserver(() => cg.redrawAll()).observe($('board'));

function dests() {
  const d = new Map();
  for (const m of chess.moves({ verbose: true })) {
    if (!d.has(m.from)) d.set(m.from, []);
    d.get(m.from).push(m.to);
  }
  return d;
}

function sync() {
  const turn = sideToMove();
  const userTurn = turn === color && !chess.isGameOver() && !thinking;
  const hist = chess.history({ verbose: true });
  const last = hist[hist.length - 1];
  cg.set({
    fen: chess.fen(),
    orientation,
    turnColor: turn,
    check: chess.inCheck(),
    lastMove: last ? [last.from, last.to] : undefined,
    movable: { color: userTurn ? color : undefined, dests: userTurn ? dests() : new Map() },
  });
  renderMoves();
  renderStatus();
  renderPlayers();
  $('btnUndo').disabled = thinking || !chess.history().some((_, i) => (i % 2 === 0) === (color === 'white'));
}

// ---------- rendering ----------
function renderMoves() {
  const h = chess.history();
  let html = '';
  const mv = (i) => (h[i] ? `<button type="button" class="mv${i === h.length - 1 ? ' cur' : ''}" data-ply="${i + 1}">${esc(h[i])}</button>` : '');
  for (let i = 0; i < h.length; i += 2) html += `<li><span>${i / 2 + 1}.</span>${mv(i)}${mv(i + 1)}</li>`;
  const el = $('moves');
  el.innerHTML = html;
  // Scroll only the list itself, never the page.
  if (h.length !== renderMoves.n) el.scrollTop = el.scrollHeight;
  renderMoves.n = h.length;
}

// Tap a move: go back to the position right after it.
$('moves').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-ply]');
  if (!b) return;
  const ply = +b.dataset.ply;
  if (ply >= moves.length) return;
  goToPly(ply);
});

function goToPly(ply) {
  gameId++;                       // cancels a move Maia may be computing
  thinking = false;
  const keep = moves.slice(0, ply);
  chess.reset();
  moves = [];
  for (const u of keep) applyMove(uciToObj(u));
  save();
  sync();
  if (sideToMove() !== color && !chess.isGameOver()) botMove();
}
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`); }

function renderPlayers() {
  const bot = color === 'white' ? 'black' : 'white';
  $('oppName').textContent = `Maia · ${settings.botElo}`;
  $('youName').textContent = `You · ${settings.userElo}`;
  $('oppDot').className = 'dot ' + (bot === 'white' ? 'w' : 'b');
  $('youDot').className = 'dot ' + (color === 'white' ? 'w' : 'b');
  $('eloChip').textContent = `Maia ${settings.botElo}`;
  $('think').hidden = !thinking;
}

let loadMsg = null;
function renderStatus() {
  let msg;
  if (chess.isCheckmate()) msg = sideToMove() === color ? 'Checkmate. Maia wins.' : 'Checkmate. You win!';
  else if (chess.isStalemate()) msg = 'Stalemate. Draw.';
  else if (chess.isThreefoldRepetition()) msg = 'Draw by repetition.';
  else if (chess.isInsufficientMaterial()) msg = 'Draw: insufficient material.';
  else if (chess.isDraw()) msg = 'Draw by the 50-move rule.';
  else if (loadMsg && sideToMove() !== color) msg = loadMsg;
  else if (thinking) msg = 'Maia is thinking…';
  else if (sideToMove() === color) msg = chess.inCheck() ? 'Check! Your move.' : 'Your move.';
  else msg = loadMsg || 'Maia to move.';
  $('status').textContent = msg;
  if (outlook != null) {
    $('outlook').hidden = false;
    const p = Math.round(outlook * 100);
    $('obFill').style.width = p + '%';
    $('obText').textContent = p + '%';
  } else $('outlook').hidden = true;
}

// ---------- model loading ----------
let maia = null;
const ready = loadMaia();

async function fetchModel(onProgress) {
  let cache = null;
  try { cache = await caches.open(MODEL_CACHE); } catch {}
  if (cache) {
    const hit = await cache.match(MODEL_FILE);
    if (hit) return new Uint8Array(await hit.arrayBuffer());
  }
  let lastErr;
  for (const url of MODEL_SOURCES) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${res.status} for ${url}`);
      if ((res.headers.get('content-type') || '').includes('text/html')) throw new Error('Not a model file: ' + url);
      const total = +res.headers.get('content-length') || 22.6e6;
      const reader = res.body.getReader();
      const parts = []; let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value); got += value.length; onProgress(got, total);
      }
      const bytes = new Uint8Array(got);
      let o = 0; for (const p of parts) { bytes.set(p, o); o += p.length; }
      if (cache) {
        try { await cache.put(MODEL_FILE, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })); } catch {}
      }
      return bytes;
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

async function loadMaia() {
  const bar = $('loadBar');
  const setLoad = (m) => { loadMsg = m; renderStatus(); };
  try {
    setLoad('Loading engine…');
    const [ort, { Maia3 }] = await Promise.all([import('onnxruntime-web'), import('maia3-js/web')]);
    try { ort.env.wasm.numThreads = 1; } catch {}
    const bytes = await fetchModel((got, total) => {
      bar.style.width = Math.min(100, (got / total) * 100).toFixed(1) + '%';
      setLoad(`Downloading Maia (once): ${(got / 1e6).toFixed(1)} of ${(total / 1e6).toFixed(1)} MB`);
    });
    bar.style.width = '100%';
    setLoad('Starting Maia…');
    const m = new Maia3({ variant: '5m', modelBytes: bytes, executionProviders: ['wasm'] });
    await m.load();
    maia = m;
    $('load').classList.add('done');
    loadMsg = null;
    renderStatus();
    return m;
  } catch (e) {
    console.error(e);
    $('load').classList.add('done');
    loadMsg = 'Maia failed to load: ' + (e?.message || e) + '. Tap New game to retry after reloading.';
    renderStatus();
    throw e;
  }
}

// ---------- moves ----------
function applyMove(obj) {
  const m = chess.move(obj);   // throws if illegal
  moves.push(objToUci(m));
  save();
  return m;
}

function onUserMove(orig, dest) {
  const cands = chess.moves({ verbose: true }).filter((m) => m.from === orig && m.to === dest);
  if (!cands.length) return sync();
  if (cands.some((m) => m.promotion)) {
    if (settings.autoQueen) return finishUserMove({ from: orig, to: dest, promotion: 'q' });
    return askPromotion((p) => (p ? finishUserMove({ from: orig, to: dest, promotion: p }) : sync()));
  }
  finishUserMove({ from: orig, to: dest });
}

function finishUserMove(obj) {
  try { applyMove(obj); } catch { return sync(); }
  sync();
  if (!chess.isGameOver()) botMove();
}

function askPromotion(done) {
  const glyph = color === 'white' ? { q: '♕', r: '♖', b: '♗', n: '♘' } : { q: '♛', r: '♜', b: '♝', n: '♞' };
  const row = $('promoRow');
  row.innerHTML = Object.entries(glyph).map(([k, g]) => `<button type="button" data-p="${k}" aria-label="${k}">${g}</button>`).join('');
  $('promo').hidden = false;
  const close = (p) => { $('promo').hidden = true; $('promo').onclick = null; done(p); };
  $('promo').onclick = (ev) => {
    const b = ev.target.closest('button');
    close(b ? b.dataset.p : null);
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function botMove() {
  if (thinking || chess.isGameOver() || sideToMove() === color) return;
  const myGame = gameId;
  thinking = true; sync();
  try {
    const engine = maia || (await ready);
    const fen = chess.fen();
    const prior = moves.slice();
    // Below MAIA_FLOOR, Maia plays at the floor rating and is weakened:
    // flatter move choice (higher temperature) plus occasional random moves.
    const weak = Math.max(0, Math.min(1, (MAIA_FLOOR - settings.botElo) / (MAIA_FLOOR - 500)));
    const human = settings.style === 'human' || weak > 0;
    const opts = {
      fen,
      selfElo: Math.max(MAIA_FLOOR, settings.botElo),
      oppoElo: Math.max(MAIA_FLOOR, settings.userElo),
      temperature: human ? 1.0 + weak : 0,
      topP: human && weak === 0 ? 0.95 : 1.0,
    };
    let res;
    const t0 = performance.now();
    try { res = await engine.predict({ ...opts, priorMoves: prior }); }
    catch { res = await engine.predict(opts); }   // fall back to no history
    const wait = 350 + Math.random() * 500 - (performance.now() - t0);
    if (wait > 0) await sleep(wait);
    if (myGame !== gameId || chess.fen() !== fen) return;

    let uci = res.bestMove;
    const legal = new Set(chess.moves({ verbose: true }).map(objToUci));
    if (!legal.has(uci)) {
      let best = null, bp = -1;
      if (res.moves) for (const [u, p] of res.moves) if (legal.has(u) && p > bp) { best = u; bp = p; }
      uci = best || [...legal][0];
    }
    if (typeof res.winProbability === 'number') outlook = 1 - res.winProbability;
    if (weak > 0 && Math.random() < 0.3 * weak) {
      const all = [...legal];
      uci = all[Math.floor(Math.random() * all.length)];
    }
    applyMove(uciToObj(uci));
  } catch (e) {
    console.error(e);
  } finally {
    if (myGame === gameId) { thinking = false; sync(); }
  }
}

// ---------- controls ----------
function newGame() {
  gameId++;
  thinking = false;
  chess.reset();
  moves = [];
  outlook = null;
  color = settings.playAs === 'random' ? (Math.random() < 0.5 ? 'white' : 'black') : settings.playAs;
  orientation = color;
  save();
  sync();
  if (color === 'black') botMove();
}

function undo() {
  if (thinking) return;
  let n = 0;
  do { if (!chess.undo()) break; moves.pop(); n++; } while (moves.length && sideToMove() !== color);
  if (sideToMove() !== color && moves.length === 0 && color === 'black') { save(); sync(); botMove(); return; }
  if (n) { save(); sync(); }
}

$('btnNew').onclick = () => {
  if (!maia && loadMsg && loadMsg.startsWith('Maia failed')) return location.reload();
  newGame();
};
$('btnUndo').onclick = undo;
$('btnFlip').onclick = () => { orientation = orientation === 'white' ? 'black' : 'white'; cg.set({ orientation }); };

// ---------- settings ----------
const dlg = $('settings');
function openSettings() {
  $('botElo').value = settings.botElo; $('botEloOut').textContent = settings.botElo;
  $('userElo').value = settings.userElo; $('userEloOut').textContent = settings.userElo;
  dlg.querySelector(`input[name=color][value=${settings.playAs}]`).checked = true;
  dlg.querySelector(`input[name=style][value=${settings.style}]`).checked = true;
  $('autoQueen').checked = settings.autoQueen;
  dlg.showModal();
}
$('btnSettings').onclick = openSettings;
$('eloChip').onclick = openSettings;
$('botElo').oninput = (e) => { settings.botElo = +e.target.value; $('botEloOut').textContent = settings.botElo; };
$('userElo').oninput = (e) => { settings.userElo = +e.target.value; $('userEloOut').textContent = settings.userElo; };
dlg.addEventListener('change', (e) => {
  if (e.target.name === 'color') settings.playAs = e.target.value;
  if (e.target.name === 'style') settings.style = e.target.value;
  if (e.target.id === 'autoQueen') settings.autoQueen = e.target.checked;
  save();
});
dlg.addEventListener('close', () => { save(); renderPlayers(); });
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

$('btnPgn').onclick = async () => {
  const d = new Date();
  const date = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
  const pgn = new Chess();
  const head = (k, v) => (pgn.setHeader ? pgn.setHeader(k, v) : pgn.header(k, v));
  head('Event', 'Casual game'); head('Date', date);
  head('White', color === 'white' ? 'You' : `Maia ${settings.botElo}`);
  head('Black', color === 'black' ? 'You' : `Maia ${settings.botElo}`);
  for (const u of moves) pgn.move(uciToObj(u));
  try { await navigator.clipboard.writeText(pgn.pgn()); $('btnPgn').textContent = 'Copied'; }
  catch { $('btnPgn').textContent = 'Copy failed'; }
  setTimeout(() => ($('btnPgn').textContent = 'Copy PGN'), 1500);
};

// ---------- start ----------
sync();
if (sideToMove() !== color && !chess.isGameOver()) botMove();

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
