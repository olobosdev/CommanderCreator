// Lógica pura (sin interfaz): lectura de listas, comandantes, precios y fusión de datos.
// Se prueba con: node --test tests/*.mjs

export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[’`´]/g, "'").replace(/[^a-z0-9/]+/g, ' ').trim();
export const frontName = (n) => String(n ?? '').split(/\s*\/\/\s*/)[0];
export const nameKey = (n) => norm(frontName(n));

/* =========================================================
   Lectura de listas
   Formatos: Moxfield, Arena, MTGO (.txt y .dek), ManaBox, Archidekt,
   MTGGoldfish, TappedOut, CSV y texto simple.
   ========================================================= */
const SECTIONS = {
  commander: 'commander', commanders: 'commander', comandante: 'commander', comandantes: 'commander',
  deck: 'main', main: 'main', mainboard: 'main', maindeck: 'main', 'main deck': 'main', mazo: 'main', principal: 'main',
  sideboard: 'side', side: 'side', banquillo: 'side', companion: 'side', companero: 'side',
  maybeboard: 'skip', maybe: 'skip', considering: 'skip', tokens: 'skip', token: 'skip', 'tokens extras': 'skip',
  creature: 'main', creatures: 'main', land: 'main', lands: 'main', instant: 'main', instants: 'main',
  sorcery: 'main', sorceries: 'main', artifact: 'main', artifacts: 'main', enchantment: 'main', enchantments: 'main',
  planeswalker: 'main', planeswalkers: 'main', battle: 'main', battles: 'main', spells: 'main',
  criaturas: 'main', tierras: 'main', instantaneos: 'main', conjuros: 'main', artefactos: 'main', encantamientos: 'main',
};

function sectionOf(line) {
  const t = norm(line.replace(/^(\/\/|#)+/, '').replace(/[(\[]\s*\d+\s*[)\]]/g, '').replace(/:\s*\d*\s*$/, ''));
  return Object.hasOwn(SECTIONS, t) ? SECTIONS[t] : null;
}

const cleanName = (n) => n.trim().replace(/\s+/g, ' ').replace(/\s*\/{1,3}\s*/g, ' // ');

export function parseLine(raw) {
  let s = raw.trim();
  let section = null, foil = false, set = null, num = null;
  if (/^SB:\s*/i.test(s)) { section = 'side'; s = s.replace(/^SB:\s*/i, ''); }
  const q = s.match(/^(\d{1,3})\s*[xX]?\s+(.+)$/);
  const hasQty = !!q;
  const qty = q ? parseInt(q[1], 10) : 1;
  if (q) s = q[2];

  if (/\*CMDR\*/i.test(s)) { section = 'commander'; s = s.replace(/\*CMDR\*/ig, ''); }
  if (/\*(F|E|foil|etched)\*|\((F|FE)\)\s*$/i.test(s)) { foil = true; s = s.replace(/\*(F|E|foil|etched)\*|\((F|FE)\)\s*$/ig, ''); }
  s = s.replace(/\^[^^]*\^/g, '').replace(/\s#\S.*$/, '').trim();           // etiquetas de Archidekt y Moxfield

  const goldNum = s.match(/<([^>]+)>/);                                      // MTGGoldfish: Nombre <número> [SET]
  if (goldNum) { if (/\d/.test(goldNum[1])) num = goldNum[1]; s = s.replace(/<[^>]+>/, '').trim(); }
  const br = s.match(/\[([^\]]*)\]\s*$/);
  if (br) {
    s = s.slice(0, br.index).trim();
    const cat = norm(br[1].replace(/\{[^}]*\}/g, ''));
    if (/noDeck/i.test(br[1]) || /^maybeboard/.test(cat)) section = 'skip';
    else if (/^commander/.test(cat)) section = 'commander';
    else if (/^sideboard/.test(cat)) section = 'side';
    else if (/^[A-Z0-9]{3,5}$/.test(br[1])) set = br[1];
  }
  const rawName = s;
  const p = s.match(/^(.+?)\s+\(([A-Za-z0-9_]{2,6})\)(?:\s+([A-Za-z0-9★†\-]+))?$/);
  if (p) { s = p[1]; set = p[2]; num = p[3] || num; }
  if (!/[a-z]/i.test(s)) return null;
  return { qty, name: cleanName(s), rawName: cleanName(rawName), set: set ? set.toLowerCase() : null, num, foil, section, hasQty };
}

function splitCSV(text, sep) {
  const rows = []; let row = [], cur = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; } else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === sep) { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (ch !== '\r') cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

function parseCSV(text) {
  const first = text.split('\n', 1)[0];
  const sep = ['\t', ';', ','].find((x) => first.includes(x));
  if (!sep) return null;
  const rows = splitCSV(text, sep);
  const head = rows[0].map(norm);
  const col = (...names) => head.findIndex((h) => names.includes(h));
  const iName = col('name', 'card name', 'card', 'nombre');
  const iQty = col('count', 'quantity', 'qty', 'cantidad', 'amount');
  if (iName < 0 || iQty < 0) return null;
  const iSet = col('edition', 'set code', 'set', 'edition code');
  const iNum = col('collector number', 'card number', 'number', 'collector');
  const iFoil = col('foil', 'printing', 'finish');
  const iSid = col('scryfall id');
  const iSec = col('board', 'section', 'category');
  const at = (r, i) => (i >= 0 ? (r[i] || '').trim() : '');
  return rows.slice(1).map((r) => {
    const set = at(r, iSet);
    return {
      qty: parseInt(at(r, iQty), 10) || 1, name: cleanName(at(r, iName)), rawName: cleanName(at(r, iName)),
      set: /^[A-Za-z0-9_]{2,6}$/.test(set) ? set.toLowerCase() : null, num: at(r, iNum) || null,
      foil: /^(foil|etched|true|yes|1)$/i.test(at(r, iFoil)),
      sid: /^[0-9a-f-]{36}$/i.test(at(r, iSid)) ? at(r, iSid).toLowerCase() : null,
      section: sectionOf(at(r, iSec)) || 'main',
    };
  }).filter((e) => e.name);
}

function parseDek(text) {
  const dec = (s) => s.replace(/&apos;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return [...text.matchAll(/<Cards\b([^>]*)>/gi)].map((m) => {
    const a = (k) => dec(m[1].match(new RegExp(`\\b${k}="([^"]*)"`, 'i'))?.[1] || '');
    return { qty: parseInt(a('Quantity'), 10) || 1, name: cleanName(a('Name')), rawName: cleanName(a('Name')), set: null, num: null, foil: false, section: /true/i.test(a('Sideboard')) ? 'side' : 'main' };
  }).filter((e) => e.name);
}

