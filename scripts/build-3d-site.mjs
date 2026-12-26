// Builds the GitHub Pages site that serves the 3D exercise data to the app (never bundled in the APK):
// <out>/3d/ gets TalktoFit 3D Exercises' data folder (MIT; gym machines from gym3d, MIT, licence kept with
// them) plus manifest.json, a fingerprint per file so the app re-downloads only what changed.
// Usage: node scripts/build-3d-site.mjs <talktofit clone> <out> [tag]
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execSync } from 'child_process';
const [src, out, tag = ''] = process.argv.slice(2);
const D = path.join(out, '3d');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(D, { recursive: true });
fs.cpSync(path.join(src, 'data'), D, { recursive: true });
fs.copyFileSync(path.join(src, 'LICENSE'), path.join(D, 'LICENSE.txt'));
const files = {};
let bytes = 0;
const walk = (dir) => {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) walk(p);
    else {
      const rel = path.relative(D, p).split(path.sep).join('/');
      const buf = fs.readFileSync(p);
      bytes += buf.length;
      files[rel] = [crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12), buf.length];
    }
  }
};
walk(D);
let commit = '';
try { commit = execSync('git rev-parse HEAD', { cwd: src }).toString().trim(); } catch {}
const manifest = { source: 'https://github.com/cihataykas/talktofit-3d-exercises', tag, commit, built: new Date().toISOString(), files };
manifest.version = crypto.createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 12);
fs.writeFileSync(path.join(D, 'manifest.json'), JSON.stringify(manifest));
fs.writeFileSync(path.join(out, 'index.html'), `<!doctype html><meta charset="utf-8"><title>AFS Lift 3D data</title><p>3D exercise data for <a href="https://github.com/design-af/afs-lift">AFS Lift</a>, from <a href="${manifest.source}">TalktoFit 3D Exercises</a> ${tag} (MIT, <a href="3d/LICENSE.txt">licence</a>). Gym machines from <a href="https://github.com/devteamdrew/gym3d">gym3d</a> (MIT, <a href="3d/equipment/gym3d-LICENSE.txt">licence</a>). The app downloads what it needs from <code>3d/</code>.</p>`);
fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log(`${Object.keys(files).length} files, ${(bytes / 1e6).toFixed(1)} MB, version ${manifest.version}`);
