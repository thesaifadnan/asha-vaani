// ASHA Vaani — rule-based Hindi / Hinglish / English understanding.
// Used when no LLM key is configured, and always used for patient matching.
// It never guesses: anything it cannot find is returned as null and asked for.

const norm = (s) => String(s || '').toLowerCase().replace(/[।,.!?]/g, ' ').replace(/\s+/g, ' ').trim();
const has = (t, words) => words.some((w) => t.includes(w));

const MONTH_WORDS = [
  [1, ['pehla', 'pahla', 'pehle', 'first', 'पहला', 'पहले', 'ek', 'एक', '1st', '1']],
  [2, ['doosra', 'dusra', 'second', 'दूसरा', 'do', 'दो', '2nd', '2']],
  [3, ['teesra', 'tisra', 'third', 'तीसरा', 'teen', 'तीन', '3rd', '3']],
  [4, ['chautha', 'chotha', 'fourth', 'चौथा', 'char', 'चार', '4th', '4']],
  [5, ['paanchva', 'panchva', 'paanchvan', 'fifth', 'पांचवा', 'पाँचवाँ', 'पांचवां', 'paanch', 'पांच', '5th', '5']],
  [6, ['chhatha', 'chhatva', 'chatha', 'sixth', 'छठा', 'chhe', 'छह', '6th', '6']],
  [7, ['saatva', 'satva', 'saatvan', 'saatvaan', 'seventh', 'सातवां', 'सातवा', 'सातवाँ', 'saat', 'सात', '7th', '7']],
  [8, ['aathva', 'athva', 'aathvan', 'aathvaan', 'eighth', 'आठवां', 'आठवा', 'आठवाँ', 'aath', 'आठ', '8th', '8']],
  [9, ['nauva', 'nauvan', 'nauvaan', 'ninth', 'नौवां', 'नौवा', 'नौवाँ', 'nau', 'नौ', '9th', '9']],
];

function parseMonth(text) {
  const t = norm(text);
  const toks = t.split(' ');
  let found = null;
  toks.forEach((tok, i) => {
    if (/^(mahina|mahine|mahinа|month|months|महीना|महीने|माह|maah)/.test(tok)) {
      // look at the 2 tokens before "mahina" (handles "saatva nahi, aathva mahina")
      for (let j = i - 1; j >= Math.max(0, i - 2); j--) {
        const w = toks[j].replace(/(va|th|वां|वा)$/, (m) => m);
        const hit = MONTH_WORDS.find(([, ws]) => ws.includes(toks[j]) || ws.includes(w));
        if (hit) { found = hit[0]; break; }
      }
    }
  });
  if (!found) {
    // "7 month pregnant", "pregnancy ka saatva" without mahina
    const m = t.match(/(pregnan\S*|garbh\S*|गर्भ\S*)\s+(ka|ki|का|की)?\s*(\S+)/);
    if (m) { const hit = MONTH_WORDS.find(([, ws]) => ws.includes(m[3])); if (hit) found = hit[0]; }
  }
  return found;
}

const SERVICES = [
  ['Iron-folic acid tablets (IFA)', ['iron', 'ayan', 'aayran', 'आयरन', 'ifa', 'लोहा', 'loha']],
  ['Folic acid', ['folic', 'फोलिक']],
  ['Calcium tablets', ['calcium', 'kelshiyam', 'कैल्शियम']],
  ['Td / TT injection', [' tt ', 'td injection', 'tetanus', 'टीटी']],
  ['BP check', [' bp', 'blood pressure', 'बीपी']],
  ['Weight recorded', ['vajan', 'wajan', 'weight', 'वजन']],
  ['Hb test', ['hb', 'hemoglobin', 'khoon ki jaanch', 'हीमोग्लोबिन']],
  ['ORS / Zinc', ['ors', 'zinc', 'ओआरएस']],
  ['BCG vaccine', ['bcg']],
  ['Polio (OPV)', ['polio', 'opv', 'पोलियो']],
  ['Pentavalent vaccine', ['penta', 'पेंटा']],
  ['MR / Measles vaccine', ['measles', ' mr ', 'khasra', 'खसरा']],
  ['Counselling', ['salah', 'samjhaya', 'counsel', 'सलाह', 'समझाया']],
];

function parseServices(text) {
  const t = ' ' + norm(text) + ' ';
  return SERVICES.filter(([, ws]) => has(t, ws)).map(([name]) => name);
}

