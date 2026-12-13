-- #6 Satz „nicht geschafft“: sets[i] = {kg, r, rpe, d: true, fail: true}. Neue Spalte hinten an set_logs
-- (CREATE OR REPLACE VIEW erlaubt nur das). Vergleich als jsonb, damit ein falscher Typ die View nicht bricht.
CREATE OR REPLACE VIEW set_logs AS
SELECT u.email, p.name AS plan, w.week, d.idx + 1 AS day, d.title AS day_title,
       s.label, e.name AS exercise,
       sl.ord::int AS set_nr,
       nullif(replace(sl.v->>'kg', ',', '.'), '') AS kg,
       nullif(sl.v->>'r', '') AS reps,
       nullif(replace(sl.v->>'rpe', ',', '.'), '') AS rpe,
       coalesce((sl.v->>'d')::boolean, false) AS done,
       CASE WHEN sl.v->>'t' ~ '^\d+(\.\d+)?$' THEN (sl.v->>'t')::numeric
            WHEN sl.v->>'r' ~ '^\s*\d+\s*s\y' THEN substring(sl.v->>'r' FROM '^\s*(\d+)')::numeric END AS seconds,
       nullif(sl.v->>'band', '') AS band,
       w.status, w.started_at, w.finished_at, w.done_on,
       CASE WHEN sl.v->>'at' ~ '^\d+$' THEN to_timestamp((sl.v->>'at')::bigint / 1000.0) END AS done_at,
       CASE WHEN replace(sl.v->>'kg', ',', '.') !~ '^\d+(\.\d+)?$' THEN NULL
            WHEN s.weight_ref = 'je_hand' OR (s.weight_ref IS NULL AND s.start_weight ~ '^\s*2\s*[×x]')
            THEN 2 * replace(sl.v->>'kg', ',', '.')::numeric
            ELSE replace(sl.v->>'kg', ',', '.')::numeric END AS kg_total,
       coalesce(sl.v->'fail' = 'true'::jsonb, false) AS failed
  FROM workout_logs w
  JOIN plans p      ON p.id = w.plan_id
  JOIN users u      ON u.id = p.user_id
  JOIN plan_days d  ON d.plan_id = p.id AND d.idx = w.day_idx
  JOIN plan_slots s ON s.day_id = d.id
  JOIN exercises e  ON e.id = s.exercise_id
  CROSS JOIN LATERAL jsonb_array_elements(coalesce(w.data->'ex'->s.label->'sets', '[]')) WITH ORDINALITY AS sl(v, ord)
 WHERE jsonb_typeof(sl.v) = 'object';

-- #7 Offene Sätze mit Grund: ex.<Label>.skip = {reason, open}. reason: zeit | kraft | schmerz | bewusst.
CREATE VIEW skipped_logs AS
SELECT u.email, p.name AS plan, w.week, d.idx + 1 AS day, d.title AS day_title,
       s.label, e.name AS exercise,
       sk.v->>'reason' AS reason,
       CASE WHEN sk.v->>'open' ~ '^\d+$' THEN (sk.v->>'open')::int END AS open_sets,
       w.status, w.done_on, nullif(w.data->>'abortReason', '') AS abort_reason
  FROM workout_logs w
  JOIN plans p      ON p.id = w.plan_id
  JOIN users u      ON u.id = p.user_id
  JOIN plan_days d  ON d.plan_id = p.id AND d.idx = w.day_idx
  JOIN plan_slots s ON s.day_id = d.id
  JOIN exercises e  ON e.id = s.exercise_id
  CROSS JOIN LATERAL (SELECT w.data->'ex'->s.label->'skip' AS v) sk
 WHERE jsonb_typeof(sk.v) = 'object' AND sk.v->>'reason' IN ('zeit', 'kraft', 'schmerz', 'bewusst');