/** Devuelve { entries, name, skipped, ignored }. */
export function parseDeck(input) {
  const text = String(input ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').trim();
  const out = { entries: [], name: '', skipped: 0, ignored: [] };
  if (!text) return out;
  let list;
  if (/<Cards\b/i.test(text)) list = parseDek(text);
  else list = parseCSV(text);
  if (!list) {
    list = [];
    let section = 'main', headers = false, block = 0;
    for (const raw of text.split('\n')) {
      const line = raw.trim();
      if (!line) { block++; continue; }
      const sec = sectionOf(line);
      if (sec) { section = sec; headers = true; continue; }
      if (/^about$/i.test(line)) { headers = true; continue; }
      const nm = line.match(/^(?:Name|Nombre)\s*:?\s+(.+)$/);
      if (nm && !out.name) { out.name = nm[1].trim(); continue; }
      if (/^(\/\/|#)/.test(line)) continue;
      const e = parseLine(line);
      if (!e) { out.ignored.push(line); continue; }
      list.push({ ...e, explicit: !!e.section, section: e.section || section, block });
    }
    // Sin encabezados: un último bloque separado por una línea en blanco es el comandante (1-2 cartas) o el banquillo (MTGO/Arena).
    if (!headers && !list.some((e) => e.explicit) && list.length) {
      const last = list.at(-1).block;
      const tail = list.filter((e) => e.block === last), rest = list.filter((e) => e.block !== last);
      const n = (l) => l.reduce((s, e) => s + e.qty, 0);
      if (rest.length && n(rest) >= 40) {
        if (n(tail) <= 2 && n(rest) >= 90) tail.forEach((e) => (e.section = 'commander'));
        else if (n(tail) <= 15) tail.forEach((e) => (e.section = 'side'));
      }
    }
  }
  for (const e of list) {
    if (e.section === 'skip') { out.skipped += e.qty; continue; }
    out.entries.push({ qty: e.qty, name: e.name, rawName: e.rawName, set: e.set, num: e.num, foil: e.foil, sid: e.sid || null, section: e.section });
  }
  return out;
}

/* =========================================================
   Cartas (formato compacto a partir de Scryfall)
   ========================================================= */
export function commanderInfo(c) {
  const f = c.card_faces?.[0] || c;
  const type = f.type_line || c.type_line || '';
  const text = (f.oracle_text ?? c.oracle_text) || '';
  const legendary = /\bLegendary\b/.test(type);
  const info = {};
  if ((legendary && (/\bCreature\b/.test(type) || (/\b(Vehicle|Spacecraft)\b/.test(type) && (f.power ?? c.power) != null)))
    || /can be your commander/i.test(text)) info.ok = 1;
  if (legendary && /\bBackground\b/.test(type)) info.bg = 1;
  if (/\bTime Lord Doctor$/.test(type)) info.doc = 1;
  const withM = text.match(/^Partner with ([^\n(]+)/m);
  const group = text.match(/^Partner\s*[—–-]\s*([^\n(]+)/m);
  if (withM) info.w = withM[1].trim();
  else if (group) info.g = norm(group[1]);
  else if (/^Friends forever/m.test(text)) info.g = 'friends forever';
  else if (/^Partner\s*(\(|$)/m.test(text) || (c.keywords || []).includes('Partner')) info.g = 'partner';
  if (/Choose a Background/i.test(text)) info.cb = 1;
  if (/Doctor's companion/i.test(text)) info.dc = 1;
  return info;
}

export function compact(c) {
  const p = c.prices || {};
  const o = c.oracle_id || c.card_faces?.[0]?.oracle_id || c.id;
  return {
    id: c.id, o, n: c.name, t: c.type_line || c.card_faces?.[0]?.type_line || '', v: c.cmc ?? 0,
    ci: c.color_identity || [], s: c.set, sn: c.set_name, num: c.collector_number, f: c.finishes || ['nonfoil'],
    b: !c.image_uris && (c.card_faces || []).length > 1 && c.card_faces[1].image_uris ? 1 : 0,
    u: p.usd ? +p.usd : null, uf: p.usd_foil ? +p.usd_foil : p.usd_etched ? +p.usd_etched : null,
    y: (c.released_at || '').slice(0, 4), k: commanderInfo(c), ts: Date.now(),
  };
}

const TYPES = [['Creature', 'creature'], ['Land', 'land'], ['Planeswalker', 'planeswalker'], ['Battle', 'battle'],
  ['Instant', 'instant'], ['Sorcery', 'sorcery'], ['Artifact', 'artifact'], ['Enchantment', 'enchantment']];
export function typeOf(card) {
  const t = String(card?.t || '').split(' // ')[0];
  return (TYPES.find(([w]) => t.includes(w)) || [0, 'other'])[1];
}
export const isBasic = (card) => /\bBasic\b/.test(card?.t || '');

/* ---------- Comandantes ---------- */
export const canLead = (c) => !!c?.k?.ok;
export function canPair(a, b) {
  if (!a || !b || a.o === b.o) return false;
  const x = a.k || {}, y = b.k || {};
  if (x.g && x.g === y.g && x.ok && y.ok) return true;                       // Partner, Partner—Character select, Friends forever…
  if ((x.w && nameKey(x.w) === nameKey(b.n)) || (y.w && nameKey(y.w) === nameKey(a.n))) return true;
  if ((x.cb && y.bg) || (y.cb && x.bg)) return true;
  if ((x.dc && y.doc) || (y.dc && x.doc)) return true;
  return false;
}
export function checkCommanders(list) {
  if (!list.length) return '';
  if (list.length > 2) return 'Un mazo puede tener dos comandantes como máximo.';
  if (list.length === 1) return canLead(list[0]) ? '' : `${frontName(list[0].n)} no puede ser comandante por su cuenta.`;
  return canPair(...list) ? '' : `${frontName(list[0].n)} y ${frontName(list[1].n)} no pueden ser comandantes juntos.`;
}
export const identity = (cards) => ['W', 'U', 'B', 'R', 'G'].filter((c) => cards.some((x) => x?.ci?.includes(c)));

/* =========================================================
   Precios
   rows[id] = [normal, foil, enlace normal, enlace foil]   (Card Kingdom)
   cheap[nombre] = precio más bajo de cualquier edición    (Card Kingdom)
   ========================================================= */
export const isFoil = (card, foil) => !!foil || !(card?.f || ['nonfoil']).includes('nonfoil');
export function priceOf(card, foil, rows = {}, cheap = {}) {
  if (!card) return { v: null, src: '' };
  const fo = isFoil(card, foil), row = rows[card.id];
  const url = row && (fo ? row[3] : row[2]);
  const ck = row && (fo ? row[1] : row[0]);
  if (ck != null) return { v: ck, src: 'CK', url };
  const min = cheap[nameKey(card.n)];
  if (min != null) return { v: min, src: 'CK otra ed.', alt: 1 };
  const tcg = fo ? card.uf ?? card.u : card.u ?? card.uf;
  return tcg != null ? { v: tcg, src: 'TCG', alt: 1 } : { v: null, src: '' };
}

/* =========================================================
   Mazos
   deck = { id, name, cmd:[cid], created, t, del?, cards:{ cid: { sid, o, n, q, foil, sec, h, i, t, del? } } }
   faces:{ cid | 'cover:'+cid: { v, t } } = cara visible (1 = reverso) de la carta y de la portada, por separado
   h = copias que tengo · t = hora del último cambio (para fusionar dispositivos)
   ========================================================= */
export function buildCards(resolved, prev = {}, now = Date.now()) {
  const cards = {};
  resolved.forEach(({ entry: e, card }) => {
    const sec = e.section === 'side' ? 'side' : 'main';
    const base = `${card.o}:${sec}`;
    let cid = base, k = 1;
    while (cards[cid] && !(cards[cid].sid === card.id && cards[cid].foil === (e.foil ? 1 : 0))) cid = `${base}:${++k}`;
    if (cards[cid]) { cards[cid].q += e.qty; return; }
    cards[cid] = { sid: card.id, o: card.o, n: card.n, q: e.qty, foil: e.foil ? 1 : 0, sec, h: 0, i: Object.keys(cards).length, t: now };
    const old = prev[cid];
    if (old && !old.del && !e.set && !e.sid) { cards[cid].sid = old.sid; cards[cid].foil = old.foil; }
  });
  for (const [cid, old] of Object.entries(prev)) {
    if (cards[cid]) { if (!old.del) cards[cid].h = Math.min(old.h || 0, cards[cid].q); }
    else cards[cid] = { ...old, del: 1, t: now };
  }
  return cards;
}
export const live = (deck) => Object.entries(deck?.cards || {}).filter(([, c]) => !c.del).map(([cid, c]) => ({ cid, ...c }));

export function mergeState(a, b) {
  const decks = { ...(a?.decks || {}) };
  for (const [id, r] of Object.entries(b?.decks || {})) {
    const l = decks[id];
    if (!l) { decks[id] = r; continue; }
    const newer = (r.t || 0) > (l.t || 0) ? r : l;
    const cards = { ...l.cards };
    for (const [cid, c] of Object.entries(r.cards || {})) if (!cards[cid] || (c.t || 0) > (cards[cid].t || 0)) cards[cid] = c;
    decks[id] = { ...newer, cards };
    if (l.faces || r.faces) {
      const faces = { ...l.faces };
      for (const [k, f] of Object.entries(r.faces || {})) if (!faces[k] || (f.t || 0) > (faces[k].t || 0)) faces[k] = f;
      decks[id].faces = faces;
    }
    if (newer.del) { decks[id].cards = {}; delete decks[id].faces; }
  }
  return { v: 1, decks };
}

/** Otros mazos donde ya hay copias de la misma carta: { oracle: [{id, name, h}] } */
export function ownedElsewhere(state, deckId) {
  const map = {};
  for (const d of Object.values(state.decks)) {
    if (d.del || d.id === deckId) continue;
    const per = {};
    for (const c of live(d)) if (c.h > 0) per[c.o] = (per[c.o] || 0) + c.h;
    for (const [o, h] of Object.entries(per)) (map[o] ||= []).push({ id: d.id, name: d.name, h });
  }
  return map;
}

export function exportText(items, format) {
  const byName = new Map();
  if (format !== 'moxfield') {
    items.forEach(({ n, card }) => { const k = format === 'ck' ? frontName(card.n) : card.n; byName.set(k, (byName.get(k) || 0) + n); });
    return [...byName].map(([k, n]) => `${n} ${k}`).join('\n');
  }
  return items.map(({ n, card, foil }) => `${n} ${card.n} (${card.s.toUpperCase()}) ${card.num}${isFoil(card, foil) ? ' *F*' : ''}`).join('\n');
}

/* =========================================================
   Búsqueda de cartas en Scryfall
   ========================================================= */
const same = (want, card) => {
  const w = norm(want), full = norm(card.name);
  return w === full || nameKey(want) === nameKey(card.name) || card.name.split(' // ').some((x) => norm(x) === w)
    || (card.card_faces || []).some((f) => norm(f.flavor_name || '') === w) || norm(card.flavor_name || '') === w;
};
/** post(identifiers) -> { data, not_found }; fuzzy(name) -> carta | null */
export async function resolveEntries(entries, { post, fuzzy, onProgress = () => {} }) {
  const found = new Array(entries.length).fill(null), notes = [];
  const passes = [
    (e) => (e.sid ? [{ id: e.sid }] : e.set && e.num ? [{ set: e.set, collector_number: e.num }] : []),
    // Promos: algunas apps exportan "PSNC 260" y Scryfall usa "260p" o "260s"
    (e) => (e.set && /^\d+$/.test(e.num || '') && e.set.length >= 4 ? ['p', 's'].map((x) => ({ set: e.set, collector_number: e.num + x })) : []),
    (e) => (e.set ? [{ name: frontName(e.name), set: e.set }] : []),
    (e) => [{ name: e.name }],
    (e) => (e.name.includes(' // ') ? [{ name: frontName(e.name) }] : []),
    (e) => (e.rawName && e.rawName !== e.name ? [{ name: e.rawName }] : []),
  ];
  for (let p = 0; p < passes.length; p++) {
    const want = [], seen = new Set();
    entries.forEach((e, i) => {
      if (found[i]) return;
      for (const id of passes[p](e)) { const k = JSON.stringify(id); if (!seen.has(k)) { seen.add(k); want.push(id); } }
    });
    for (let i = 0; i < want.length; i += 75) {
      const { data = [] } = await post(want.slice(i, i + 75));
      entries.forEach((e, j) => {
        if (found[j]) return;
        const ids = passes[p](e);
        const hit = data.find((c) => ids.some((id) => (id.id ? c.id === id.id
          : id.collector_number ? c.set === id.set && String(c.collector_number).toLowerCase() === id.collector_number.toLowerCase()
          : !id.set || c.set === id.set)) && same(p === 5 ? e.rawName : e.name, c));
        if (hit) { found[j] = hit; if (p >= 3 && e.set) notes.push(`${frontName(hit.name)}: no encontré ${e.set.toUpperCase()} ${e.num || ''}`.trim() + `, usé ${hit.set.toUpperCase()} ${hit.collector_number}.`); }
      });
      onProgress(found.filter(Boolean).length, entries.length);
    }
    if (found.every(Boolean)) break;
  }
  let tries = 0;
  for (let i = 0; i < entries.length; i++) {
    if (found[i] || !fuzzy || tries++ >= 15) continue;
    const c = await fuzzy(entries[i].name);
    if (c) { found[i] = c; notes.push(`“${entries[i].name}” se interpretó como ${c.name}.`); }
    onProgress(found.filter(Boolean).length, entries.length);
  }
  return {
    resolved: entries.map((entry, i) => ({ entry, raw: found[i] })).filter((x) => x.raw).map((x) => ({ entry: x.entry, card: compact(x.raw) })),
    missing: entries.filter((_, i) => !found[i]), notes,
  };
}
