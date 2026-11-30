const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/parser');
const { seed } = require('../src/seed');

const MON = new Date(2026, 10, 30); // Monday 30 Nov 2026
const { patients } = seed();

test('extracts the full Hinglish visit note', () => {
  const x = P.extractRules('Aaj Sunita Devi ke ghar gayi thi. Unki pregnancy ka saatva mahina hai, iron ki goliyan di hain aur agli jaanch somvaar ko hai.', patients, MON);
  assert.equal(x.intent, 'record_visit');
  assert.deepEqual(x.candidates, ['p1']);
  assert.equal(x.pregnancyMonth, 7);
  assert.deepEqual(x.services, ['Iron-folic acid tablets (IFA)']);
  assert.equal(x.nextDate, '2026-12-07');
});

test('extracts the same note in Devanagari', () => {
  const x = P.extractRules('आज सुनीता देवी के घर गई थी। उनकी प्रेगनेंसी का सातवां महीना है, आयरन की गोलियां दी हैं और अगली जांच सोमवार को है', patients, MON);
  assert.deepEqual([x.candidates[0], x.pregnancyMonth, x.nextDate], ['p1', 7, '2026-12-07']);
});

test('spoken correction picks the corrected month', () => {
  assert.equal(P.parseMonth('Saatva nahi, aathva mahina'), 8);
});

test('ambiguous first name returns every candidate (never guesses)', () => {
  assert.deepEqual(P.matchPatients('Sunita ki pichhli visit', patients).map((p) => p.id), ['p1', 'p2']);
});

test('date phrases', () => {
  const cases = {
    'somvaar ko': '2026-12-07', 'सोमवार को': '2026-12-07', 'मंडे': '2026-12-07', 'next Monday': '2026-12-07',
    '7 December': '2026-12-07', '7 दिसंबर': '2026-12-07', 'December 7th': '2026-12-07', '7/12': '2026-12-07',
    '15 tareekh': '2026-12-15', 'पंद्रह तारीख': '2026-12-15', '१५ तारीख': '2026-12-15',
    kal: '2026-12-01', 'परसों': '2026-12-02', '3 din baad': '2026-12-03', 'do hafte baad': '2026-12-14', 'agle hafte': '2026-12-07', 'in 5 days': '2026-12-05',
  };
  for (const [say, want] of Object.entries(cases)) assert.equal(P.parseNextDate('agli ' + say, MON), want, say);
  assert.equal(P.parseNextDate('pata nahi', MON), null);
});

test('intents', () => {
  const c = {
    'Aaj mujhe kin gharon mein jaana hai?': 'today_schedule', 'Sunita ki pichhli visit mein kya hua tha?': 'previous_visit',
    'Kin bachchon ka vaccination follow-up baaki hai?': 'vaccines_pending', 'Is mahine ki report banao': 'report',
    'Kal ki visit mein correction karna hai': 'correction', 'Aaj Rekha ke ghar gayi thi, vajan liya': 'record_visit',
  };
  for (const [t, want] of Object.entries(c)) assert.equal(P.detectIntent(t), want, t);
});

test('confirm / deny', () => {
  assert.ok(P.isConfirm('haan sahi hai')); assert.ok(P.isConfirm('हाँ सही है'));
  assert.ok(!P.isConfirm('nahi, aathva mahina')); assert.ok(P.isDeny('nahi'));
});
