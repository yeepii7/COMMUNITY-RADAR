import crypto from 'node:crypto';
import {
  AiError,
  analyzeContent,
  extractStyle,
  generateReplies,
  generateRepliesStream,
  isConfigured,
  modelName,
  reviewReply,
  translateDiscussion,
  translateReplies as translateReplyPlans,
} from './ai.js';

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
  if (Date.now() - hit.at > GEN_TTL) {
    genCache.delete(key);
    return null;
  }
  return hit.plans;
}

function cacheSet(key, plans) {
  if (genCache.size >= 60) genCache.delete(genCache.keys().next().value);
  genCache.set(key, { at: Date.now(), plans });
}

export function applyCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
}

export function sendJSON(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

export function readJSON(req) {
  return new Promise((resolve, reject) => {
    // Vercel 的 Node 函数可能已经解析过请求体
    if (req.body !== undefined && req.body !== null) {
      try {
        if (Buffer.isBuffer(req.body)) return resolve(JSON.parse(req.body.toString('utf8') || '{}'));
        if (typeof req.body === 'string') return resolve(req.body.trim() ? JSON.parse(req.body) : {});
        if (typeof req.body === 'object') return resolve(req.body);
      } catch {
        return reject(new AiError('BAD_REQUEST', '请求体不是合法的 JSON', 400));
      }
    }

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

export function assertContent(body) {
  if (!body || typeof body !== 'object') {
    throw new AiError('BAD_REQUEST', '请求体格式错误', 400);
  }
  const content = body.content || {};
  const text = String(content.body || '') + String(content.topic || '') + String(content.title || '');
  if (!text.trim()) {
    throw new AiError('BAD_REQUEST', '缺少原始内容', 400);
  }
}

export function handleError(res, err) {
  const known = err instanceof AiError;
  if (!known) console.error('[server]', err);
  const status = known ? err.status : 500;
  const code = known ? err.code : 'INTERNAL_ERROR';
  const message = known ? err.message : '服务内部错误，请查看服务端日志';
  if (res.headersSent) return;
  sendJSON(res, status, { error: { code, message } });
}

export async function health(req, res) {
  applyCors(res);
  sendJSON(res, 200, {
    ok: true,
    aiConfigured: isConfigured(),
    model: isConfigured() ? modelName() : null,
  });
}

export async function analyze(req, res) {
  applyCors(res);
  try {
    const body = await readJSON(req);
    assertContent(body);
    sendJSON(res, 200, { analysis: await analyzeContent(body) });
  } catch (err) {
    handleError(res, err);
  }
}

export async function generate(req, res) {
  applyCors(res);
  const started = Date.now();
  try {
    const body = await readJSON(req);
    assertContent(body);
    console.log('[perf] generate received stream=' + Boolean(body.stream));
    const key = genKey(body);
    const cached = cacheGet(key);

    if (body.stream) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      if (typeof res.flushHeaders === 'function') res.flushHeaders();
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
      res.on('close', () => {
        if (!finished) aborter.abort();
      });
      try {
        const plans = await generateRepliesStream(
          body,
          (p) => {
            const now = Date.now();
            if (now - lastSent > 150) {
              lastSent = now;
              send({ type: 'progress', ...p, elapsed_ms: now - started });
            }
          },
          aborter.signal,
        );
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
    sendJSON(res, 200, { plans, timings: { total_ms: Date.now() - started, cached: Boolean(cached) } });
  } catch (err) {
    handleError(res, err);
  }
}

export async function translate(req, res) {
  applyCors(res);
  try {
    const body = await readJSON(req);
    assertContent(body);
    const started = Date.now();
    const key = crypto.createHash('sha1').update(JSON.stringify(body.content || body)).digest('hex');
    const hit = transCache.get(key);
    if (hit && Date.now() - hit.at < TRANS_TTL) {
      console.log('[perf] translate cache=hit total=' + (Date.now() - started) + 'ms');
      return sendJSON(res, 200, {
        translation: hit.translation,
        timings: { cached: true, total_ms: Date.now() - started },
      });
    }
    const translation = await translateDiscussion(body);
    if (transCache.size >= 80) transCache.delete(transCache.keys().next().value);
    transCache.set(key, { at: Date.now(), translation });
    console.log('[perf] translate total=' + (Date.now() - started) + 'ms');
    sendJSON(res, 200, { translation, timings: { cached: false, total_ms: Date.now() - started } });
  } catch (err) {
    handleError(res, err);
  }
}

export async function translatePlans(req, res) {
  applyCors(res);
  try {
    const body = await readJSON(req);
    const texts = Array.isArray(body.texts) ? body.texts.filter((x) => String(x || '').trim()) : [];
    if (!texts.length) {
      throw new AiError('BAD_REQUEST', '缺少需要翻译的内容', 400);
    }
    const started = Date.now();
    const translations = await translateReplyPlans(body);
    console.log('[perf] translate replies total=' + (Date.now() - started) + 'ms count=' + translations.length);
    sendJSON(res, 200, { translations, timings: { total_ms: Date.now() - started } });
  } catch (err) {
    handleError(res, err);
  }
}

export async function review(req, res) {
  applyCors(res);
  try {
    const body = await readJSON(req);
    if (!body || typeof body.reply !== 'string' || !body.reply.trim()) {
      throw new AiError('BAD_REQUEST', '缺少需要检查的回复内容', 400);
    }
    sendJSON(res, 200, { items: await reviewReply(body) });
  } catch (err) {
    handleError(res, err);
  }
}

export async function style(req, res) {
  applyCors(res);
  try {
    const body = await readJSON(req);
    if (!body || !Array.isArray(body.refs) || !body.refs.filter((x) => String(x).trim()).length) {
      throw new AiError('BAD_REQUEST', '请提供至少一条参考回复', 400);
    }
    sendJSON(res, 200, { style: await extractStyle(body) });
  } catch (err) {
    handleError(res, err);
  }
}
