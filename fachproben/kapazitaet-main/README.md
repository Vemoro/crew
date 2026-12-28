# PostgreSQL-Probe zur Kapazitätskorrektur

[Crew #235](https://github.com/Vemoro/crew/issues/235), Anwendungsbasis `1d80b23c931f749135506a7f0fe6fce9e43c6c11`, Bun 1.4.5, PostgreSQL 18. Alle Daten sind fiktiv.

Die Probe verwendet Crews vorhandene Schreibtransaktion und Einteilung. Sie ergänzt einen separaten Prototyp der Kapazitätskorrektur und des vorgeschlagenen Revisionsvergleichs. In beiden Reihenfolgen wird die erste Transaktion vor dem Commit gehalten. PostgreSQL bestätigt über `pg_blocking_pids`, dass die zweite Verbindung auf sie wartet. Nach der Freigabe wird die zweite Aktion anhand der aktuellen Revision abgewiesen. Mit frischer Revision entscheidet die wirksame Belegung. Die Absenkung unter die Summe aus namentlicher Einteilung und anonymem Platz sowie Korrektur nach Rücknahme oder Beginn werden abgewiesen. Zustand, Antworten und Vergütung bleiben bei Ablehnung erhalten.

Lege `kapazitaetsprobe-main.ts` neben einen Checkout der angegebenen Basis. Rufe aus dem Checkout mit den installierten gesperrten Abhängigkeiten und `CREW_TEST_DATABASE_URL` für eine separate temporäre PostgreSQL-Instanz auf.

```sh
bun ../kapazitaetsprobe-main.ts
bun test test/shift-replacement.test.ts test/shift-replacement-workflow.test.ts
```

`shift-replacement.test.ts` bestätigt den verknüpften Nachfolgetermin. `shift-replacement-workflow.test.ts` prüft die manuelle Rücknahme und Anlage einer separaten Schicht aus einer Vorlage. Die Probe ändert die Anwendung nicht.

Der öffentliche Anzeigenpfad gehört separat zum Kombinationsstand mit [PR #221](https://github.com/Vemoro/crew/pull/221). Auf dessen Head `bbec21e6eac060ff227e61b46114c1439a376641` prüft [interest-revision.test.ts](https://github.com/Vemoro/crew/blob/bbec21e6eac060ff227e61b46114c1439a376641/test/interest-revision.test.ts#L116-L127) den geschützten Nachbesetzungsweg unabhängig von der HTTP-Anzeigenprobe.
