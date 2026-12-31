import { useId, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Person } from '../server/auth';
import type { Shift } from '../server/planning';
import { hasInvalidQualificationExpiry, type Qualification, type QualificationRequest } from '../server/qualifications';
import { repeatedTimeOffset } from '../server/shift-time';
import { Sidebar } from './navigation';

const labels = {
  pending: 'In Prüfung', active: 'Im Pool', rejected: 'Abgelehnt', interested: 'Interesse gemeldet',
  assigned: 'Eingeteilt', withdrawn: 'Zurückgezogen', unassigned: 'Ohne Einteilung beendet', draft: 'Entwurf', pool: 'Im Pool sichtbar',
  invite: 'Nur auf Einladung', declined: 'Einladung abgelehnt', cancelled: 'Schicht zurückgenommen', released: 'Durch die Dispo freigegeben',
  unanswered: 'Keine Rückmeldung', access_suspended: 'Zugang gesperrt',
  open: 'Nachweis angefordert', submitted: 'In Prüfung', replacement_required: 'Ersatz erforderlich',
  done: 'Erledigt', request_withdrawn: 'Nachforderung zurückgenommen', running: 'Läuft', expired: 'Abgelaufen', invalid_expiry: 'Ungültiges Ablaufdatum',
};
const tones: Partial<Record<keyof typeof labels, string>> = {
  pending: 'warning', active: 'ok', rejected: 'danger', interested: 'info', assigned: 'ok', access_suspended: 'danger',
  draft: 'draft', open: 'warning', submitted: 'info', replacement_required: 'warning', done: 'ok', running: 'ok', expired: 'warning', invalid_expiry: 'warning',
};

export type StatusName = keyof typeof labels;
export const statusLabel = (state: StatusName) => labels[state];
export const money = (cents: number) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(cents / 100);
export function date(value: string, timezone: string) {
  const label = new Intl.DateTimeFormat('de-DE',
    { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone }).format(new Date(value));
  const offset = repeatedTimeOffset(value, timezone);
  return offset ? `${label} (UTC${offset})` : label;
}

export function visibleText(value: string) {
  return value.normalize().replace(/\s+/g, ' ').trim();
}

export function ambiguousLabelIds<Entry extends { id: number }>(entries: Entry[], labelOf: (entry: Entry) => string) {
  const idsByLabel = new Map<string, number[]>();
  for (const entry of entries) {
    const label = visibleText(labelOf(entry));
    const ids = idsByLabel.get(label);
    if (ids) ids.push(entry.id);
    else idsByLabel.set(label, [entry.id]);
  }
  return new Set([...idsByLabel.values()].filter(ids => ids.length > 1).flat());
}

export function Status({ state }: { state: StatusName }) {
  return <span className={`status ${tones[state] ?? 'neutral'}`}><span aria-hidden="true"/>{statusLabel(state)}</span>;
}

export function Box({ title, id, tabIndex, children }: { title: string; id?: string; tabIndex?: number; children: ReactNode }) {
  return <section id={id} tabIndex={tabIndex}><h2>{title}</h2>{children}</section>;
}

export function Empty({ children }: { children: ReactNode }) { return <p className="muted">{children}</p>; }
export function Alert({ message, focus = false, id }: { message?: string; focus?: boolean; id?: string }) {
  return message ? <p id={id} className="form-error" role="alert" tabIndex={focus ? -1 : undefined} data-error-focus={focus || undefined}>{message}</p> : null;
}
type FieldControl = { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true };

export function Field({ title, hint, error, inputId, children }: {
  title: string; hint?: string; error?: string; inputId?: string; children: (control: FieldControl) => ReactNode;
}) {
  const generatedId = useId();
  const id = inputId ?? generatedId;
  const description = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ');
  return <div className="field">
    <label id={`${id}-label`} htmlFor={id}>{title}</label>
    {children({ id, 'aria-describedby': description || undefined, 'aria-invalid': error ? true : undefined })}
    {hint && <span className="muted" id={`${id}-hint`}>{hint}</span>}
    {error && <span className="field-error" id={`${id}-error`}>{error}</span>}
  </div>;
}
export function Hidden({ name, value }: { name: string; value: string | number }) { return <input type="hidden" name={name} value={value}/>; }
export function Submit({ children, label }: { children: ReactNode; label?: string }) {
  return <button type="submit" aria-label={label}>{children}</button>;
}
export function Form({ action, secondary, multipart, id, confirmation, children }: {
  action: string; secondary?: boolean; multipart?: boolean; id?: string; confirmation?: string; children: ReactNode;
}) {
  return <form method="post" action={action} className={secondary ? 'secondary' : undefined}
    id={id} data-confirm-dialog={confirmation}
    encType={multipart ? 'multipart/form-data' : undefined}>{children}</form>;
}

