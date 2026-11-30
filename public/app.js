// ASHA Vaani client — conversation engine, views and offline queue.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
const api = async (path, opts = {}) => {
  const r = await fetch('/api/' + path, { headers: { 'content-type': 'application/json' }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); return j;
};

let lang = store.get('lang', 'hi');
let S = null;            // server state
let convo = null;        // active conversation
let online = navigator.onLine;
let lastVoice = false;   // reopen mic automatically only if the user is speaking
const T = () => LANGS[lang];
const isoDate = (d) => new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const fmtDate = (iso, short) => iso ? new Date(iso + 'T00:00').toLocaleDateString(T().locale, short ? { day: 'numeric', month: 'short' } : { weekday: 'long', day: 'numeric', month: 'long' }) : '—';
function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.add('hidden'), 3500); }

// ---------- voice wiring ----------
Object.assign(Voice.opts, {
  lang: () => lang, inMode: store.get('inMode', 'auto'), outMode: store.get('outMode', 'auto'), rate: store.get('rate', 0.95),
  onLevel: (v) => ($('#ring').style.transform = `scale(${1 + v * 0.6})`),
  onInterim: (t) => showHeard(t),
  onNoise: () => setStatus(T().noisy),
  onState: (s) => {
    $('#mic').className = 'mic ' + (s === 'idle' ? '' : s);
    setStatus(s === 'listening' ? T().listening : s === 'thinking' ? T().thinking : s === 'speaking' ? '🔊' : T().tap);
  },
});
const setStatus = (t) => ($('#status').textContent = t);
function showHeard(t) { const h = $('#heard'); h.classList.toggle('hidden', !t); h.innerHTML = `<b>${T().heard}:</b> ${esc(t)}`; }
function setQuestion(t) { $('#question').textContent = t; }

async function listenOnce() {
  if (!Voice.canListen()) { toast('Voice input needs Chrome/Edge (or set OPENAI_API_KEY). You can type below.'); $('#typeIn').focus(); return; }
  try {
    const text = await Voice.listen(T());
    if (text === null) return;                       // user stopped manually mid-way
    if (!text) { setQuestion(T().noHear); showQuick(); return; }
    lastVoice = true; handle(text);
  } catch (e) {
    const msg = /not-allowed|Permission/i.test(e.message) ? 'Microphone permission denied — allow it in the browser address bar.' : /network/.test(e.message) ? 'Speech service unreachable (network). Type below instead.' : 'Voice input error: ' + e.message;
    bot(msg, true); toast(msg);
  }
}

// ---------- conversation output ----------
function addMsg(text, cls) { const d = document.createElement('div'); d.className = 'msg ' + cls; d.textContent = text; if (cls !== 'me') d.onclick = () => Voice.speak(text, T()); $('#chat').append(d); $('#chat').scrollTop = 1e6; }
const bot = (t, sys) => addMsg(t, sys ? 'sys' : 'bot');
async function say(t) { bot(t); setQuestion(t); showQuick(); await Voice.speak(t, T()); }
async function ask(t) { await say(t); if (lastVoice && !Voice.isListening() && Voice.canListen()) listenOnce(); }

