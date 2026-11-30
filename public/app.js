// ASHA Vaani client — voice conversation engine.
const $ = (s) => document.querySelector(s);
const api = async (path, opts = {}) => {
  const r = await fetch('/api/' + path, { headers: { 'content-type': 'application/json' }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j;
};
let lang = localStorage.getItem('lang') || 'hi';
let S = null;          // server state
let convo = null;      // active conversation
let online = navigator.onLine;

// ---------- language packs (add Bhojpuri, Bengali, Marathi, Tamil here) ----------
const L = {
  hi: {
    rec: 'hi-IN', tts: 'hi-IN',
    greet: 'Namaste, aaj ki visit ke baare mein bataiye.',
    askPatient: 'Kis mareez ke ghar gayi thin? Naam bataiye.',
    askMonth: (n) => `${n} ki pregnancy ka kaunsa mahina chal raha hai?`,
    askServices: 'Aaj kya sevayen di gayi? Jaise iron ki goliyan, TT, vajan.',
    askDate: 'Agli jaanch kab hai?',
    unclear: { patient: 'Mujhe mareez ka naam theek se sunai nahi diya. Kya aap dobara bata sakti hain?', month: 'Mujhe mahina theek se sunai nahi diya. Kya aap dobara bata sakti hain?', services: 'Mujhe di gayi sevayen theek se samajh nahi aayi. Kya aap dobara bata sakti hain?', nextDate: 'Mujhe agli jaanch ki tareekh theek se sunai nahi di. Kya aap dobara bata sakti hain?' },
    which: (c) => `Is naam ke ${c.length} mareez hain. ` + c.map((p, i) => `${i + 1}: ${p.name}, ${p.village}, ${p.relation}`).join('. ') + '. Kaunsi?',
    confirmQ: 'Kya yeh jaankari sahi hai?',
    saved: (d) => `Visit save ho gayi. Agli jaanch ka reminder ${d} ke liye bana diya hai.`,
    whatChange: 'Theek hai, kya badalna hai?',
    noHear: 'Mujhe kuch sunai nahi diya. Kripya dobara boliye.',
    offlineQ: 'Internet nahi hai. Aapki baat draft mein surakshit rakh li gayi hai, network aane par process hogi.',
    month: (m) => `pregnancy ka ${['', 'pehla', 'doosra', 'teesra', 'chautha', 'paanchva', 'chhatha', 'saatva', 'aathva', 'nauva'][m]} mahina`,
    cancel: 'Theek hai, record save nahi kiya gaya.',
  },
  en: {
    rec: 'en-IN', tts: 'en-IN',
    greet: 'Namaste, tell me about today\'s visit.',
    askPatient: 'Which patient did you visit?',
    askMonth: (n) => `Which month of pregnancy is ${n} in?`,
    askServices: 'What services were given today? For example iron tablets, TT, weight.',
    askDate: 'When is the next check-up?',
    unclear: { patient: 'I could not catch the patient name. Could you say it again?', month: 'I could not catch the month. Could you say it again?', services: 'I could not catch the services given. Could you say them again?', nextDate: 'I could not catch the next check-up date. Could you say it again?' },
    which: (c) => `There are ${c.length} patients with this name. ` + c.map((p, i) => `${i + 1}: ${p.name}, ${p.village}, ${p.relation}`).join('. ') + '. Which one?',
    confirmQ: 'Is this correct?',
    saved: (d) => `Visit saved. Follow-up reminder created for ${d}.`,
    whatChange: 'Okay, what should I change?',
    noHear: 'I did not hear anything. Please speak again.',
    offlineQ: 'You are offline. Your note is saved as a local draft and will be processed when the network returns.',
    month: (m) => `month ${m} of pregnancy`,
    cancel: 'Okay, the record was not saved.',
  },
};
const T = () => L[lang];
const fmtDate = (iso) => iso ? new Date(iso + 'T00:00').toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { weekday: 'long', day: 'numeric', month: 'long' }) : '—';

// ---------- speech ----------
function speak(text) {
  return new Promise((done) => {
    if (!('speechSynthesis' in window)) return done();
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text); u.lang = T().tts; u.rate = 0.95;
    const v = speechSynthesis.getVoices().find((x) => x.lang.replace('_', '-').startsWith(T().tts.slice(0, 2)));
    if (v) u.voice = v;
    $('#mic').classList.add('speaking');
    const fin = () => { $('#mic').classList.remove('speaking'); done(); };
    u.onend = fin; u.onerror = fin; speechSynthesis.speak(u);
    setTimeout(fin, 15000);
  });
}
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null, listening = false;
function listen() {
  if (!SR) { bot('Is browser mein speech recognition uplabdh nahi hai (Chrome use karein). Neeche likh kar bhi kar sakti hain.', true); return; }
  if (listening) { rec.stop(); return; }
  speechSynthesis.cancel();
  rec = new SR(); rec.lang = T().rec; rec.interimResults = true; rec.maxAlternatives = 1;
  let final = '';
  rec.onstart = () => { listening = true; $('#mic').classList.add('listening'); setStatus(lang === 'hi' ? '🎙️ Sun rahi hoon… bolna band karte hi process hoga' : '🎙️ Listening…'); };
  rec.onresult = (e) => { let interim = ''; final = ''; for (const r of e.results) (r.isFinal ? (final += r[0].transcript) : (interim += r[0].transcript)); showHeard(interim || final); };
  rec.onerror = (e) => { setStatus(e.error === 'no-speech' ? '' : 'Mic error: ' + e.error); if (e.error === 'network') bot('Speech service tak nahi pahunch paye (network). Neeche likh kar input dein.', true); };
  rec.onend = () => {
    listening = false; $('#mic').classList.remove('listening'); setStatus(lang === 'hi' ? 'Bolne ke liye mic dabaiye' : 'Tap to speak');
    final = final.trim();
    if (!final) { setQuestion(T().noHear); showQuick(); return; }
    lastVoice = true; handle(final);
  };
  rec.start();
}
const setStatus = (t) => ($('#status').textContent = t);
let lastVoice = false;
function showHeard(t) { const h = $('#heard'); h.classList.toggle('hidden', !t); h.innerHTML = `<b>${lang === 'hi' ? 'Suna' : 'Heard'}:</b> ${t.replace(/</g, '&lt;')}`; }
function setQuestion(t) { $('#question').textContent = t; }

