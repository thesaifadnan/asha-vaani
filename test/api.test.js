const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os'), fs = require('fs'), path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'asha-'));
delete process.env.ANTHROPIC_API_KEY; delete process.env.OPENAI_API_KEY;
const { server } = require('../server');

let base;
test.before(() => new Promise((r) => server.listen(0, () => { base = `http://127.0.0.1:${server.address().port}/api/`; r(); })));
test.after(() => server.close());
const call = async (p, body, method) => { const r = await fetch(base + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null), r }; };

test('starts without any keys and reports capabilities', async () => {
  const { json } = await call('config');
  assert.equal(json.understanding.engine, 'rules');
  assert.match(json.understanding.note, /not set/);
  assert.equal(json.speechToText.engine, 'browser');
});

test('cloud speech endpoints say "not configured" instead of failing silently', async () => {
  const r = await fetch(base + 'tts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"text":"namaste"}' });
  assert.equal(r.status, 501);
  assert.match((await r.json()).error, /not set/);
});

test('full visit flow: extract → save → dedupe → follow-up → correction → report', async () => {
  const x = (await call('extract', { text: 'Aaj Sunita Devi ke ghar gayi thi, saatva mahina, iron di, agli jaanch somvaar ko' })).json;
  assert.equal(x.candidates[0].id, 'p1');
  const body = { clientId: 'test-1', patientId: 'p1', pregnancyMonth: x.pregnancyMonth, services: x.services, nextDate: x.nextDate };
  const saved = await call('visits', body);
  assert.equal(saved.status, 200); assert.equal(saved.json.duplicate, false);
  assert.equal((await call('visits', body)).json.duplicate, true, 'same clientId must not save twice');

  const st = (await call('state')).json;
  assert.ok(st.followups.some((f) => f.fromVisit === saved.json.visit.id && f.due === x.nextDate), 'follow-up created');

  const fixed = await call('visits/' + saved.json.visit.id, { pregnancyMonth: 8 }, 'PUT');
  assert.equal(fixed.json.pregnancyMonth, 8); assert.equal(fixed.json.history.length, 1);

  const rep = (await call('report')).json;
  assert.ok(rep.totalVisits >= 1); assert.equal(rep.source, 'Confirmed records only');
  const csv = await fetch(base + 'report.csv'); assert.match(await csv.text(), /Sunita Devi/);
});

test('validation: refuses incomplete records and patients without consent', async () => {
  assert.equal((await call('visits', { clientId: 'x2', patientId: 'p1', services: ['IFA'] })).status, 400);
  assert.equal((await call('patients', { name: 'Geeta', type: 'pregnant' })).status, 400);
  const ok = await call('patients', { name: 'Geeta Devi', type: 'pregnant', pregnancyMonth: 3, consent: true });
  assert.equal(ok.status, 201);
  assert.equal((await call('patients/' + ok.json.id)).json.patient.name, 'Geeta Devi');
});

test('serves the app with security headers', async () => {
  const r = await fetch(base.replace('/api/', '/'));
  assert.match(await r.text(), /<title>ASHA Vaani<\/title>/);
  assert.ok(r.headers.get('content-security-policy'));
});
