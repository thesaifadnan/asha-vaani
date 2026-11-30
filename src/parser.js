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
  [0, ['ravivaar', 'raviwar', 'itvaar', 'sunday', 'संडे', 'रविवार', 'इतवार']],
  [1, ['somvaar', 'somvar', 'somwar', 'monday', 'मंडे', 'सोमवार']],
  [2, ['mangalvaar', 'mangalvar', 'mangalwar', 'tuesday', 'ट्यूजडे', 'मंगलवार']],
  [3, ['budhvaar', 'budhvar', 'budhwar', 'wednesday', 'वेडनेसडे', 'बुधवार']],
  [4, ['guruvaar', 'guruvar', 'veervaar', 'brihaspativar', 'thursday', 'थर्सडे', 'गुरुवार', 'वीरवार']],
  [5, ['shukravaar', 'shukravar', 'shukrawar', 'friday', 'फ्राइडे', 'शुक्रवार']],
  [6, ['shanivaar', 'shanivar', 'shaniwar', 'saturday', 'सैटरडे', 'शनिवार']],
];

const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

const CAL_MONTHS = [
  ['jan', 'जनवरी'], ['feb', 'फरवरी', 'फ़रवरी'], ['mar', 'march', 'मार्च'], ['apr', 'अप्रैल'], ['may', 'मई'], ['jun', 'जून'],
  ['jul', 'जुलाई'], ['aug', 'अगस्त'], ['sep', 'सितंबर', 'सितम्बर'], ['oct', 'अक्टूबर', 'अक्तूबर'], ['nov', 'नवंबर', 'नवम्बर'], ['dec', 'दिसंबर', 'दिसम्बर'],
];
const NUM_WORDS = { ek: 1, एक: 1, one: 1, do: 2, दो: 2, two: 2, teen: 3, तीन: 3, three: 3, char: 4, chaar: 4, चार: 4, four: 4, paanch: 5, panch: 5, पांच: 5, पाँच: 5, five: 5, chhe: 6, che: 6, छह: 6, छः: 6, six: 6, saat: 7, सात: 7, seven: 7, aath: 8, आठ: 8, eight: 8, nau: 9, नौ: 9, nine: 9, das: 10, दस: 10, ten: 10, gyarah: 11, ग्यारह: 11, barah: 12, बारह: 12, terah: 13, तेरह: 13, chaudah: 14, चौदह: 14, pandrah: 15, पंद्रह: 15, solah: 16, सोलह: 16, satrah: 17, सत्रह: 17, atharah: 18, अठारह: 18, unnis: 19, उन्नीस: 19, bees: 20, बीस: 20, pachees: 25, पच्चीस: 25, tees: 30, तीस: 30 };
const toNum = (w) => (/^\d+$/.test(w) ? +w : NUM_WORDS[w]);

function parseNextDate(text, today = new Date()) {
  // Devanagari digits → ASCII
  let t = norm(text).replace(/[०-९]/g, (c) => '०१२३४५६७८९'.indexOf(c));
  const idx = t.search(/agli|agla|agle|next|अगली|अगला|अगले|follow/);
  if (idx >= 0) t = t.slice(idx);
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const add = (n) => { base.setDate(base.getDate() + n); return iso(base); };
  const isoM = t.match(/(\d{4}-\d{2}-\d{2})/);
  if (isoM) return isoM[1];
  // "7 December", "7 दिसंबर", "December 7", "7/12"
  const toks = t.split(' ');
  for (let i = 0; i < toks.length; i++) {
    const mi = CAL_MONTHS.findIndex((ws) => ws.some((w) => toks[i].startsWith(w)));
    if (mi < 0) continue;
    const n = toNum((toks[i - 1] || '').replace(/(st|nd|rd|th)$/, '')) || toNum((toks[i + 1] || '').replace(/(st|nd|rd|th)$/, ''));
    if (n >= 1 && n <= 31) {
      const d = new Date(base.getFullYear(), mi, n);
      if (d < base) d.setFullYear(d.getFullYear() + 1);
      return iso(d);
    }
  }
  const slash = t.match(/\b(\d{1,2})[/-](\d{1,2})\b/);
  if (slash) { const d = new Date(base.getFullYear(), +slash[2] - 1, +slash[1]); if (d < base) d.setFullYear(d.getFullYear() + 1); return iso(d); }
  // "in 3 days", "3 din baad", "do hafte baad"
  const rel = t.match(/(\S+)\s*(din|दिन|days?|hafte|हफ्ते|हफ़्ते|weeks?)\s*(baad|bad|बाद|mein|में|later)?/);
  if (rel && toNum(rel[1]) && (rel[3] || /^in$/.test(toks[toks.indexOf(rel[1]) - 1] || ''))) {
    return add(toNum(rel[1]) * (/hafte|हफ्ते|हफ़्ते|week/.test(rel[2]) ? 7 : 1));
  }
  const day = DAYS.find(([, ws]) => has(t, ws));
  if (day) return add(((day[0] - base.getDay()) + 7) % 7 || 7);
  if (/\bparso\b|\bparson\b|परसों|परसो/.test(t)) return add(2);
  if (/\bkal\b|tomorrow|कल|टुमारो/.test(t)) return add(1);
  if (/(agle|next|अगले|ek|एक) ?(hafte|week|हफ्ते|हफ़्ते)/.test(t)) return add(7);
  if (/(agle|next|अगले) (mahine|month|महीने)/.test(t)) { base.setMonth(base.getMonth() + 1); return iso(base); }
  // "15 tareekh", "15th", "pandrah tarikh"
  const m = t.match(/(\S+?)\s*(tareekh|tarikh|tarik|tareek|तारीख|तारीख़|तिथि|date|st|nd|rd|th)(\s|$)/);
  if (m && toNum(m[1])) {
    const n = toNum(m[1]); if (n < 1 || n > 31) return null;
    const d = new Date(base.getFullYear(), base.getMonth(), n);
    if (d <= base) d.setMonth(d.getMonth() + 1);
    return iso(d);
  }
  return null;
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
