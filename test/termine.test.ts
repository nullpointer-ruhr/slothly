// Terminrechnung: web/app.html und src/planfile.ts müssen gleich rechnen, und Pläne ohne wochen
// müssen dieselben Termine haben wie vor den wechselnden Wochen. Braucht keine Datenbank.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkPlan, dayOffsets, parsePlanFile, planUnits, summarize, toV2, type PlanV2 } from '../src/planfile.ts';

interface Day { offset: number; weeks?: number[] | null }
interface Ui {
  set(p: { startDate: string; weeks: number; days: Day[] }, skips?: string[]): void;
  units(): { w: number; d: number }[];
  planned(w: number, d: number): string; shift(w: number, d: number): number; next(w: number, d: number): string;
  text(start: string, days: Day[], weeks: number): string;
}
/** Führt die Abschnitte „Datum“ und „Termine“ der Oberfläche aus. */
function loadUi(): Ui {
  const html = readFileSync(new URL('../web/app.html', import.meta.url), 'utf8');
  const a = html.indexOf('/* ---------- Datum ---------- */'), b = html.indexOf('/* ---------- Vorgaben ---------- */');
  assert.ok(a > 0 && b > a, 'Abschnitte in app.html nicht gefunden');
  return new Function(`let START=null,NW=6,OFFS=[],UNITS=[],UIDX={},logs={};
    const WD=['So','Mo','Di','Mi','Do','Fr','Sa'],ID=(w,d)=>'w'+w+'d'+(d+1);
    ${html.slice(a, b)}
    return {set(p,skips){setPlanDates(p);sched={reha:skips||[],updatedAt:0}},units:()=>UNITS,
      planned:(w,d)=>iso(plannedDate(w,d)),shift:shiftOf,next:(w,d)=>iso(nextFree(w,d)),text:startText}`)() as Ui;
}
const ui = loadUi();
const plus = (start: string, n: number) => { const d = new Date(start + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const STARTS = Array.from({ length: 7 }, (_, i) => plus('2026-12-28', i));   // Mo bis So
const WECHSEL: Day[] = [{ offset: 0 }, { offset: 3, weeks: [1, 3] }, { offset: 3, weeks: [2, 4] }, { offset: 6 }];

test('Oberfläche und Server rechnen gleich, für jeden Start-Wochentag', () => {
  const plans: Day[][] = [
    [{ offset: 0 }, { offset: 2 }, { offset: 4 }], [{ offset: 1 }, { offset: 5 }], WECHSEL,
    [{ offset: 1, weeks: [2, 3, 4] }, { offset: 4 }], [{ offset: 2, weeks: [1, 2] }, { offset: 5, weeks: [3, 4] }],
  ];
  for (const days of plans) for (const startDate of STARTS) {
    const p = { startDate, weeks: 4, days };
    ui.set(p);
    const server = planUnits(p);
    assert.deepEqual(ui.units().map(u => ({ w: u.w, d: u.d, at: ui.planned(u.w, u.d) })), server.map(u => ({ w: u.week, d: u.day, at: plus(startDate, u.offset) })));
    const at = server.map(u => u.offset);
    assert.deepEqual(at, [...new Set(at)].sort((a, b) => a - b), 'zeitlich geordnet, kein Termin doppelt');
  }
});

test('ohne wochen: gleiche Termine wie bisher, auch mit Ausfalltagen', () => {
  // Bisherige Rechnung mit fester Anzahl Tage pro Woche
  const oldOffs = (start: string, offs: number[]) => {
    const s = (new Date(start + 'T12:00:00Z').getUTCDay() + 6) % 7;
    if (!s) return offs;
    return offs.includes(s) ? offs.map(o => (o - s + 7) % 7).sort((a, b) => a - b) : offs.map(o => o - Math.min(...offs));
  };
  for (const offs of [[0, 2, 4], [1, 3, 6], [2], [0, 1, 2, 3, 4, 5, 6]]) for (const startDate of STARTS) {
    assert.deepEqual(dayOffsets(startDate, offs), oldOffs(startDate, offs));
    const ND = offs.length, O = oldOffs(startDate, offs), slot = (n: number) => plus(startDate, Math.floor(n / ND) * 7 + O[n % ND]);
    for (const skips of [[], [slot(0)], [slot(1), slot(2), slot(3 * ND - 1), slot(3 * ND)]]) {
      ui.set({ startDate, weeks: 3, days: offs.map(offset => ({ offset })) }, skips);
      const free = Array.from({ length: 60 }, (_, n) => n).filter(n => !skips.includes(slot(n)));
      for (let k = 0; k < 3 * ND; k++) {
        const w = Math.floor(k / ND) + 1, d = k % ND;
        assert.equal(ui.planned(w, d), slot(free[k]));
        assert.equal(ui.shift(w, d), free[k] - k);
        assert.equal(ui.next(w, d), slot(free[k + 1]));
      }
    }
  }
});

test('wechselnde Wochen: Start am Montag, an einem Trainingstag und dazwischen', () => {
  const at = (startDate: string) => { ui.set({ startDate, weeks: 4, days: WECHSEL }); return ui.units().slice(0, 6).map(u => `w${u.w}d${u.d + 1} ${ui.planned(u.w, u.d)}`); };
  assert.deepEqual(at('2027-01-04'), ['w1d1 2027-01-04', 'w1d2 2027-01-07', 'w1d4 2027-01-10', 'w2d1 2027-01-11', 'w2d3 2027-01-14', 'w2d4 2027-01-17']);
  // Do ist Trainingstag: die Woche läuft reihum ab Do (Do, So, Mo), beide Wechseltage liegen auf So
  assert.deepEqual(at('2027-01-07'), ['w1d1 2027-01-07', 'w1d2 2027-01-10', 'w1d4 2027-01-11', 'w2d1 2027-01-14', 'w2d3 2027-01-17', 'w2d4 2027-01-18']);
  // Di ist keiner: alle Abstände bleiben (Di, Fr, Mo)
  assert.deepEqual(at('2027-01-05'), ['w1d1 2027-01-05', 'w1d2 2027-01-08', 'w1d4 2027-01-11', 'w2d1 2027-01-12', 'w2d3 2027-01-15', 'w2d4 2027-01-18']);
  // Erster Tag in Woche 1 nicht aktiv: die erste Einheit liegt entsprechend später
  ui.set({ startDate: '2027-01-04', weeks: 2, days: [{ offset: 0, weeks: [2] }, { offset: 3 }] });
  assert.equal(ui.planned(1, 1), '2027-01-07');
});

test('wechselnde Wochen: Ausfall rückt über inaktive Tage hinweg, hinter dem Ende gilt die letzte Woche', () => {
  ui.set({ startDate: '2027-01-04', weeks: 2, days: [{ offset: 0 }, { offset: 3, weeks: [1] }, { offset: 5, weeks: [2] }] }, ['2027-01-07']);
  assert.equal(ui.planned(1, 0), '2027-01-04');
  assert.equal(ui.planned(1, 1), '2027-01-11');
  assert.equal(ui.planned(2, 0), '2027-01-16');
  assert.equal(ui.planned(2, 2), '2027-01-18');
  assert.equal(ui.shift(2, 2), 1);
  assert.equal(ui.next(2, 2), '2027-01-23');
});

// ---------- Planformat ----------

const tag = (titel: string, wochentag: string, wochen?: unknown) => ({ titel, wochentag, ...(wochen === undefined ? {} : { wochen }), bloecke: { A: 'Block A' }, uebungen: [{ block: 'A', name: 'Kniebeuge', schema: 'HAUPT', wdh: '8–12' }] });
const plan = (tage: object[], wochen = 4) => ({ format: 'slothly-plan/2', name: 'Wechsel', start: '2027-01-04', wochen, schemata: { HAUPT: Array.from({ length: wochen }, () => ({ saetze: 3, rpe: '7' })) }, tage });
const wechsel = () => plan([tag('Kraft', 'Mo'), tag('Box B', 'Do', [1, 3]), tag('Lauf', 'Do', [2, 4])]);
const errs = (p: unknown) => parsePlanFile(p).errors;

test('wochen: gültiger Plan, Rundreise über toV2, Vorschau und Enddatum', () => {
  const r = parsePlanFile(wechsel());
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.plan!.days.map(d => d.weeks), [null, [1, 3], [2, 4]]);
  const v2 = toV2(r.plan!);
  assert.deepEqual((v2 as PlanV2).tage.map(t => t.wochen), [undefined, [1, 3], [2, 4]]);
  assert.ok(!('wochen' in v2.tage[0]), 'fehlt es, bleibt es weg');
  assert.deepEqual(parsePlanFile(v2).plan!.days.map(d => d.weeks), [null, [1, 3], [2, 4]]);
  const s = summarize(r.plan!);
  assert.equal(s.end, '28.01.2027');
  assert.deepEqual(s.days.map(d => d.weeks), [null, [1, 3], [2, 4]]);
  const kurz = plan([tag('Kraft', 'Mo'), tag('Lauf', 'Do', [1, 2, 3])]);
  assert.equal(summarize(parsePlanFile(kurz).plan!).end, '25.01.2027', 'Do ist in der letzten Woche nicht aktiv');
  assert.match(ui.text('2027-01-04', s.days, 4), /^Woche 1: Tag 1 am Mo 04\.01\., Tag 2 am Do 07\.01\. · Ende Do 28\.01\.2027$/);
});

test('wochen: Fehlermeldungen', () => {
  const mit = (w: unknown) => errs(plan([tag('Kraft', 'Mo'), tag('Lauf', 'Do', w)])).join('\n');
  assert.match(mit([]), /Tag 2: wochen muss eine Liste/);
  assert.match(mit('1,3'), /Tag 2: wochen muss eine Liste/);
  for (const w of [[0], [5], [1.5], ['1']]) assert.match(mit(w), /Tag 2: wochen darf nur ganze Zahlen von 1 bis 4/);
  assert.match(mit([1, 1]), /doppelt/);
  assert.match(errs(plan([tag('Box B', 'Do', [1, 3]), tag('Lauf', 'Do', [2, 3])])).join('\n'), /Tag 1 und Tag 2 haben denselben wochentag in Woche 3/);
  assert.match(errs(plan([tag('Box B', 'Do'), tag('Lauf', 'Do', [2])])).join('\n'), /in Woche 2/);
  assert.match(errs(plan([tag('Box B', 'Do'), tag('Lauf', 'Do')])).join('\n'), /denselben wochentag/);
  assert.match(errs(plan([tag('Box B', 'Do', [1, 3]), tag('Lauf', 'Fr', [3])])).join('\n'), /Woche 2, 4: kein Trainingstag aktiv/);
  assert.match(errs(plan(Array.from({ length: 10 }, (_, i) => tag('T' + i, 'Mo', [i + 1])), 10)).join('\n'), /höchstens 9 Einträge/);
});

test('Skill und RPE werden nur in aktiven Wochen geprüft', () => {
  const p = wechsel() as ReturnType<typeof plan> & { schemata: Record<string, { saetze: number; rpe?: string }[]> };
  p.schemata.BOX = [{ saetze: 3, rpe: '7' }, { saetze: 0 }, { saetze: 3, rpe: '7' }, { saetze: 0 }];
  const box = p.tage[1] as { uebungen: { schema: string }[]; skill?: object };
  box.uebungen[0].schema = 'BOX';
  box.skill = { titel: 'Handstand', wochen: [[{ name: 'A' }], [], [{ name: 'B' }], []] };
  const r = parsePlanFile(p);
  assert.deepEqual(r.errors, []);
  assert.ok(!r.warnings.some(w => /BOX hat Wochen ohne rpe/.test(w)));
  delete (p.tage[1] as { wochen?: number[] }).wochen;
  p.tage.pop();
  assert.ok(checkPlan(parsePlanFile(wechsel()).plan!).errors.length === 0);
  assert.match(errs(p).join('\n'), /skill braucht pro Woche/);
});
