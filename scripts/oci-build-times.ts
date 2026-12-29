import { readdir, utimes } from 'node:fs/promises';
import { join } from 'node:path';

function sourceDate() {
  const epoch = process.env.SOURCE_DATE_EPOCH;
  if (!epoch) return undefined;
  const date = new Date(Number(epoch) * 1000);
  if (!/^\d+$/.test(epoch) || Number.isNaN(date.getTime())) {
    throw new Error('SOURCE_DATE_EPOCH muss ein gültiger Unix-Zeitwert in Sekunden sein.');
  }
  return date;
}

export async function setPublicAssetTimes(directory: string) {
  const date = sourceDate();
  if (!date) return;
  const files = await readdir(directory, { recursive: true, withFileTypes: true });
  await Promise.all(files.filter(file => file.isFile()).map(file =>
    utimes(join(file.parentPath, file.name), date, date)));
}

if (import.meta.main) {
  const date = sourceDate();
  if (date) {
    const file = Bun.file('.output/nitro.json');
    const metadata = await file.json();
    await Bun.write(file, JSON.stringify({ ...metadata, date: date.toISOString() }, null, 2));
  }
}
