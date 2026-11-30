// ASHA Vaani server — zero npm dependencies (Node 18+). Serves the PWA and a JSON API.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const P = require('./src/parser');
const AI = require('./src/ai');
const { seed } = require('./src/seed');

const PORT = +process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');

// ---------- storage (file-backed JSON with atomic writes; synthetic records only) ----------
function writableDir(dir) {
  try { fs.mkdirSync(dir, { recursive: true }); fs.accessSync(dir, fs.constants.W_OK); return dir; }
  catch {
    const alt = path.join(require('os').tmpdir(), 'asha-vaani-data');
    console.warn(`! ${dir} is not writable — storing data in ${alt} instead (not persistent). Fix: docker compose down -v`);
    fs.mkdirSync(alt, { recursive: true }); return alt;
  }
}
const DATA_DIR = writableDir(process.env.DATA_DIR || path.join(__dirname, 'data'));
const DB_FILE = path.join(DATA_DIR, 'db.json');
let db;
try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch { db = seed(); }
const save = () => { fs.writeFileSync(DB_FILE + '.tmp', JSON.stringify(db, null, 2)); fs.renameSync(DB_FILE + '.tmp', DB_FILE); };
save();

const today = () => P.iso(new Date());
const byId = (id) => db.patients.find((p) => p.id === id);
const pub = (p) => p && ({ id: p.id, name: p.name, nameHi: p.nameHi, type: p.type, village: p.village, relation: p.relation, pregnancyMonth: p.pregnancyMonth, dob: p.dob, phone: p.phone ? '••••' + String(p.phone).slice(-4) : undefined, consent: !!p.consent });
const uid = (pfx) => pfx + crypto.randomUUID().slice(0, 8);
const httpErr = (code, msg) => Object.assign(new Error(msg), { code });

// ---------- understanding ----------
async function extract(text) {
  const rules = P.extractRules(text, db.patients);
  let out = { ...rules, uncertain: [] }, engine = 'rules', note = '';
  if (AI.llmProvider()) {
    try {
      const l = await AI.extractLLM(text, today());
      engine = AI.llmProvider();
      const cands = l.patientText ? P.matchPatients(l.patientText, db.patients).map((p) => p.id) : [];
      out = {
        intent: l.intent === 'confirm' || l.intent === 'deny' ? rules.intent : l.intent,
        candidates: cands.length ? cands : rules.candidates,
        pregnancyMonth: l.pregnancyMonth ?? rules.pregnancyMonth,
        services: l.services.length ? l.services : rules.services,
        nextDate: l.nextDate ?? rules.nextDate,
        uncertain: l.uncertain,
      };
    } catch (e) { note = `AI service unavailable (${e.message}) — used on-device parser instead`; }
  }
  out.candidates = out.candidates.map((id) => pub(byId(id)));
  return { ...out, engine, note };
}

// Answer to a single follow-up question. Rules first; AI only if rules found nothing for that slot.
async function parseSlot(text, slot) {
  const r = {
    pregnancyMonth: P.parseMonth(text + ' mahina') || P.parseMonth(text),
    services: P.parseServices(text),
    nextDate: P.parseNextDate('agli ' + text),
    candidates: P.matchPatients(text, db.patients).map(pub),
    confirm: P.isConfirm(text), deny: P.isDeny(text), engine: 'rules',
  };
  const empty = { month: !r.pregnancyMonth, services: !r.services.length, nextDate: !r.nextDate, patient: !r.candidates.length }[slot];
  if (empty && AI.llmProvider()) {
    try {
      const l = await AI.extractLLM(`(Answer to the question about ${slot}) ${text}`, today());
      if (slot === 'month' && l.pregnancyMonth) r.pregnancyMonth = l.pregnancyMonth;
      if (slot === 'services' && l.services.length) r.services = l.services;
      if (slot === 'nextDate' && l.nextDate) r.nextDate = l.nextDate;
      if (slot === 'patient' && l.patientText) r.candidates = P.matchPatients(l.patientText, db.patients).map(pub);
      r.engine = AI.llmProvider();
    } catch (e) { r.note = 'AI unavailable: ' + e.message; }
  }
  return r;
}