// ---------- chat ----------
function addMsg(text, cls) { const d = document.createElement('div'); d.className = 'msg ' + cls; d.textContent = text; d.title = 'Tap to replay'; d.onclick = () => speak(text); $('#chat').append(d); $('#chat').scrollTop = 1e6; }
const bot = (t, sys) => addMsg(t, sys ? 'sys' : 'bot');
async function say(t) { bot(t); setQuestion(t); showQuick(); await speak(t); }
async function ask(t) { await say(t); if (SR && lastVoice && !listening) listen(); }

// one-tap answers for whatever the assistant is currently asking
const DAYNAMES = { hi: ['Ravivaar', 'Somvaar', 'Mangalvaar', 'Budhvaar', 'Guruvaar', 'Shukravaar', 'Shanivaar'], en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] };
function showQuick() {
  const q = $('#quick'); q.innerHTML = ''; renderStepper();
  if (!convo) return;
  const btn = (label, text, cls = '') => { const b = document.createElement('button'); b.textContent = label; b.className = cls; b.onclick = () => { lastVoice = false; handle(text); }; q.append(b); };
  const hint = (t) => { const h = document.createElement('div'); h.className = 'hint'; h.textContent = t; q.append(h); };
  const hi = lang === 'hi';
  const a = convo.awaiting;
  if (a === 'pick') convo.candidates.forEach((p, i) => btn(`${p.name} · ${p.village}`, String(i + 1)));
  else if (a === 'patient') S.patients.forEach((p) => btn(p.name, p.name));
  else if (a === 'month') for (let m = 1; m <= 9; m++) btn(String(m), `${m} mahina`);
  else if (a === 'services') [['💊 Iron', 'iron'], ['💉 TT', 'tt injection'], ['⚖️ Vajan', 'vajan'], ['🩺 BP', 'bp'], ['🦴 Calcium', 'calcium'], ['🗣️ Salah', 'salah'], ['💧 ORS', 'ors']].forEach(([l, t]) => btn(l, t));
  else if (a === 'nextDate') {
    btn(hi ? 'Kal' : 'Tomorrow', 'kal'); btn(hi ? 'Parso' : 'Day after', 'parso'); btn(hi ? '1 hafte baad' : 'In 1 week', 'agle hafte');
    const d = new Date(); for (let i = 2; i <= 6; i++) { const x = new Date(d); x.setDate(d.getDate() + i); btn(DAYNAMES[lang][x.getDay()], DAYNAMES.en[x.getDay()]); }
    const inp = document.createElement('input'); inp.type = 'date'; inp.min = new Date().toISOString().slice(0, 10); inp.onchange = () => { lastVoice = false; handle(inp.value); }; q.append(inp);
    hint(hi ? 'Bol sakti hain: "somvaar", "7 December", "15 tareekh", "3 din baad"' : 'You can say: "Monday", "7 December", "15th", "in 3 days"');
  } else if (a === 'confirm') { btn(hi ? '✔ Haan, sahi hai' : '✔ Yes, correct', 'haan sahi hai', 'yes'); btn(hi ? '✖ Nahi, badalna hai' : '✖ No, change it', 'nahi', 'no'); hint(hi ? 'Ya boliye: "saatva nahi, aathva mahina"' : 'Or say: "not 7th, 8th month"'); }
}
function renderStepper() {
  const st = $('#stepper');
  if (!convo || convo.mode !== 'visit') { st.classList.add('hidden'); return; }
  const d = convo.draft, hi = lang === 'hi';
  const steps = [['patient', hi ? 'Mareez' : 'Patient', !!d.patient], ['month', hi ? 'Mahina' : 'Month', !!d.pregnancyMonth || (d.patient && d.patient.type !== 'pregnant')], ['services', hi ? 'Sevayen' : 'Services', !!d.services?.length], ['nextDate', hi ? 'Agli jaanch' : 'Next date', !!d.nextDate], ['confirm', hi ? 'Pushti' : 'Confirm', false]];
  st.classList.remove('hidden');
  st.innerHTML = steps.map(([k, l, done]) => `<span class="${convo.awaiting === k || (k === 'patient' && convo.awaiting === 'pick') ? 'now' : done ? 'done' : ''}">${done ? '✓ ' : ''}${l}</span>`).join('');
}

