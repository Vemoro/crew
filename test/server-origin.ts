// Nitro binds first. The Crew request handler reads the resulting origin on its first request.
process.once('message', (origin: unknown) => {
  if (typeof origin !== 'string') return;
  process.env.CREW_ORIGIN = origin;
  process.send?.(origin);
  process.disconnect?.();
});
