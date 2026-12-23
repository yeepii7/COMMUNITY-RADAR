import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isConfigured, modelName, probe } from './ai.js';
import {
  analyze,
  applyCors,
  generate,
  handleError,
  health,
  review,
  sendJSON,
  style,
  translate,
  translatePlans,
} from './routes.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 8000);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

const API = {
  '/api/health': health,
  '/api/analyze': analyze,
  '/api/generate': generate,
  '/api/translate': translate,
  '/api/translate-replies': translatePlans,
  '/api/review': review,
  '/api/style': style,
};

async function serveStatic(req, res) {
  let pathname = '/';
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    pathname = '/';
  }
  if (pathname === '/') pathname = '/index.html';
  if (pathname === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }
  const file = path.normalize(path.join(ROOT, pathname));
  if (!file.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  try {
    const buf = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(buf);
  } catch {
    try {
      const buf = await readFile(path.join(ROOT, 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(buf);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  }
}

const server = http.createServer(async (req, res) => {
  applyCors(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url, 'http://localhost');
  const route = API[url.pathname];

  try {
    if (route) {
      if (url.pathname === '/api/health' && req.method !== 'GET') {
        return sendJSON(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: '不支持的请求方法' } });
      }
      if (url.pathname !== '/api/health' && req.method !== 'POST') {
        return sendJSON(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: '不支持的请求方法' } });
      }
      return await route(req, res);
    }

    if (url.pathname.startsWith('/api/')) {
      return sendJSON(res, 404, { error: { code: 'NOT_FOUND', message: '接口不存在' } });
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      return serveStatic(req, res);
    }

    return sendJSON(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: '不支持的请求方法' } });
  } catch (err) {
    handleError(res, err);
  }
});

server.requestTimeout = 150000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(
    `COMMUNITY RADAR server on :${PORT} — AI ${isConfigured() ? `configured (${modelName()})` : 'NOT configured (AI_API_KEY missing)'}`,
  );
  const aiEnvNames = Object.keys(process.env)
    .filter((key) => /^(AI_|OPENAI_|ANTHROPIC_|GEMINI_|GOOGLE_|MODEL_)/.test(key))
    .sort();
  console.log(`AI-related env var names visible: ${aiEnvNames.length ? aiEnvNames.join(', ') : 'none'}`);
  if (process.env.AI_STARTUP_CHECK === '1') {
    probe()
      .then((result) => console.log(`AI startup probe: ${result}`))
      .catch(() => console.log('AI startup probe: failed'));
  }
});