// ---------- main router ----------
async function handle(text) {
  addMsg(text, 'me'); showHeard(text);
  if (!online) return queueDraft(text);
  try {
    if (convo) return await continueConvo(text);
    const x = await api('extract', { method: 'POST', body: { text } });
    if (x.note && /unavailable/.test(x.note)) bot(x.note, true);
    switch (x.intent) {
      case 'today_schedule': return sayToday();
      case 'followups': return sayFollowups();
      case 'vaccines_pending': return sayVaccines();
      case 'report': return makeReport(true);
      case 'previous_visit': return previousVisit(x.candidates);
      case 'correction': return startCorrection(text);
      default: return startVisit(text, x);
    }
  } catch (e) { bot('⚠️ Server/AI service unavailable: ' + e.message + '. Kuch der baad koshish karein.', true); }
}

// ---------- visit recording ----------
async function startVisit(text, x) {
  convo = { mode: 'visit', transcript: text, clientId: crypto.randomUUID(), draft: { patient: null, pregnancyMonth: x.pregnancyMonth, services: x.services, nextDate: x.nextDate } };
  if (x.candidates.length === 1) convo.draft.patient = x.candidates[0];
  else if (x.candidates.length > 1) { convo.awaiting = 'pick'; convo.candidates = x.candidates; renderDraft(); return ask(T().which(x.candidates)); }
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
  renderDraft();
  const m = missing();
  convo.awaiting = m || 'confirm';
  if (m === 'patient') return ask(T().askPatient);
  if (m === 'month') return ask(T().askMonth(convo.draft.patient.name));
  if (m === 'services') return ask(T().askServices);
  if (m === 'nextDate') return ask(T().askDate);
  return ask(readback(convo.draft) + ' ' + T().confirmQ);
}
function readback(d) {
  const parts = [d.patient.name];
  if (d.pregnancyMonth) parts.push(T().month(d.pregnancyMonth));
  parts.push((lang === 'hi' ? 'di gayi sevayen: ' : 'services given: ') + d.services.join(', '));
  parts.push((lang === 'hi' ? 'agli jaanch ' : 'next check-up on ') + fmtDate(d.nextDate));
  return parts.join(', ') + '.';
}
function pickFrom(text, cands) {
  const t = text.toLowerCase();
  const num = t.match(/\b([1-9])\b|pehl|first|पहल|doosr|dusr|second|दूसर/);
  if (num) { const i = num[1] ? +num[1] - 1 : /pehl|first|पहल/.test(num[0]) ? 0 : 1; if (cands[i]) return cands[i]; }
  return cands.find((p) => [...p.village.toLowerCase().split(/[ ,]+/), ...p.relation.toLowerCase().split(/[ /]+/), ...p.name.toLowerCase().split(' ').slice(1)].some((w) => w.length > 3 && t.includes(w)));
}

