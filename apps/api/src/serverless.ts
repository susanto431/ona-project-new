import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from './app.factory';

/** Handler Vercel: satu instans Nest per kontainer, dipakai ulang antar permintaan. */
let ready: Promise<(req: IncomingMessage, res: ServerResponse) => void> | null = null;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (!ready) {
    ready = (async () => {
      const { app } = await createApp({ migrate: false, logger: true });
      await app.init();
      return app.getHttpAdapter().getInstance();
    })();
  }
  const h = await ready;
  return h(req, res);
}
