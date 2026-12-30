// Wechselnde Wochen (tage[].wochen): Speichern, Laden, Export und Ersetzen mit Einträgen. Dazu die Ansicht ohne Kalender.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { createPool, migrate, type Db } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { buildApp } from '../src/server.ts';
import { importPlan, readPlanFile } from '../src/plans.ts';
import type { Mail } from '../src/mail.ts';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL fehlt');
const ORIGIN = 'http://slothly.test';
const cfg = loadConfig({ DATABASE_URL: url, PUBLIC_ORIGIN: ORIGIN, LOGIN_RATE_LIMIT: '1000' });
const mails: Mail[] = [];
let db: Db, app: FastifyInstance, ck: string;

const tag = (titel: string, wochentag: string, name: string, wochen?: number[]) => ({ titel, wochentag, ...(wochen ? { wochen } : {}), bloecke: { A: 'Block A' }, uebungen: [{ block: 'A', name, schema: 'HAUPT', wdh: '8–12' }] });
const plan = () => ({ format: 'slothly-plan/2', name: 'Wechsel', start: '2027-01-04', wochen: 4, schemata: { HAUPT: Array.from({ length: 4 }, () => ({ saetze: 3, rpe: '7' })) },
  tage: [tag('Kraft', 'Mo', 'Kniebeuge'), tag('Box B', 'Do', 'Sandsack', [1, 3]), tag('Lauf', 'Do', 'Laufen', [4, 2]), tag('Rumpf', 'So', 'Plank')] });
const req = (method: string, url: string, payload?: object) => app.inject({ method: method as 'GET', url, payload, headers: { cookie: ck, origin: ORIGIN } });

before(async () => {
  db = createPool(url);
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(db);
  await db.query(`INSERT INTO users (email, name) VALUES ('nutzer@example.org', 'Nutzer')`);
  await importPlan(db, 'nutzer@example.org', readPlanFile(plan()));
  app = await buildApp(cfg, db, { logger: false, mailer: { async send(m) { mails.push(m); } } });
  await app.inject({ method: 'POST', url: '/api/login/request', payload: { email: 'nutzer@example.org' }, headers: { origin: ORIGIN } });
  const r = await app.inject({ method: 'POST', url: '/api/login/code', payload: { email: 'nutzer@example.org', code: mails[0].subject.slice(0, 6) }, headers: { origin: ORIGIN } });
  const c = r.cookies.find(c => c.name === 'slothly_session')!;
  ck = `${c.name}=${c.value}`;
});
after(async () => { await app.close(); await db.end(); });

test('wochen wird gespeichert, geladen und exportiert', async () => {
  const p = (await req('GET', '/api/plan')).json();
  assert.deepEqual(p.days.map((d: { weeks: number[] | null }) => d.weeks), [null, [1, 3], [2, 4], null]);
  const dl = (await req('GET', '/api/plan/download')).json();
  assert.deepEqual(dl.tage.map((t: { wochen?: number[] }) => t.wochen), [undefined, [1, 3], [2, 4], undefined]);
  const ex = (await req('GET', '/api/export')).json();
  assert.deepEqual(ex.plans[0].plan.tage[2].wochen, [2, 4]);
  const chk = (await req('POST', '/api/plans/check', { plan: dl })).json();
  assert.equal(chk.ok, true);
  assert.deepEqual(chk.summary.days[1].weeks, [1, 3]);
});