async function continueConvo(text) {
  const s = await api('parse-slot', { method: 'POST', body: { text } });
  if (convo.mode === 'previous') { const p = pickFrom(text, convo.candidates); if (!p) return ask(T().which(convo.candidates)); convo = null; return previousVisit([p]); }
  if (convo.mode === 'correction') return continueCorrection(text, s);
  const d = convo.draft;
  switch (convo.awaiting) {
    case 'pick': { const p = pickFrom(text, convo.candidates); if (!p) return ask(T().which(convo.candidates)); d.patient = p; break; }
    case 'patient': if (s.candidates.length === 1) d.patient = s.candidates[0]; else if (s.candidates.length > 1) { convo.awaiting = 'pick'; convo.candidates = s.candidates; return ask(T().which(s.candidates)); } else return ask(T().unclear.patient); break;
    case 'month': if (s.pregnancyMonth) d.pregnancyMonth = s.pregnancyMonth; else return ask(T().unclear.month); break;
    case 'services': if (s.services.length) d.services = s.services; else return ask(T().unclear.services); break;
    case 'nextDate': { const v = /^\d{4}-\d{2}-\d{2}$/.test(text.trim()) ? text.trim() : s.nextDate; if (v) d.nextDate = v; else return ask(T().unclear.nextDate); break; }
    case 'confirm': {
      if (s.confirm) return saveVisit();
      // spoken correction: update only the fields that were mentioned
      const changed = [];
      if (s.pregnancyMonth && /mahin|month|महीन/.test(text.toLowerCase())) { d.pregnancyMonth = s.pregnancyMonth; changed.push('month'); }
      if (s.nextDate && /(jaanch|janch|date|tareekh|vaar|var|day|जांच|वार|kal|parso)/i.test(text)) { d.nextDate = s.nextDate; changed.push('date'); }
      if (s.services.length) { d.services = s.services; changed.push('services'); }
      if (/(cancel|radd|रद्द|mat karo|band karo)/i.test(text)) { convo = null; renderDraft(); return say(T().cancel); }
      if (!changed.length) return ask(T().whatChange);
      break;
    }
  }
  return nextStep();
}
async function saveVisit() {
  const d = convo.draft;
  try {
    const r = await api('visits', { method: 'POST', body: { clientId: convo.clientId, patientId: d.patient.id, pregnancyMonth: d.pregnancyMonth, services: d.services, nextDate: d.nextDate, transcript: convo.transcript } });
    convo = null; renderDraft(); await refresh();
    if (r.duplicate) return say('Yeh visit pehle hi save ho chuki hai (duplicate roka gaya).');
    return say('✅ ' + T().saved(fmtDate(r.visit.nextDate)));
  } catch (e) { bot('⚠️ Save failed: ' + e.message + ' — draft is kept, try again.', true); }
}

