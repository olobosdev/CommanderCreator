import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../js/core.js';

const one = (l) => C.parseDeck(l).entries[0];
test('formatos de línea', () => {
  const c = (l, x) => { const e = one(l); for (const k in x) assert.equal(e[k], x[k], `${l} -> ${k}`); };
  c('1 Norman Osborn / Green Goblin (SPM) 39', { qty: 1, name: 'Norman Osborn // Green Goblin', set: 'spm', num: '39' });
  c('1 Bonus Round (PLST) BBD-56', { name: 'Bonus Round', set: 'plst', num: 'BBD-56' });
  c('1 Kitsa, Otterball Elite (PBLB) 54p *F*', { num: '54p', foil: true });
  c('4 Lightning Bolt', { qty: 4, set: null });
  c('4x Sol Ring (cmm) 217 [Ramp] ^Have,#37d67a^', { qty: 4, name: 'Sol Ring', set: 'cmm', num: '217' });
  c("1x Atraxa, Praetors' Voice (2x2) 190 *F* [Commander{top}]", { section: 'commander', foil: true, set: '2x2' });
  c('1 Sol Ring <217> [CMM] (F)', { name: 'Sol Ring', set: 'cmm', num: '217', foil: true });
  c('1 Sol Ring (CMM) 217 #ramp #artefactos', { name: 'Sol Ring', num: '217' });
  c('SB: 2 Duress', { section: 'side', qty: 2 });
  c('Fire // Ice', { name: 'Fire // Ice', qty: 1 });
});
test('Arena con secciones', () => {
  const d = C.parseDeck('About\nName Mi mazo\n\nCommander\n1 Tidus, Yuna\'s Guardian (FIC) 3\n\nDeck\n30 Island (J25) 86\n\nSideboard\n2 Negate\n');
  assert.equal(d.name, 'Mi mazo');
  assert.deepEqual(d.entries.map((e) => e.section), ['commander', 'main', 'side']);
});
test('Moxfield, encabezados y maybeboard', () => {
  const d = C.parseDeck('// Commander (1)\n1 A\nCreatures (2)\n2 B\nSIDEBOARD:\n1 C\nMaybeboard\n3 D');
  assert.deepEqual(d.entries.map((e) => [e.name, e.section]), [['A', 'commander'], ['B', 'main'], ['C', 'side']]);
  assert.equal(d.skipped, 3);
});
test('bloque final sin encabezado', () => {
  assert.equal(C.parseDeck('99 Island\n\n1 Talrand').entries[1].section, 'commander');
  assert.equal(C.parseDeck('60 Island\n\n15 Negate').entries[1].section, 'side');
});
test('CSV y .dek', () => {
  const m = C.parseDeck('Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID\n"Tidus, Yuna\'s Guardian",FIC,x,3,foil,mythic,2,1,d5c53af9-7150-4e78-8771-2de7980aa307').entries[0];
  assert.deepEqual([m.qty, m.name, m.set, m.num, m.foil, m.sid.length], [2, "Tidus, Yuna's Guardian", 'fic', '3', true, 36]);
  const x = C.parseDeck('"Count","Tradelist Count","Name","Edition","Condition","Language","Foil","Tags","Last Modified","Collector Number"\n"1","1","Sol Ring","cmm","Near Mint","English","","","","217"').entries[0];
  assert.deepEqual([x.name, x.set, x.num, x.foil], ['Sol Ring', 'cmm', '217', false]);
  const k = C.parseDeck('<?xml version="1.0"?><Deck><Cards CatID="1" Quantity="2" Sideboard="true" Name="Jeska&apos;s Will" /></Deck>').entries[0];
  assert.deepEqual([k.name, k.qty, k.section], ["Jeska's Will", 2, 'side']);
});
const mk = (n, text, type = 'Legendary Creature — X') => C.compact({ id: n, oracle_id: n, name: n, type_line: type, oracle_text: text });
test('parejas de comandantes', () => {
  const sel = 'Partner—Character select (You can have two commanders if both have this ability.)';
  const leo = mk('Leonardo, the Balance', 'Menace\n' + sel), don = mk('Donatello, the Brains', sel);
  const tymna = mk('Tymna', 'Lifelink\nPartner (You can have two commanders if both have partner.)'), thrasios = mk('Thrasios', 'Partner');
  const pir = mk('Pir', 'Partner with Toothy (When…)'), toothy = mk('Toothy', 'Partner with Pir (…)');
  const wilson = mk('Wilson', 'Choose a Background (…)'), bg = mk('Raised by Giants', '', 'Legendary Enchantment — Background');
  assert.ok(C.canPair(leo, don)); assert.ok(C.canPair(tymna, thrasios)); assert.ok(C.canPair(pir, toothy)); assert.ok(C.canPair(bg, wilson));
  assert.ok(!C.canPair(leo, tymna)); assert.ok(!C.canPair(pir, tymna)); assert.ok(!C.canPair(leo, leo));
  assert.equal(C.checkCommanders([leo, don]), ''); assert.match(C.checkCommanders([bg]), /no puede/);
});
test('precio: edición, más barata, TCG', () => {
  const c = { id: 'a', n: 'Jeska’s Will', f: ['nonfoil', 'foil'], u: 9, uf: 12 };
  assert.equal(C.priceOf(c, 0, { a: [5, 7, 'u', 'v'] }).v, 5);
  assert.equal(C.priceOf(c, 1, { a: [5, 7, 'u', 'v'] }).v, 7);
  assert.deepEqual(C.priceOf(c, 0, {}, { 'jeska s will': 3 }), { v: 3, src: 'CK otra ed.', alt: 1 });
  assert.equal(C.priceOf(c, 0).src, 'TCG');
});
test('actualizar lista conserva marcas; fusión por hora', () => {
  const a = { id: 's1', o: 'o1', n: 'A' }, b = { id: 's2', o: 'o2', n: 'B' }, e = (qty, set) => ({ qty, set, foil: false, section: 'main' });
  const first = C.buildCards([{ entry: e(6, 'x'), card: a }, { entry: e(1, 'x'), card: b }], {}, 1);
  first['o1:main'].h = 5;
  const next = C.buildCards([{ entry: e(4), card: { ...a, id: 's9' } }], first, 2);
  assert.equal(next['o1:main'].h, 4); assert.equal(next['o1:main'].sid, 's1'); assert.equal(next['o2:main'].del, 1);
  const L = { decks: { d: { id: 'd', name: 'L', t: 5, cards: { x: { h: 1, t: 9 }, y: { h: 0, t: 1 } } } } };
  const R = { decks: { d: { id: 'd', name: 'R', t: 6, cards: { x: { h: 0, t: 3 }, y: { h: 1, t: 4 } } } } };
  const m = C.mergeState(L, R).decks.d;
  assert.deepEqual([m.name, m.cards.x.h, m.cards.y.h], ['R', 1, 1]);
});
test('búsqueda: corrige promos, nombres cambiados y ediciones inexistentes', async () => {
  const db = [
    { id: '1', oracle_id: '1', name: "Xander's Lounge", set: 'psnc', collector_number: '260p' },
    { id: '2', oracle_id: '2', name: 'Otra carta', set: 'abc', collector_number: '7' },
    { id: '3', oracle_id: '3', name: 'Sol Ring', set: 'cmm', collector_number: '217' },
  ];
  const post = async (ids) => ({ data: ids.flatMap((i) => db.filter((c) => (i.collector_number ? c.set === i.set && c.collector_number === i.collector_number : c.name === i.name && (!i.set || c.set === i.set)))) });
  const r = await C.resolveEntries(C.parseDeck("1 Xander's Lounge (PSNC) 260\n1 Sol Ring (ABC) 7\n1 No Existe").entries, { post, fuzzy: async () => null });
  assert.deepEqual(r.resolved.map((x) => x.card.id), ['1', '3']);
  assert.equal(r.missing[0].name, 'No Existe'); assert.match(r.notes[0], /ABC 7, usé CMM 217/);
});
test('la cara visible se fusiona por separado de las marcas', () => {
  const L = { decks: { d: { id: 'd', t: 1, cards: { x: { h: 1, t: 9 } }, faces: { x: { v: 1, t: 2 } } } } };
  const R = { decks: { d: { id: 'd', t: 1, cards: { x: { h: 0, t: 3 } }, faces: { x: { v: 0, t: 5 }, 'cover:x': { v: 1, t: 4 } } } } };
  const m = C.mergeState(L, R).decks.d;
  assert.deepEqual([m.cards.x.h, m.faces.x.v, m.faces['cover:x'].v], [1, 0, 1]);
  assert.ok(!('faces' in C.mergeState({ decks: { d: { id: 'd', cards: {} } } }, { decks: { d: { id: 'd', cards: {} } } }).decks.d));
});
