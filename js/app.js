import {
  parseDeck, resolveEntries, compact, typeOf, isBasic, canLead, canPair, identity, isFoil, priceOf, checkCommanders,
  buildCards, live, mergeState, ownedElsewhere, exportText, frontName, norm,
} from './core.js';

const KEYS = { state: 'cc-state-v1', cards: 'cc-cards-v1', prices: 'cc-prices-v1', sync: 'cc-sync-v1', ui: 'cc-ui-v1' };
const MAR_SYNC_KEY = 'mar-sync-v1';              // token de la web de Marvel (mismo github.io)
const GIST_FILE = 'commander-creator.json';
const API = 'https://api.scryfall.com';

/* ---------- Utilidades ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const view = $('#view');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const usd = (n) => (n == null ? '–' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 3200); }
function download(name, text, type = 'text/plain') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const slug = (s) => norm(s).replace(/[ /]+/g, '-') || 'mazo';
const press = (box, v) => $$('button', box).forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === v));

/* ---------- Transiciones ----------
   Al entrar a una pantalla, cada bloque aparece y sube suavemente cuando llega a la vista (también al hacer scroll).
   "seen" recuerda cuándo empezó cada uno: si la pantalla se vuelve a dibujar, la animación sigue donde iba. */
const RISE = 550, seen = new Map();
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const rise = (el, t) => { el.classList.remove('pre'); el.classList.add('rise'); el.style.animationDelay = `${t - performance.now()}ms`; };
const io = 'IntersectionObserver' in window && new IntersectionObserver((list) => {
  list.filter((e) => e.isIntersecting).forEach(({ target: el }, i) => {
    io.unobserve(el);
    const t = performance.now() + Math.min(i * 45, 450);
    seen.set(el.riseKey, t); rise(el, t);
  });
}, { rootMargin: '0px 0px -3% 0px' });
function reveal() {
  if (!io || calm()) return;
  io.disconnect();
  $$('.home-head, .deck, .empty, .form > h1, .box, .notice, .switch, .hero, .controls, .group > header, [data-cid]', view).forEach((el, i) => {
    const key = (el.riseKey ||= el.dataset.cid || el.getAttribute('href') || (el.parentNode.dataset.g ? 'g:' + el.parentNode.dataset.g : `${el.className}:${i}`));
    const t = seen.get(key);
    if (t == null) { el.classList.add('pre'); io.observe(el); }
    else if (performance.now() - t < RISE) rise(el, t);
  });
}
document.addEventListener('animationend', (e) => { if (e.animationName === 'rise') { e.target.classList.remove('rise'); e.target.style.animationDelay = ''; } });

/* ---------- Estado ---------- */
let state = mergeState({ decks: {} }, store.get(KEYS.state, { decks: {} }));
let db = store.get(KEYS.cards, {});                       // datos de cartas por ID de Scryfall
let ui = { view: 'grid', ...store.get(KEYS.ui, {}) };
const decksLive = () => Object.values(state.decks).filter((d) => !d.del).sort((a, b) => (b.created || 0) - (a.created || 0));
function save() {
  if (!store.set(KEYS.state, state)) {
    localStorage.removeItem(KEYS.prices); localStorage.removeItem(KEYS.cards);   // se pueden volver a descargar
    if (!store.set(KEYS.state, state)) toast('No queda espacio en este dispositivo: descarga un respaldo desde Nube.');
  }
  schedulePush();
}
function touch(deck, cid, patch) { Object.assign(deck.cards[cid], patch, { t: Date.now() }); save(); }

/* ---------- Scryfall ---------- */
let queue = Promise.resolve();
function scry(path, opts) {                               // máximo 2 solicitudes por segundo, como pide Scryfall
  const run = async (retry = true) => {
    const r = await fetch(API + path, { ...opts, headers: { Accept: 'application/json', ...(opts?.body ? { 'Content-Type': 'application/json' } : {}) } });
    if (r.status === 429 && retry) { await wait(31000); return run(false); }
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`Scryfall respondió ${r.status}`);
    return r.json();
  };
  const p = queue.then(() => run());
  queue = p.catch(() => {}).then(() => wait(520));
  return p;
}
const post = async (identifiers) => (await scry('/cards/collection', { method: 'POST', body: JSON.stringify({ identifiers }) })) || { data: [] };
const fuzzy = (name) => scry('/cards/named?fuzzy=' + encodeURIComponent(name));
function remember(list) { list.forEach((c) => (db[c.id] = c)); store.set(KEYS.cards, db); }

async function ensureCards(deck) {
  const ids = [...new Set(live(deck).map((c) => c.sid))];
  const old = Date.now() - 3 * 864e5;
  const need = ids.filter((id) => !db[id] || db[id].ts < old);
  for (let i = 0; i < need.length; i += 75) {
    const { data } = await post(need.slice(i, i + 75).map((id) => ({ id })));
    remember(data.map(compact));
  }
  return need.length > 0;
}
const img = (id, size = 'normal', face = 'front') => `https://cards.scryfall.io/${size}/${face}/${id[0]}/${id[1]}/${id}.jpg`;

/* ---------- Precios de Card Kingdom ---------- */
let prices = store.get(KEYS.prices, { v: '', rows: {} }), cheap = {}, metaP = null;
function loadMeta() {
  return (metaP ||= (async () => {
    try {
      const r = await fetch('data/meta.json', { cache: 'no-cache' }); if (!r.ok) return null;
      const meta = await r.json();
      if (meta.updatedAt !== prices.v) prices = { v: meta.updatedAt, rows: {} };
      cheap = await (await fetch('data/cheapest.json')).json();
      return meta;
    } catch { return null; }
  })());
}
async function loadPrices(ids) {
  if (!(await loadMeta())) return;
  const need = {};
  ids.forEach((id) => { if (!(id in prices.rows)) (need[id.slice(0, 2)] ||= []).push(id); });
  await Promise.all(Object.entries(need).map(async ([k, list]) => {
    try {
      const r = await fetch(`data/prices/${k}.json?v=${encodeURIComponent(prices.v)}`); if (!r.ok) return;
      const j = await r.json(); list.forEach((id) => (prices.rows[id] = j[id] || null));
    } catch { /* se usa TCGplayer */ }
  }));
  store.set(KEYS.prices, prices);
}
const price = (card, foil) => priceOf(card, foil, prices.rows, cheap);
const priceHTML = (p, q = 1) => (p.v == null ? '<span class="price">Sin precio</span>'
  : `<span class="price ${p.alt ? 'alt' : ''}">${usd(p.v)}<small>${esc(p.src)}${q > 1 ? ` c/u` : ''}</small></span>`);

