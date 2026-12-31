// Kurzversion bei wenig Zeit (#8): Logik der Oberfläche, Feld prioritaet im Planformat, Auswertung in skipped_logs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPool, migrate, type Db } from '../src/db.ts';
import { exportUser, importLogs, importPlan, loadPlan, readPlanFile } from '../src/plans.ts';
import { parsePlanFile } from '../src/planfile.ts';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL fehlt');
let db: Db;
before(async () => {
  db = createPool(url);
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(db);
  await db.query(`INSERT INTO users (email, name) VALUES ('nutzer@example.org', 'Nutzer')`);
});
after(async () => { await db.end(); });

interface Ex { b: string; prio?: string }
interface E { sets: ({ d?: boolean } | null)[]; skip?: { reason: string; open: number } }
interface Log { ex: Record<string, E>; short?: { mode: string; weg: string[] } }
interface Ui {
  must(): string[]; can(): boolean; ex(L: Log): string[]; short(L: Log): void; full(L: Log): void; open(L: Log): string[]; sync(L: Log): void;
}
/** Führt den Abschnitt „Kurzversion“ und die Funktionen für offene Sätze aus app.html aus (3 Sätze je Übung). */
function ui(ex: Ex[]): Ui {
  const html = readFileSync(new URL('../web/app.html', import.meta.url), 'utf8');
  const cut = (a: string, b: string) => { const i = html.indexOf(a), j = html.indexOf(b, i); assert.ok(i > 0 && j > i, `Abschnitt fehlt: ${a}`); return html.slice(i, j); };
  return new Function('ex', `const DAYS=[{ex}],rx=()=>({n:3});
    ${cut('function exLog(', 'const statusOf')}
    ${cut('/* ---------- Kurzversion (#8) ---------- */', '/* ---------- Speicher & Sync ---------- */')}
    ${cut('function openEx(', 'function skipChips(')}
    ${cut('function syncSkips(', 'function finishBox(')}
    return {must:()=>mustOf(0).map(e=>e.b),can:()=>canShort(0),ex:L=>exOf(0,L).map(e=>e.b),short:L=>setShort(1,0,L),full:unShort,
      open:L=>openEx(1,0,L).map(o=>o.b),sync:L=>syncSkips(1,0,L)}`)(ex) as Ui;
}
const L = (...b: string[]): Ex[] => b.map(x => ({ b: x }));

test('Pflicht: Block A, prioritaet geht vor, sonst der erste Block', () => {
  assert.deepEqual(ui(L('A', 'A+', 'B1', 'B2', 'C')).must(), ['A', 'A+']);
  assert.deepEqual(ui([{ b: 'A', prio: 'optional' }, { b: 'B1', prio: 'pflicht' }, { b: 'B2' }]).must(), ['B1']);
  assert.deepEqual(ui(L('B1', 'B2', 'C')).must(), ['B1', 'B2']);
  assert.equal(ui(L('A', 'B')).can(), true);
  assert.equal(ui(L('A', 'A+')).can(), false);
});

test('Weggelassenes zählt als bewusst weggelassen, nicht als offen, und bleibt beim Beenden stehen', () => {
  const u = ui(L('A', 'B1', 'B2')), log: Log = { ex: {} };
  u.short(log);
  assert.deepEqual(log.short, { mode: 'zeit', weg: ['B1', 'B2'] });
  assert.deepEqual(u.ex(log), ['A']);
  assert.deepEqual(u.open(log), ['A']);
  u.sync(log);
  assert.deepEqual(log.ex.B1.skip, { reason: 'bewusst', open: 3 });
});

test('Zurück zur ganzen Einheit; begonnene Übungen fallen nicht weg', () => {
  const u = ui(L('A', 'B1', 'B2')), log: Log = { ex: { B1: { sets: [{ d: true }] } } };
  u.short(log);
  assert.deepEqual(u.ex(log), ['A', 'B1']);
  u.full(log);
  assert.equal(log.short, undefined);
  assert.equal(log.ex.B2.skip, undefined);
  assert.deepEqual(u.ex(log), ['A', 'B1', 'B2']);
});

const plan = (prio?: string) => ({ format: 'slothly-plan/2', name: 'Kurz', start: '2027-01-04', wochen: 1, schemata: { H: [{ saetze: 3, rpe: '7' }] },
  tage: [{ titel: 'Kraft', wochentag: 'Mo', bloecke: { A: 'A', B: 'B' }, uebungen: [
    { block: 'A', name: 'Kniebeuge', schema: 'H', wdh: '8' }, { block: 'B', name: 'Rudern', schema: 'H', wdh: '8', ...(prio ? { prioritaet: prio } : {}) }] }] });

test('prioritaet: prüfen, speichern, laden und exportieren', async () => {
  assert.match(parsePlanFile(plan('wichtig')).errors.join(), /prioritaet muss pflicht oder optional sein/);
  await importPlan(db, 'nutzer@example.org', readPlanFile(plan('pflicht')));
  const u = (await db.query('SELECT id FROM users')).rows[0].id;
  assert.deepEqual((await loadPlan(db, u))!.days[0].ex.map(e => e.prio), [null, 'pflicht']);
  const out = JSON.parse(JSON.stringify(await exportUser(db, 'nutzer@example.org')));
  assert.deepEqual(out.plans[0].plan.tage[0].uebungen.map((x: { prioritaet?: string }) => x.prioritaet), [undefined, 'pflicht']);
});

test('skipped_logs zeigt die Kurzversion', async () => {
  const id = (await db.query('SELECT id FROM plans')).rows[0].id;
  await importLogs(db, id, { logs: { w1d1: { status: 'fertig', updatedAt: Date.now(), short: { mode: 'zeit', weg: ['B'] },
    ex: { A: { sets: [{ r: '8', d: true }] }, B: { sets: [], skip: { reason: 'bewusst', open: 3 } } } } } });
  const r = (await db.query('SELECT label, reason, open_sets, short_mode FROM skipped_logs')).rows;
  assert.deepEqual(r, [{ label: 'B', reason: 'bewusst', open_sets: 3, short_mode: 'zeit' }]);
});
