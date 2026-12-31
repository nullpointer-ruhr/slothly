# Datenmodell

Ziel für den Start: so wenig Tabellen wie möglich, aber die Plan-Vorlage relational, damit
Dirk und Mella je einen eigenen Plan haben, sich aber die Übungsbibliothek teilen.

```
users ─┬─ sessions, login_tokens
       └─ plans ─┬─ schemes            Wochenschema je Code (SH, LEG, REHA, ...)
                 ├─ plan_days ── plan_slots ──> exercises   (gemeinsame Bibliothek)
                 └─ workout_logs       eine Einheit = Woche × Tag, JSON
```

## Plan-Vorlage

| Tabelle | Inhalt |
|---|---|
| `exercises` | Übung mit Name, Hauptmuskel, Video-Suchbegriff. Eindeutig über den Namen, beide Pläne nutzen dieselben Zeilen. |
| `plans` | Ein Zyklus eines Nutzers: Name, Startdatum, Wochenzahl, Wochenbezeichnungen, Topsatz-Woche, Regeltext, ausgefallene Termine. Pro Nutzer ist genau ein Plan aktiv. |
| `schemes` | Sätze und Ziel-RPE je Woche, z. B. `SH = [[3,"7"],[4,"7"],[4,"7"],[4,"7–8"],[3,"8"],[2,"6"]]`. Mehrere Übungen teilen sich ein Schema. |
| `plan_days` | Eintrag unter `tage` mit Wochentag (0 = Mo), `active_weeks` (Planwochen, in denen der Tag gilt, NULL = alle), Aufwärmen, Skill, Cool-down, Hinweisen, Blocknamen. |
| `plan_slots` | Position im Tag: Label (`A`, `A+`, `B1` …), Übung, Kadenz, Startgewicht, Pause, Schema, Darstellung (`standard`, `per_pause`, `circuit`, `rounds`, `tabata`), Wdh.-Bereich, Seite, Aufwärmsätze, Topsatz, Deckel-Hinweis. |

Ein neuer Zyklus ist ein neuer Plan (Import, dann aktiv). Alte Pläne und ihre Logs bleiben
unverändert, damit Verläufe über Zyklen hinweg stimmen.

### Wechselnde Wochen und Termine

Mehrere Tage dürfen denselben Wochentag haben, wenn sich ihre Wochen (`wochen` in der Datei, `active_weeks`
in der DB) nicht überschneiden. `idx` bleibt der Index unter `tage`, damit sind die Log-Schlüssel
`w<Woche>d<Tag>` und `day_idx` unabhängig davon, wie viele Tage eine Woche hat. Die App zeigt dagegen
die Position in der Woche an („Tag 3“). Die View-Spalte `day` ist `idx + 1`; `day_title` ist eindeutiger.
Weil der Index zählt: wird bei einem Plan mit Einträgen ein Tag eingefügt, rutschen die Einträge der Tage dahinter.

Eine Einheit ist Woche × aktiver Tag. Termine laufen über die Liste aller Einheiten in zeitlicher
Reihenfolge; ein Ausfalltag schiebt alle folgenden um einen Termin. Hinter dem Planende gilt das Muster
der letzten Woche weiter. Startet der Plan nicht am Montag, zählen die verschiedenen Wochentage des ganzen
Plans: Der früheste liegt auf dem Startdatum. Ist das Startdatum selbst ein Trainingstag des Plans, bleiben
die Wochentage und die Tage laufen reihum, sonst behalten sie ihren Abstand. Tage mit demselben Wochentag
liegen so immer gleich. Ist der erste Tag in Woche 1 nicht aktiv, beginnt das Training entsprechend später.

### Ansicht mit oder ohne Kalender

`plans.calendar` (Standard `true`) schaltet je Plan die Anzeige um, `PUT /api/plans/:id/view`. Ohne Kalender
zeigt die App keine Termine, sondern die Einheiten der Woche in freier Reihenfolge; die aktuelle Woche ist die
erste mit offenen Einheiten (abgebrochen zählt als erledigt). Startdatum, `skip_dates` und `moves` bleiben
unberührt, daher ist das Umschalten verlustfrei. Die Einstellung gehört nicht zum Austauschformat.

### Kurzversion bei wenig Zeit

`plan_slots.priority` (Planformat: `prioritaet`) ist `pflicht`, `optional` oder leer. Leer heißt: Block A ist Pflicht,
der Rest optional. Hat ein Tag keine Pflichtübung, bleibt sein erster Block. Startet man mit „Wenig Zeit“,
schreibt die Oberfläche `short = {mode: 'zeit', weg: [Label, …]}` ins Log und für jede weggelassene Übung
`ex.<Label>.skip = {reason: 'bewusst', open}`. Weggelassene Übungen, Skill und Cool-down werden ausgeblendet und zählen
nicht zum Fortschritt.

## Trainingsdaten

`workout_logs` speichert je Einheit genau das JSON, das die Oberfläche schreibt
(`ex.<Label>.sets[] = {kg, r, rpe, d, fail}`, `ex.<Label>.skip = {reason, open}`, Aufwärmhaken,
Notizen, Feedback). `fail` markiert einen nicht geschafften Satz (#6), `skip` den Grund für offene
Sätze beim Beenden oder Abbrechen (`zeit`, `kraft`, `schmerz`, `bewusst`, #7). Das hält Oberfläche
und Backend einfach und macht Offline-Betrieb trivial (ein Dokument, neuere Fassung gewinnt).

Ausgewertet wird trotzdem per SQL über die View `set_logs` (ein Satz pro Zeile):

```sql
SELECT week, set_nr, kg::numeric, reps, rpe
  FROM set_logs
 WHERE email = 'dirk@…' AND exercise = 'Hip Thrust, Langhantel'
 ORDER BY week, set_nr;
```

Dazu `set_logs.failed` und die View `skipped_logs` (eine Zeile je offener Übung mit Grund; `short_mode = 'zeit'`, wenn die Einheit als Kurzversion lief).

## Später (wenn Bedarf da ist)

- `set_logs` als echte Tabelle statt View, sobald Auswertungen langsam werden oder die
  Regel-Engine (Progression, RPE-Korrektur) Vorschläge rechnen soll.
- `regions`, `region_load`, `clearances` aus dem Planungsdokument, wenn Schulter-Deckel und
  Freigaben als Daten statt als Text geprüft werden sollen.
- Plan-Editor in der Oberfläche zusätzlich zum Datei-Upload.

## Austauschformat

`slothly-plan/2` (siehe `seed/vorlage.json`): lesbare deutsche Feldnamen, Wochentage als
`Mo` … `So`, Schemata als `{saetze, rpe}` je Woche, Anleitung im Feld `_anleitung`. Gedacht
zum Ausfüllen von Hand oder durch einen KI-Assistenten. `src/planfile.ts` wandelt es in die
interne Form um und prüft es vollständig (alle Fehler auf einmal, dazu Hinweise).

Hochladen legt einen neuen Plan an und aktiviert ihn; der alte bleibt mit seinen Logs.
Alternativ ersetzt es den Inhalt des aktuellen Plans und behält dessen Einträge: Wochen und
Tage mit Einträgen müssen bleiben und in ihrer Woche aktiv sein, fallen Blöcke mit Einträgen weg, ist eine Bestätigung nötig.
Der Export (`/api/export` bzw. `cli.ts export`) liefert Pläne im selben Format plus Logs,
damit lässt sich ein Konto auf einen anderen Host umziehen, auch ohne Datenbank-Dump.