// one-tap answers for whatever is currently being asked
function showQuick() {
  const q = $('#quick'); q.innerHTML = ''; renderStepper();
  if (!convo) return;
  const L = T();
  const btn = (label, text, cls = '') => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.className = cls; b.onclick = () => { lastVoice = false; handle(text); }; q.append(b); };
  const hint = (t) => { const h = document.createElement('div'); h.className = 'hint'; h.textContent = t; q.append(h); };
  const a = convo.awaiting;
  if (a === 'pick') convo.candidates.forEach((p, i) => btn(`${p.name} · ${p.village}`, String(i + 1)));
  else if (a === 'patient') S.patients.forEach((p) => btn(p.name, p.name));
  else if (a === 'month') for (let m = 1; m <= 9; m++) btn(String(m), `${m} mahina`);
  else if (a === 'services') [['💊 Iron', 'iron'], ['💉 TT', 'tt injection'], ['⚖️ Vajan', 'vajan'], ['🩺 BP', 'bp'], ['🦴 Calcium', 'calcium'], ['🗣️ Salah', 'salah'], ['💧 ORS', 'ors']].forEach(([l, t]) => btn(l, t));
  else if (a === 'nextDate') {
    btn(L.tomorrow, 'kal'); btn(L.dayAfter, 'parso'); btn(L.week, 'agle hafte');
    const d = new Date(); for (let i = 2; i <= 6; i++) { const x = new Date(d); x.setDate(d.getDate() + i); btn(L.days[x.getDay()], LANGS.en.days[x.getDay()]); }
    const inp = document.createElement('input'); inp.type = 'date'; inp.min = isoDate(new Date()); inp.onchange = () => { lastVoice = false; handle(inp.value); }; q.append(inp);
    hint(L.dateHint);
  } else if (a === 'confirm') { btn(L.yes, 'haan sahi hai', 'yes'); btn(L.no, 'nahi', 'no'); hint(L.confirmHint); }
}
function renderStepper() {
  const st = $('#stepper');
  if (!convo || convo.mode !== 'visit') { st.classList.add('hidden'); return; }
  const d = convo.draft, n = T().steps;
  const steps = [['patient', n[0], !!d.patient], ['month', n[1], !!d.pregnancyMonth || (d.patient && d.patient.type !== 'pregnant')], ['services', n[2], !!d.services?.length], ['nextDate', n[3], !!d.nextDate], ['confirm', n[4], false]];
  st.classList.remove('hidden');
  st.innerHTML = steps.map(([k, l, done]) => `<span class="${convo.awaiting === k || (k === 'patient' && convo.awaiting === 'pick') ? 'now' : done ? 'done' : ''}">${done ? '✓ ' : ''}${l}</span>`).join('');
}

// ---------- router ----------
async function handle(text) {
  text = String(text).trim(); if (!text) return;
  addMsg(text, 'me'); showHeard(text); go('home');
  if (!online) return queueDraft(text);
  try {
    if (convo) return await continueConvo(text);
    setStatus(T().thinking);
    const x = await api('extract', { method: 'POST', body: { text } });
    if (x.note) bot(x.note, true);
    switch (x.intent) {
      case 'today_schedule': return sayToday();
      case 'followups': return sayFollowups();
      case 'vaccines_pending': return sayVaccines();
      case 'report': go('report'); return makeReport(true);
      case 'previous_visit': return previousVisit(x.candidates);
      case 'correction': return startCorrection(text);
      default: return startVisit(text, x);
    }
  } catch (e) { bot('⚠️ ' + e.message, true); toast('Service unavailable: ' + e.message); setStatus(T().tap); }
}

// ---------- recording a visit ----------
async function startVisit(text, x, patient) {
  convo = { mode: 'visit', transcript: text, engine: x.engine, clientId: crypto.randomUUID(), draft: { patient: patient || null, pregnancyMonth: x.pregnancyMonth, services: x.services, nextDate: x.nextDate } };
  if (!patient && x.candidates.length === 1) convo.draft.patient = x.candidates[0];
  else if (!patient && x.candidates.length > 1) { convo.awaiting = 'pick'; convo.candidates = x.candidates; renderDraft(); return ask(T().which(x.candidates)); }
  return nextStep();
}
function missing() {
  const d = convo.draft;
  if (!d.patient) return 'patient';
  if (d.patient.type === 'pregnant' && !d.pregnancyMonth) return 'month';
  if (!d.services?.length) return 'services';
  if (!d.nextDate) return 'nextDate';
  return null;
}
async function nextStep() {
  const m = missing();
  convo.awaiting = m || 'confirm';
  renderDraft();
  const L = T();
  if (m === 'patient') return ask(L.askPatient);
  if (m === 'month') return ask(L.askMonth(convo.draft.patient.name));
  if (m === 'services') return ask(L.askServices);
  if (m === 'nextDate') return ask(L.askDate);
  return ask(readback(convo.draft) + ' ' + L.confirmQ);
}
function readback(d) {
  const L = T(), parts = [d.patient.name];
  if (d.pregnancyMonth) parts.push(L.month(d.pregnancyMonth));
  parts.push(`${L.servicesGiven}: ${d.services.join(', ')}`);
  parts.push(`${L.nextCheck} ${fmtDate(d.nextDate)}`);
  return parts.join(', ') + '.';
}
function pickFrom(text, cands) {
  const t = text.toLowerCase();
  const num = t.match(/\b([1-9])\b|pehl|first|पहल|doosr|dusr|second|दूसर/);
  if (num) { const i = num[1] ? +num[1] - 1 : /pehl|first|पहल/.test(num[0]) ? 0 : 1; if (cands[i]) return cands[i]; }
  return cands.find((p) => [...p.village.toLowerCase().split(/[ ,]+/), ...p.relation.toLowerCase().split(/[ /]+/), ...p.name.toLowerCase().split(' ').slice(1)].some((w) => w.length > 3 && t.includes(w)));
}
const mentionsMonth = (t) => /mahin|month|महीन/i.test(t);
const mentionsDate = (t) => /(jaanch|janch|date|tareekh|tarikh|vaar|var\b|day|जांच|वार|तारीख|kal|parso|hafte|week|din baad|\d)/i.test(t);

