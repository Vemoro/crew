import { date, Empty } from './ui';

export type PlacementDecision = { id: number; person: number; decision: 'assigned' | 'released'; name: string; occurred_at: Date };

export function PlacementDecisions({ entries, labels, timezone }: {
  entries: PlacementDecision[]; labels: Map<number, string>; timezone: string;
}) {
  if (!entries.length) return <Empty>Keine Besetzungsentscheidungen aufgezeichnet.</Empty>;
  return <details>
    <summary>Besetzungsentscheidungen</summary>
    <ol className="items">{entries.map(entry => {
      const occurred = entry.occurred_at.toISOString();
      return <li key={entry.id}><strong>{entry.decision === 'assigned' ? 'Einteilung bestätigt' : 'Platz freigegeben'}</strong>
        {' · '}{labels.get(entry.person) ?? entry.name}<br/><time dateTime={occurred}>{date(occurred, timezone)}</time></li>;
    })}</ol>
  </details>;
}
