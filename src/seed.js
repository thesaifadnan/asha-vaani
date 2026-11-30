// Synthetic demo records only — no real patient data.
const { iso } = require('./parser');
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
const ts = (n) => new Date(Date.now() + n * 864e5).toISOString();

function seed() {
  const patients = [
    { id: 'p1', name: 'Sunita Devi', nameHi: 'सुनीता देवी', type: 'pregnant', village: 'Rampur, Ward 3', relation: 'w/o Ramesh', pregnancyMonth: 6 },
    { id: 'p2', name: 'Sunita Kumari', nameHi: 'सुनीता कुमारी', type: 'pregnant', village: 'Sitapur, Ward 5', relation: 'w/o Mahesh', pregnancyMonth: 4 },
    { id: 'p3', name: 'Rekha Yadav', nameHi: 'रेखा यादव', type: 'pregnant', village: 'Rampur, Ward 1', relation: 'w/o Suresh', pregnancyMonth: 5 },
    { id: 'p4', name: 'Aarav', nameHi: 'आरव', type: 'child', village: 'Rampur, Ward 2', relation: 's/o Pooja', dob: day(-75) },
    { id: 'p5', name: 'Anaya', nameHi: 'अनाया', type: 'child', village: 'Sitapur, Ward 4', relation: 'd/o Meena', dob: day(-280) },
    { id: 'p6', name: 'Kamla Devi', nameHi: 'कमला देवी', type: 'elderly', village: 'Rampur, Ward 3', relation: 'w/o Late Shyamlal' },
  ];
  patients.forEach((p) => { p.consent = true; });
  const visits = [
    { id: 'v001', clientId: 'seed1', patientId: 'p1', date: day(-14), pregnancyMonth: 6, services: ['Iron-folic acid tablets (IFA)', 'Weight recorded'], nextDate: day(0), notes: 'Weight 54 kg', transcript: '(seed)', status: 'confirmed', confirmedBy: 'asha-demo', createdAt: ts(-14), history: [] },
    { id: 'v002', clientId: 'seed2', patientId: 'p2', date: day(-10), pregnancyMonth: 4, services: ['Td / TT injection', 'Counselling'], nextDate: day(4), notes: '', transcript: '(seed)', status: 'confirmed', confirmedBy: 'asha-demo', createdAt: ts(-10), history: [] },
    { id: 'v003', clientId: 'seed3', patientId: 'p4', date: day(-30), pregnancyMonth: null, services: ['Pentavalent vaccine', 'Polio (OPV)'], nextDate: day(-2), notes: 'Penta-1 given', transcript: '(seed)', status: 'confirmed', confirmedBy: 'asha-demo', createdAt: ts(-30), history: [] },
  ];
  const followups = [
    { id: 'f1', patientId: 'p1', due: day(0), kind: 'ANC check-up', status: 'pending', fromVisit: 'v001', createdAt: ts(-14) },
    { id: 'f2', patientId: 'p3', due: day(0), kind: 'ANC check-up', status: 'pending', fromVisit: null, createdAt: ts(-20) },
    { id: 'f3', patientId: 'p4', due: day(-2), kind: 'Immunisation', status: 'pending', fromVisit: 'v003', vaccine: 'Pentavalent-2 + OPV-2', createdAt: ts(-30) },
    { id: 'f4', patientId: 'p5', due: day(3), kind: 'Immunisation', status: 'pending', fromVisit: null, vaccine: 'MR-1', createdAt: ts(-25) },
    { id: 'f5', patientId: 'p2', due: day(4), kind: 'ANC check-up', status: 'pending', fromVisit: 'v002', createdAt: ts(-10) },
    { id: 'f6', patientId: 'p6', due: day(0), kind: 'Home visit', status: 'pending', fromVisit: null, createdAt: ts(-7) },
  ];
  return { patients, visits, followups };
}
module.exports = { seed };
