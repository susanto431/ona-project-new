import { createApp } from './app.factory';
import { config } from './config';

async function main() {
  const { app, handle } = await createApp();
  await app.listen(config.port);
  // eslint-disable-next-line no-console
  console.log(`Capture Network API siap di http://localhost:${config.port}/api · database: ${handle.kind === 'pg' ? 'PostgreSQL (DATABASE_URL)' : 'PGlite lokal'}`);
}
main();
