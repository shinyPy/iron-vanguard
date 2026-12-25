import { BunWebSockets } from '@colyseus/bun-websockets';
import { Server } from 'colyseus';
import { handleApiRequest, initDatabase } from './db/index.js';
import { MissionRoom } from './rooms/MissionRoom.js';

export { MissionRoom } from './rooms/MissionRoom.js';
export { PhysicsWorld } from './physics/index.js';
export {
  getMissionHistory,
  getOrCreateProfile,
  handleApiRequest,
  initDatabase,
  recordMissionHistory,
  saveProfile,
} from './db/index.js';

export interface GameServerOptions {
  dbPath?: string;
  greet?: boolean;
  gracefullyShutdown?: boolean;
}

export interface StartedGameServer {
  server: Server;
  port: number;
  shutdown: () => Promise<void>;
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function buildWebRequestFromExpress(req: {
  method?: string;
  originalUrl?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
}): Request {
  const method = (req.method ?? 'GET').toUpperCase();
  const path = req.originalUrl ?? req.url ?? '/';
  const host =
    typeof req.headers?.host === 'string' ? req.headers.host : 'localhost';
  const fullUrl = path.startsWith('http://') || path.startsWith('https://')
    ? path
    : `http://${host}${path.startsWith('/') ? path : `/${path}`}`;

  const headers = new Headers();
  if (req.headers) {
    for (const [key, value] of Object.entries(req.headers)) {
      if (typeof value === 'string') {
        headers.set(key, value);
      } else if (Array.isArray(value)) {
        headers.set(key, value.join(', '));
      }
    }
  }

  let body: string | undefined;
  if (method !== 'GET' && method !== 'HEAD' && req.body !== undefined) {
    if (typeof req.body === 'string') {
      body = req.body;
    } else if (Buffer.isBuffer(req.body)) {
      body = req.body.toString('utf8');
    } else {
      body = JSON.stringify(req.body);
      if (!headers.has('content-type')) {
        headers.set('content-type', 'application/json');
      }
    }
  }

  return new Request(fullUrl, {
    method,
    headers,
    body,
  });
}

export function createGameServer(options: GameServerOptions = {}): Server {
  initDatabase(options.dbPath ?? process.env.DB_PATH ?? './iron-vanguard.db');

  const transport = new BunWebSockets({
    maxPayloadLength: 64 * 1024,
  });

  const server = new Server({
    transport,
    greet: options.greet ?? false,
    gracefullyShutdown: options.gracefullyShutdown ?? false,
    express: (app) => {
      app.use('/api', async (req, res, next) => {
        try {
          const webReq = buildWebRequestFromExpress(req);
          const apiResponse = await handleApiRequest(webReq);
          if (!apiResponse) {
            next();
            return;
          }

          for (const [k, v] of Object.entries(CORS_HEADERS)) {
            res.setHeader(k, v);
          }
          apiResponse.headers.forEach((value, key) => {
            res.setHeader(key, value);
          });

          const text = await apiResponse.text();
          res.status(apiResponse.status).send(text);
        } catch (err) {
          console.error('[API] Unhandled error:', err);
          res.status(500).json({ error: 'Internal Server Error' });
        }
      });
    },
  });

  server.define('mission', MissionRoom).filterBy(['roomCode']);

  return server;
}

export async function startServer(
  port: number = Number(process.env.PORT ?? 2567),
  options: GameServerOptions = {}
): Promise<StartedGameServer> {
  const server = createGameServer(options);
  await server.listen(port);
  return {
    server,
    port,
    shutdown: async () => {
      await server.gracefullyShutdown(false);
    },
  };
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 2567);
  startServer(port, { greet: true, gracefullyShutdown: true })
    .then(() => {
      console.log(`[Iron Vanguard] Authoritative server listening on ws://localhost:${port}`);
    })
    .catch((err) => {
      console.error('[Iron Vanguard] Failed to start server:', err);
      process.exit(1);
    });
}
