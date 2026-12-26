// Copies the 3D exercises AFS Lift uses from a clone of github.com/cihataykas/talktofit-3d-exercises into
// public/ttf3d for the browser test space (clips, the bodies and equipment they need, skins, the gym3d licence)
// and writes the catalogue to src/data/ttf3d.json. The phone app downloads from GitHub Pages instead. Usage: node scripts/ttf3d-subset.mjs <clone> <id> [id…]   (or ids from a file with @file)
import fs from 'fs';
import path from 'path';
const [src, ...args] = process.argv.slice(2);
const ids = args.flatMap((a) => (a.startsWith('@') ? fs.readFileSync(a.slice(1), 'utf8').split(/\s+/).filter(Boolean) : [a]));
const R = path.join(src, 'data'), OUT = 'public/ttf3d';
const head = (f) => { const b = fs.readFileSync(f); return JSON.parse(b.subarray(8, b.readUInt32LE(4)).toString().trim()); };
const cat = JSON.parse(fs.readFileSync(path.join(R, 'catalog.json')));
const files = new Set(['skins/male.jpg', 'skins/female.jpg', 'equipment/gym3d-LICENSE.txt']);
for (const id of ids) for (const sex of ['male', 'female']) {
  const f = `clips/${id}-${sex}.bin`;
  if (!fs.existsSync(path.join(R, f))) throw new Error(`no clip ${f}`);
  files.add(f);
  const h = head(path.join(R, f));
  for (const e of [h.prop, h.stationary, ...(h.pieces || []).map((p) => p[0])].filter(Boolean)) { files.add(`equipment/${e}.json`); files.add(`equipment/${e}.bin`); }
  files.add(`rigs/${h.rig}.json`); files.add(`rigs/${h.rig}.bin`);
}
fs.rmSync(OUT, { recursive: true, force: true });
let bytes = 0;
for (const f of files) { fs.mkdirSync(path.dirname(path.join(OUT, f)), { recursive: true }); fs.copyFileSync(path.join(R, f), path.join(OUT, f)); bytes += fs.statSync(path.join(OUT, f)).size; }
// the whole catalogue ships (names for matching); `web` lists the ones bundled for the browser test space
const rows = cat.map(({ id, name, muscles, mistakes }) => [id, name, muscles.map((m) => [m.name, m.share]), mistakes.map((m) => [m.id, m.region, m.label])]);
fs.writeFileSync('src/data/ttf3d.json', JSON.stringify({ rows, web: ids }));
console.log(`${ids.length} exercises, ${files.size} files, ${(bytes / 1e6).toFixed(1)} MB`);