// ---------- domain ----------
const withPatient = (x) => ({ ...x, patient: pub(byId(x.patientId)) });
const pending = () => db.followups.filter((f) => f.status === 'pending').sort((a, b) => a.due.localeCompare(b.due)).map(withPatient);
const confirmedVisits = (pid) => db.visits.filter((v) => v.status === 'confirmed' && (!pid || v.patientId === pid)).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

function state() {
  const t = today();
  return {
    today: t, capabilities: AI.capabilities(),
    patients: db.patients.map(pub),
    schedule: pending().filter((f) => f.due <= t),
    followups: pending(),
    recent: confirmedVisits().slice(0, 8).map(withPatient),
  };
}

function report(month) {
  const m = /^\d{4}-\d{2}$/.test(month || '') ? month : today().slice(0, 7);
  const vs = db.visits.filter((v) => v.status === 'confirmed' && v.date.startsWith(m));
  const services = {}, byType = {};
  vs.forEach((v) => { v.services.forEach((s) => (services[s] = (services[s] || 0) + 1)); const ty = byId(v.patientId)?.type || 'other'; byType[ty] = (byType[ty] || 0) + 1; });
  const fu = db.followups.filter((f) => f.due.startsWith(m));
  return {
    month: m, totalVisits: vs.length, householdsCovered: new Set(vs.map((v) => v.patientId)).size, byType, services,
    ancVisits: byType.pregnant || 0,
    immunisations: Object.entries(services).filter(([k]) => /vaccine|Polio|BCG|Penta|MR/i.test(k)).reduce((a, [, n]) => a + n, 0),
    followupsDue: fu.length, followupsDone: fu.filter((f) => f.status === 'done').length,
    followupsPending: db.followups.filter((f) => f.status === 'pending').length,
    overdue: db.followups.filter((f) => f.status === 'pending' && f.due < today()).length,
    visits: vs.map((v) => ({ date: v.date, patient: byId(v.patientId)?.name, village: byId(v.patientId)?.village, pregnancyMonth: v.pregnancyMonth, services: v.services.join('; '), nextDate: v.nextDate, corrected: v.history.length > 0 })),
    generatedAt: new Date().toISOString(), source: 'Confirmed records only',
  };
}
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"` : s; };
function reportCsv(month) {
  const r = report(month);
  const rows = [['Date', 'Patient', 'Village', 'Pregnancy month', 'Services', 'Next check-up', 'Corrected'], ...r.visits.map((v) => [v.date, v.patient, v.village, v.pregnancyMonth || '', v.services, v.nextDate, v.corrected ? 'yes' : 'no'])];
  return rows.map((row) => row.map(csvCell).join(',')).join('\n');
}

