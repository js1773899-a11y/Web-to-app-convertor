'use strict';
const express = require('express');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { generateProject } = require('./generator');

const PORT = process.env.PORT || 3000;
const MAX_BUILDS_PER_HOUR = parseInt(process.env.MAX_BUILDS_PER_HOUR || '10', 10); // per IP
const MAX_QUEUE = parseInt(process.env.MAX_QUEUE || '10', 10);
const BUILD_TIMEOUT_MS = 10 * 60 * 1000;
const JOB_TTL_MS = 30 * 60 * 1000;
const WORK_ROOT = path.join(os.tmpdir(), 'web-to-app-jobs');
fs.mkdirSync(WORK_ROOT, { recursive: true });

const app = express();
if (process.env.TRUST_PROXY) app.set('trust proxy', 1);
app.use(express.json({ limit: '3mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const jobs = new Map();   // id -> job
const hits = new Map();   // ip -> [timestamps]
let queue = Promise.resolve();
let pending = 0;

const RESERVED = new Set(('abstract assert boolean break byte case catch char class const continue default do double else ' +
  'enum extends final finally float for goto if implements import instanceof int interface long native new package private ' +
  'protected public return short static strictfp super switch synchronized this throw throws transient try void volatile ' +
  'while true false null in is as fun val var object when typeof').split(' '));

/* ---------- validation ---------- */
function validate(body) {
  if (!body || typeof body !== 'object') return { error: 'Invalid request.' };

  let u;
  try {
    let raw = String(body.url || '').trim();
    if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw;
    if (raw.length > 2000) throw new Error('long');
    u = new URL(raw);
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error('proto');
    if (!u.hostname.includes('.') && u.hostname !== 'localhost') throw new Error('host');
  } catch (e) {
    return { error: 'Enter a full website address, like https://example.com' };
  }

  const name = String(body.name || '').replace(/[\u0000-\u001f]/g, '').trim();
  if (!name || name.length > 30) return { error: 'App name must be 1 to 30 characters.' };

  const pkg = String(body.pkg || '').trim();
  if (pkg.length > 80 || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(pkg) ||
      pkg.split('.').some(s => RESERVED.has(s))) {
    return { error: 'Package name needs lowercase letters, numbers or underscores, with at least one dot. Example: com.mycompany.myapp' };
  }

  const color = String(body.color || '');
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) return { error: 'Theme color must look like #2D4BFF.' };

  const orient = String(body.orient || 'auto');
  if (!['auto', 'portrait', 'landscape'].includes(orient)) return { error: 'Invalid orientation.' };

  const icons = {};
  for (const d of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
    const b64 = body.icons && body.icons[d];
    if (typeof b64 !== 'string' || b64.length > 600000) return { error: 'Icon data is missing or too large.' };
    const buf = Buffer.from(b64, 'base64');
    const isPng = buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (!isPng) return { error: 'Icons must be PNG images.' };
    icons[d] = buf;
  }

  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'webapp';
  return {
    cfg: { url: u.href, http: u.protocol === 'http:', name, pkg, color, orient, keep: body.keep !== false, slug },
    icons
  };
}

function rateLimited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < 3600 * 1000);
  if (list.length >= MAX_BUILDS_PER_HOUR) { hits.set(ip, list); return true; }
  list.push(now); hits.set(ip, list);
  return false;
}

/* ---------- build ---------- */
function runBuild(job) {
  return new Promise(resolve => {
    job.status = 'building';
    const push = chunk => {
      chunk.toString().split(/\r?\n/).filter(Boolean).forEach(l => job.log.push(l));
      if (job.log.length > 200) job.log.splice(0, job.log.length - 200);
    };
    const child = spawn('gradle', ['assembleDebug', '--no-daemon', '--console=plain'], { cwd: job.dir, env: process.env });
    const timer = setTimeout(() => { job.timedOut = true; child.kill('SIGKILL'); }, BUILD_TIMEOUT_MS);
    child.stdout.on('data', push);
    child.stderr.on('data', push);
    child.on('error', err => {
      clearTimeout(timer);
      job.status = 'error';
      job.error = 'Could not start Gradle: ' + err.message;
      resolve();
    });
    child.on('close', code => {
      clearTimeout(timer);
      const apk = path.join(job.dir, 'app/build/outputs/apk/debug/app-debug.apk');
      if (code === 0 && fs.existsSync(apk)) {
        job.status = 'done';
        job.apk = apk;
      } else {
        job.status = 'error';
        job.error = job.timedOut ? 'The build took too long and was stopped.' : 'The build failed. See the log for details.';
      }
      resolve();
    });
  });
}

/* ---------- routes ---------- */
app.post('/api/build', (req, res) => {
  const ip = req.ip;
  if (pending >= MAX_QUEUE) return res.status(429).json({ error: 'The server is busy. Try again in a few minutes.' });
  const v = validate(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  if (rateLimited(ip)) return res.status(429).json({ error: 'Build limit reached. Try again later.' });

  const id = crypto.randomBytes(12).toString('hex');
  const dir = path.join(WORK_ROOT, id);
  fs.mkdirSync(dir, { recursive: true });
  try {
    generateProject(dir, v.cfg, v.icons);
  } catch (e) {
    console.error(e);
    fs.rmSync(dir, { recursive: true, force: true });
    return res.status(500).json({ error: 'Could not prepare the project.' });
  }

  const job = { id, dir, slug: v.cfg.slug, status: 'queued', log: [], created: Date.now() };
  jobs.set(id, job);
  pending++;
  queue = queue.then(() => runBuild(job)).catch(console.error).finally(() => { pending--; });
  res.json({ id });
});

app.get('/api/status/:id', (req, res) => {
  const job = /^[a-f0-9]{24}$/.test(req.params.id) && jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Build not found or expired.' });
  res.json({ status: job.status, error: job.error || null, log: job.log.slice(-40).join('\n') });
});

app.get('/api/apk/:id', (req, res) => {
  const job = /^[a-f0-9]{24}$/.test(req.params.id) && jobs.get(req.params.id);
  if (!job || job.status !== 'done') return res.status(404).json({ error: 'APK not ready.' });
  res.download(job.apk, job.slug + '.apk');
});

app.get('/health', (req, res) => res.json({ ok: true, queued: pending }));

/* ---------- cleanup ---------- */
setInterval(() => {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (now - job.created > JOB_TTL_MS && (job.status === 'done' || job.status === 'error')) {
      fs.rm(job.dir, { recursive: true, force: true }, () => {});
      jobs.delete(id);
    }
  }
}, 5 * 60 * 1000).unref();

app.listen(PORT, () => console.log('Web to App server running on http://localhost:' + PORT));