export function valueOf(form: FormData | undefined, key: string, fallback = '') {
  const value = form?.get(key);
  return typeof value === 'string' ? value : fallback;
}

export type ProfileConfirmation = { params: URLSearchParams; cancel?: string };

export function Confirmation({ id, title, toggle, toggleLabel, descriptionId, action, submit, detail, children, danger = true, fallback }: {
  id: string; title: string; toggle: string; action: string; submit: string; detail: ReactNode; children: ReactNode; danger?: boolean;
  toggleLabel?: string; descriptionId?: string; fallback?: string | ProfileConfirmation;
}) {
  const profile = typeof fallback === 'object' ? fallback : undefined;
  if (profile?.cancel) return <section aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>{title}</h3>{detail}
    <Form action={action}>{children}<div className="dialog-actions">
      <a href={profile.cancel} autoFocus data-entry-focus data-confirmation-cancel>Abbrechen</a>
      <button className={danger ? 'danger' : undefined} type="submit">{submit}</button>
    </div></Form>
  </section>;
  const trigger = <button type={fallback ? 'submit' : 'button'} data-open-dialog={id} aria-label={toggleLabel}>{toggle}</button>;
  return <><div className="secondary">{fallback ? <form method="get" action={typeof fallback === 'string' ? fallback : '/dispo'}>
    {profile && [...profile.params].map(([name,value]) => <Hidden key={name} name={name} value={value}/>)}{trigger}</form> : trigger}</div>
    <dialog id={id} aria-labelledby={`${id}-title`} aria-describedby={descriptionId}><h3 id={`${id}-title`}>{title}</h3>{detail}
      <Form action={action}>{children}<div className="dialog-actions">
        <button className="quiet" type="submit" formMethod="dialog" autoFocus>Abbrechen</button>
        <button className={danger ? 'danger' : undefined} type="submit">{submit}</button>
      </div></Form>
    </dialog></>;
}

export function shiftPeriod(shift: Pick<Shift, 'starts' | 'ends'>, timezone: string) {
  return `${date(shift.starts, timezone)} bis ${date(shift.ends, timezone)} · Zeitzone: ${timezone}`;
}

export function ShiftFacts({ shift, timezone }: { shift: Shift; timezone: string }) {
  return <><p className="muted">{shift.location} · {shiftPeriod(shift, timezone)}</p>
    {!shift.cancelled_at && <p className="facts"><strong>{money(shift.cents)}</strong> pro Schicht · {shift.filled} von {shift.slots} Plätzen besetzt</p>}</>;
}

export function Qualifications({ entries, today, reviewContext, editable = false, downloadable = true, focusId, staffFilter, personLabel, reviewConfirmation }: {
  entries: Qualification[]; today: string; reviewContext?: string; editable?: boolean; downloadable?: boolean; focusId?: number; staffFilter?: string;
  personLabel?: string; reviewConfirmation?: (qualification: Qualification) => ProfileConfirmation;
}) {
  if (!entries.length) return <Empty>Noch keine Qualifikationen eingetragen.</Empty>;
  return <ul className="items">{entries.map(q => <li key={q.id} id={reviewContext !== undefined ? `nachweis-${q.id}` : undefined}
    tabIndex={q.id === focusId ? -1 : undefined}
    data-entry-focus={q.id === focusId || undefined}><strong>{q.name}</strong>
    <span className="muted"><span>{q.verified ? 'Geprüft' : 'Prüfung offen'}</span>
      <QualificationValidity value={q.valid_until} today={today} adviseStaff={reviewContext !== undefined}/></span>
    {downloadable && q.has_evidence && <>{' '}<a href={reviewContext !== undefined ? `/nachweis/${q.id}/pruefung/${q.revision}` : `/nachweis/${q.id}`}
      aria-label={`PDF herunterladen: ${q.name}${personLabel ? ` · ${personLabel}` : ''}`}>PDF herunterladen</a></>}
    {reviewContext !== undefined && <QualificationReview qualification={q} formContext={reviewContext}
      staffFilter={staffFilter} personLabel={personLabel} fallback={reviewConfirmation?.(q)}/>}
    {q.id === focusId && staffFilter && <p><a href={`/dispo?${staffFilter}#personal`}>Zur gefilterten Personalliste</a></p>}
    {editable && <>{' '}<a href={`/?nachweis=${q.id}#nachweis-ersetzen`} aria-label={`Nachweis bearbeiten: ${q.name}`}>Nachweis bearbeiten</a></>}</li>)}</ul>;
}

