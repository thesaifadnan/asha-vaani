# ASHA Vaani — More Care, Less Paperwork

A voice-first, multilingual (Hindi / Hinglish / English) fieldwork assistant for India's ASHA workers.
After a household visit the ASHA simply **speaks**; ASHA Vaani turns it into a structured, confirmed visit record,
asks for missing information one question at a time, reads the record back, accepts spoken corrections and creates the follow-up reminder.

> Theme: **Healthcare access** · Built for the Scaler × Wispr Flow "Build for Bharat" hackathon (Round 2)

## Run it (one command)

```bash
docker compose up --build
```
Open **http://localhost:3000** (use Chrome/Edge for voice input; allow microphone access).

No secret keys are needed. Without a key, the app uses its built-in Hindi/Hinglish rule parser and shows a
"ANTHROPIC_API_KEY not set" banner. To enable LLM extraction, copy `.env.example` to `.env` and set `ANTHROPIC_API_KEY`.

Without Docker: `node server.js` (Node 18+, zero npm dependencies).

## Demo script (speak, or tap the suggestion chips / type)

1. Tap the mic → *"Aaj Sunita Devi ke ghar gayi thi. Unki pregnancy ka saatva mahina hai, iron ki goliyan di hain aur agli jaanch somvaar ko hai."*
2. App reads back the record → say *"Saatva nahi, aathva mahina"* → only the month is updated → say *"Haan, sahi hai"* → saved + follow-up created.
3. *"Aaj Rekha ke ghar gayi thi, vajan liya"* → app asks for the missing pregnancy month, then the next check-up date, one question at a time.
4. *"Sunita ki pichhli visit mein kya hua tha?"* → two Sunitas exist → app asks which one (village / husband's name), then reads the last confirmed visit.
5. *"Aaj mujhe kin gharon mein jaana hai?"* · *"Kin bachchon ka vaccination follow-up baaki hai?"* · *"Is mahine ki report banao"* · *"Kal ki visit mein correction karna hai"*

## What's implemented

| Workflow | Status |
|---|---|
| Spoken visit → structured record (patient, pregnancy month, services, next date) | ✅ |
| Patient matching, disambiguation of same names using non-sensitive details | ✅ |
| Missing mandatory info asked one at a time; field-specific "didn't hear that" re-asks | ✅ |
| Spoken read-back + spoken confirmation / field-level correction | ✅ |
| Confirmed storage, patient timeline update, automatic follow-up reminder | ✅ |
| Duplicate-submission protection (client-generated idempotency id) | ✅ |
| Today's visits, pending follow-ups, pending immunisations, previous visit by voice | ✅ |
| Monthly report generated from confirmed records only | ✅ |
| Correcting a saved record by voice, with change history | ✅ |
| Offline: notes queued locally as clearly-marked unsynced drafts, processed on reconnect | ✅ |
| Manual typing & manual per-field edit fallback, tap-to-replay messages | ✅ |
| Installable PWA manifest, large touch targets, teal/white UI | ✅ |

## Safety & privacy
- Never guesses identities, months, dates or medicines: unparsed fields stay empty and are asked for.
- Nothing is saved without the ASHA's explicit confirmation. Assists documentation only; no diagnosis or prescription.
- Raw audio is never sent to our server or stored; only the transcript text is.
- All patient data is **synthetic**. AI failures are shown to the user, not simulated.

## Architecture
- `public/` — mobile-first PWA: Web Speech API (STT, `hi-IN`/`en-IN`) + SpeechSynthesis (Hindi TTS), conversation state machine (`app.js`).
- `server.js` — zero-dependency Node HTTP server + JSON API, file-backed store (`data/db.json`, Docker volume).
- `src/parser.js` — Hindi (Devanagari) + Hinglish + English rule-based extraction (months, services, weekdays/dates, intents, confirm/deny).
- Optional Claude extraction with JSON validation; automatic fallback to the rule parser if unavailable.
- Language packs in `app.js` (`L` object) — add Bhojpuri, Bengali, Marathi, Tamil by adding a pack + keywords.

## API
`GET /api/state` · `POST /api/extract` · `POST /api/parse-slot` · `POST /api/visits` · `PUT /api/visits/:id` · `GET /api/patients/:id/last-visit` · `GET /api/report?month=YYYY-MM` · `POST /api/reset` · `GET /api/health`
