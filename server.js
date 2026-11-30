// ASHA Vaani server — zero dependencies (Node 18+). Serves the PWA and a JSON API.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const P = require('./src/parser');
const { seed } = require('./src/seed');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const API_KEY = process.env.ANTHROPIC_API_KEY || '';
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';

// ---------- storage (file-backed JSON; synthetic records only) ----------
fs.mkdirSync(DATA_DIR, { recursive: true });
let db = fs.existsSync(DB_FILE) ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) : seed();
const save = () => fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
save();

const today = () => P.iso(new Date());
const byId = (id) => db.patients.find((p) => p.id === id);
const publicPatient = (p) => ({ id: p.id, name: p.name, nameHi: p.nameHi, type: p.type, village: p.village, relation: p.relation, pregnancyMonth: p.pregnancyMonth, dob: p.dob });

// ---------- LLM extraction (optional) ----------
async function extractLLM(text) {
  const sys = `You extract structured data from an ASHA health worker's spoken visit note (Hindi, Hinglish or English).
Return ONLY a JSON object: {"intent": one of ["record_visit","today_schedule","previous_visit","vaccines_pending","report","correction","followups"],
"patient_name": string|null, "pregnancy_month": integer 1-9|null, "services": string[], "next_date_phrase": string|null, "uncertain": string[]}.
Never guess. If a value is not clearly spoken, use null and list the field in "uncertain". Do not diagnose or prescribe.`;
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL, max_tokens: 400, system: sys, messages: [{ role: 'user', content: text }] }),
  });
  if (!r.ok) throw new Error('LLM HTTP ' + r.status);
  const j = await r.json();
  const raw = j.content?.[0]?.text || '';
  const o = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
  // schema validation
  const intents = ['record_visit', 'today_schedule', 'previous_visit', 'vaccines_pending', 'report', 'correction', 'followups'];
  if (!intents.includes(o.intent)) throw new Error('invalid intent');
  const month = Number.isInteger(o.pregnancy_month) && o.pregnancy_month >= 1 && o.pregnancy_month <= 9 ? o.pregnancy_month : null;
  return {
    intent: o.intent,
    patientText: typeof o.patient_name === 'string' ? o.patient_name : '',
    pregnancyMonth: month,
    services: Array.isArray(o.services) ? o.services.filter((s) => typeof s === 'string').slice(0, 10) : [],
    nextDate: o.next_date_phrase ? P.parseNextDate('agli ' + o.next_date_phrase) : null,
    uncertain: Array.isArray(o.uncertain) ? o.uncertain : [],
  };
}

async function extract(text) {
  const rules = P.extractRules(text, db.patients);
  let engine = 'rules', note = API_KEY ? '' : 'ANTHROPIC_API_KEY not set — using on-device rule parser';
  let out = { ...rules, uncertain: [] };
  if (API_KEY) {
    try {
      const l = await extractLLM(text);
      engine = 'llm';
      const cands = P.matchPatients(l.patientText + ' ' + text, db.patients).map((p) => p.id);
      out = {
        intent: l.intent,
        candidates: cands.length ? cands : rules.candidates,
        pregnancyMonth: l.pregnancyMonth ?? rules.pregnancyMonth,
        services: l.services.length ? l.services : rules.services,
        nextDate: l.nextDate ?? rules.nextDate,
        uncertain: l.uncertain,
      };
    } catch (e) { note = 'AI service unavailable (' + e.message + ') — fell back to rule parser'; }
  }
  out.candidates = out.candidates.map((id) => publicPatient(byId(id)));
  return { ...out, engine, note };
}

