import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env.js';
import routes from './routes/index.js';
import { errorHandler } from './middleware/error.js';
import { changed as dataChanged } from './services/liveBackupService.js';

export const app = express();
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      'img-src': ["'self'", 'data:', 'blob:'], // bill photo previews are blob: URLs
      'upgrade-insecure-requests': null,
    },
  },
  strictTransportSecurity: false, // the app is reached by IP address on the plant network
}));
app.use(cors({ origin: env.corsOrigin }));
app.use((req, res, next) => (req.path === '/api/tally/helper/results' ? next() : express.json({ limit: '1mb' })(req, res, next)));
app.get('/api/health', (_req, res) => res.json({ ok: true }));
// Anything saved (not a login) schedules an instant backup copy.
app.use('/api', (req, res, next) => {
  if (req.method !== 'GET' && req.path !== '/auth/login' && !req.path.startsWith('/tally/helper/')) res.on('finish', () => { if (res.statusCode < 400) dataChanged(); });
  next();
});
app.use('/api', routes);
app.use('/api', (_req, res) => res.status(404).json({ message: 'Not found' }));
app.use(errorHandler);