/* ---------- Datos calculados de un mazo ---------- */
function items(deck) { return live(deck).map((c) => ({ ...c, card: db[c.sid] || { id: c.sid, o: c.o, n: c.n, t: '', ci: [], f: ['nonfoil'], s: '', num: '', sn: '', k: {} } })); }
function totals(list) {
  const t = { q: 0, h: 0, have: 0, miss: 0, nop: 0 };
  for (const c of list) { const p = price(c.card, c.foil).v; t.q += c.q; t.h += c.h; if (p == null) t.nop++; t.have += (p || 0) * c.h; t.miss += (p || 0) * (c.q - c.h); }
  return t;
}
const cmdCards = (deck) => (deck.cmd || []).map((cid) => deck.cards[cid]).filter((c) => c && !c.del).map((c) => db[c.sid] || { id: c.sid, n: c.n, ci: [], k: {} });
/** Cara visible guardada en el mazo. key = cid (carta) o 'cover:'+cid (portada, independiente). */
const isBack = (deck, key) => !!deck?.faces?.[key]?.v;
function setFace(deck, key, v) { (deck.faces ||= {})[key] = { v: v ? 1 : 0, t: Date.now() }; save(); }
function artHTML(deck, controls) {
  const cids = (deck.cmd || []).filter((cid) => deck.cards[cid] && !deck.cards[cid].del);
  const list = cids.length ? cids : live(deck).slice(0, 1).map((c) => c.cid);
  return `<div class="art">${list.map((cid) => {
    const c = db[deck.cards[cid].sid] || { id: deck.cards[cid].sid }, back = c.b && isBack(deck, 'cover:' + cid);
    return `<div class="cover" data-cover="${esc(cid)}"><img src="${img(c.id, 'art_crop', back ? 'back' : 'front')}" alt="" loading="lazy">${controls && c.b ? flipBtn(back) : ''}</div>`;
  }).join('')}</div>`;
}
const pipsHTML = (deck) => { const l = cmdCards(deck); if (!l.length) return ''; const ci = identity(l); return `<span class="pips" aria-label="Identidad de color">${(ci.length ? ci : ['C']).map((c) => `<span class="pip ${c}">${c}</span>`).join('')}</span>`; };

/* =========================================================
   Vista: mis mazos
   ========================================================= */
let homeHTML = '';
function renderHome() {
  document.title = 'CommanderCreator';
  const list = decksLive();
  if (!list.length) {
    view.innerHTML = `<div class="empty"><h2>Aún no tienes mazos</h2><p>Pega una lista de Moxfield, Arena u otra app y marca las cartas que ya tienes.</p><a class="btn primary" href="#/nuevo">Crear el primer mazo</a></div>`;
    return reveal();
  }
  const html = `<div class="home-head"><h1>Mis mazos</h1></div><div class="decks">${list.map((d) => {
    const t = totals(items(d)), names = cmdCards(d).map((c) => frontName(c.n)).join(' y ');
    return `<a class="deck" href="#/mazo/${d.id}">${artHTML(d)}<div class="in"><h2>${esc(d.name)}</h2>
      <div class="split"><span>${esc(names && names !== d.name ? names : `${t.q} cartas`)}</span>${pipsHTML(d)}</div>
      <div class="meter"><i style="width:${t.q ? (t.h / t.q) * 100 : 0}%"></i></div>
      <div class="split"><span><b>${t.h}</b> de ${t.q}</span><span>Faltan <b>${usd(t.miss)}</b></span></div></div></a>`;
  }).join('')}</div>`;
  if (html === homeHTML && $('.decks', view)) return;
  view.innerHTML = homeHTML = html; reveal();
}

/* =========================================================
   Comandantes y nombre (se usa al crear y al editar)
   ========================================================= */
function commanderFields(options, sel, name) {      // options: [{cid, card}]
  const lead = options.filter((o) => canLead(o.card)).sort((a, b) => a.card.n.localeCompare(b.card.n));
  const first = options.find((o) => o.cid === sel[0]);
  const second = first ? options.filter((o) => canPair(first.card, o.card)).sort((a, b) => a.card.n.localeCompare(b.card.n)) : [];
  const s2 = second.find((o) => o.cid === sel[1]);
  const opt = (o, on) => `<option value="${esc(o.cid)}" ${on ? 'selected' : ''}>${esc(o.card.n)}</option>`;
  return `<div class="cmd-pick">
    <div><label class="lab">Comandante<select class="field" data-cmd="0"><option value="">Sin comandante</option>${lead.map((o) => opt(o, o === first)).join('')}</select></label>${first ? `<img src="${img(first.card.id)}" alt="${esc(first.card.n)}">` : ''}</div>
    <div ${second.length ? '' : 'hidden'}><label class="lab">Segundo comandante<select class="field" data-cmd="1"><option value="">Ninguno</option>${second.map((o) => opt(o, o === s2)).join('')}</select></label>${s2 ? `<img src="${img(s2.card.id)}" alt="${esc(s2.card.n)}">` : ''}</div>
  </div>${lead.length ? '' : '<p class="hint">No hay cartas en la lista que puedan ser comandante.</p>'}
  <label class="lab">Nombre del mazo<input class="field" data-name maxlength="80" value="${esc(name)}" placeholder="Nombre del mazo" required></label>`;
}
const autoName = (options, sel) => sel.map((cid) => options.find((o) => o.cid === cid)).filter(Boolean).map((o) => frontName(o.card.n)).join(' y ');
/** Conecta los campos; devuelve un objeto con la selección actual. */
function bindCommander(box, options, sel, name) {
  const cur = { sel: sel.slice(), name, custom: !!name && name !== autoName(options, sel) };
  const draw = () => { box.innerHTML = commanderFields(options, cur.sel, cur.name); };
  if (!cur.name) cur.name = autoName(options, cur.sel);
  draw();
  box.onchange = (e) => {
    const i = e.target.dataset.cmd; if (i == null) return;
    if (i === '0') cur.sel = e.target.value ? [e.target.value] : [];
    else cur.sel = e.target.value ? [cur.sel[0], e.target.value] : cur.sel.slice(0, 1);
    if (!cur.custom) cur.name = autoName(options, cur.sel);
    draw(); $(`[data-cmd="${i}"]`, box)?.focus();
  };
  box.oninput = (e) => { if ('name' in e.target.dataset) { cur.name = e.target.value; cur.custom = !!e.target.value.trim(); } };
  return cur;
}
function guessCommanders(resolved, cards) {
  const cidOf = (r) => Object.keys(cards).find((cid) => cards[cid].sid === r.card.id && !cards[cid].del);
  const marked = resolved.filter((r) => r.entry.section === 'commander');
  if (marked.length && marked.length <= 2 && !checkCommanders(marked.map((r) => r.card))) return marked.map(cidOf);
  const lead = marked.find((r) => canLead(r.card)) || (canLead(resolved[0]?.card) ? resolved[0] : null);
  if (!lead) return [];
  const next = !marked.length && resolved[0] === lead && resolved[1] && canPair(lead.card, resolved[1].card) ? resolved[1] : null;
  return [lead, next].filter(Boolean).map(cidOf);
}

