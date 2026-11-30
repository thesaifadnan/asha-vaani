// Optional cloud AI providers. Every function here is optional: when a key is
// missing the caller falls back to on-device logic. Nothing here stores audio.
const P = require('./parser');

const env = (k, d = '') => (process.env[k] || d).trim();
const cfg = {
  anthropicKey: env('ANTHROPIC_API_KEY'),
  anthropicModel: env('ANTHROPIC_MODEL', 'claude-sonnet-5-5'),
  openaiKey: env('OPENAI_API_KEY'),
  openaiModel: env('OPENAI_MODEL', 'gpt-4o-mini'),
  openaiSttModel: env('OPENAI_STT_MODEL', 'gpt-4o-mini-transcribe'),
  openaiTtsModel: env('OPENAI_TTS_MODEL', 'gpt-4o-mini-tts'),
  openaiTtsVoice: env('OPENAI_TTS_VOICE', 'shimmer'),
  provider: env('AI_PROVIDER', 'auto').toLowerCase(), // auto | anthropic | openai | rules
};
const placeholder = (k) => !k || /your-|placeholder|xxxx/i.test(k);
if (placeholder(cfg.anthropicKey)) cfg.anthropicKey = '';
if (placeholder(cfg.openaiKey)) cfg.openaiKey = '';

function llmProvider() {
  if (cfg.provider === 'rules') return null;
  if (cfg.provider === 'anthropic') return cfg.anthropicKey ? 'anthropic' : null;
  if (cfg.provider === 'openai') return cfg.openaiKey ? 'openai' : null;
  return cfg.anthropicKey ? 'anthropic' : cfg.openaiKey ? 'openai' : null;
}

function capabilities() {
  const llm = llmProvider();
  return {
    understanding: llm ? { engine: llm, model: llm === 'anthropic' ? cfg.anthropicModel : cfg.openaiModel } : { engine: 'rules', note: 'AI key not set (ANTHROPIC_API_KEY / OPENAI_API_KEY) — using on-device Hindi/Hinglish parser' },
    speechToText: cfg.openaiKey ? { engine: 'openai', model: cfg.openaiSttModel } : { engine: 'browser', note: 'OPENAI_API_KEY not set — using browser speech recognition' },
    textToSpeech: cfg.openaiKey ? { engine: 'openai', model: cfg.openaiTtsModel } : { engine: 'browser', note: 'OPENAI_API_KEY not set — using device voice' },
  };
}

const withTimeout = (ms) => AbortSignal.timeout(ms);

async function chatJSON(system, user) {
  const llm = llmProvider();
  if (llm === 'anthropic') {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: withTimeout(20000),
      headers: { 'content-type': 'application/json', 'x-api-key': cfg.anthropicKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: cfg.anthropicModel, max_tokens: 500, system, messages: [{ role: 'user', content: user }] }),
    });
    if (!r.ok) throw new Error(`Claude HTTP ${r.status}`);
    const raw = (await r.json()).content?.[0]?.text || '';
    return JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
  }
  if (llm === 'openai') {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', signal: withTimeout(20000),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.openaiKey}` },
      body: JSON.stringify({ model: cfg.openaiModel, response_format: { type: 'json_object' }, temperature: 0, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
    });
    if (!r.ok) throw new Error(`OpenAI HTTP ${r.status}`);
    return JSON.parse((await r.json()).choices?.[0]?.message?.content || '{}');
  }
  throw new Error('no LLM configured');
}

const INTENTS = ['record_visit', 'today_schedule', 'previous_visit', 'vaccines_pending', 'report', 'correction', 'followups', 'confirm', 'deny'];

// Ask the LLM for structured fields and validate every one of them.
async function extractLLM(text, todayIso) {
  const wd = new Date(todayIso + 'T00:00').toLocaleDateString('en-IN', { weekday: 'long' });
  const system = `You extract structured data from an Indian ASHA health worker's speech (Hindi, Hinglish, Devanagari or English).
Today is ${todayIso} (${wd}). Return ONLY a JSON object with keys:
"intent": one of ${JSON.stringify(INTENTS)},
"patient_name": string|null (as spoken, do not invent),
"pregnancy_month": integer 1-9|null,
"services": array of short English service names actually given (e.g. "Iron-folic acid tablets (IFA)", "Td / TT injection", "Weight recorded", "BP check", "Calcium tablets", "Counselling", "ORS / Zinc", vaccine names),
"next_date": "YYYY-MM-DD"|null (resolve relative dates like "somvaar", "agle hafte", "15 tareekh" against today; must be after today),
"uncertain": array of field names you are not sure about.
Never guess. If something is not clearly spoken use null. Do not diagnose or prescribe.`;
  const o = await chatJSON(system, text);
  if (!INTENTS.includes(o.intent)) throw new Error('invalid intent from AI');
  const month = Number.isInteger(o.pregnancy_month) && o.pregnancy_month >= 1 && o.pregnancy_month <= 9 ? o.pregnancy_month : null;
  const date = typeof o.next_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.next_date) && o.next_date > todayIso ? o.next_date : null;
  return {
    intent: o.intent,
    patientText: typeof o.patient_name === 'string' ? o.patient_name.slice(0, 80) : '',
    pregnancyMonth: month,
    services: Array.isArray(o.services) ? o.services.filter((s) => typeof s === 'string' && s.length < 60).slice(0, 10) : [],
    nextDate: date,
    uncertain: Array.isArray(o.uncertain) ? o.uncertain.filter((s) => typeof s === 'string').slice(0, 10) : [],
  };
}

// Speech-to-text. Audio is streamed to the provider and discarded — never written to disk.
async function transcribe(buf, mime, lang) {
  if (!cfg.openaiKey) { const e = new Error('Cloud speech-to-text not configured (OPENAI_API_KEY not set)'); e.code = 501; throw e; }
  const fd = new FormData();
  const ext = /mp4|m4a|aac/.test(mime) ? 'm4a' : /ogg/.test(mime) ? 'ogg' : /wav/.test(mime) ? 'wav' : 'webm';
  fd.append('file', new Blob([buf], { type: mime || 'audio/webm' }), `speech.${ext}`);
  fd.append('model', cfg.openaiSttModel);
  fd.append('language', lang === 'en' ? 'en' : 'hi');
  fd.append('prompt', 'ASHA health worker visit note in Hindi/Hinglish. Words: mahina, pregnancy, iron ki goliyan, TT, vajan, jaanch, somvaar, teeka, Sunita Devi, Rekha, Aarav, Anaya, Kamla Devi.');
  const r = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', body: fd, signal: withTimeout(30000), headers: { authorization: `Bearer ${cfg.openaiKey}` } });
  if (!r.ok) throw new Error(`Speech-to-text HTTP ${r.status}`);
  return ((await r.json()).text || '').trim();
}

async function speech(text, lang) {
  if (!cfg.openaiKey) { const e = new Error('Cloud voice not configured (OPENAI_API_KEY not set)'); e.code = 501; throw e; }
  const r = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST', signal: withTimeout(30000),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.openaiKey}` },
    body: JSON.stringify({ model: cfg.openaiTtsModel, voice: cfg.openaiTtsVoice, input: String(text).slice(0, 1200), response_format: 'mp3', instructions: lang === 'en' ? 'Warm, calm Indian English.' : 'Speak in a warm, calm, clear Hindi voice like a friendly health supervisor. Pronounce romanized Hindi as Hindi.' }),
  });
  if (!r.ok) throw new Error(`Text-to-speech HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

module.exports = { cfg, capabilities, llmProvider, extractLLM, transcribe, speech, P };
