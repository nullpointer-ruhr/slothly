// Satz „nicht geschafft“ (#6) und offene Sätze mit Grund (#7): Log-JSON und Auswertung per SQL.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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
let db: Db, app: FastifyInstance;

before(async () => {
  db = createPool(url);
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(db);
  await db.query(`INSERT INTO users (email, name) VALUES ('nutzer@example.org', 'Nutzer')`);
  const vorlage = JSON.parse(await readFile(new URL('../seed/vorlage.json', import.meta.url), 'utf8'));
  await importPlan(db, 'nutzer@example.org', readPlanFile(vorlage));
  app = await buildApp(cfg, db, { logger: false, mailer: { async send(m) { mails.push(m); } } });
});
after(async () => { await app.close(); await db.end(); });

const req = (method: string, url: string, cookie: string, payload?: object) =>
  app.inject({ method: method as 'GET', url, payload, headers: { cookie, origin: ORIGIN } });
async function login(email: string) {
  await db.query('DELETE FROM login_tokens');
  mails.length = 0;
  await app.inject({ method: 'POST', url: '/api/login/request', payload: { email }, headers: { origin: ORIGIN } });
  const code = mails[0].subject.slice(0, 6);
  const r = await app.inject({ method: 'POST', url: '/api/login/code', payload: { email, code }, headers: { origin: ORIGIN } });
  const c = r.cookies.find(c => c.name === 'slothly_session')!;
  return `${c.name}=${c.value}`;
}

test('#6 nicht geschaffter Satz ist über set_logs.failed auswertbar', async () => {
  const ck = await login('nutzer@example.org');
  const plan = (await req('GET', '/api/plan', ck)).json();
  const t0 = Date.UTC(2026, 11, 1, 17, 0, 0);
  const data = { status: 'fertig', startedAt: t0, finishedAt: t0 + 3600e3, updatedAt: t0,
    ex: { A: { sets: [{ kg: '20', r: '10', d: true }, { kg: '20', r: '7', rpe: '10', d: true, fail: true }, { kg: '20', r: '8', d: true, fail: 'ja' }] } } };
  assert.equal((await req('PUT', `/api/plans/${plan.id}/logs/w1d1?rev=${plan.revision}`, ck, data)).statusCode, 200);
  const r = await db.query(`SELECT set_nr, reps, rpe, done, failed FROM set_logs WHERE label = 'A' AND week = 1 AND day = 1 ORDER BY set_nr`);
  assert.deepEqual(r.rows, [
    { set_nr: 1, reps: '10', rpe: null, done: true, failed: false },
    { set_nr: 2, reps: '7', rpe: '10', done: true, failed: true },
    { set_nr: 3, reps: '8', rpe: null, done: true, failed: false },   // falscher Typ bricht die View nicht
  ]);
});

test('#7 offene Übungen mit Grund stehen in skipped_logs', async () => {
  const ck = await login('nutzer@example.org');
  const plan = (await req('GET', '/api/plan', ck)).json();
  const t0 = Date.UTC(2026, 11, 3, 17, 0, 0);
  const data = { status: 'abgebrochen', startedAt: t0, finishedAt: t0 + 1800e3, abortReason: 'Schulter zwickt', updatedAt: t0,
    ex: { A: { sets: [{ d: true }] }, B1: { sets: [], skip: { reason: 'schmerz', open: 3 } },
          B2: { sets: [], skip: { reason: 'zeit', open: 3 } }, C1: { sets: [], skip: { reason: 'quatsch', open: 2 } } } };
  assert.equal((await req('PUT', `/api/plans/${plan.id}/logs/w2d1?rev=${plan.revision}`, ck, data)).statusCode, 200);
  const r = await db.query(`SELECT label, reason, open_sets, status, abort_reason FROM skipped_logs WHERE week = 2 AND day = 1 ORDER BY label`);
  assert.deepEqual(r.rows, [{ label: 'B1', reason: 'schmerz', open_sets: 3, status: 'abgebrochen', abort_reason: 'Schulter zwickt' },
               { label: 'B2', reason: 'zeit', open_sets: 3, status: 'abgebrochen', abort_reason: 'Schulter zwickt' }]);   // unbekannter Grund (C1) zählt nicht
});