function saveVisit(b) {
  if (!b.clientId) throw httpErr(400, 'clientId required');
  const dup = db.visits.find((v) => v.clientId === b.clientId);
  if (dup) return { visit: dup, duplicate: true };
  const p = byId(b.patientId);
  if (!p) throw httpErr(400, 'unknown patient');
  if (!Array.isArray(b.services) || !b.services.length) throw httpErr(400, 'services required');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.nextDate || '')) throw httpErr(400, 'nextDate required');
  if (p.type === 'pregnant' && !(b.pregnancyMonth >= 1 && b.pregnancyMonth <= 9)) throw httpErr(400, 'pregnancyMonth required');
  const visit = {
    id: uid('v'), clientId: String(b.clientId).slice(0, 64), patientId: p.id, date: today(), pregnancyMonth: b.pregnancyMonth || null,
    services: b.services.map((s) => String(s).slice(0, 80)).slice(0, 15), nextDate: b.nextDate, notes: String(b.notes || '').slice(0, 500),
    transcript: String(b.transcript || '').slice(0, 1000), engine: String(b.engine || 'rules').slice(0, 20),
    status: 'confirmed', confirmedBy: 'asha-demo', createdAt: new Date().toISOString(), history: [],
  };
  db.visits.push(visit);
  if (b.pregnancyMonth) p.pregnancyMonth = b.pregnancyMonth;
  db.followups.forEach((f) => { if (f.patientId === p.id && f.status === 'pending' && f.due <= today()) { f.status = 'done'; f.doneAt = new Date().toISOString(); } });
  db.followups.push({ id: uid('f'), patientId: p.id, due: b.nextDate, kind: p.type === 'child' ? 'Immunisation' : p.type === 'pregnant' ? 'ANC check-up' : 'Home visit', status: 'pending', fromVisit: visit.id, createdAt: new Date().toISOString() });
  save();
  return { visit, duplicate: false };
}
function correctVisit(id, ch) {
  const v = db.visits.find((x) => x.id === id);
  if (!v) throw httpErr(404, 'visit not found');
  const diff = {};
  if (ch.pregnancyMonth >= 1 && ch.pregnancyMonth <= 9) diff.pregnancyMonth = ch.pregnancyMonth;
  if (Array.isArray(ch.services) && ch.services.length) diff.services = ch.services.map(String).slice(0, 15);
  if (/^\d{4}-\d{2}-\d{2}$/.test(ch.nextDate || '')) diff.nextDate = ch.nextDate;
  if (typeof ch.notes === 'string') diff.notes = ch.notes.slice(0, 500);
  if (!Object.keys(diff).length) throw httpErr(400, 'no valid changes');
  v.history.push({ at: new Date().toISOString(), before: Object.fromEntries(Object.keys(diff).map((k) => [k, v[k]])) });
  Object.assign(v, diff);
  if (diff.nextDate) { const f = db.followups.find((x) => x.fromVisit === id); if (f) f.due = v.nextDate; }
  if (diff.pregnancyMonth) byId(v.patientId).pregnancyMonth = v.pregnancyMonth;
  save();
  return withPatient(v);
}
function addPatient(b) {
  const name = String(b.name || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 60) throw httpErr(400, 'name required');
  if (!['pregnant', 'child', 'elderly', 'other'].includes(b.type)) throw httpErr(400, 'type must be pregnant, child, elderly or other');
  if (!b.consent) throw httpErr(400, 'consent is required before registering a patient');
  const p = { id: uid('p'), name, nameHi: String(b.nameHi || '').slice(0, 60), type: b.type, village: String(b.village || '').slice(0, 60), relation: String(b.relation || '').slice(0, 60), consent: true, consentAt: new Date().toISOString() };
  if (b.type === 'pregnant' && b.pregnancyMonth >= 1 && b.pregnancyMonth <= 9) p.pregnancyMonth = +b.pregnancyMonth;
  if (b.type === 'child' && /^\d{4}-\d{2}-\d{2}$/.test(b.dob || '')) p.dob = b.dob;
  db.patients.push(p); save();
  return pub(p);
}

