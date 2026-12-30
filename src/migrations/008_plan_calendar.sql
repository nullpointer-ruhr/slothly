-- Ansicht je Plan: true = mit Terminen (Standard), false = ohne Kalender (Liste der Einheiten je Woche).
-- Reine Anzeige, nicht Teil des Plan-Formats. Ausfalltage und Verschiebungen bleiben beim Umschalten erhalten.
ALTER TABLE plans ADD COLUMN calendar boolean NOT NULL DEFAULT true;
