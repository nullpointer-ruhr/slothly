-- #8 Kurzversion: Priorität je Übung. NULL = Standard der Oberfläche (Block A Pflicht, der Rest optional).
ALTER TABLE plan_slots ADD COLUMN priority text CHECK (priority IN ('pflicht', 'optional'));

-- short_mode: 'zeit', wenn die Einheit als Kurzversion lief (data.short.mode). Neue Spalte hinten an skipped_logs.
CREATE OR REPLACE VIEW skipped_logs AS
SELECT u.email, p.name AS plan, w.week, d.idx + 1 AS day, d.title AS day_title,
       s.label, e.name AS exercise,
       sk.v->>'reason' AS reason,
       CASE WHEN sk.v->>'open' ~ '^\d+$' THEN (sk.v->>'open')::int END AS open_sets,
       w.status, w.done_on, nullif(w.data->>'abortReason', '') AS abort_reason,
       w.data->'short'->>'mode' AS short_mode
  FROM workout_logs w
  JOIN plans p      ON p.id = w.plan_id
  JOIN users u      ON u.id = p.user_id
  JOIN plan_days d  ON d.plan_id = p.id AND d.idx = w.day_idx
  JOIN plan_slots s ON s.day_id = d.id
  JOIN exercises e  ON e.id = s.exercise_id
  CROSS JOIN LATERAL (SELECT w.data->'ex'->s.label->'skip' AS v) sk
 WHERE jsonb_typeof(sk.v) = 'object' AND sk.v->>'reason' IN ('zeit', 'kraft', 'schmerz', 'bewusst');
