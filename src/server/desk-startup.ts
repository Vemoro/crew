import { definePlugin } from 'nitro';
import { deskConfig } from './desk-projects';

export default definePlugin(() => {
  const { warning } = deskConfig(process.env);
  if (warning) console.warn('Crew-Desk-Konfiguration: Desk-Abruf deaktiviert. '+warning);
});
