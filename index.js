import http from 'node:http';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AiError,
  analyzeContent,
  extractStyle,
  generateReplies,
  generateRepliesStream,
  isConfigured,
  modelName,
  probe,
  reviewReply,
  translateDiscussion,
} from './ai.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 8000);
const genCache = new Map();
const GEN_TTL = 10 * 60 * 1000;
const transCache = new Map();
const TRANS_TTL = 30 * 60 * 1000;

function genKey(body) {
  const { stream, ...rest } = body;
  return crypto.createHash('sha1').update(JSON.stringify(rest)).digest('hex');
}
function cacheGet(key) {
  const hit = genCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > GEN_TTL) { genCache.delete(key); return null; }
  return hit.plans;
}
function cacheSet(key, plans) {
  if (genCache.size >= 60) genCache.delete(genCache.keys().next().value);
  genCache.set(key, { at: Date.now(), plans });
}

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

function sendJSON(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJSON(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) {
        reject(new AiError('PAYLOAD_TOO_LARGE', '请求内容过大', 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new AiError('BAD_REQUEST', '请求体不是合法的 JSON', 400));
      }
    });
    req.on('error', () => reject(new AiError('BAD_REQUEST', '请求读取失败', 400)));
  });
}

function assertContent(body) {
  if (!body || typeof body !== 'object') {
    throw new AiError('BAD_REQUEST', '请求体格式错误', 400);
  }
  const content = body.content || {};
  const text = String(content.body || '') + String(content.topic || '') + String(content.title || '');
  if (!text.trim()) {
    throw new AiError('BAD_REQUEST', '缺少原始内容', 400);
  }
}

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
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url, 'http://localhost');

  try {
    if (url.pathname === '/api/health' && req.method === 'GET') {
      return sendJSON(res, 200, {
        ok: true,
        aiConfigured: isConfigured(),
        model: isConfigured() ? modelName() : null,
      });
    }

    if (url.pathname === '/api/analyze' && req.method === 'POST') {
      const body = await readJSON(req);
      assertContent(body);
      return sendJSON(res, 200, { analysis: await analyzeContent(body) });
    }

    if (url.pathname === '/api/generate' && req.method === 'POST') {
      const body = await readJSON(req);
      assertContent(body);
      const started = Date.now();
      console.log('[perf] generate received stream=' + Boolean(body.stream));
      const key = genKey(body);
      const cached = cacheGet(key);

      if (body.stream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        const send = (obj) => res.write('data: ' + JSON.stringify(obj) + '\n\n');
        send({ type: 'start', cached: Boolean(cached) });
        if (cached) {
          send({ type: 'done', plans: cached, timings: { total_ms: Date.now() - started, cached: true } });
          res.end();
          return;
        }
        let lastSent = 0;
        let finished = false;
        const aborter = new AbortController();
        res.on('close', () => { if (!finished) aborter.abort(); });
        try {
          const plans = await generateRepliesStream(body, (p) => {
            const now = Date.now();
            if (now - lastSent > 150) {
              lastSent = now;
              send({ type: 'progress', ...p, elapsed_ms: now - started });
            }
          }, aborter.signal);
          cacheSet(key, plans);
          finished = true;
          send({ type: 'done', plans, timings: { total_ms: Date.now() - started } });
          res.end();
          console.log('[perf] generate stream total=' + (Date.now() - started) + 'ms');
        } catch (err) {
          if (aborter.signal.aborted) {
            console.log('[perf] generate aborted at ' + (Date.now() - started) + 'ms');
            return;
          }
          const known = err instanceof AiError;
          send({
            type: 'error',
            error: {
              code: known ? err.code : 'AI_ERROR',
              message: known ? err.message : '生成失败，请重试',
            },
          });
          res.end();
          console.log('[perf] generate stream error=' + (known ? err.code : 'ERR') + ' total=' + (Date.now() - started) + 'ms');
        }
        return;
      }

      const plans = cached || (await generateReplies(body));
      if (!cached) cacheSet(key, plans);
      console.log('[perf] generate total=' + (Date.now() - started) + 'ms cache=' + (cached ? 'hit' : 'miss'));
      return sendJSON(res, 200, { plans, timings: { total_ms: Date.now() - started, cached: Boolean(cached) } });
    }

    if (url.pathname === '/api/translate' && req.method === 'POST') {
      const body = await readJSON(req);
      assertContent(body);
      const started = Date.now();
      const key = crypto.createHash('sha1').update(JSON.stringify(body.content || body)).digest('hex');
      const hit = transCache.get(key);
      if (hit && Date.now() - hit.at < TRANS_TTL) {
        console.log('[perf] translate cache=hit total=' + (Date.now() - started) + 'ms');
        return sendJSON(res, 200, { translation: hit.translation, timings: { cached: true, total_ms: Date.now() - started } });
      }
      const translation = await translateDiscussion(body);
      if (transCache.size >= 80) transCache.delete(transCache.keys().next().value);
      transCache.set(key, { at: Date.now(), translation });
      console.log('[perf] translate total=' + (Date.now() - started) + 'ms');
      return sendJSON(res, 200, { translation, timings: { cached: false, total_ms: Date.now() - started } });
    }

    if (url.pathname === '/api/review' && req.method === 'POST') {
      const body = await readJSON(req);
      if (!body || typeof body.reply !== 'string' || !body.reply.trim()) {
        throw new AiError('BAD_REQUEST', '缺少需要检查的回复内容', 400);
      }
      return sendJSON(res, 200, { items: await reviewReply(body) });
    }

    if (url.pathname === '/api/style' && req.method === 'POST') {
      const body = await readJSON(req);
      if (!body || !Array.isArray(body.refs) || !body.refs.filter((x) => String(x).trim()).length) {
        throw new AiError('BAD_REQUEST', '请提供至少一条参考回复', 400);
      }
      return sendJSON(res, 200, { style: await extractStyle(body) });
    }

    if (url.pathname.startsWith('/api/')) {
      return sendJSON(res, 404, { error: { code: 'NOT_FOUND', message: '接口不存在' } });
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      return serveStatic(req, res);
    }

    return sendJSON(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: '不支持的请求方法' } });
  } catch (err) {
    const known = err instanceof AiError;
    if (!known) console.error('[server]', err);
    const status = known ? err.status : 500;
    const code = known ? err.code : 'INTERNAL_ERROR';
    const message = known ? err.message : '服务内部错误，请查看服务端日志';
    if (res.headersSent) return;
    sendJSON(res, status, { error: { code, message } });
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