// ---------- domain queries ----------
function pendingFollowups() {
  return db.followups.filter((f) => f.status === 'pending').sort((a, b) => a.due.localeCompare(b.due))
    .map((f) => ({ ...f, patient: publicPatient(byId(f.patientId)) }));
}
function state() {
  const t = today();
  return {
    today: t,
    aiEngine: API_KEY ? 'llm' : 'rules',
    aiNote: API_KEY ? `Claude (${MODEL}) extraction enabled` : 'ANTHROPIC_API_KEY not set — on-device rule parser active',
    patients: db.patients.map(publicPatient),
    schedule: pendingFollowups().filter((f) => f.due <= t),
    followups: pendingFollowups(),
    recent: db.visits.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6)
      .map((v) => ({ ...v, patient: publicPatient(byId(v.patientId)) })),
  };
}
function lastVisit(patientId) {
  return db.visits.filter((v) => v.patientId === patientId && v.status === 'confirmed').sort((a, b) => b.date.localeCompare(a.date))[0] || null;
}
function report(month) {
  const m = month || today().slice(0, 7);
  const vs = db.visits.filter((v) => v.status === 'confirmed' && v.date.startsWith(m));
  const services = {};
  vs.forEach((v) => v.services.forEach((s) => (services[s] = (services[s] || 0) + 1)));
  const types = {};
  vs.forEach((v) => { const ty = byId(v.patientId)?.type || 'other'; types[ty] = (types[ty] || 0) + 1; });
  return {
    month: m, totalVisits: vs.length, householdsCovered: new Set(vs.map((v) => v.patientId)).size,
    byType: types, services,
    immunisations: Object.entries(services).filter(([k]) => /vaccine|Polio|BCG/.test(k)).reduce((a, [, n]) => a + n, 0),
    followupsCreated: db.followups.filter((f) => f.createdAt.startsWith(m)).length,
    followupsPending: db.followups.filter((f) => f.status === 'pending').length,
    generatedAt: new Date().toISOString(), source: 'Confirmed records only',
  };
}
function saveVisit(body) {
  const { clientId, patientId, pregnancyMonth, services, nextDate, notes, transcript } = body;
  if (!clientId) throw new Error('clientId required');
  const dup = db.visits.find((v) => v.clientId === clientId);
  if (dup) return { visit: dup, duplicate: true };
  const p = byId(patientId);
  if (!p) throw new Error('unknown patient');
  if (!Array.isArray(services) || !services.length) throw new Error('services required');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate || '')) throw new Error('nextDate required');
  if (p.type === 'pregnant' && !(pregnancyMonth >= 1 && pregnancyMonth <= 9)) throw new Error('pregnancyMonth required');
  const visit = {
    id: 'v' + crypto.randomUUID().slice(0, 8), clientId, patientId, date: today(), pregnancyMonth: pregnancyMonth || null,
    services, nextDate, notes: notes || '', transcript: String(transcript || '').slice(0, 1000),
    status: 'confirmed', confirmedBy: 'asha-demo', createdAt: new Date().toISOString(), history: [],
  };
  db.visits.push(visit);
  if (pregnancyMonth) p.pregnancyMonth = pregnancyMonth;
  // close today's pending follow-ups for this patient, create the next one
  db.followups.forEach((f) => { if (f.patientId === patientId && f.status === 'pending' && f.due <= today()) f.status = 'done'; });
  db.followups.push({ id: 'f' + crypto.randomUUID().slice(0, 8), patientId, due: nextDate, kind: p.type === 'child' ? 'Immunisation' : p.type === 'pregnant' ? 'ANC check-up' : 'Home visit', status: 'pending', fromVisit: visit.id, createdAt: new Date().toISOString() });
  save();
  return { visit, duplicate: false };
}
function correctVisit(id, changes) {
  const v = db.visits.find((x) => x.id === id);
  if (!v) throw new Error('visit not found');
  const allowed = ['pregnancyMonth', 'services', 'nextDate', 'notes'];
  const diff = {};
  allowed.forEach((k) => { if (changes[k] !== undefined && changes[k] !== null) { diff[k] = { from: v[k], to: changes[k] }; v[k] = changes[k]; } });
  v.history.push({ at: new Date().toISOString(), diff });
  if (diff.nextDate) { const f = db.followups.find((x) => x.fromVisit === id); if (f) f.due = v.nextDate; }
  if (diff.pregnancyMonth) byId(v.patientId).pregnancyMonth = v.pregnancyMonth;
  save();
  return v;
}

// ---------- http ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
const readBody = (req) => new Promise((ok, bad) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 1e5) req.destroy(); }); req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch (e) { bad(e); } }); });

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) {
      const r = url.pathname.slice(5);
      if (r === 'health') return send(res, 200, { ok: true, aiEngine: API_KEY ? 'llm' : 'rules' });
      if (r === 'state') return send(res, 200, state());
      if (r === 'report') return send(res, 200, report(url.searchParams.get('month')));
      if (r === 'extract' && req.method === 'POST') { const b = await readBody(req); return send(res, 200, await extract(String(b.text || ''))); }
      if (r === 'parse-slot' && req.method === 'POST') {
        const b = await readBody(req); const t = String(b.text || '');
        return send(res, 200, { pregnancyMonth: P.parseMonth(t + ' mahina') || P.parseMonth(t), services: P.parseServices(t), nextDate: P.parseNextDate('agli ' + t), candidates: P.matchPatients(t, db.patients).map((p) => publicPatient(p)), confirm: P.isConfirm(t), deny: P.isDeny(t) });
      }
      if (r.startsWith('patients/') && r.endsWith('/last-visit')) { const id = r.split('/')[1]; return send(res, 200, { patient: publicPatient(byId(id)), visit: lastVisit(id) }); }
      if (r === 'visits' && req.method === 'POST') return send(res, 200, saveVisit(await readBody(req)));
      if (r === 'visits/recent-by-day') { const d = url.searchParams.get('date'); return send(res, 200, db.visits.filter((v) => v.date === d).map((v) => ({ ...v, patient: publicPatient(byId(v.patientId)) }))); }
      if (r.startsWith('visits/') && req.method === 'PUT') return send(res, 200, correctVisit(r.split('/')[1], await readBody(req)));
      if (r === 'reset' && req.method === 'POST') { db = seed(); save(); return send(res, 200, { ok: true }); }
      return send(res, 404, { error: 'not found' });
    }
    let f = path.join(__dirname, 'public', path.normalize(url.pathname === '/' ? '/index.html' : url.pathname).replace(/^(\.\.[/\\])+/, ''));
    if (!f.startsWith(path.join(__dirname, 'public')) || !fs.existsSync(f)) f = path.join(__dirname, 'public', 'index.html');
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  } catch (e) { send(res, 400, { error: e.message }); }
}).listen(PORT, () => console.log(`ASHA Vaani running on http://localhost:${PORT}  (AI: ${API_KEY ? 'Claude' : 'rule parser — key not set'})`));