const DAYS = [
  [0, ['ravivaar', 'raviwar', 'itvaar', 'sunday', 'रविवार', 'इतवार']],
  [1, ['somvaar', 'somvar', 'somwar', 'monday', 'सोमवार']],
  [2, ['mangalvaar', 'mangalvar', 'mangalwar', 'tuesday', 'मंगलवार']],
  [3, ['budhvaar', 'budhvar', 'budhwar', 'wednesday', 'बुधवार']],
  [4, ['guruvaar', 'guruvar', 'veervaar', 'brihaspativar', 'thursday', 'गुरुवार', 'वीरवार']],
  [5, ['shukravaar', 'shukravar', 'shukrawar', 'friday', 'शुक्रवार']],
  [6, ['shanivaar', 'shanivar', 'shaniwar', 'saturday', 'शनिवार']],
];

const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

function parseNextDate(text, today = new Date()) {
  let t = norm(text);
  const idx = t.search(/agli|agla|agle|next|अगली|अगला|अगले|follow/);
  if (idx >= 0) t = t.slice(idx);
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const day = DAYS.find(([, ws]) => has(t, ws));
  if (day) {
    const diff = ((day[0] - base.getDay()) + 7) % 7 || 7;
    base.setDate(base.getDate() + diff); return iso(base);
  }
  if (/\bparso\b|परसों/.test(t)) { base.setDate(base.getDate() + 2); return iso(base); }
  if (/\bkal\b|tomorrow|कल/.test(t)) { base.setDate(base.getDate() + 1); return iso(base); }
  if (/(agle|next|अगले) (hafte|week|हफ्ते)/.test(t)) { base.setDate(base.getDate() + 7); return iso(base); }
  if (/(agle|next|अगले) (mahine|month|महीने)/.test(t)) { base.setMonth(base.getMonth() + 1); return iso(base); }
  const m = t.match(/(\d{1,2})\s*(tareekh|tarikh|tarik|तारीख|date|st|nd|rd|th)/);
  if (m) {
    const n = +m[1]; if (n < 1 || n > 31) return null;
    const d = new Date(base.getFullYear(), base.getMonth(), n);
    if (d <= base) d.setMonth(d.getMonth() + 1);
    return iso(d);
  }
  const isoM = t.match(/(\d{4}-\d{2}-\d{2})/);
  return isoM ? isoM[1] : null;
}

// Patient matching: full name first, then first name. Returns all candidates — never picks one silently.
function matchPatients(text, patients) {
  const t = norm(text);
  const full = patients.filter((p) => t.includes(norm(p.name)) || (p.nameHi && t.includes(p.nameHi)));
  if (full.length) return full;
  return patients.filter((p) => {
    const first = norm(p.name).split(' ')[0];
    const firstHi = (p.nameHi || '').split(' ')[0];
    return new RegExp(`(^|\\s)${first}(\\s|$|ji|ki|ke|ka)`).test(t) || (firstHi && t.includes(firstHi));
  });
}

function detectIntent(text) {
  const t = norm(text);
  if (/report|रिपोर्ट|riport/.test(t)) return 'report';
  if (/(vaccin|teeka|tika|टीका|टीके|immuni|tikakaran|टीकाकरण)/.test(t) && /(baaki|baki|pending|बाकी|due|kin|kaun)/.test(t)) return 'vaccines_pending';
  if (/(correction|sudhar|सुधार|badalna|बदलना|galti|गलती|theek karna)/.test(t)) return 'correction';
  if (/(pichhli|pichli|pichle|पिछली|पिछले|last visit|previous)/.test(t)) return 'previous_visit';
  if (/(kin|kaun|kahan|किन|कौन|कहां|which|today's)/.test(t) && /(ghar|gharon|visit|jaana|घर|घरों|जाना)/.test(t)) return 'today_schedule';
  if (/(follow.?up|baaki|pending|बाकी)/.test(t) && !/(gayi|gaya|गई|गया|di hain|दी)/.test(t)) return 'followups';
  return 'record_visit';
}

function isConfirm(text) {
  const t = norm(text);
  if (/(nahi|nahin|नहीं|नही|galat|गलत|\bno\b|wrong)/.test(t)) return false;
  return /(haan|han|\bha\b|haa|sahi|theek|thik|yes|correct|confirm|save|हाँ|हां|सही|ठीक|बिल्कुल|bilkul)/.test(t);
}
function isDeny(text) { return /(nahi|nahin|नहीं|नही|galat|गलत|\bno\b|wrong|cancel)/.test(norm(text)); }

function extractRules(text, patients, today) {
  return {
    intent: detectIntent(text),
    candidates: matchPatients(text, patients).map((p) => p.id),
    pregnancyMonth: parseMonth(text),
    services: parseServices(text),
    nextDate: parseNextDate(text, today),
  };
}

module.exports = { extractRules, matchPatients, parseMonth, parseServices, parseNextDate, detectIntent, isConfirm, isDeny, iso, norm };
