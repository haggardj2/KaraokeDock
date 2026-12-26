import '../scripts/check-runtime.cjs';
import './consoleTimestamps';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import type { Duplex } from 'node:stream';
import { createRequire } from 'node:module';
import { apiRouter, setPostQueueUpdate, startSongWishes, syncRemoteGatewayTaskState } from './routes/api';
import { socialAuthNoStore } from './routes/socialAuth.js';
import { publicLegalRouter } from './routes/publicLegal.js';
import { mediaRouter } from './routes/media';
import { WebSocketServer, type WebSocket } from 'ws';
import { isSameOriginRequest } from './sameOrigin.js';
import { qrRouter } from './routes/qr';
import { rotationRouter } from './routes/rotation';
import { logger, setLogLevel, type LogLevel } from './logger';
import { ensureAdminUser, getSetting, validateSessionInfo } from './db';
import { syncBackgroundTaskState } from './backgroundTasks';
import { syncSnapshotSchedule } from './snapshots';
import { createWebAppRouter } from './webApp';



const app = express();
const port = Number(process.env.PORT || 5174);
const bindHost = process.env.BIND_HOST?.trim();
const BOOTSTRAP_PASSWORD_LOG_DELAY_MS = 5_000;
const webDistDir = process.env.WEB_DIST_DIR?.trim();
const bootstrapAdminPromise = ensureAdminUser().catch((e) => {
  console.error('ensureAdminUser failed', e);
  return null;
});

const runtimeApiBase = process.env.WEB_RUNTIME_API_BASE;
const injectedRuntimeConfigScript = runtimeApiBase === undefined
  ? '<script>window.__ENV__={API_BASE:window.location.origin}</script>'
  : `<script>window.__ENV__={API_BASE:${JSON.stringify(runtimeApiBase.trim())}}</script>`;

async function writeBootstrapCredentialsFile(bootstrapAdmin: { username: string; password: string }) {
  const credentialsFile = process.env.BOOTSTRAP_CREDENTIALS_FILE?.trim();
  if (!credentialsFile) return;

  await fs.mkdir(path.dirname(credentialsFile), { recursive: true });
  await fs.writeFile(
    credentialsFile,
    `${JSON.stringify({
      username: bootstrapAdmin.username,
      password: bootstrapAdmin.password,
      generatedAt: new Date().toISOString(),
      message: 'Change this password immediately after first login.',
    }, null, 2)}\n`,
    { mode: 0o600 },
  );
  await fs.chmod(credentialsFile, 0o600);
}

// Configure trust proxy for apps behind reverse proxies/load balancers
// This allows Express to properly identify client IPs from X-Forwarded-For headers
// Default: trust the first proxy (loopback, private networks)
// Can be configured via TRUST_PROXY env variable:
// - 'true' = treated as 1 (trusting every proxy would let clients fake their IP)
// - 'false' = trust no proxies  
// - number = trust first N hops
// - string = trust specific IP/CIDR ranges (comma-separated)
const trustProxyValue = process.env.TRUST_PROXY || '1';
if (trustProxyValue === 'true') {
  // Trusting every proxy lets any client fake X-Forwarded-For and so pick its own IP, which
  // defeats rate limiting (express-rate-limit refuses it). Treat it as one proxy hop instead.
  logger.warn(
    "TRUST_PROXY=true would let clients fake their IP address; using 1 (one reverse proxy) instead. " +
    'Set TRUST_PROXY to the number of proxies in front of KaraokeDock, or their IPs/CIDRs.',
  );
  app.set('trust proxy', 1);
} else if (trustProxyValue === 'false') {
  app.set('trust proxy', false);
} else if (!isNaN(Number(trustProxyValue))) {
  app.set('trust proxy', Number(trustProxyValue));
} else {
  // String value (IP/CIDR ranges)
  app.set('trust proxy', trustProxyValue);
}

// Security: Helmet middleware for security headers
// Note: CSP is disabled because the web app uses inline scripts/styles (React/Vite)
// and embeds external media (YouTube videos, CDG files). 
// Consider enabling CSP with proper directives in production for enhanced security.
app.use(helmet({
  contentSecurityPolicy: false, // Disabled to allow inline scripts/styles and external media
  crossOriginEmbedderPolicy: false, // Allow external media embedding from YouTube, etc.
  crossOriginResourcePolicy: false, // Allow cross-origin loading of images, videos, and other media resources
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
}));

