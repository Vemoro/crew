import { createPool } from '../server/db';
import { migrate } from '../server/schema';

const pool = createPool();
try {
  await migrate(pool);
} finally {
  await pool.end();
}

await import(new URL('../../.output/server/index.mjs', import.meta.url).href);