async function continueConvo(text) {
  const s = await api('parse-slot', { method: 'POST', body: { text, slot: convo.awaiting } });
  if (s.note) bot(s.note, true);
  if (convo.mode === 'previous') { const p = pickFrom(text, convo.candidates); if (!p) return ask(T().which(convo.candidates)); convo = null; return previousVisit([p]); }
  if (convo.mode === 'correction') return continueCorrection(text, s);
  const d = convo.draft, U = T().unclear;
  if (/(cancel|radd|रद्द|mat karo|band karo|rehne do)/i.test(text)) { convo = null; renderDraft(); return say(T().cancel); }
  switch (convo.awaiting) {
    case 'pick': { const p = pickFrom(text, convo.candidates); if (!p) return ask(T().which(convo.candidates)); d.patient = p; break; }
    case 'patient':
      if (s.candidates.length === 1) d.patient = s.candidates[0];
      else if (s.candidates.length > 1) { convo.awaiting = 'pick'; convo.candidates = s.candidates; return ask(T().which(s.candidates)); }
      else return ask(U.patient);
      break;
    case 'month': if (s.pregnancyMonth) d.pregnancyMonth = s.pregnancyMonth; else return ask(U.month); break;
    case 'services': if (s.services.length) d.services = s.services; else return ask(U.services); break;
    case 'nextDate': { const v = /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : s.nextDate; if (v) d.nextDate = v; else return ask(U.nextDate); break; }
    case 'confirm': {
      if (s.confirm) return saveVisit();
      const changed = [];   // spoken correction: change only the fields that were mentioned
      if (s.pregnancyMonth && mentionsMonth(text)) { d.pregnancyMonth = s.pregnancyMonth; changed.push('month'); }
      if (s.nextDate && mentionsDate(text) && !mentionsMonth(text)) { d.nextDate = s.nextDate; changed.push('date'); }
      if (s.services.length) { d.services = s.services; changed.push('services'); }
      if (!changed.length) return ask(T().whatChange);
      break;
    }
  }
  return nextStep();
}
async function saveVisit() {
  const d = convo.draft;
  try {
    const r = await api('visits', { method: 'POST', body: { clientId: convo.clientId, patientId: d.patient.id, pregnancyMonth: d.pregnancyMonth, services: d.services, nextDate: d.nextDate, transcript: convo.transcript, engine: convo.engine } });
    convo = null; renderDraft(); await refresh();
    if (r.duplicate) return say(T().dup);
    toast('✅ Saved'); return say('✅ ' + T().saved(fmtDate(r.visit.nextDate)));
  } catch (e) { bot('⚠️ Save failed: ' + e.message + ' — draft kept, try again.', true); }
}

// ---------- draft card: manual per-field correction ----------
function renderDraft() {
  showQuick();
  const c = $('#draftCard');
  if (!convo || convo.mode !== 'visit') { c.classList.add('hidden'); return; }
  const d = convo.draft, L = T(); c.classList.remove('hidden');
  const f = (key, label, val, type = 'text', show = true) => show ? `<label class="field ${val ? '' : 'missing'}"><span>${label}</span><input data-k="${key}" type="${type}" value="${esc(val ?? '')}" placeholder="⚠ missing"${type === 'number' ? ' min="1" max="9"' : ''}></label>` : '';
  c.innerHTML = `<div class="cardhead"><h2>${L.draftTitle}</h2><span class="tag draft">${L.notSaved}</span></div>
    <div class="field"><span>${L.steps[0]}</span><div>${d.patient ? `<b>${esc(d.patient.name)}</b><div class="sub">${esc(d.patient.village)} · ${esc(d.patient.relation)}</div>` : '<span class="tag late">⚠ missing</span>'}</div></div>
    ${f('pregnancyMonth', L.steps[1], d.pregnancyMonth, 'number', !d.patient || d.patient.type === 'pregnant')}
    ${f('services', L.steps[2], d.services?.join(', '))}
    ${f('nextDate', L.steps[3], d.nextDate, 'date')}
    <p class="sub">“${esc(convo.transcript)}”${convo.engine && !['rules', 'manual'].includes(convo.engine) ? ` · AI: ${esc(convo.engine)}` : ''}</p>
    <div class="row"><button class="btn" id="dConfirm">${L.saveBtn}</button><button class="btn alt" id="dCancel">${L.cancelBtn}</button></div>`;
  $$('input', c).forEach((i) => (i.onchange = () => {
    const k = i.dataset.k, v = i.value.trim();
    d[k] = k === 'pregnancyMonth' ? (+v >= 1 && +v <= 9 ? +v : null) : k === 'services' ? v.split(',').map((x) => x.trim()).filter(Boolean) : /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
    renderDraft();
  }));
  $('#dConfirm').onclick = () => { lastVoice = false; return missing() ? nextStep() : saveVisit(); };
  $('#dCancel').onclick = () => { convo = null; renderDraft(); say(T().cancel); };
}

