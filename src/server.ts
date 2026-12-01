import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express, {NextFunction, Request, Response} from 'express';
import {join} from 'node:path';
import {ApiHttpError, AuthenticatedRequest} from './server/auth';
import {recordErrorLogFn} from './server/observability';
import {apiRouter, ensureAlertSchedulerStarted} from './server/routes';

const browserDistFolder = join(import.meta.dirname, '../browser');

const app = express();
app.set('trust proxy', true);
const angularApp = new AngularNodeAppEngine({
  allowedHosts: ['*'],
});

app.use(express.json({limit: '2mb'}));

// Security headers (XSS, content-type sniffing, referrer policy)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  next();
});

// Never cache API responses in browser/proxy caches
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// Mount DepotFlow backend functions under /api
app.use('/api', apiRouter);

// Guarantee unmatched /api/* endpoints return JSON 404 instead of falling through to Angular SSR HTML
app.use('/api', (req: Request, res: Response) => {
  res.status(404).json({
    code: 'API_ROUTE_NOT_FOUND',
    message: `Route API introuvable (${req.method} ${req.originalUrl}).`,
  });
});

// API error handler — structured JSON, never leak stack traces or secrets
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use('/api', (err: unknown, req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ApiHttpError) {
    res.status(err.status).json({
      code: err.code,
      message: err.message,
    });
    return;
  }
  const authReq = req as AuthenticatedRequest;
  const errMsg = err instanceof Error ? err.message : 'Unknown error';
  console.error('[DepotFlow API Error]', errMsg);
  try {
    recordErrorLogFn({
      depot_id: authReq.auth?.depot_id,
      source: 'backend',
      severity: 'fatal',
      error_code: 'UNHANDLED_API_ERROR',
      message: errMsg,
      stack: err instanceof Error ? err.stack : '',
      route: req.originalUrl || req.url,
      actor_email: authReq.auth?.email ?? null,
      role: authReq.auth?.role ?? 'anonymous',
      user_agent: String(req.headers['user-agent'] || ''),
    });
  } catch {
    // Ignore secondary telemetry write failures
  }
  res.status(500).json({
    code: 'INTERNAL_ERROR',
    message: 'Une erreur interne est survenue. Veuillez réessayer.',
  });
});

// Serve static files from /browser (keep sw.js & manifest revalidating immediately)
app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('sw.js')) {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        res.setHeader('Service-Worker-Allowed', '/');
      } else if (filePath.endsWith('manifest.webmanifest')) {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      }
    },
  }),
);

// Angular SSR catch-all
app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then((response) =>
      response ? writeResponseToNodeResponse(response, res) : next(),
    )
    .catch(next);
});

if (isMainModule(import.meta.url) || process.env['pm_id']) {
  ensureAlertSchedulerStarted();
  const port = Number(process.env['PORT']) || 3000;
  app.listen(port, '0.0.0.0', (error) => {
    if (error) {
      throw error;
    }
    console.log(`DepotFlow Node Express server listening on http://0.0.0.0:${port}`);
  });
}

export const reqHandler = createNodeRequestHandler(app);
