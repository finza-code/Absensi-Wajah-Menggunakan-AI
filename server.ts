import express from 'express';
import http from 'http';
import { createServer as createViteServer, ViteDevServer } from 'vite';
import path from 'path';
import { fileURLToPath } from 'url';
import { initDatabase } from './server/db.ts';
import { apiRouter } from './server/routes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);

  const portArgIdx = process.argv.indexOf('--port');
  const cliPort = portArgIdx !== -1 ? parseInt(process.argv[portArgIdx + 1], 10) : NaN;
  const PORT = !isNaN(cliPort) ? cliPort : 3000;

  // Initialize DB
  initDatabase();

  // Healthcheck endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Mount API router
  app.use('/api', apiRouter);

  if (process.env.NODE_ENV !== 'production') {
    let viteServer: ViteDevServer | null = null;
    const viteReady = createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    }).then((vite) => {
      viteServer = vite;
      return vite;
    });

    app.use(async (req, res, next) => {
      try {
        const vite = viteServer || (await viteReady);
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    // In production, serve dist
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Presensi Pintar AI Server running on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal error starting server:', err);
  process.exit(1);
});