// ---------- draft card (manual correction of individual fields) ----------
function renderDraft() {
  showQuick();
  const c = $('#draftCard');
  if (!convo || convo.mode !== 'visit') { c.classList.add('hidden'); return; }
  const d = convo.draft; c.classList.remove('hidden');
  const f = (key, label, val, show = true) => show ? `<div class="field ${val ? '' : 'missing'}"><label>${label}</label><input data-k="${key}" value="${val ?? ''}" placeholder="⚠ missing"></div>` : '';
  c.innerHTML = `<h2>📝 Draft visit <span class="tag draft">Not saved — needs confirmation</span></h2>
    <div class="field"><label>Patient</label><div>${d.patient ? `<b>${d.patient.name}</b><div class="sub">${d.patient.village} · ${d.patient.relation}</div>` : '<span class="tag late">⚠ missing / unclear</span>'}</div></div>
    ${f('pregnancyMonth', 'Pregnancy month', d.pregnancyMonth, !d.patient || d.patient.type === 'pregnant')}
    ${f('services', 'Services', d.services?.join(', '))}
    ${f('nextDate', 'Next check-up', d.nextDate)}
    <div class="sub">Heard: "${convo.transcript}"</div>
    <div class="row"><button class="btn" id="dConfirm">✔ Sahi hai, save</button><button class="btn alt" id="dCancel">✖ Cancel</button></div>`;
  c.querySelectorAll('input').forEach((i) => (i.onchange = () => {
    const k = i.dataset.k, v = i.value.trim();
    d[k] = k === 'pregnancyMonth' ? (+v >= 1 && +v <= 9 ? +v : null) : k === 'services' ? v.split(',').map((x) => x.trim()).filter(Boolean) : /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
    renderDraft();
  }));
  $('#dConfirm').onclick = () => (missing() ? nextStep() : saveVisit());
  $('#dCancel').onclick = () => { convo = null; renderDraft(); say(T().cancel); };
}

// ---------- retrieval workflows ----------
async function sayToday() {
  await refresh();
  const s = S.schedule;
  if (!s.length) return say(lang === 'hi' ? 'Aaj koi visit scheduled nahi hai.' : 'No visits scheduled today.');
  return say((lang === 'hi' ? `Aaj aapko ${s.length} gharon mein jaana hai: ` : `You have ${s.length} visits today: `) + s.map((f) => `${f.patient.name}, ${f.patient.village}, ${f.kind}`).join('; ') + '.');
}
async function sayFollowups() {
  await refresh();
  return say((lang === 'hi' ? `${S.followups.length} follow-up baaki hain: ` : `${S.followups.length} pending follow-ups: `) + S.followups.map((f) => `${f.patient.name} – ${f.kind} – ${fmtDate(f.due)}`).join('; '));
}
async function sayVaccines() {
  await refresh();
  const v = S.followups.filter((f) => f.kind === 'Immunisation');
  if (!v.length) return say(lang === 'hi' ? 'Koi vaccination follow-up baaki nahi hai.' : 'No immunisation follow-ups pending.');
  return say((lang === 'hi' ? `${v.length} bachchon ka vaccination baaki hai: ` : `${v.length} children have pending vaccinations: `) + v.map((f) => `${f.patient.name} (${f.patient.relation}) – ${f.vaccine || 'next dose'} – ${fmtDate(f.due)}${f.due < S.today ? (lang === 'hi' ? ', samay nikal chuka hai' : ', overdue') : ''}`).join('; '));
}
async function previousVisit(cands) {
  if (!cands?.length) return say(lang === 'hi' ? 'Kis mareez ki pichhli visit? Naam ke saath dobara boliye.' : 'Which patient? Please say the name again.');
  if (cands.length > 1) { convo = { mode: 'previous', candidates: cands }; return ask(T().which(cands)); }
  const r = await api(`patients/${cands[0].id}/last-visit`);
  if (!r.visit) return say(`${r.patient.name}: ` + (lang === 'hi' ? 'koi confirmed visit record nahi mila.' : 'no confirmed visit found.'));
  const v = r.visit;
  return say(`${r.patient.name} — ${lang === 'hi' ? 'pichhli visit' : 'last visit'} ${fmtDate(v.date)}: ${v.pregnancyMonth ? T().month(v.pregnancyMonth) + ', ' : ''}${v.services.join(', ')}. ${lang === 'hi' ? 'Agli jaanch' : 'Next check-up'} ${fmtDate(v.nextDate)}.${v.notes ? ' ' + v.notes : ''}`);
}

