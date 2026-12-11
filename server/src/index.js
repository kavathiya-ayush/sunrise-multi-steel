import { app } from './app.js';
import { env } from './config/env.js';
import { pool } from './config/db.js';

await pool.query('SELECT 1').catch((err) => {
  console.error(`Cannot reach MySQL at ${env.db.host}:${env.db.port} (${err.code}). Is it running and is .env correct?`);
  process.exit(1);
});
app.listen(env.port, () => console.log(`API ready on http://localhost:${env.port}/api`));