// ---------- http plumbing ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const SEC = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
  'permissions-policy': 'microphone=(self), camera=(), geolocation=()',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
};
const send = (res, code, obj) => { res.writeHead(code, { ...SEC, 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
const readRaw = (req, limit) => new Promise((ok, bad) => { const chunks = []; let n = 0; req.on('data', (c) => { n += c.length; if (n > limit) { bad(httpErr(413, 'payload too large')); req.destroy(); } else chunks.push(c); }); req.on('end', () => ok(Buffer.concat(chunks))); req.on('error', bad); });
const readJson = async (req) => { const b = await readRaw(req, 1e5); try { return b.length ? JSON.parse(b) : {}; } catch { throw httpErr(400, 'invalid JSON'); } };

// simple per-IP rate limit for paid AI endpoints
const hits = new Map();
function limited(req, max = 60) {
  const ip = req.socket.remoteAddress, now = Date.now(), h = (hits.get(ip) || []).filter((t) => now - t < 60000);
  h.push(now); hits.set(ip, h); return h.length > max;
}

async function route(req, res, url) {
  const r = url.pathname.slice(5), M = req.method;
  const seg = r.split('/');
  if (r === 'health') return send(res, 200, { ok: true, uptime: process.uptime() | 0 });
  if (r === 'config') return send(res, 200, AI.capabilities());
  if (r === 'state') return send(res, 200, state());
  if (r === 'report') return send(res, 200, report(url.searchParams.get('month')));
  if (r === 'report.csv') { res.writeHead(200, { ...SEC, 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="asha-report-${url.searchParams.get('month') || today().slice(0, 7)}.csv"` }); return res.end('﻿' + reportCsv(url.searchParams.get('month'))); }
  if (r === 'extract' && M === 'POST') { if (limited(req)) throw httpErr(429, 'too many requests'); const b = await readJson(req); return send(res, 200, await extract(String(b.text || '').slice(0, 2000))); }
  if (r === 'parse-slot' && M === 'POST') { const b = await readJson(req); return send(res, 200, await parseSlot(String(b.text || '').slice(0, 1000), String(b.slot || ''))); }
  if (r === 'transcribe' && M === 'POST') {
    if (limited(req, 30)) throw httpErr(429, 'too many requests');
    const audio = await readRaw(req, 8e6);
    if (audio.length < 1000) throw httpErr(400, 'recording too short');
    return send(res, 200, { text: await AI.transcribe(audio, req.headers['content-type'], url.searchParams.get('lang')) });
  }
  if (r === 'tts' && M === 'POST') {
    if (limited(req, 60)) throw httpErr(429, 'too many requests');
    const b = await readJson(req); const mp3 = await AI.speech(String(b.text || ''), b.lang);
    res.writeHead(200, { ...SEC, 'content-type': 'audio/mpeg', 'cache-control': 'no-store' }); return res.end(mp3);
  }
  if (seg[0] === 'patients') {
    if (seg.length === 1 && M === 'GET') return send(res, 200, db.patients.map(pub));
    if (seg.length === 1 && M === 'POST') return send(res, 201, addPatient(await readJson(req)));
    const p = byId(seg[1]); if (!p) throw httpErr(404, 'patient not found');
    if (seg[2] === 'last-visit') return send(res, 200, { patient: pub(p), visit: confirmedVisits(p.id)[0] || null });
    if (!seg[2]) return send(res, 200, { patient: pub(p), visits: confirmedVisits(p.id), followups: db.followups.filter((f) => f.patientId === p.id).sort((a, b) => b.due.localeCompare(a.due)) });
  }
  if (r === 'visits' && M === 'POST') return send(res, 200, saveVisit(await readJson(req)));
  if (r === 'visits/by-day') { const d = url.searchParams.get('date'); return send(res, 200, db.visits.filter((v) => v.date === d && v.status === 'confirmed').map(withPatient)); }
  if (seg[0] === 'visits' && seg[1] && M === 'PUT') return send(res, 200, correctVisit(seg[1], await readJson(req)));
  if (seg[0] === 'followups' && seg[2] === 'done' && M === 'POST') {
    const f = db.followups.find((x) => x.id === seg[1]); if (!f) throw httpErr(404, 'follow-up not found');
    f.status = 'done'; f.doneAt = new Date().toISOString(); save(); return send(res, 200, withPatient(f));
  }
  if (r === 'reset' && M === 'POST') { db = seed(); save(); return send(res, 200, { ok: true }); }
  throw httpErr(404, 'not found');
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname); if (rel === '/') rel = '/index.html';
  let f = path.join(PUBLIC, path.normalize(rel));
  if (!f.startsWith(PUBLIC + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(PUBLIC, 'index.html');
  res.writeHead(200, { ...SEC, 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': path.basename(f) === 'sw.js' ? 'no-cache' : 'public, max-age=300' });
  fs.createReadStream(f).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await route(req, res, url);
    serveStatic(req, res, url);
  } catch (e) {
    const code = Number.isInteger(e.code) ? e.code : 502;
    if (code >= 500 && code !== 501) console.error(`[${req.method} ${url.pathname}]`, e.message);
    if (!res.headersSent) send(res, code, { error: e.message });
  }
});

if (require.main === module) {
  server.listen(PORT, () => {
    const c = AI.capabilities();
    console.log(`ASHA Vaani running on http://localhost:${PORT}`);
    console.log(`  understanding: ${c.understanding.engine} · speech-to-text: ${c.speechToText.engine} · voice: ${c.textToSpeech.engine}`);
  });
}
module.exports = { server, resetDb: () => { db = seed(); save(); } };
