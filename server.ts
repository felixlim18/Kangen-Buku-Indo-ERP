import 'dotenv/config';
import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { lineWebhookHandler, lineCsWebhookHandler, csAdminHandler } from './src/server/line';
import { erpApiRouter } from './src/server/erpApi';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  // Increase payload limit for CSV uploads
  // rawBody dipakai untuk verifikasi signature webhook LINE.
  app.use(express.json({ limit: '50mb', verify: (req: any, _res, buf) => { req.rawBody = buf; } }));
  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

  // LINE Messaging API Webhook Route (handles POST, GET, OPTIONS, HEAD with/without trailing slash)
  app.use('/api/line/webhook', lineWebhookHandler);
  app.use('/api/line/cs-webhook', lineCsWebhookHandler);
  // Tab CS AI (khusus owner; token diverifikasi di handler, sama dengan Cloud Function csAdmin).
  app.use('/api/cs', csAdminHandler);

  // Endpoint yang butuh login ERP (sama persis dengan Cloud Function erpApi).
  app.use('/api', erpApiRouter);

  // Vite middleware for development
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      configFile: false,
      plugins: [react(), tailwindcss()],
      resolve: {
        alias: [
          { find: /^@\/(.*)/, replacement: path.resolve(process.cwd(), './src/$1') }
        ],
      },
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { port: Number(process.env.HMR_PORT) || 24678 },
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch(console.error);