// ---------- retrieval ----------
async function sayToday() {
  await refresh(); const L = T(), s = S.schedule;
  if (!s.length) return say(L.noneToday);
  return say(L.todayList(s.length) + s.map((f) => `${f.patient.name}, ${f.patient.village}, ${f.kind}`).join('; ') + '.');
}
async function sayFollowups() {
  await refresh();
  return say(T().fuList(S.followups.length) + S.followups.map((f) => `${f.patient.name} – ${f.kind} – ${fmtDate(f.due)}`).join('; '));
}
async function sayVaccines() {
  await refresh(); const L = T(), v = S.followups.filter((f) => f.kind === 'Immunisation');
  if (!v.length) return say(L.vacNone);
  return say(L.vacList(v.length) + v.map((f) => `${f.patient.name} (${f.patient.relation}) – ${f.vaccine || 'next dose'} – ${fmtDate(f.due)}${f.due < S.today ? ', ' + L.overdue : ''}`).join('; '));
}
async function previousVisit(cands) {
  const L = T();
  if (!cands?.length) return say(L.whichPatient);
  if (cands.length > 1) { convo = { mode: 'previous', candidates: cands, awaiting: 'pick' }; return ask(L.which(cands)); }
  const r = await api(`patients/${cands[0].id}/last-visit`);
  if (!r.visit) return say(`${r.patient.name}: ${L.noVisit}`);
  const v = r.visit;
  return say(`${r.patient.name} — ${L.lastVisit} ${fmtDate(v.date)}: ${v.pregnancyMonth ? L.month(v.pregnancyMonth) + ', ' : ''}${v.services.join(', ')}. ${L.nextCheck} ${fmtDate(v.nextDate)}.${v.notes ? ' ' + v.notes : ''}`);
}

// ---------- correcting a saved record ----------
async function startCorrection(text) {
  const L = T(), d = new Date();
  if (/(kal|yesterday|कल)/i.test(text)) d.setDate(d.getDate() - 1);
  let list = await api('visits/by-day?date=' + isoDate(d)), note = '';
  if (!list.length && isoDate(d) !== isoDate(new Date())) { list = await api('visits/by-day?date=' + isoDate(new Date())); note = L.noYesterday; }
  if (!list.length) return say(note + L.noRecord);
  const v = list[list.length - 1];
  convo = { mode: 'correction', visit: v, changes: {}, awaiting: 'change' };
  return ask(`${note}${v.patient.name}: ${v.pregnancyMonth ? L.month(v.pregnancyMonth) + ', ' : ''}${v.services.join(', ')}, ${L.nextCheck} ${fmtDate(v.nextDate)}. ${L.whatChange}`);
}
async function continueCorrection(text, s) {
  const c = convo, L = T();
  if (c.awaiting === 'confirm') {
    if (s.confirm) { await api('visits/' + c.visit.id, { method: 'PUT', body: c.changes }); convo = null; await refresh(); return say('✅ ' + L.corrUpdated); }
    if (s.deny && !s.pregnancyMonth && !s.nextDate && !s.services.length) { convo = null; return say(L.cancel); }
  }
  if (s.pregnancyMonth && mentionsMonth(text)) c.changes.pregnancyMonth = s.pregnancyMonth;
  else if (s.nextDate && mentionsDate(text)) c.changes.nextDate = s.nextDate;
  if (s.services.length) c.changes.services = s.services;
  if (!Object.keys(c.changes).length) return ask(L.whatChange);
  c.awaiting = 'confirm';
  const parts = [];
  if (c.changes.pregnancyMonth) parts.push(L.month(c.changes.pregnancyMonth));
  if (c.changes.nextDate) parts.push(`${L.nextCheck} ${fmtDate(c.changes.nextDate)}`);
  if (c.changes.services) parts.push(c.changes.services.join(', '));
  return ask(`${c.visit.patient.name}: ${parts.join(', ')}. ${L.confirmQ}`);
}