function QualificationValidity({ value, today, adviseStaff }: { value: string; today: string; adviseStaff: boolean }) {
  if (!value) return <> · Kein Ablaufdatum angegeben</>;
  if (hasInvalidQualificationExpiry(value)) return <>
    {' '}<Status state="invalid_expiry"/>{' '}<span className="preserve">{value}</span>
    {adviseStaff && <span> · Das Poolmitglied kann das Datum im eigenen Profil korrigieren.</span>}
  </>;
  return <> · Gültig bis {value}{value < today && <>{' '}<Status state="expired"/></>}</>;
}

function QualificationReview({ qualification, formContext, staffFilter, personLabel, fallback }: {
  qualification: Qualification; formContext: string; staffFilter?: string; personLabel?: string; fallback?: ProfileConfirmation;
}) {
  const actionTarget = personLabel ? `${qualification.name} · ${personLabel}` : undefined;
  const fields = <><Hidden name="qualification" value={qualification.id}/><Hidden name="revision" value={qualification.revision}/>
    {staffFilter && <Hidden name="personalfilter" value={staffFilter}/>}
    <Hidden name="formContext" value={formContext}/></>;
  return qualification.verified ? <Confirmation id={`revoke-${qualification.id}`} toggle="Prüfung zurücknehmen" title="Prüfung zurücknehmen?"
    toggleLabel={actionTarget ? `Prüfung zurücknehmen: ${actionTarget}` : undefined}
    detail={<p>„{qualification.name}“ gilt danach als ungeprüft. Neue Bewerbungen oder Einteilungen können dadurch gesperrt sein. Bestehende Zusagen bleiben erhalten.</p>}
    action="/dispo/nachweis-zuruecknehmen" submit="Rücknahme bestätigen" fallback={fallback}>{fields}</Confirmation>
    : <Form action="/dispo/nachweis">{fields}<Submit label={actionTarget ? `Als geprüft markieren: ${actionTarget}` : undefined}>Als geprüft markieren</Submit></Form>;
}

export function Requests({ entries, actions }: { entries: QualificationRequest[]; actions?: (request: QualificationRequest, index: number) => ReactNode }) {
  return entries.length ? <ul className="items">{entries.map((request,index) => <li key={request.name}><strong>{request.name}</strong>
    <Status state={request.state === 'withdrawn' ? 'request_withdrawn' : request.state}/>
    <p className="preserve">{request.note}</p>{request.pdf_required && <p>PDF erforderlich</p>}
    {actions?.(request,index)}</li>)}</ul> : null;
}

export function page({ user, formContext = '', registrationOpen = true, adminSectionPath, staffSectionPath, demo = false, title, children }: {
  user?: Person; formContext?: string; registrationOpen?: boolean; adminSectionPath?: string; staffSectionPath?: string;
  demo?: boolean; title: string; children: ReactNode;
}) {
  const document = <html lang="de"><head><meta charSet="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/>
    <title>{`${title} · Crew`}</title><link rel="stylesheet" href="/crew.css"/><meta name="theme-color" content="#30231d"/>
    <link rel="manifest" href="/manifest.webmanifest"/><link rel="icon" type="image/svg+xml" href="/icon.svg"/>
    <link rel="apple-touch-icon" href="/icon-180.png"/><script src="/pwa.js" type="module"/>
    <script src="/dialogs.js" type="module"/></head><body>
    <a href="#inhalt" className="skip">Zum Inhalt</a><div className="workspace">
      <Sidebar user={user} formContext={formContext} registrationOpen={registrationOpen}
        adminSectionPath={adminSectionPath} staffSectionPath={staffSectionPath} demo={demo}/>
      <main id="inhalt" tabIndex={-1}>{demo && <p className="muted">Schreibgeschützte Demo mit Beispieldaten</p>}{children}</main>
    </div></body></html>;
  return '<!doctype html>' + renderToStaticMarkup(document);
}
