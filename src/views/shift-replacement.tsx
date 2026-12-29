import { planningShiftPath } from '../planning-links';
import type { Person } from '../server/auth';
import type { Requirement, Timing } from '../server/planning';
import type { QualificationLineError } from '../server/qualification-names';
import { canReplaceShift, legacyReplacementRequirements, type previewReplacement, type ReplacementSource } from '../server/shift-replacement';
import type { ShiftTimeErrors } from '../server/shift-time';
import { ShiftTimeField } from './shift-time';
import { Alert, date, Field, Form, Hidden, page, shiftPeriod, Status, Submit, valueOf } from './ui';

type Preview = Awaited<ReturnType<typeof previewReplacement>>;
type Failure = { message: string; fields?: ShiftTimeErrors; qualification?: QualificationLineError };
export const replacementPath = '/dispo/nachfolgetermin';

function qualificationLines(requirements: Requirement[], timing: Timing) {
  return requirements.filter(requirement => requirement.timing === timing).map(requirement => requirement.name).join('\n');
}

function LegacyRequirements({ requirements, values, failure }: {
  requirements: Requirement[]; values?: FormData; failure?: QualificationLineError;
}) {
  return <><p>Korrigiere die älteren Qualifikationsbezeichnungen für den neuen Entwurf.</p>
    {(['apply', 'assign'] as const).map(timing => {
      const current = valueOf(values, timing, qualificationLines(requirements, timing));
      const error = failure?.field === timing ? failure : undefined;
      return <Field key={timing} title={timing === 'apply' ? 'Vor Bewerbung nötig' : 'Vor Einteilung nötig'}
        hint="Eine Qualifikation pro Zeile." error={error?.message}>
        {control => <textarea {...control} name={timing} defaultValue={current}
          maxLength={Math.max(2000, current.length)} data-error-line={error?.line} autoFocus={Boolean(error)}/>}
      </Field>;
    })}
  </>;
}

function Dates({ timezone, values, fields }: { timezone: string; values?: FormData; fields?: ShiftTimeErrors }) {
  return <>
    <p className="muted">Zeitzone: {timezone}</p>
    <div className="form-grid">
      <ShiftTimeField name="starts" label="Neuer Beginn" choiceLabel="Vorkommen für den Beginn" form={values}
        timezone={timezone} error={fields?.starts} focus={Boolean(fields?.starts)}/>
      <ShiftTimeField name="ends" label="Neues Ende" choiceLabel="Vorkommen für das Ende" form={values}
        timezone={timezone} error={fields?.ends} focus={Boolean(!fields?.starts && fields?.ends)}/>
    </div>
  </>;
}

function CurrentPlacement({ source }: { source: ReplacementSource }) {
  const interests = source.replies.filter(reply => reply.status === 'interested');
  const confirmed = source.replies.filter(reply => reply.status === 'assigned');
  return <p className="facts">
    <strong>Bisheriger Empfängerkreis</strong>{' · '}{source.visibility === 'pool' ? 'Aktiver Pool' : 'Nur eingeladene Personen'}<br/>
    <strong>Einladungen ({source.invitations.length})</strong>
    {source.invitations.length > 0 && ' · ' + source.invitations.map(person => person.name + (person.declined_at ? ' (abgelehnt)' : '')).join(', ')}<br/>
    <strong>Offene Interessen ({interests.length})</strong>
    {interests.length > 0 && ' · ' + interests.map(person => person.name).join(', ')}<br/>
    <strong>Belegung</strong>{' · '}{source.filled} von {source.slots} Plätzen · {source.anonymous_assigned} anonymisiert
    {confirmed.length > 0 && <><br/>{confirmed.map(person => person.name).join(', ')}</>}
  </p>;
}

export function shiftReplacementView(user: Person, source: ReplacementSource, context: string, timezone: string,
  values?: FormData, preview?: Preview, failure?: Failure) {
  const oldLink = planningShiftPath(source.id);
  const title = preview ? 'Nachfolgetermin anlegen?' : 'Nachfolgetermin vorbereiten';
  const legacy = legacyReplacementRequirements(source);
  const corrected = legacy && preview ? JSON.parse(preview.requirements) as Requirement[] : undefined;
  return page({ user, formContext: context, title, children: <section className="narrow" aria-labelledby="replacement-title">
    <h1 id="replacement-title">{title}</h1>
    <p>„{source.title}“ im Einsatz „{source.event_title}“ · Schicht #{source.id}</p>
    <p>Bisheriger Termin: {date(source.starts, timezone)} bis {date(source.ends, timezone)}</p>
    {!failure?.fields && !failure?.qualification && <Alert message={failure?.message} focus/>}
    {preview && <p>Neuer Termin: {date(preview.window.starts, timezone)} bis {date(preview.window.ends, timezone)}
      <br/><span className="muted">Zeitzone: {timezone}</span></p>}
    <CurrentPlacement source={source}/>
    {source.successor && <p><a href={planningShiftPath(source.successor.id)}>Gespeicherte Nachfolgeschicht</a>
      {' · '}{shiftPeriod(source.successor, timezone)}{' · '}
      <Status state={source.successor.cancelled_at ? 'cancelled' : source.successor.visibility}/></p>}
    {!canReplaceShift(source) && <p>Für diesen Termin ist die Anlage einer Nachfolgeschicht geschlossen.</p>}
    {canReplaceShift(source) && (preview ? <>
      {corrected && <p>Korrigierte Qualifikationen: {corrected.map(entry => entry.name +
        (entry.timing === 'apply' ? ' (vor Bewerbung)' : ' (vor Einteilung)')).join(' · ') || 'Keine'}</p>}
      <p>Crew nimmt die bisherige Schicht zurück und legt einen neuen Entwurf an. Der Entwurf braucht eine eigene Veröffentlichung.
        Die bisherigen Einladungen, Interessen und Einteilungen bleiben am alten Termin.</p>
      <div className="dialog-actions">
        <form method="get" action={oldLink}><button className="quiet" type="submit" data-confirmation-cancel autoFocus>Abbrechen</button></form>
        <Form action={replacementPath}>
          <Hidden name="shift" value={source.id}/><Hidden name="formContext" value={context}/>
          {['starts','ends','startsChoice','endsChoice'].map(name =>
            <Hidden key={name} name={name} value={String(values?.get(name) ?? '')}/>)}
          <Hidden name="creationRequest" value={preview.request}/><Hidden name="replacementDigest" value={preview.digest}/>
          <Hidden name="replacementProof" value={preview.proof}/><Hidden name="replacementRequirements" value={preview.requirements}/>
          {corrected && (['apply', 'assign'] as const).map(timing =>
            <Hidden key={timing} name={timing} value={qualificationLines(corrected, timing)}/>)}
          <button type="submit" className="danger">Alten Termin zurücknehmen und Entwurf anlegen</button>
        </Form>
      </div>
    </> : <Form action={replacementPath}>
      <Hidden name="shift" value={source.id}/><Hidden name="formContext" value={context}/>
      <Dates timezone={timezone} values={values} fields={failure?.fields}/>
      {legacy && <LegacyRequirements requirements={legacy} values={values} failure={failure?.qualification}/>}
      <Submit>Nachfolgetermin prüfen</Submit>
    </Form>)}
    {!preview && <p><a href={oldLink}>Zur bisherigen Schicht</a></p>}
  </section> });
}