// CORS configuration
// Parse ORIGIN env variable and configure CORS to only allow specified origins
// If ORIGIN is not set, allow all origins (not recommended for production)
// IMPORTANT: CORS must be configured BEFORE rate limiting so that error responses
// (like 429 Too Many Requests) include proper CORS headers
const allowedOrigins = process.env.ORIGIN?.split(',').map(origin => origin.trim()) || ['*'];
const corsOptions = {
  origin: allowedOrigins.length === 1 && allowedOrigins[0] === '*' 
    ? true  // Allow all origins if ORIGIN is not configured
    : allowedOrigins,  // Only allow specified origins
  credentials: true,  // Allow cookies and authentication headers
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  // x-backup-passphrase: Admin › Backup & Restore sends the restore passphrase in a header.
  // x-station-local: Station's automatic local admin sign-in (see stationLocalLogin.ts).
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'x-session-token', 'x-backup-passphrase', 'x-station-local'],
  // Content-Disposition carries the backup download's filename.
  exposedHeaders: ['Content-Range', 'X-Content-Range', 'Content-Disposition'],
  maxAge: 600  // Cache preflight requests for 10 minutes
};

const wildcardOriginAllowed = allowedOrigins.length === 1 && allowedOrigins[0] === '*';

function isOriginAllowed(origin: string | undefined, host?: string) {
  if (wildcardOriginAllowed) return true;
  if (!origin) return false;
  return allowedOrigins.includes(origin.trim()) || isSameOriginRequest(origin, host);
}

