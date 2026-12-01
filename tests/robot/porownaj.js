// Porównuje wyniki robota: wersja obecna (przed zmianą) vs wersja po zmianie.
// Użycie: node tests/robot/porownaj.js <wyniki-przed.json> <wyniki-po.json>
const fs = require('fs');

const [before, after] = process.argv.slice(2).map(f => JSON.parse(fs.readFileSync(f, 'utf8')));
const key = r => `${r.role}|${r.area}|${r.name}`;
const norm = e => e.replace(/http:\/\/localhost:\d+/g, '').replace(/eq\.[0-9a-f-]{8,}/g, 'eq.<id>').replace(/\d{6,}/g, '<n>').replace(/\s+/g, ' ').trim();
const errSet = r => new Set((r.errors || []).map(norm));

const bMap = new Map(before.map(r => [key(r), r]));
const aMap = new Map(after.map(r => [key(r), r]));
const keys = [...new Set([...bMap.keys(), ...aMap.keys()])];

const same = [], better = [], worse = [], changed = [];
for (const k of keys) {
  const b = bMap.get(k), a = aMap.get(k);
  if (!b || !a) { changed.push({ k, note: !b ? 'tylko po zmianie' : 'tylko przed zmianą' }); continue; }
  const be = errSet(b), ae = errSet(a);
  const newErr = [...ae].filter(e => !be.has(e));
  const goneErr = [...be].filter(e => !ae.has(e));
  if (b.ok === a.ok && newErr.length === 0 && goneErr.length === 0 && (b.finalPath || '') === (a.finalPath || '')) same.push(k);
  else if ((!b.ok && a.ok) || (newErr.length === 0 && goneErr.length > 0)) better.push({ k, goneErr });
  else if ((b.ok && !a.ok) || newErr.length > 0) worse.push({ k, newErr, note: a.note });
  else changed.push({ k, note: `przed: ${b.finalPath || b.note} / po: ${a.finalPath || a.note}` });
}

console.log(`Bez zmian: ${same.length}`);
console.log(`Lepiej po zmianie: ${better.length}`); better.forEach(x => console.log('  +', x.k, x.goneErr.slice(0, 2).join(' | ')));
console.log(`Inaczej (do oceny): ${changed.length}`); changed.forEach(x => console.log('  ~', x.k, x.note));
console.log(`GORZEJ po zmianie: ${worse.length}`); worse.forEach(x => console.log('  !', x.k, x.newErr.slice(0, 3).join(' | '), x.note || ''));
process.exit(worse.length ? 1 : 0);