test('Ersetzen: Einheit mit Einträgen darf nicht inaktiv werden, auch nicht mit force', async () => {
  const id = (await req('GET', '/api/plan')).json().id;
  assert.equal((await req('PUT', `/api/plans/${id}/logs/w2d3`, { ex: { A: { sets: [{ r: '10', d: true }] } }, updatedAt: Date.now() })).statusCode, 200);
  assert.equal((await db.query('SELECT day_title FROM set_logs WHERE week = 2 AND day = 3')).rows[0].day_title, 'Lauf');

  const neu = plan();
  neu.tage[1].wochen = [1, 2, 3]; neu.tage[2].wochen = [4];
  const chk = (await req('POST', '/api/plans/check', { plan: neu, replaceId: id })).json();
  assert.equal(chk.ok, true);
  assert.equal(chk.replace.possible, false);
  assert.match(chk.replace.errors.join(), /W2 Tag 3 \(„Lauf“\)/);
  assert.equal((await req('PUT', `/api/plans/${id}`, { plan: neu, force: true })).statusCode, 400);

  // Andere Wochen ohne Einträge dürfen sich ändern
  const ok = plan();
  ok.tage[1].wochen = [1, 3, 4]; ok.tage[2].wochen = [2];
  assert.equal((await req('PUT', `/api/plans/${id}`, { plan: ok })).statusCode, 200);
  assert.deepEqual((await req('GET', '/api/plan')).json().days[2].weeks, [2]);
  assert.ok((await req('GET', `/api/plans/${id}/logs`)).json().logs.w2d3, 'Einträge bleiben');
});

test('Ansicht ohne Kalender: je Plan gespeichert, verlustfrei, nicht im Plan-Format', async () => {
  const p = (await req('GET', '/api/plan')).json();
  const view = (id: string, body: object) => req('PUT', `/api/plans/${id}/view`, body);
  assert.equal(p.calendar, true, 'Standard: mit Terminen');
  assert.equal((await req('PUT', `/api/plans/${p.id}/skips?rev=0`, { dates: ['2027-01-07'], updatedAt: Date.now() })).statusCode, 200);
  assert.equal((await req('PUT', `/api/plans/${p.id}/moves?rev=0`, { map: { w1d1: '2027-01-05' }, updatedAt: Date.now() })).statusCode, 200);
  const vorher = (await req('GET', `/api/plans/${p.id}/logs`)).json();

  assert.equal((await view(p.id, { calendar: false })).statusCode, 200);
  assert.equal((await req('GET', '/api/plan')).json().calendar, false);
  assert.equal((await req('GET', '/api/plans')).json().plans[0].calendar, false);
  assert.deepEqual((await req('GET', `/api/plans/${p.id}/logs`)).json(), { ...vorher, calendar: false }, 'Einträge, Ausfall und Verschiebungen unverändert');
  const dl = (await req('GET', '/api/plan/download')).json();
  assert.ok(!/calendar/.test(JSON.stringify(dl)));

  // Bleibt beim Ersetzen und beim Neustart, ein neuer Plan beginnt mit Terminen
  assert.equal((await req('PUT', `/api/plans/${p.id}`, { plan: dl })).statusCode, 200);
  assert.equal((await req('GET', '/api/plan')).json().calendar, false);
  assert.equal((await view(p.id, { calendar: true })).statusCode, 200);
  assert.deepEqual((await req('GET', `/api/plans/${p.id}/logs`)).json(), vorher);
  await view(p.id, { calendar: false });
  await req('POST', `/api/plans/${p.id}/restart`, { confirm: 'neustart', start: '2027-02-01' });
  assert.equal((await req('GET', '/api/plan')).json().calendar, false);
  await req('POST', '/api/plans', { plan: plan() });
  assert.equal((await req('GET', '/api/plan')).json().calendar, true);

  // Nur true/false und nur eigene Pläne
  assert.equal((await view(p.id, { calendar: 'nein' })).statusCode, 400);
  await db.query(`INSERT INTO users (email, name) VALUES ('andere@example.org', 'Andere')`);
  const fremd = await importPlan(db, 'andere@example.org', readPlanFile(plan()));
  assert.equal((await view(fremd, { calendar: false })).statusCode, 404);
  assert.equal((await db.query('SELECT calendar FROM plans WHERE id = $1', [fremd])).rows[0].calendar, true);
});
