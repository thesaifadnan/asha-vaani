# ASHA Vaani — More Care, Less Paperwork

[![CI](https://github.com/thesaifadnan/asha-vaani/actions/workflows/ci.yml/badge.svg)](https://github.com/thesaifadnan/asha-vaani/actions/workflows/ci.yml)

**A voice-first, multilingual fieldwork assistant for India's 10 lakh+ ASHA workers.**
After a household visit the ASHA simply *speaks* in Hindi, Hinglish or English. ASHA Vaani turns that into a structured
health record, asks for anything missing one question at a time, reads it back, accepts spoken corrections, and saves it
only after she confirms. Then it creates the follow-up reminder automatically.

> Theme: **Healthcare access** · Scaler × Wispr Flow — *Build for Bharat*

---

## ▶️ Run it (one command, no keys needed)

```bash
docker compose up --build
```

Open **http://localhost:3000** in **Chrome or Edge** and allow microphone access.

* No `.env` and no API keys are required. Without keys the app uses its built-in Hindi/Hinglish understanding engine,
  the browser's speech recognition and the device's voice. **Settings ⚙ → AI services** shows exactly which engine is active.
* Without Docker: `node server.js` (Node 20+, **zero npm dependencies**).
* Tests: `npm test`

### Optional: better quality with AI keys

```bash
cp .env.example .env   # then add one or both keys
docker compose up --build
```

| Key | What it upgrades |
|---|---|
| `ANTHROPIC_API_KEY` | Claude understands free-form Hindi/Hinglish notes, resolves dates ("agle mangalvaar"), and fills gaps when the rule engine is unsure |
| `OPENAI_API_KEY` | HD speech-to-text (works in any browser, robust to accents & noise), natural Hindi voice replies, and can also do understanding (`AI_PROVIDER=openai`) |

> ChatGPT Plus / Claude Pro subscriptions **cannot** be used here: apps need API keys from
> [platform.openai.com](https://platform.openai.com) or [console.anthropic.com](https://console.anthropic.com).

If an AI service fails, times out or runs out of credit, the app **automatically falls back** to the on-device engine
and tells the user. AI output is always validated and never saved without human confirmation.

---

## 🎬 Demo script

| Say (or tap the suggestion) | What happens |
|---|---|
| *"Aaj Sunita Devi ke ghar gayi thi. Unki pregnancy ka saatva mahina hai, iron ki goliyan di hain aur agli jaanch somvaar ko hai."* | Structured draft → read aloud → "Kya yeh jaankari sahi hai?" |
| *"Saatva nahi, aathva mahina"* | Only the month changes; read back again |
| *"Haan, sahi hai"* | Saved, timeline updated, follow-up reminder created |
| *"Aaj Rekha ke ghar gayi thi, vajan liya"* | Asks for the missing month, then the next date, one at a time, with one-tap answers |
| *"Sunita ki pichhli visit mein kya hua tha?"* | Two Sunitas → asks which one (village / husband) → reads last visit |
| *"Aaj mujhe kin gharon mein jaana hai?"* | Reads today's visits |
| *"Kin bachchon ka vaccination follow-up baaki hai?"* | Lists due and overdue vaccines |
| *"Kal ki visit mein correction karna hai"* | Opens the record, changes a field, keeps the old version in history |
| *"Is mahine ki report banao"* | Monthly report from confirmed records, spoken and on screen (print / CSV) |

---

## ✨ Features

**Voice-first workflows**
- Spoken visit → patient, pregnancy month, services and next check-up extracted automatically
- One question at a time for missing fields; field-specific re-asks ("Mujhe agli jaanch ki tareekh theek se sunai nahi di…")
- Spoken read-back, spoken confirmation, and field-level spoken correction
- Same-name disambiguation using non-sensitive details (village, husband's name)
- Retrieval by voice: today's visits, previous visit, pending vaccinations, follow-ups, monthly report
- Correcting saved records by voice, with change history

**Understands how ASHAs actually talk**
- Hindi (Devanagari), Hinglish and English, including code-switching
- Dates: *somvaar*, *सोमवार*, *मंडे*, *7 December*, *15 tareekh*, *पंद्रह तारीख*, *१५ तारीख*, *kal*, *parso*, *3 din baad*, *agle hafte*
- Never guesses: unclear names, months, dates and medicines are asked again, never invented

**Field-ready**
- Cloud voice mode measures room noise, detects speech and **stops automatically on silence**, and warns when it is too noisy
- Offline: notes are queued as clearly marked *unsynced drafts* and processed when the network returns, never submitted twice
- Installable PWA with an offline app shell; large touch targets; one-tap answers for every question; typing fallback
- Patients (search, filters, profile, visit timeline, consent-based registration), Schedule (overdue / today / upcoming, mark done), Report (printable, CSV export)

**Privacy & safety**
- Raw audio is never stored, only transcript text
- Consent is required to register a patient; phone numbers are masked in API responses
- Nothing is saved without explicit confirmation; assists documentation only, no diagnosis or prescription
- Security headers (CSP, no-sniff, frame-deny, microphone limited to this app), input validation, payload limits, rate-limited AI endpoints
- All demo data is **synthetic**

---

## 🏗 Architecture

```
Browser (PWA)                              Node server (zero dependencies)
┌───────────────────────────┐   JSON     ┌──────────────────────────────────────┐
│ voice.js  mic → STT        │ ─────────▶│ server.js   API, validation, storage  │
│           silence detect   │           │ src/parser.js  Hindi/Hinglish rules   │
│           TTS out          │ ◀──────── │ src/ai.js   optional Claude / OpenAI  │
│ app.js    conversation     │           │             (validated, with fallback)│
│           state machine    │           │ data/db.json  (Docker volume)         │
│ i18n.js   language packs   │           └──────────────────────────────────────┘
│ sw.js     offline shell    │
└───────────────────────────┘
```

| Layer | Default (free, no key) | Optional upgrade |
|---|---|---|
| Speech-to-text | Web Speech API (`hi-IN` / `en-IN`) | OpenAI `gpt-4o-mini-transcribe` |
| Understanding | Rule engine (`src/parser.js`) | Claude or OpenAI with JSON validation |
| Voice output | Device SpeechSynthesis (Hindi) | OpenAI `gpt-4o-mini-tts` |
| Storage | JSON file, atomic writes, Docker volume | PostgreSQL + encryption at rest (roadmap) |

**Adding a language** (Bhojpuri, Bengali, Marathi, Tamil…): add a pack to `public/i18n.js` and keywords to `src/parser.js`.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health`, `/api/config` | Health check, active AI engines |
| GET | `/api/state` | Dashboard: today's visits, follow-ups, recent records |
| POST | `/api/extract` | Understand an utterance (intent + fields) |
| POST | `/api/parse-slot` | Understand an answer to one follow-up question |
| POST | `/api/transcribe`, `/api/tts` | Cloud speech in/out (501 "not set" without a key) |
| POST/PUT | `/api/visits`, `/api/visits/:id` | Save (idempotent) / correct a visit |
| GET/POST | `/api/patients`, `/api/patients/:id` | List, register (consent required), profile |
| POST | `/api/followups/:id/done` | Mark a follow-up done |
| GET | `/api/report?month=YYYY-MM`, `/api/report.csv` | Monthly report / CSV |

## 🗺 Roadmap
Login with PIN/OTP and role-based access (ASHA, ANM, block officer) · encrypted PostgreSQL · Bhashini / IndicConformer
on-device speech for fully offline use · Bhojpuri, Bengali, Marathi, Tamil · export to HMIS / RCH portal formats.

## License
MIT