function rejectUpgrade(socket: Duplex, statusCode: number, message: string) {
  socket.write(`HTTP/1.1 ${statusCode} ${message}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

console.log('CORS configured for origins:', allowedOrigins);

// Apply CORS middleware to all routes (including error responses)
app.use(cors(corsOptions));

// Global rate limiter: 1000 requests per 15 minutes per IP
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5000, // Shared Wi-Fi guests can easily exceed the old global cap during active shows
  message: 'Too many requests from this IP, please try again later.',
  standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
  legacyHeaders: false, // Disable the `X-RateLimit-*` headers
  // Skip rate limiting for health checks, media endpoints, and QR code
  skip: (req) => {
    return req.path === '/health' || 
           req.path.startsWith('/media/') || 
           req.path === '/api/qr';
  },
});

// Apply global rate limiter to all routes (after CORS)
app.use(['/api/auth/social', '/api/admin/settings/social'], socialAuthNoStore);
app.use(globalLimiter);
app.use('/api/history', express.json({ limit: '50mb' }));
app.use(express.json({ limit: '1mb' })); // Limit other request bodies to prevent DoS

// Log IP addresses for all requests (except frequent/internal endpoints)
app.use((req, _res, next) => {
  // Skip logging for health endpoint
  if (req.path === '/health') {
    return next();
  }
  
  const forwardedFor = req.headers['x-forwarded-for'];
  const ip = forwardedFor 
    ? (Array.isArray(forwardedFor) ? forwardedFor[0] : forwardedFor.split(',')[0].trim())
    : req.socket.remoteAddress || 'unknown';
  if (req.method === 'GET' || req.path === '/api/player/timing' || req.path === '/api/break-music/timing' || req.path === '/api/break-music/auto-next') {
    logger.verbose(`Request from IP: ${ip} - ${req.method} ${req.path}`);
  } else {
    logger.info(`Request from IP: ${ip} - ${req.method} ${req.path}`);
  }
  next();
});

// health
app.get('/health', (_req, res) => res.json({ ok: true }));

// routes
app.use(publicLegalRouter);
app.use('/api', apiRouter);
app.use('/api', rotationRouter);
app.use('/media', mediaRouter);  // ADD THIS LINE - mount media router at /media
app.use(qrRouter);

if (webDistDir) {
  app.use(createWebAppRouter(webDistDir, injectedRuntimeConfigScript));
}

// websockets: broadcast exact message types Player expects
const wss = new WebSocketServer({ noServer: true });

// Keep WebSocket connections alive with ping/pong, and drop a client that missed the last
// pong: its connection died without closing, and holding it only wastes broadcasts.
const aliveClients = new WeakSet<WebSocket>();
wss.on('connection', (ws) => {
  aliveClients.add(ws);
  ws.on('pong', () => aliveClients.add(ws));
  // Answer client heartbeats so a client can tell a live connection from a silently dead one.
  ws.on('message', (data) => {
    try {
      if (JSON.parse(String(data))?.type === 'heartbeat' && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'heartbeat' }));
      }
    } catch {
      // Not JSON: ignore.
    }
  });
});
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!aliveClients.has(ws)) {
      ws.terminate();
      return;
    }
    aliveClients.delete(ws);
    if (ws.readyState === 1) ws.ping();
  });
}, 30000); // Ping every 30 seconds

setPostQueueUpdate((type = 'queue.updated', data?: any) => {
  const msg = JSON.stringify({ type, ...(data || {}) });
  wss.clients.forEach((c) => {
    if (c.readyState === 1) c.send(msg);
  });
});

function onServerListening() {
  const { version }: { version: string } = createRequire(import.meta.url)('../package.json');
  console.log(`KaraokeDock v${version}`);
  console.log(`API running on http://${bindHost || 'localhost'}:${port}`);
  if (webDistDir) {
    console.log(`Serving web app from ${webDistDir}`);
  }
  void bootstrapAdminPromise.then((bootstrapAdmin) => {
    if (!bootstrapAdmin) return;
    void writeBootstrapCredentialsFile(bootstrapAdmin).catch((error) => {
      console.error('[security] Failed to write bootstrap credentials file:', error);
    });
    setTimeout(() => {
      console.log(
        `[security] No admin password was configured. Generated bootstrap credentials: username="${bootstrapAdmin.username}" password="${bootstrapAdmin.password}". Change this password immediately after first login.`
      );
    }, BOOTSTRAP_PASSWORD_LOG_DELAY_MS);
  });
}

const server = bindHost
  ? app.listen(port, bindHost, onServerListening)
  : app.listen(port, onServerListening);

server.on('upgrade', (req, socket, head) => {
  const origin = Array.isArray(req.headers.origin) ? req.headers.origin[0] : req.headers.origin;
  if (!isOriginAllowed(origin, req.headers.host)) {
    rejectUpgrade(socket, 403, 'Forbidden');
    return;
  }

  const requestUrl = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
  if (requestUrl.pathname !== '/ws') {
    rejectUpgrade(socket, 404, 'Not Found');
    return;
  }

  const sessionToken = requestUrl.searchParams.get('sessionToken');
  const proceed = async () => {
    if (sessionToken) {
      const info = await validateSessionInfo(sessionToken);
      if (!info.valid) {
        rejectUpgrade(socket, 401, 'Unauthorized');
        return;
      }
      (req as any).user = { userId: info.userId, role: info.role };
    }

    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  };

  proceed().catch((err) => {
    console.error('WebSocket upgrade failed:', err);
    rejectUpgrade(socket, 500, 'Internal Server Error');
  });
});

const STARTUP_DELAY = 10000; // 10 seconds

// Start the background task after a short delay to allow the server to fully start
// Only starts if background tasks are enabled in settings
setTimeout(async () => {
  try {
    // Load persisted log level
    const savedLogLevel = await getSetting('admin.log_level');
    if (savedLogLevel) {
      setLogLevel(savedLogLevel as LogLevel);
      logger.info(`[startup] Log level set to: ${savedLogLevel}`);
    }

    startSongWishes();
    await syncBackgroundTaskState({ runDurationImmediately: true });
    await syncRemoteGatewayTaskState({ runImmediately: true });
    await syncSnapshotSchedule();
  } catch (err) {
    console.error('Failed to start background task:', err);
  }
}, STARTUP_DELAY);

// keep process alive, log crashes
process.on('unhandledRejection', (r) => console.error('unhandledRejection', r));
process.on('uncaughtException', (e) => console.error('uncaughtException', e));