// ---------- report ----------
async function makeReport(spoken) {
  const month = $('#repMonth').value || isoDate(new Date()).slice(0, 7);
  const r = await api('report?month=' + month);
  $('#csvBtn').href = '/api/report.csv?month=' + month;
  const max = Math.max(1, ...Object.values(r.services));
  const svc = Object.entries(r.services).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<li class="bar"><span>${esc(k)}</span><i style="width:${(n / max) * 100}%"></i><b>${n}</b></li>`).join('');
  const rows = r.visits.map((v) => `<tr><td>${fmtDate(v.date, true)}</td><td>${esc(v.patient)}</td><td>${esc(v.services)}</td><td>${fmtDate(v.nextDate, true)}</td></tr>`).join('');
  $('#reportBody').innerHTML = `
    <div class="printhead"><b>ASHA Vaani — Monthly activity report</b><span>${esc(r.month)} · ${r.source}</span></div>
    <div class="stats four"><div class="stat"><b>${r.totalVisits}</b>Confirmed visits</div><div class="stat"><b>${r.householdsCovered}</b>Households</div><div class="stat"><b>${r.ancVisits}</b>ANC visits</div><div class="stat"><b>${r.immunisations}</b>Vaccine doses</div><div class="stat"><b>${r.followupsDone}/${r.followupsDue}</b>Follow-ups done</div><div class="stat ${r.overdue ? 'warn' : ''}"><b>${r.overdue}</b>Overdue</div></div>
    <section class="card"><h2>Services delivered</h2><ul class="bars">${svc || `<li class="sub">${T().none}</li>`}</ul></section>
    <section class="card"><h2>Visit register</h2>${rows ? `<div class="tablewrap"><table><thead><tr><th>Date</th><th>Patient</th><th>Services</th><th>Next</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<p class="sub">${T().none}</p>`}</section>
    <p class="sub">Generated ${new Date(r.generatedAt).toLocaleString(T().locale)} · ${r.source}</p>`;
  if (spoken) return say(T().report(r));
}

// ---------- patients ----------
let pFilter = 'all';
function renderPatients() {
  const L = T(), q = $('#pSearch').value.trim().toLowerCase();
  $('#pSearch').placeholder = L.searchP;
  $('#pFilters').innerHTML = ['all', 'pregnant', 'child', 'elderly'].map((f) => `<button class="chip ${pFilter === f ? 'on' : ''}" data-f="${f}">${L[f]}</button>`).join('');
  $$('#pFilters .chip').forEach((b) => (b.onclick = () => { pFilter = b.dataset.f; renderPatients(); }));
  const list = S.patients.filter((p) => (pFilter === 'all' || p.type === pFilter) && (!q || `${p.name} ${p.nameHi} ${p.village} ${p.relation}`.toLowerCase().includes(q)));
  const icon = { pregnant: '🤰', child: '👶', elderly: '👵', other: '🧑' };
  $('#patientList').innerHTML = list.map((p) => `<li class="tap" data-id="${p.id}"><span class="avatar">${icon[p.type] || '🧑'}</span><span class="grow"><b>${esc(p.name)}</b><div class="sub">${esc(p.village)} · ${esc(p.relation)}</div></span>${p.type === 'pregnant' && p.pregnancyMonth ? `<span class="tag">${p.pregnancyMonth}/9</span>` : ''}<span class="chev">›</span></li>`).join('') || `<li class="sub">${L.none}</li>`;
  $$('#patientList li[data-id]').forEach((li) => (li.onclick = () => openProfile(li.dataset.id)));
}
async function openProfile(id) {
  const r = await api('patients/' + id), L = T(), p = r.patient;
  const vis = r.visits.map((v) => `<li class="tl"><b>${fmtDate(v.date)}</b><div>${v.pregnancyMonth ? esc(L.month(v.pregnancyMonth)) + ' · ' : ''}${esc(v.services.join(', '))}</div><div class="sub">${L.nextCheck}: ${fmtDate(v.nextDate)}${v.history?.length ? ' · ' + L.corrected : ''}${v.notes ? ' · ' + esc(v.notes) : ''}</div></li>`).join('') || `<li class="sub">${L.none}</li>`;
  const fus = r.followups.map((f) => `<li><span>${esc(f.kind)}${f.vaccine ? ' · ' + esc(f.vaccine) : ''}<div class="sub">${fmtDate(f.due)}</div></span><span class="tag ${f.status === 'done' ? '' : f.due < S.today ? 'late' : 'draft'}">${f.status === 'done' ? '✔' : f.due < S.today ? L.overdueL : '⏳'}</span></li>`).join('') || `<li class="sub">${L.none}</li>`;
  $('#view-profile').innerHTML = `<button class="link back" id="pBack">${L.back}</button>
    <div class="card profile"><div class="avatar big">${{ pregnant: '🤰', child: '👶', elderly: '👵' }[p.type] || '🧑'}</div><div><h1>${esc(p.name)} <small>${esc(p.nameHi || '')}</small></h1><p class="sub">${esc(p.village)} · ${esc(p.relation)}${p.pregnancyMonth ? ' · ' + esc(L.month(p.pregnancyMonth)) : ''}${p.dob ? ' · DOB ' + fmtDate(p.dob, true) : ''}</p><span class="tag">${p.consent ? '✔ Consent recorded' : 'No consent on file'}</span></div></div>
    <button class="btn wide" id="pRecord">${L.recordVisit}</button>
    <section class="card"><h2>${L.timeline}</h2><ul class="timeline">${vis}</ul></section>
    <section class="card"><h2>${L.followupsL}</h2><ul class="list">${fus}</ul></section>`;
  $('#pBack').onclick = () => go('patients');
  $('#pRecord').onclick = async () => { go('home'); convo = null; await startVisit(`(${p.name})`, { pregnancyMonth: null, services: [], nextDate: null, candidates: [], engine: 'manual' }, p); };
  go('profile');
}

// ---------- schedule ----------
function renderSchedule() {
  const L = T(), t = S.today;
  const groups = [[L.overdueL, S.followups.filter((f) => f.due < t), 'late'], [L.todayL, S.followups.filter((f) => f.due === t), ''], [L.upcomingL, S.followups.filter((f) => f.due > t), 'draft']];
  $('#scheduleBody').innerHTML = groups.map(([title, items, cls]) => `<section class="card"><h2>${title} <small>(${items.length})</small></h2><ul class="list">${items.map((f) => `<li><span class="grow tap" data-p="${f.patientId}"><b>${esc(f.patient.name)}</b><div class="sub">${esc(f.kind)}${f.vaccine ? ' · ' + esc(f.vaccine) : ''} · ${esc(f.patient.village)}</div></span><span class="tag ${cls}">${fmtDate(f.due, true)}</span><button class="btn sm alt" data-done="${f.id}">${L.markDone}</button></li>`).join('') || `<li class="sub">${L.none}</li>`}</ul></section>`).join('');
  $$('#scheduleBody [data-done]').forEach((b) => (b.onclick = async () => { await api(`followups/${b.dataset.done}/done`, { method: 'POST' }); toast('✔'); await refresh(); }));
  $$('#scheduleBody [data-p]').forEach((s) => (s.onclick = () => openProfile(s.dataset.p)));
}

// ---------- offline drafts ----------
const getDrafts = () => store.get('drafts', []);
const setDrafts = (d) => { store.set('drafts', d); renderDrafts(); };
function queueDraft(text) { setDrafts([...getDrafts(), { id: crypto.randomUUID(), text, at: new Date().toISOString() }]); say(T().offlineQ); }
function renderDrafts() {
  const d = getDrafts(), c = $('#draftsQueue');
  c.classList.toggle('hidden', !d.length);
  c.innerHTML = `<div class="cardhead"><h2>📥 Unsynced drafts</h2><span class="tag draft">Not confirmed</span></div><ul class="list">${d.map((x) => `<li><span>${esc(x.text)}<div class="sub">${new Date(x.at).toLocaleString(T().locale)}</div></span><span class="tag draft">offline</span></li>`).join('')}</ul>`;
}
function processDrafts() {
  const d = getDrafts(); if (!d.length || convo) return;
  const [first, ...rest] = d; setDrafts(rest);            // removed before processing → never submitted twice
  bot(T().backOnline, true); handle(first.text);
}

// ---------- shell ----------
let view = 'home';
function go(v) {
  view = v;
  $$('.view').forEach((s) => s.classList.toggle('hidden', s.id !== 'view-' + v));
  $$('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.view === v || (v === 'profile' && b.dataset.view === 'patients')));
  if (v === 'patients') renderPatients();
  if (v === 'schedule') renderSchedule();
  if (v === 'report') makeReport(false).catch((e) => toast(e.message));
  if (v !== 'home') window.scrollTo(0, 0);
}
async function refresh() {
  try { S = await api('state'); setConn(true); } catch { setConn(false); return; }
  Voice.setCaps(S.capabilities);
  const L = T();
  $('#todayDate').textContent = fmtDate(S.today);
  const vacc = S.followups.filter((f) => f.kind === 'Immunisation').length, overdue = S.followups.filter((f) => f.due < S.today).length;
  $('#stats').innerHTML = `<button class="stat" data-go="schedule"><b>${S.schedule.length}</b>${L.statToday}</button><button class="stat" data-go="schedule"><b>${S.followups.length}</b>${L.statPending}</button><button class="stat ${vacc ? 'warn' : ''}" data-go="schedule"><b>${vacc}</b>${L.statVacc}</button>`;
  $$('#stats [data-go]').forEach((b) => (b.onclick = () => go(b.dataset.go)));
  const badge = $('#dueBadge'); badge.textContent = overdue; badge.classList.toggle('hidden', !overdue);
  const li = (f) => `<li class="tap" data-p="${f.patientId}"><span><b>${esc(f.patient.name)}</b><div class="sub">${esc(f.patient.village)} · ${esc(f.kind)}${f.vaccine ? ' · ' + esc(f.vaccine) : ''}</div></span><span class="tag ${f.due < S.today ? 'late' : ''}">${f.due < S.today ? L.overdueL : L.todayL}</span></li>`;
  $('#schedule').innerHTML = S.schedule.map(li).join('') || `<li class="sub">${L.noneToday}</li>`;
  $('#recent').innerHTML = S.recent.map((v) => `<li class="tap" data-p="${v.patientId}"><span><b>${esc(v.patient.name)}</b><div class="sub">${esc(v.services.join(', '))}${v.history.length ? ' · ' + L.corrected : ''}</div></span><span class="tag">✔ ${fmtDate(v.date, true)}</span></li>`).join('') || `<li class="sub">${L.none}</li>`;
  $$('#schedule [data-p], #recent [data-p]').forEach((el) => (el.onclick = () => openProfile(el.dataset.p)));
  renderCaps();
  if (view === 'patients') renderPatients();
  if (view === 'schedule') renderSchedule();
}
function renderCaps() {
  if (!S) return;
  const c = S.capabilities, e = Voice.engines();
  const row = (label, ok, txt) => `<li><span class="dot ${ok ? 'on' : ''}"></span><span><b>${label}</b><div class="sub">${esc(txt)}</div></span></li>`;
  $('#caps').innerHTML =
    row('Understanding', c.understanding.engine !== 'rules', c.understanding.engine === 'rules' ? c.understanding.note : `${c.understanding.engine} · ${c.understanding.model} (falls back to on-device parser)`) +
    row('Speech-to-text', e.input === 'cloud', e.input === 'cloud' ? `OpenAI · ${c.speechToText.model}` : e.input === 'browser' ? `Browser speech recognition${c.speechToText.note ? ' · ' + c.speechToText.note : ''}` : 'Not available in this browser — type instead') +
    row('Voice output', e.output === 'cloud', e.output === 'cloud' ? `OpenAI · ${c.textToSpeech.model}` : e.output === 'off' ? 'Off' : `Device voice${c.textToSpeech.note ? ' · ' + c.textToSpeech.note : ''}`);
}
function setConn(ok) {
  online = ok && navigator.onLine;
  const c = $('#conn'); c.textContent = online ? '● Online' : '● Offline'; c.className = 'pill ' + (online ? 'ok' : 'off');
  if (online) processDrafts();
}
function applyLang() {
  const L = T();
  document.documentElement.lang = lang;
  $$('[data-i18n]').forEach((el) => { const k = el.dataset.i18n; if (L.ui[k]) el.textContent = L.ui[k]; });
  $('#greetTitle').textContent = L.greetTitle; $('#typeIn').placeholder = L.typeHint;
  if (!convo) setQuestion(L.greetSub);
  setStatus(L.tap);
  const chips = lang === 'hi'
    ? ['Aaj Sunita Devi ke ghar gayi thi. Unki pregnancy ka saatva mahina hai, iron ki goliyan di hain aur agli jaanch somvaar ko hai.', 'Aaj Rekha ke ghar gayi thi, vajan liya', 'Aaj mujhe kin gharon mein jaana hai?', 'Sunita ki pichhli visit mein kya hua tha?', 'Kin bachchon ka vaccination follow-up baaki hai?', 'Is mahine ki report banao', 'Kal ki visit mein correction karna hai']
    : ['Visited Sunita Devi today. She is in her seventh month of pregnancy, gave iron tablets, next check-up on Monday.', 'Visited Rekha today, recorded weight', 'Which houses do I need to visit today?', "What happened in Sunita's last visit?", 'Which children have pending vaccinations?', "Make this month's report", "I need to correct yesterday's visit"];
  $('#chips').innerHTML = chips.map((c) => `<button class="chip">“${esc(c)}”</button>`).join('');
  $$('#chips .chip').forEach((b, i) => (b.onclick = () => { lastVoice = false; handle(chips[i]); }));
  renderDrafts(); refresh();
}

// ---------- events ----------
$('#mic').onclick = async () => {
  if (Voice.isListening()) return listenOnce();          // second tap stops
  if (!convo && !$('#chat').children.length) await say(T().greet);
  lastVoice = true; listenOnce();
};
$('#typeForm').onsubmit = (e) => { e.preventDefault(); const v = $('#typeIn').value.trim(); if (v) { $('#typeIn').value = ''; lastVoice = false; handle(v); } };
$$('.tabbar button').forEach((b) => (b.onclick = () => go(b.dataset.view)));
$('#settingsBtn').onclick = () => { renderCaps(); $('#settings').showModal(); };
$('#lang').value = lang; $('#lang').onchange = (e) => { lang = e.target.value; store.set('lang', lang); applyLang(); };
$('#inMode').value = Voice.opts.inMode; $('#inMode').onchange = (e) => { Voice.opts.inMode = e.target.value; store.set('inMode', e.target.value); renderCaps(); };
$('#outMode').value = Voice.opts.outMode; $('#outMode').onchange = (e) => { Voice.opts.outMode = e.target.value; store.set('outMode', e.target.value); renderCaps(); };
$('#rate').value = Voice.opts.rate; $('#rate').oninput = (e) => { Voice.opts.rate = +e.target.value; store.set('rate', +e.target.value); };
$('#resetBtn').onclick = async () => { await api('reset', { method: 'POST' }); convo = null; renderDraft(); $('#chat').innerHTML = ''; showHeard(''); setQuestion(T().greetSub); $('#settings').close(); toast('Demo data reset'); refresh(); };
$('#pSearch').oninput = renderPatients;
$('#addPatientBtn').onclick = () => { $('#addPatientForm').reset(); $('#apError').textContent = ''; syncApType(); $('#addPatient').showModal(); };
const syncApType = () => { const t = $('#addPatientForm').elements.type.value; $('#apMonthRow').classList.toggle('hidden', t !== 'pregnant'); $('#apDobRow').classList.toggle('hidden', t !== 'child'); };
$('#addPatientForm').elements.type.onchange = syncApType;
$('#apCancel').onclick = () => $('#addPatient').close();
$('#addPatientForm').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target, body = { name: f.elements.name.value, type: f.elements.type.value, pregnancyMonth: +f.elements.pregnancyMonth.value || null, dob: f.elements.dob.value, village: f.elements.village.value, relation: f.elements.relation.value, consent: f.elements.consent.checked };
  try { const p = await api('patients', { method: 'POST', body }); $('#addPatient').close(); toast('✔ ' + p.name); await refresh(); openProfile(p.id); }
  catch (err) { $('#apError').textContent = err.message; }
};
$('#repMonth').value = isoDate(new Date()).slice(0, 7);
$('#repMonth').onchange = () => makeReport(false);
$('#speakReport').onclick = () => makeReport(true);
$('#printBtn').onclick = () => window.print();
window.addEventListener('online', refresh); window.addEventListener('offline', () => setConn(false));
setInterval(() => !document.hidden && refresh(), 20000);

// installable PWA + offline shell
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; $('#installBtn').classList.remove('hidden'); });
$('#installBtn').onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('#installBtn').classList.add('hidden'); };
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

applyLang();