/* =========================================================
   Vista: nuevo mazo / actualizar lista
   ========================================================= */
function renderNew(deckId) {
  const deck = deckId ? state.decks[deckId] : null;
  if (deckId && (!deck || deck.del)) return go('#/');
  document.title = deck ? `Actualizar ${deck.name}` : 'Nuevo mazo';
  view.innerHTML = `<div class="form"><h1>${deck ? `Actualizar “${esc(deck.name)}”` : 'Nuevo mazo'}</h1>
    <div class="box">
      ${deck ? '<p class="hint">Pega la lista completa. Las cartas que sigan en el mazo conservan sus marcas; las que ya no estén se quitan.</p>' : ''}
      <label class="lab">Lista de cartas<textarea class="field mono" id="deckText" rows="12" spellcheck="false" placeholder="1 Norman Osborn / Green Goblin (SPM) 39&#10;1 Sol Ring (CMM) 217&#10;6 Island"></textarea></label>
      <p class="hint">Formatos: Moxfield, Arena, MTGO, ManaBox, Archidekt, MTGGoldfish, TappedOut, CSV y texto simple.</p>
      <div class="row"><button class="btn primary" id="analyze" type="button">Leer lista</button><button class="btn" id="pickFile" type="button">Abrir archivo</button><input type="file" id="deckFile" accept=".txt,.csv,.dek,.dec,.mwdeck,text/*" hidden></div>
    </div><div id="step2" class="form"></div></div>`;
  reveal();
  $('#pickFile').onclick = () => $('#deckFile').click();
  $('#deckFile').onchange = async (e) => { const f = e.target.files[0]; if (f) { $('#deckText').value = await f.text(); analyze(); } e.target.value = ''; };
  $('#analyze').onclick = () => analyze();

  async function analyze() {
    const out = $('#step2'), btn = $('#analyze');
    const parsed = parseDeck($('#deckText').value);
    if (!parsed.entries.length) { out.innerHTML = '<div class="notice bad">No encontré cartas en el texto. Usa una carta por línea, por ejemplo: 1 Sol Ring</div>'; return; }
    btn.disabled = true; out.innerHTML = '<div class="notice" role="status" id="prog">Buscando cartas en Scryfall…</div>';
    try {
      const r = await resolveEntries(parsed.entries, { post, fuzzy, onProgress: (n, t) => { const p = $('#prog'); if (p) p.textContent = `Buscando cartas en Scryfall… ${n} de ${t}`; } });
      if (!out.isConnected) return;
      if (!r.resolved.length) { out.innerHTML = '<div class="notice bad">Scryfall no reconoció ninguna carta de la lista.</div>'; return; }
      remember(r.resolved.map((x) => x.card));
      step2(out, r, parsed);
    } catch (err) {
      out.innerHTML = `<div class="notice bad">No se pudo leer la lista: ${esc(err.message)}. Revisa tu conexión e inténtalo de nuevo.</div>`;
    } finally { btn.disabled = false; }
  }

  function step2(out, r, parsed) {
    const cards = buildCards(r.resolved, deck?.cards);
    const now = Object.entries(cards).filter(([, c]) => !c.del);
    const options = now.filter(([cid]) => cid.includes(':main')).map(([cid, c]) => ({ cid, card: db[c.sid] }));
    const total = now.reduce((s, [, c]) => s + c.q, 0);
    const kept = (deck?.cmd || []).filter((cid) => cards[cid] && !cards[cid].del);
    const sel = kept.length ? kept : guessCommanders(r.resolved, cards);
    out.innerHTML = `<div class="notice">Reconocí <b>${total} cartas</b>${parsed.skipped ? ` · ${parsed.skipped} de maybeboard o fichas quedaron fuera` : ''}${r.notes.length ? `<ul>${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}</div>
      ${r.missing.length || parsed.ignored.length ? `<div class="notice bad">Estas líneas no se reconocieron y no se agregarán. Corrígelas arriba y vuelve a leer la lista:<ul>${[...r.missing.map((e) => `${e.qty} ${e.name}`), ...parsed.ignored].map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>` : ''}
      <form class="box"><div id="cmdBox" class="form"></div><div class="row"><button class="btn primary" type="submit">${deck ? 'Guardar cambios' : 'Crear mazo'}</button></div></form>`;
    const cur = bindCommander($('#cmdBox'), options, sel, deck?.name || parsed.name);
    $('form', out).onsubmit = (e) => {
      e.preventDefault();
      const id = deck?.id || (crypto.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2)).slice(0, 12);
      const t = Date.now();
      state.decks[id] = { id, name: cur.name.trim() || 'Mazo sin nombre', cmd: cur.sel, created: deck?.created || t, t, cards };
      if (deck?.faces) state.decks[id].faces = deck.faces;
      save(); go(`#/mazo/${id}`);
    };
    reveal();
    out.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

/* =========================================================
   Vista: mazo
   ========================================================= */
const GROUPS = [['commander', 'Comandante'], ['creature', 'Criaturas'], ['planeswalker', 'Planeswalkers'], ['instant', 'Instantáneos'], ['sorcery', 'Conjuros'],
  ['artifact', 'Artefactos'], ['enchantment', 'Encantamientos'], ['battle', 'Batallas'], ['land', 'Tierras'], ['other', 'Otras'], ['side', 'Banquillo']];
const COLOR = { W: 'Blanco', U: 'Azul', B: 'Negro', R: 'Rojo', G: 'Verde', C: 'Incoloro' };
let deckId = null, elsewhere = {}, filters;
const curDeck = () => state.decks[deckId];
const groupOf = (deck, c) => ((deck.cmd || []).includes(c.cid) ? 'commander' : c.sec === 'side' ? 'side' : typeOf(c.card));

async function openDeck(id) {
  const deck = state.decks[id];
  if (!deck || deck.del) return go('#/');
  if (deckId !== id) { filters = { q: '', st: 'all', type: 'all', colors: new Set(), sort: 'type' }; }
  deckId = id; document.title = `${deck.name} · CommanderCreator`;
  renderDeck();
  try { if (await ensureCards(deck) && deckId === id) renderDeck(); } catch { toast('Sin conexión con Scryfall: se muestran los datos guardados.'); }
  await loadPrices(live(state.decks[id] || deck).map((c) => c.sid));
  if (deckId === id) updatePrices();
}
/** Actualiza los precios sin volver a dibujar las cartas. */
function updatePrices() {
  drawSum();
  if (filters.sort === 'desc' || filters.sort === 'asc') return drawCards();
  const by = new Map(items(curDeck()).map((c) => [c.cid, c]));
  $$('[data-cid]', view).forEach((el) => { const c = by.get(el.dataset.cid), p = $('.price', el); if (c && p) p.outerHTML = priceHTML(price(c.card, c.foil), ui.view === 'list' ? 1 : c.q); });
}

function renderDeck() {
  const deck = curDeck(); if (!deck || deck.del) return go('#/');
  elsewhere = ownedElsewhere(state, deckId);
  const list = items(deck), names = cmdCards(deck).map((c) => frontName(c.n)).join(' y ');
  const types = GROUPS.filter(([k]) => list.some((c) => groupOf(deck, c) === k));
  const all = decksLive(), cmd = cmdCards(deck);
  // Filtro de color: la identidad del comandante (o los colores de las cartas si no hay) más incoloro
  const cols = [...identity(cmd.length ? cmd : list.map((c) => c.card)), 'C'];
  filters.colors.forEach((c) => { if (!cols.includes(c)) filters.colors.delete(c); });
  view.innerHTML = `${all.length > 1 ? `<label class="switch"><span>Mazo</span><select class="field" id="deckSel">${all.map((d) => `<option value="${esc(d.id)}" ${d.id === deckId ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label>` : ''}
    <section class="hero">${artHTML(deck, true)}<div class="in"><div><h1>${esc(deck.name)}</h1>${names && names !== deck.name ? `<p class="hint">${esc(names)}</p>` : ''}</div>
      <div>${pipsHTML(deck)}</div><div id="sum"></div>
      <div class="row"><button class="btn primary" id="saveBtn" type="button">Guardar</button><button class="btn" id="expBtn" type="button">Exportar</button><button class="btn" id="editBtn" type="button">Editar</button><a class="btn" href="#/lista/${deck.id}">Actualizar lista</a></div><p class="hint" id="savedInfo" role="status"></p></div></section>
    <div id="checks"></div>
    <section class="controls" aria-label="Filtros">
      <input class="field" id="q" type="search" placeholder="Buscar carta o edición" aria-label="Buscar carta o edición" value="${esc(filters.q)}">
      <div class="row"><div class="seg" id="fSt"><button type="button" data-v="all">Todas</button><button type="button" data-v="owned">Tengo</button><button type="button" data-v="missing">Faltan</button></div>
        <div class="seg" id="fView"><button type="button" data-v="grid">Imágenes</button><button type="button" data-v="list">Lista</button></div>
        <select class="field" id="fType" aria-label="Tipo"><option value="all">Todos los tipos</option>${types.map(([k, n]) => `<option value="${k}" ${filters.type === k ? 'selected' : ''}>${n}</option>`).join('')}</select>
        <select class="field" id="fSort" aria-label="Ordenar">${[['type', 'Agrupar por tipo'], ['name', 'Nombre'], ['desc', 'Precio: mayor a menor'], ['asc', 'Precio: menor a mayor'], ['cmc', 'Valor de maná']].map(([k, n]) => `<option value="${k}" ${filters.sort === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="row" id="fCol">${cols.map((c) => `<button type="button" class="pip ${c}" data-c="${c}" aria-pressed="${filters.colors.has(c)}" aria-label="${COLOR[c]}">${c}</button>`).join('')}<span class="hint push" id="shown"></span></div>
    </section><div id="cards"></div>`;
  press($('#fSt'), filters.st); press($('#fView'), ui.view);
  drawSum(); drawChecks(list); drawCards(); savedText();
}
function drawSum() {
  const t = totals(items(curDeck()));
  $('#sum').innerHTML = `<div class="meter" role="progressbar" aria-valuenow="${t.h}" aria-valuemax="${t.q}" aria-label="Cartas que tengo"><i style="width:${t.q ? (t.h / t.q) * 100 : 0}%"></i></div>
    <div class="nums" style="margin-top:10px"><div class="have"><b>${t.h} de ${t.q}</b>cartas</div><div><b>${usd(t.miss)}</b>me faltan</div><div><b>${usd(t.have)}</b>tengo</div><div><b>${usd(t.have + t.miss)}</b>mazo completo</div></div>
    ${t.nop ? `<p class="hint">${t.nop} sin precio disponible.</p>` : ''}`;
}
function drawChecks(list) {
  const deck = curDeck(), cmd = cmdCards(deck); if (!cmd.length) return;
  const main = list.filter((c) => c.sec !== 'side'), n = main.reduce((s, c) => s + c.q, 0), ci = identity(cmd), out = [];
  if (n !== 100) out.push(`El mazo tiene ${n} cartas; Commander usa 100.`);
  const off = main.filter((c) => c.card.ci.some((x) => !ci.includes(x)));
  if (off.length) out.push(`Fuera de la identidad de color: ${off.map((c) => frontName(c.n)).join(', ')}.`);
  $('#checks').innerHTML = out.length ? `<div class="notice">${out.map(esc).join('<br>')}</div>` : '';
}
function visible() {
  const deck = curDeck(), q = norm(filters.q);
  const p = (c) => price(c.card, c.foil).v;
  const list = items(deck).filter((c) => {
    if (q && !norm(`${c.n} ${c.card.sn} ${c.card.s} ${c.card.num}`).includes(q)) return false;
    if (filters.st === 'owned' && !c.h) return false;
    if (filters.st === 'missing' && c.h >= c.q) return false;
    if (filters.type !== 'all' && groupOf(deck, c) !== filters.type) return false;
    if (filters.colors.size && !(c.card.ci.length ? c.card.ci.some((x) => filters.colors.has(x)) : filters.colors.has('C'))) return false;
    return true;
  });
  const byName = (a, b) => a.n.localeCompare(b.n);
  const sorts = { type: byName, name: byName, desc: (a, b) => (p(b) ?? -1) - (p(a) ?? -1) || byName(a, b), asc: (a, b) => (p(a) ?? 1e9) - (p(b) ?? 1e9) || byName(a, b), cmc: (a, b) => (a.card.v || 0) - (b.card.v || 0) || byName(a, b) };
  return list.sort(sorts[filters.sort]);
}
const cls = (c) => `${c.h > 0 ? 'some' : ''} ${c.h >= c.q ? 'full' : ''}`;
const verText = (c) => `${c.card.s ? c.card.s.toUpperCase() + ' ' + c.card.num : 'Edición'}${isFoil(c.card, c.foil) ? ' · foil' : ''}`;
const markHTML = (c) => (c.q === 1
  ? `<button class="mark" type="button" data-act="toggle" aria-pressed="${c.h > 0}">${c.h ? '✓ Owned' : 'Not Owned'}</button>`
  : `<div class="count"><button type="button" data-act="minus" aria-label="Quitar una" ${c.h ? '' : 'disabled'}>−</button><button type="button" data-act="toggle" aria-label="${c.h} de ${c.q}. Marcar o desmarcar todas">${c.h} de ${c.q}</button><button type="button" data-act="plus" aria-label="Agregar una" ${c.h < c.q ? '' : 'disabled'}>+</button></div>`);
const alsoHTML = (c) => { const l = !isBasic(c.card) && elsewhere[c.o]; return l ? `<span class="also">También en ${esc(l.map((x) => x.name).join(', '))}</span>` : ''; };
const faceOf = (c) => (c.card.b && isBack(curDeck(), c.cid) ? 'back' : 'front');
const shortName = (c) => (faceOf(c) === 'back' ? c.n.split(' // ')[1] : frontName(c.n));
const FLIP_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11a8 8 0 0 1 14.2-4.4L20.5 9"/><path d="M20.5 3.5V9H15"/><path d="M20 13a8 8 0 0 1-14.2 4.4L3.5 15"/><path d="M3.5 20.5V15H9"/></svg>';
const flipLabel = (back) => (back ? 'Ver el frente' : 'Ver el reverso');
const flipBtn = (back, cl = 'flip') => `<button class="${cl}" type="button" data-act="flip" aria-label="${flipLabel(back)}" title="${flipLabel(back)}">${FLIP_ICON}</button>`;
/** Gira una imagen en 3D: a mitad de giro, cuando queda de canto, cambia de cara. */
const turning = new Set();
async function flipFace(key, root, card, size, onSwap) {
  const pic = $('img', root); if (!pic || turning.has(key)) return;
  turning.add(key);
  const back = !isBack(curDeck(), key), src = img(card.id, size, back ? 'back' : 'front');
  setFace(curDeck(), key, back);
  const pre = new Image(); pre.src = src;
  await Promise.race([pre.decode().catch(() => {}), wait(1500)]);
  const p = 'perspective(900px) ', still = calm();
  const turn = (from, to, easing) => (still ? null : pic.animate([{ transform: `${p}rotateY(${from}deg)` }, { transform: `${p}rotateY(${to}deg)` }], { duration: 230, easing, fill: 'forwards' }).finished.catch(() => {}));
  const box = pic.closest('.pic, .frame'); box?.classList.add('turning');
  await turn(0, back ? 90 : -90, 'ease-in');
  pic.src = src; onSwap?.(pic);
  const b = $('[data-act=flip]', root); if (b) { b.title = flipLabel(back); b.setAttribute('aria-label', flipLabel(back)); }
  await turn(back ? -90 : 90, 0, 'ease-out');
  pic.getAnimations().forEach((x) => x.cancel()); box?.classList.remove('turning');
  turning.delete(key);
}
function flipCard(cid, root) {
  const c = itemOf(cid);
  return flipFace(cid, root, c.card, root.closest('#zoom') ? 'large' : 'normal', (pic) => { pic.alt = shortName(c); const h = $('h3', root); if (h) h.textContent = shortName(c); });
}
function flipCover(root) { const cid = root.dataset.cover; return flipFace('cover:' + cid, root, itemOf(cid).card, 'art_crop'); }
const foilHTML = (c) => (isFoil(c.card, c.foil) ? '<i class="foil" aria-hidden="true"></i>' : '');
function cardHTML(c) {
  if (ui.view === 'list') {
    return `<div class="line ${cls(c)}" data-cid="${esc(c.cid)}"><button class="tick" type="button" data-act="toggle" aria-pressed="${c.h >= c.q}" aria-label="${esc(c.n)}: ${c.h} de ${c.q}">${c.q > 1 ? `${c.h}/${c.q}` : c.h ? '✓' : ''}</button>
      <div><button class="nm" type="button" data-act="zoom">${c.q > 1 ? c.q + ' ' : ''}${esc(frontName(c.n))}</button><button class="ver" type="button" data-act="version">${esc(verText(c))}</button> ${alsoHTML(c)}</div>${priceHTML(price(c.card, c.foil))}</div>`;
  }
  return `<article class="card ${cls(c)}" data-cid="${esc(c.cid)}"><div class="pic"><button type="button" data-act="zoom" aria-label="Ampliar ${esc(c.n)}"><img src="${img(c.card.id, 'normal', faceOf(c))}" alt="${esc(shortName(c))}" loading="lazy"></button>
      ${foilHTML(c)}${c.q > 1 ? `<span class="tag">×${c.q}</span>` : ''}${c.card.b ? flipBtn(faceOf(c) === 'back') : ''}</div>
    <div class="info"><h3>${esc(shortName(c))}</h3><div><button class="ver" type="button" data-act="version" title="${esc(c.card.sn)}: cambiar versión">${esc(verText(c))}</button></div>${priceHTML(price(c.card, c.foil), c.q)}${alsoHTML(c)}${markHTML(c)}</div></article>`;
}
function groupCount(list) { const h = list.reduce((s, c) => s + c.h, 0), q = list.reduce((s, c) => s + c.q, 0); return `${h} de ${q}`; }
function drawCards() {
  const deck = curDeck(), list = visible(), wrap = ui.view === 'list' ? 'list' : 'grid';
  $('#shown').textContent = `${list.reduce((s, c) => s + c.q, 0)} cartas`;
  const groups = filters.sort === 'type' ? GROUPS.map(([k, n]) => [k, n, list.filter((c) => groupOf(deck, c) === k)]).filter((g) => g[2].length) : [['all', '', list]];
  $('#cards').innerHTML = list.length ? groups.map(([k, n, l]) => `<section class="group" data-g="${k}">${n ? `<header><h2>${n}</h2><span>${groupCount(items(deck).filter((c) => groupOf(deck, c) === k))}</span></header>` : ''}<div class="${wrap}">${l.map(cardHTML).join('')}</div></section>`).join('')
    : '<div class="empty">Ninguna carta coincide con esos filtros.</div>';
  reveal();
}
const itemOf = (cid) => items(curDeck()).find((c) => c.cid === cid);
/** Brillo al cambiar de estado: reflejo foil y halo (Owned) o reflejo tenue inverso (Not Owned). */
let fxT;
function shine(el, fx) {
  if (!el || !fx || calm()) return;
  el.classList.add(fx);
  setTimeout(() => el.classList.remove(fx), 1000);
}
function refresh(cid, fx) {
  const deck = curDeck(), c = itemOf(cid), el = $(`[data-cid="${CSS.escape(cid)}"]`, view);
  drawSum();
  const leaves = c && ((filters.st === 'owned' && !c.h) || (filters.st === 'missing' && c.h >= c.q));
  if (!c || !el || (leaves && (!fx || calm()))) return drawCards();
  if (leaves) { clearTimeout(fxT); fxT = setTimeout(() => { if ($('#cards')) drawCards(); }, 900); }   // se va del filtro después del efecto
  const act = document.activeElement?.closest?.('[data-act]')?.dataset.act;
  const had = el.contains(document.activeElement);
  el.outerHTML = cardHTML(c);
  shine($(`[data-cid="${CSS.escape(cid)}"]`, view), fx);
  if (had && act) $(`[data-cid="${CSS.escape(cid)}"] [data-act="${act}"]`, view)?.focus({ preventScroll: true });
  const g = groupOf(deck, c), span = $(`.group[data-g="${g}"] header span`);
  if (span) span.textContent = groupCount(items(deck).filter((x) => groupOf(deck, x) === g));
}
function mark(cid, act) {
  const deck = curDeck(), c = deck.cards[cid], before = c.h;
  const h = act === 'plus' ? Math.min(c.q, c.h + 1) : act === 'minus' ? Math.max(0, c.h - 1) : c.h >= c.q ? 0 : c.q;
  touch(deck, cid, { h });
  const other = elsewhere[c.o];
  if (h > before && other && !isBasic(db[c.sid])) toast(`También la tienes marcada en ${other.map((x) => x.name).join(', ')}.`);
  const fx = h > before && (h === c.q || !before) ? 'fx-on' : before && !h ? 'fx-off' : '';
  refresh(cid, fx);
  return fx;
}
view.addEventListener('click', (e) => {
  const a = e.target.closest('[data-act]'), box = e.target.closest('[data-cid]');
  if (a && box) {
    const cid = box.dataset.cid, act = a.dataset.act;
    if (act === 'zoom') openZoom(cid);
    else if (act === 'version') openVersions(cid);
    else if (act === 'flip') flipCard(cid, box);
    else mark(cid, act);
    return;
  }
  const cover = e.target.closest('[data-cover]');
  if (a && cover) return flipCover(cover);
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'saveBtn') saveNow(b);
  else if (b.id === 'expBtn') openExport();
  else if (b.id === 'editBtn') openEdit();
  else if (b.closest('#fSt')) { filters.st = b.dataset.v; press($('#fSt'), filters.st); drawCards(); }
  else if (b.closest('#fView')) { ui.view = b.dataset.v; store.set(KEYS.ui, ui); press($('#fView'), ui.view); drawCards(); }
  else if (b.closest('#fCol')) { const c = b.dataset.c; filters.colors.has(c) ? filters.colors.delete(c) : filters.colors.add(c); b.setAttribute('aria-pressed', filters.colors.has(c)); drawCards(); }
});
view.addEventListener('change', (e) => { if (e.target.id === 'deckSel') return go(`#/mazo/${e.target.value}`); if (e.target.id === 'fType') { filters.type = e.target.value; drawCards(); } if (e.target.id === 'fSort') { filters.sort = e.target.value; drawCards(); } });
let qT; view.addEventListener('input', (e) => { if (e.target.id === 'q') { clearTimeout(qT); qT = setTimeout(() => { filters.q = e.target.value; if ($('#cards')) drawCards(); }, 130); } });

/* ---------- Vista ampliada ---------- */
let zoomCid = null;
function drawZoom() {
  const c = itemOf(zoomCid); if (!c) return $('#zoom').close();
  const p = price(c.card, c.foil), q = encodeURIComponent(frontName(c.n));
  const ck = p.url ? 'https://www.cardkingdom.com/' + p.url : `https://www.cardkingdom.com/catalog/search?search=header&filter%5Bname%5D=${q}`;
  $('#zoomBody').innerHTML = `<div class="in ${cls(c)}" data-cid="${esc(c.cid)}"><div class="frame"><img class="big" src="${img(c.card.id, 'large', faceOf(c))}" alt="${esc(shortName(c))}">${foilHTML(c)}</div>
    <div class="row"><div class="grow"><b>${esc(c.n)}</b><div class="hint">${esc(c.card.sn)} · ${esc(verText(c))}</div></div>${priceHTML(p, c.q)}</div>
    ${alsoHTML(c)}${markHTML(c)}
    <div class="row">${c.card.b ? flipBtn(faceOf(c) === 'back', 'btn icon') : ''}<button class="btn" type="button" data-act="version">Cambiar versión</button><button class="btn push" type="button" data-act="close">Cerrar</button></div>
    <div class="links"><a href="${esc(ck)}" target="_blank" rel="noopener">Card Kingdom</a><a href="https://moxfield.com/search?q=${q}" target="_blank" rel="noopener">Moxfield</a><a href="https://scryfall.com/card/${esc(c.card.s)}/${encodeURIComponent(c.card.num)}" target="_blank" rel="noopener">Scryfall</a></div></div>`;
}
function openZoom(cid) { zoomCid = cid; drawZoom(); $('#zoom').showModal(); }
$('#zoom').addEventListener('click', (e) => {
  if (e.target === $('#zoom')) return $('#zoom').close();
  const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
  if (act === 'close') return $('#zoom').close();
  if (act === 'version') { $('#zoom').close(); return openVersions(zoomCid); }
  if (act === 'flip') return flipCard(zoomCid, $('#zoomBody')).then(() => refresh(zoomCid));
  const fx = mark(zoomCid, act);
  drawZoom(); shine($('#zoomBody > .in'), fx); $(`#zoom [data-act="${act}"]`)?.focus();
});

/* ---------- Elegir versión ---------- */
let ver = null;
async function openVersions(cid) {
  const c = itemOf(cid);
  const me = (ver = { cid, list: [], next: null, sort: 'price', q: '', busy: true, err: '' });
  $('#verTitle').textContent = `Versiones de ${frontName(c.n)}`; $('#verQ').value = ''; press($('#verSort'), 'price');
  drawVersions(); $('#verDlg').showModal();
  await moreVersions(me, `/cards/search?order=released&unique=prints&q=${encodeURIComponent(`oracleid:${c.o} game:paper`)}`);
}
async function moreVersions(me, path) {
  me.busy = true; me.err = ''; if (ver === me) drawVersions();
  try {
    const j = await scry(path);
    const got = (j?.data || []).map(compact);
    me.list.push(...got); me.next = j?.has_more ? j.next_page.replace(API, '') : null;
    await loadPrices(got.map((x) => x.id));
  } catch { me.err = 'No se pudieron cargar las versiones. Revisa tu conexión.'; }
  me.busy = false; if (ver === me) drawVersions();
}
/** Precio exacto de una versión (sin usar el de otra edición). */
const exact = (card, foil) => priceOf(card, foil, prices.rows, {});
function drawVersions() {
  const cur = itemOf(ver.cid), q = norm(ver.q), box = $('#verList'); if (!cur) return;
  const low = (x) => Math.min(...x.f.map((f) => exact(x, f !== 'nonfoil').v ?? 1e9));
  let l = ver.list.filter((x) => !q || norm(`${x.sn} ${x.s} ${x.num}`).includes(q));
  if (ver.sort === 'price') l = l.slice().sort((a, b) => low(a) - low(b));
  box.innerHTML = l.map((x) => {
    const fin = [...(x.f.includes('nonfoil') ? [0] : []), ...(x.f.some((f) => f !== 'nonfoil') ? [1] : [])];
    return `<div class="version"><img src="${img(x.id)}" alt="${esc(x.sn)} ${esc(x.num)}" loading="lazy"><b>${esc(x.sn)}</b><span class="hint">${esc(x.s.toUpperCase())} ${esc(x.num)} · ${esc(x.y)}</span>
      ${fin.map((f) => { const p = exact(x, f), on = cur.sid === x.id && +isFoil(cur.card, cur.foil) === f; return `<button class="btn ${on ? 'sel' : ''}" type="button" data-id="${x.id}" data-f="${f}">${on ? '✓ ' : ''}${f ? 'Foil' : 'Normal'} ${p.v == null ? 's/p' : usd(p.v)}${p.src === 'TCG' ? ' TCG' : ''}</button>`; }).join('')}</div>`;
  }).join('') + (ver.busy ? '<p class="hint">Cargando versiones…</p>' : ver.err ? `<p class="hint">${ver.err}</p>` : !l.length ? '<p class="hint">Ninguna versión coincide.</p>' : '')
    + (ver.next && !ver.busy ? '<button class="btn" type="button" data-more>Cargar más versiones</button>' : '');
}
$('#verSort').onclick = (e) => { const v = e.target.dataset.v; if (v) { ver.sort = v; press($('#verSort'), v); drawVersions(); } };
$('#verQ').oninput = (e) => { ver.q = e.target.value; drawVersions(); };
$('#verList').onclick = (e) => {
  if (e.target.closest('[data-more]')) return moreVersions(ver, ver.next);
  const b = e.target.closest('[data-id]'); if (!b) return;
  remember([ver.list.find((x) => x.id === b.dataset.id)]);
  touch(curDeck(), ver.cid, { sid: b.dataset.id, foil: +b.dataset.f });
  $('#verDlg').close(); refresh(ver.cid); if (curDeck().cmd.includes(ver.cid)) renderDeck();
  toast('Versión cambiada');
};

/* ---------- Editar ---------- */
let editCur = null;
function openEdit() {
  const deck = curDeck();
  const options = items(deck).filter((c) => c.sec !== 'side').map((c) => ({ cid: c.cid, card: c.card }));
  editCur = bindCommander($('#editFields'), options, deck.cmd || [], deck.name);
  $('#editDlg').returnValue = ''; $('#editDlg').showModal();
}
$('#editForm').addEventListener('submit', (e) => {
  if (e.submitter?.value !== 'save') return;
  Object.assign(curDeck(), { name: editCur.name.trim() || 'Mazo sin nombre', cmd: editCur.sel, t: Date.now() });
  save(); renderDeck();
});
$('#delDeck').onclick = () => {
  const d = curDeck();
  if (!confirm(`¿Eliminar “${d.name}”? También se borra en tus otros dispositivos sincronizados y no se puede deshacer.`)) return;
  state.decks[d.id] = { id: d.id, name: d.name, del: 1, t: Date.now(), cards: {} };
  save(); $('#editDlg').close(); go('#/'); toast('Mazo eliminado');
};

/* ---------- Exportar ---------- */
const exp = { what: 'missing', fmt: 'moxfield' };
function openExport() { drawExport(); $('#expDlg').showModal(); }
function drawExport() {
  press($('#expWhat'), exp.what); press($('#expFmt'), exp.fmt);
  const order = GROUPS.map((g) => g[0]), deck = curDeck();
  const list = items(deck).map((c) => ({ ...c, n: exp.what === 'all' ? c.q : exp.what === 'owned' ? c.h : c.q - c.h, name: c.n })).filter((c) => c.n > 0)
    .sort((a, b) => order.indexOf(groupOf(deck, a)) - order.indexOf(groupOf(deck, b)) || a.name.localeCompare(b.name));
  $('#expText').value = exportText(list, exp.fmt);
  const v = list.reduce((s, c) => s + (price(c.card, c.foil).v || 0) * c.n, 0), n = list.reduce((s, c) => s + c.n, 0);
  $('#expInfo').textContent = n ? `${n} cartas · ${usd(v)} aprox.` : 'No hay cartas en esta selección.';
  $('#expCk').hidden = exp.fmt !== 'ck'; $('#expCopy').disabled = $('#expDown').disabled = !n;
}
$('#expWhat').onclick = (e) => { if (e.target.dataset.v) { exp.what = e.target.dataset.v; drawExport(); } };
$('#expFmt').onclick = (e) => { if (e.target.dataset.v) { exp.fmt = e.target.dataset.v; drawExport(); } };
$('#expCopy').onclick = async () => {
  const ta = $('#expText');
  try { await navigator.clipboard.writeText(ta.value); } catch { ta.focus(); ta.select(); document.execCommand('copy'); }
  toast('Lista copiada');
};
$('#expDown').onclick = () => download(`${slug(curDeck().name)}-${{ missing: 'faltan', owned: 'tengo', all: 'completo' }[exp.what]}.txt`, $('#expText').value + '\n');

/* =========================================================
   Nube (Gist privado)
   ========================================================= */
let sync = store.get(KEYS.sync, { token: '', gistId: '', last: 0 }), pushT = null, syncing = false, again = false;
function badge(st, label) { $('#syncDot').className = 'dot ' + st; $('#syncLabel').textContent = label; savedText(); }
async function gh(path, opts = {}) {
  const r = await fetch('https://api.github.com' + path, { ...opts, cache: 'no-store', headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${sync.token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
  if (!r.ok) throw Object.assign(new Error(r.status === 401 ? 'el token no es válido o venció' : r.status === 403 ? 'el token no tiene permiso gist' : `GitHub respondió ${r.status}`), { status: r.status });
  return r.json();
}
const content = () => JSON.stringify({ files: { [GIST_FILE]: { content: JSON.stringify(state) } } });
async function findGist() {
  if (sync.gistId) { try { return await gh(`/gists/${sync.gistId}`); } catch (e) { if (e.status !== 404) throw e; sync.gistId = ''; } }
  for (let page = 1; page <= 10; page++) {
    const l = await gh(`/gists?per_page=100&page=${page}`), hit = l.find((g) => g.files?.[GIST_FILE]);
    if (hit) { sync.gistId = hit.id; return gh(`/gists/${hit.id}`); }
    if (l.length < 100) break;
  }
  const g = await gh('/gists', { method: 'POST', body: JSON.stringify({ description: 'CommanderCreator – mazos', public: false, files: { [GIST_FILE]: { content: JSON.stringify(state) } } }) });
  sync.gistId = g.id; return g;
}
/** Botón Guardar: los cambios ya se guardan solos; esto lo fuerza y lo confirma. */
async function saveNow(btn) {
  const local = store.set(KEYS.state, state);
  if (!local) return save();
  if (!sync.token) return toast('Guardado en este dispositivo. Vincula la Nube para verlo en otros.');
  btn.disabled = true; clearTimeout(pushT);
  while (syncing) await wait(150);
  const ok = await syncNow(true);
  btn.disabled = false;
  toast(ok ? 'Guardado en este dispositivo y en la nube.' : 'Guardado en este dispositivo, pero no se pudo subir a la nube.');
}
function savedText() {
  const el = $('#savedInfo'); if (!el) return;
  el.textContent = !sync.token ? 'Los cambios se guardan solos en este dispositivo.'
    : $('#syncDot').classList.contains('ok') ? 'Los cambios se guardan solos. Nube al día.'
    : $('#syncDot').classList.contains('err') ? 'Guardado en este dispositivo. No se pudo subir a la nube.' : 'Guardado en este dispositivo. Subiendo a la nube…';
}
async function syncNow(quiet) {
  if (!sync.token) return;
  let ok = false;
  if (syncing) { again = true; return; }
  syncing = true; badge('busy', 'Guardando');
  try {
    const g = await findGist(), f = g.files?.[GIST_FILE];
    let remote = { decks: {} };
    if (f) remote = JSON.parse(f.truncated ? await (await fetch(f.raw_url)).text() : f.content);
    const before = JSON.stringify(state);
    state = mergeState(state, remote); store.set(KEYS.state, state);
    if (JSON.stringify(mergeState(remote, state)) !== JSON.stringify(mergeState({}, remote))) await gh(`/gists/${sync.gistId}`, { method: 'PATCH', body: content() });
    sync.last = Date.now(); store.set(KEYS.sync, sync); badge('ok', 'Al día'); ok = true;
    if (JSON.stringify(state) !== before && !$('dialog[open]') && !location.hash.startsWith('#/nuevo') && !location.hash.startsWith('#/lista')) show();
    if (!quiet) toast('Mazos sincronizados');
  } catch (e) { badge('err', 'Error'); if (!quiet) toast('No se pudo sincronizar: ' + e.message); }
  syncing = false; syncText();
  if (again) { again = false; schedulePush(); }
  return ok;
}
function schedulePush() { if (!sync.token) return; badge('busy', 'Pendiente'); clearTimeout(pushT); pushT = setTimeout(() => syncNow(true), 1500); }
function syncText() { $('#syncInfo').textContent = sync.token ? `Vinculado${sync.last ? ' · última sincronización: ' + new Date(sync.last).toLocaleString('es') : ''}` : 'Sin vincular: los mazos solo están en este dispositivo.'; }
$('#syncBtn').onclick = async () => {
  $('#tokenInput').value = ''; $('#tokenInput').placeholder = sync.token ? 'Token guardado' : 'ghp_…';
  $('#marToken').hidden = !!sync.token || !store.get(MAR_SYNC_KEY, {})?.token;
  $('#syncNow').hidden = $('#unlink').hidden = !sync.token;
  syncText(); $('#syncDlg').showModal();
  const m = await loadMeta();
  $('#priceInfo').textContent = m ? `Precios de Card Kingdom actualizados: ${new Date(m.updatedAt).toLocaleString('es')}` : 'Aún no hay precios de Card Kingdom: se muestran los de TCGplayer.';
};
async function link(token) { sync = { token, gistId: '', last: 0 }; store.set(KEYS.sync, sync); await syncNow(); $('#marToken').hidden = true; $('#syncNow').hidden = $('#unlink').hidden = false; $('#tokenInput').value = ''; }
$('#useMar').onclick = () => link(store.get(MAR_SYNC_KEY, {}).token);
$('#saveSync').onclick = () => { const t = $('#tokenInput').value.trim(); t ? link(t) : sync.token ? syncNow() : toast('Pega tu token de GitHub'); };
$('#syncNow').onclick = () => syncNow();
$('#unlink').onclick = () => { if (!confirm('¿Desvincular la nube en este dispositivo? Tus mazos locales no se borran.')) return; clearTimeout(pushT); sync = { token: '', gistId: '', last: 0 }; store.set(KEYS.sync, sync); badge('', 'Nube'); $('#syncDlg').close(); };
$('#bkExport').onclick = () => download(`commandercreator-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(state), 'application/json');
$('#bkImport').onclick = () => $('#bkFile').click();
$('#bkFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { const j = JSON.parse(await f.text()); if (!j.decks) throw 0; state = mergeState(state, j); save(); $('#syncDlg').close(); route(); toast('Respaldo restaurado'); } catch { toast('El archivo no es un respaldo válido'); }
};

/* =========================================================
   Navegación e inicio
   ========================================================= */
function go(h) { if (location.hash === h) route(); else location.hash = h; }
let turn = 0;
/** Cambia de pantalla: la actual se desvanece y la nueva sube desde abajo. */
async function route() {
  const me = ++turn;
  if (view.firstChild && !calm()) {
    const out = view.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: 'ease-out', fill: 'forwards' });
    await out.finished.catch(() => {});
    if (me !== turn) return;
    view.innerHTML = ''; out.cancel();
  }
  seen.clear(); window.scrollTo(0, 0); show();
}
function show() {
  const [, page, id] = location.hash.split('/');
  if (page !== 'mazo') deckId = null;
  $('#newLink').hidden = page === 'nuevo';
  $('#homeLink').hidden = !page;
  if (page === 'nuevo') renderNew();
  else if (page === 'lista') renderNew(id);
  else if (page === 'mazo') openDeck(id);
  else { renderHome(); homeData(); }
}
async function homeData() {
  const ids = new Set();
  for (const d of decksLive()) { try { await ensureCards(d); } catch { break; } live(d).forEach((c) => ids.add(c.sid)); }
  await loadPrices([...ids]);
  if (!location.hash || location.hash === '#/' || location.hash === '#') renderHome();
}
window.addEventListener('hashchange', () => { $$('dialog[open]').forEach((d) => d.close()); route(); });
document.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) e.target.closest('dialog').close(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(true); });
window.addEventListener('storage', (e) => { if (e.key === KEYS.state) { state = mergeState(state, store.get(KEYS.state, { decks: {} })); if (!$('dialog[open]') && deckId) renderDeck(); } });
if (sync.token) badge('ok', 'Al día');
route(); syncNow(true);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
