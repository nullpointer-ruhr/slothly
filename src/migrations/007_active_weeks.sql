-- Wechselnde Wochen: Planwochen, in denen ein Tag gilt, z. B. [1, 3, 5, 7]. NULL = alle Wochen.
-- Mehrere Tage dürfen denselben Wochentag haben, wenn sich ihre Wochen nicht überschneiden (prüft der Import).
ALTER TABLE plan_days ADD COLUMN active_weeks jsonb;