// ---------- correction of saved record ----------
async function startCorrection(text) {
  const d = new Date(); if (/(kal|yesterday|कल)/i.test(text)) d.setDate(d.getDate() - 1);
  const iso = (x) => new Date(x - x.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  let list = await api('visits/recent-by-day?date=' + iso(d));
  let note = '';
  if (!list.length) { list = await api('visits/recent-by-day?date=' + iso(new Date())); note = lang === 'hi' ? 'Kal ki koi visit nahi mili, aaj ki visit dekh rahi hoon. ' : 'No visit found yesterday; checking today. '; }
  if (!list.length) return say(note + (lang === 'hi' ? 'Koi record nahi mila.' : 'No record found.'));
  const v = list[list.length - 1];
  convo = { mode: 'correction', visit: v, changes: {} };
  return ask(note + `${v.patient.name}: ${v.pregnancyMonth ? T().month(v.pregnancyMonth) + ', ' : ''}${v.services.join(', ')}, ${lang === 'hi' ? 'agli jaanch' : 'next'} ${fmtDate(v.nextDate)}. ${T().whatChange}`);
}
async function continueCorrection(text, s) {
  const c = convo;
  if (c.awaiting === 'confirm') {
    if (s.confirm) { await api('visits/' + c.visit.id, { method: 'PUT', body: c.changes }); convo = null; await refresh(); return say(lang === 'hi' ? '✅ Record update ho gaya. Purana version history mein surakshit hai.' : '✅ Record updated. Previous version kept in history.'); }
    if (s.deny && !s.pregnancyMonth && !s.nextDate) { convo = null; return say(T().cancel); }
  }
  if (s.pregnancyMonth && /mahin|month|महीन/i.test(text)) c.changes.pregnancyMonth = s.pregnancyMonth;
  if (s.nextDate && /(jaanch|janch|date|tareekh|vaar|var|day|जांच|वार|parso)/i.test(text)) c.changes.nextDate = s.nextDate;
  if (s.services.length) c.changes.services = s.services;
  if (!Object.keys(c.changes).length) return ask(T().whatChange);
  c.awaiting = 'confirm';
  const parts = [];
  if (c.changes.pregnancyMonth) parts.push(T().month(c.changes.pregnancyMonth));
  if (c.changes.nextDate) parts.push((lang === 'hi' ? 'agli jaanch ' : 'next check-up ') + fmtDate(c.changes.nextDate));
  if (c.changes.services) parts.push(c.changes.services.join(', '));
  return ask(`${c.visit.patient.name}: ${parts.join(', ')}. ${T().confirmQ}`);
}

// ---------- report ----------
async function makeReport(spoken) {
  const r = await api('report');
  const svc = Object.entries(r.services).map(([k, n]) => `<li><span>${k}</span><b>${n}</b></li>`).join('');
  $('#report').innerHTML = `<div class="rep"><div class="stat"><b>${r.totalVisits}</b>Confirmed visits</div><div class="stat"><b>${r.householdsCovered}</b>Households</div><div class="stat"><b>${r.immunisations}</b>Immunisation doses</div><div class="stat"><b>${r.followupsPending}</b>Follow-ups pending</div></div>
    <h3 style="font-size:15px">Services (${r.month})</h3><ul class="list">${svc || '<li class="sub">No confirmed visits yet</li>'}</ul><p class="sub">${r.source} · generated ${new Date(r.generatedAt).toLocaleString()}</p>`;
  if (spoken) return say(lang === 'hi' ? `Is mahine ki report taiyaar hai: ${r.totalVisits} confirmed visits, ${r.householdsCovered} ghar, ${r.immunisations} teeke, aur ${r.followupsPending} follow-up baaki.` : `Report ready: ${r.totalVisits} confirmed visits, ${r.householdsCovered} households, ${r.immunisations} immunisation doses, ${r.followupsPending} follow-ups pending.`);
}

// ---------- offline drafts ----------
const getDrafts = () => { try { return JSON.parse(localStorage.getItem('drafts') || '[]'); } catch { return []; } };
const setDrafts = (d) => { try { localStorage.setItem('drafts', JSON.stringify(d)); } catch {} renderDrafts(); };
function queueDraft(text) { setDrafts([...getDrafts(), { id: crypto.randomUUID(), text, at: new Date().toISOString() }]); say(T().offlineQ); }
function renderDrafts() {
  const d = getDrafts(), c = $('#draftsQueue');
  c.classList.toggle('hidden', !d.length);
  c.innerHTML = `<h2>📥 Unsynced drafts <span class="tag draft">Not confirmed</span></h2><ul class="list">${d.map((x) => `<li><span>${x.text}<div class="sub">${new Date(x.at).toLocaleString()}</div></span><span class="tag draft">offline</span></li>`).join('')}</ul>`;
}
async function processDrafts() {
  const d = getDrafts(); if (!d.length || convo) return;
  const [first, ...rest] = d; setDrafts(rest); // removed before processing → no duplicate submissions
  bot(lang === 'hi' ? 'Network wapas aa gaya. Offline draft process kar rahi hoon:' : 'Back online. Processing offline draft:', true);
  handle(first.text);
}

// ---------- dashboard ----------
async function refresh() {
  try { S = await api('state'); setConn(true); } catch { setConn(false); return; }
  $('#todayDate').textContent = fmtDate(S.today);
  $('#aiNote').textContent = S.aiEngine === 'llm' ? `Understanding: Claude AI (${S.aiNote})` : 'Understanding: on-device Hindi/Hinglish parser · optional cloud AI not configured (ANTHROPIC_API_KEY not set)';
  $('#stats').innerHTML = `<div class="stat"><b>${S.schedule.length}</b>${lang === 'hi' ? 'Aaj ki visits' : 'Visits today'}</div><div class="stat"><b>${S.followups.length}</b>${lang === 'hi' ? 'Follow-ups baaki' : 'Pending'}</div><div class="stat"><b>${S.followups.filter((f) => f.kind === 'Immunisation').length}</b>${lang === 'hi' ? 'Teeke baaki' : 'Vaccines due'}</div>`;
  const li = (f) => `<li><span><b>${f.patient.name}</b><div class="sub">${f.patient.village} · ${f.kind}${f.vaccine ? ' · ' + f.vaccine : ''}</div></span><span class="tag ${f.due < S.today ? 'late' : ''}">${f.due < S.today ? 'Overdue ' : ''}${fmtDate(f.due)}</span></li>`;
  $('#schedule').innerHTML = S.schedule.map(li).join('') || '<li class="sub">Aaj koi visit nahi</li>';
  $('#followups').innerHTML = S.followups.map(li).join('');
  $('#recent').innerHTML = S.recent.map((v) => `<li><span><b>${v.patient.name}</b><div class="sub">${v.services.join(', ')}${v.history.length ? ' · corrected' : ''}</div></span><span class="tag">✔ ${fmtDate(v.date)}</span></li>`).join('');
}
function setConn(ok) {
  online = ok && navigator.onLine;
  const c = $('#conn'); c.textContent = online ? '● Online' : '● Offline'; c.className = 'pill ' + (online ? 'ok' : 'off');
  if (online) processDrafts();
}

// ---------- init ----------
const CHIPS = ['Aaj Sunita Devi ke ghar gayi thi. Unki pregnancy ka saatva mahina hai, iron ki goliyan di hain aur agli jaanch somvaar ko hai.', 'Aaj Rekha ke ghar gayi thi, vajan liya', 'Aaj mujhe kin gharon mein jaana hai?', 'Sunita ki pichhli visit mein kya hua tha?', 'Kin bachchon ka vaccination follow-up baaki hai?', 'Is mahine ki report banao', 'Kal ki visit mein correction karna hai'];
$('#chips').innerHTML = CHIPS.map((c) => `<button class="chip">"${c}"</button>`).join('');
$('#chips').querySelectorAll('.chip').forEach((b, i) => (b.onclick = () => { lastVoice = false; handle(CHIPS[i]); }));
$('#mic').onclick = async () => { if (!convo && !listening && !$('#chat').children.length) { await say(T().greet); } lastVoice = true; listen(); };
$('#typeForm').onsubmit = (e) => { e.preventDefault(); const v = $('#typeIn').value.trim(); if (v) { $('#typeIn').value = ''; lastVoice = false; handle(v); } };
$('#lang').value = lang; $('#lang').onchange = (e) => { lang = e.target.value; try { localStorage.setItem('lang', lang); } catch {} refresh(); };
$('#reportBtn').onclick = () => makeReport(false);
$('#resetBtn').onclick = async () => { await api('reset', { method: 'POST' }); convo = null; renderDraft(); $('#chat').innerHTML = ''; showHeard(''); setQuestion(T().greet); refresh(); };
window.addEventListener('online', () => refresh()); window.addEventListener('offline', () => setConn(false));
setInterval(refresh, 15000);
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => {};
renderDrafts(); refresh();
