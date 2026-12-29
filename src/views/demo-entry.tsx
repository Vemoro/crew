import { demoStartPath } from '../server/demo-preview';
import { Alert, Form, Hidden, page, Submit } from './ui';

export function demoEntryView(shift?: number, staleSession?: string, message?: string) {
  const title = 'Crew ausprobieren';
  return page({ title, registrationOpen: false, children: <div className="narrow"><h1>{title}</h1>
    <p>Schreibgeschützte Vorschau mit fiktiven Einsätzen und einem Demo-Poolkonto.</p>
    {shift && <p>Öffne das Personalportal, um die Schichtdetails zu sehen.</p>}
    <Alert message={message} focus/>
    <Form action={demoStartPath}>
      {shift && <Hidden name="schicht" value={shift}/>}
      {staleSession && <Hidden name="staleSession" value={staleSession}/>}
      <Submit>Personalportal ausprobieren</Submit>
    </Form>
  </div> });
}
