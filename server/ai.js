import { defaultModelId, findModel } from './models.js';

const API_KEY = process.env.AI_API_KEY || '';
const BASE_URL = (process.env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
const TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS || 120000) || 120000;

/* 关闭思考模式：推理内容不再占用输出额度，正文与 JSON 更稳定 */
const THINKING_DISABLED = { type: 'disabled' };

export class AiError extends Error {
  constructor(code, message, status = 500) {
    super(message);
    this.name = 'AiError';
    this.code = code;
    this.status = status;
  }
}

export const isConfigured = () => Boolean(API_KEY);
export const modelName = () => defaultModelId();

/* 启动自检：只用于诊断连通性与鉴权，不返回任何密钥内容 */
export async function probe() {
  if (!isConfigured()) return 'not configured';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`${BASE_URL}/models`, {
      headers: { Authorization: `Bearer ${API_KEY}` },
      signal: controller.signal,
    });
    if (res.ok) return `ok (${defaultModelId()})`;
    if (res.status === 404 || res.status === 405) {
      const chat = await fetch(`${BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
        body: JSON.stringify({ model: defaultModelId(), messages: [{ role: 'user', content: 'ping' }], max_tokens: 5 }),
        signal: controller.signal,
      });
      return chat.ok ? `ok via chat (${defaultModelId()})` : `chat HTTP ${chat.status}`;
    }
    return `HTTP ${res.status}`;
  } catch (err) {
    if (err.name === 'AbortError') return 'timeout';
    return `network error: ${err.message}`;
  } finally {
    clearTimeout(timer);
  }
}

const LANG_EN = {
  en: 'English',
  'zh-Hans': 'Simplified Chinese',
  'zh-Hant': 'Traditional Chinese',
  ja: 'Japanese',
  ko: 'Korean',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  pt: 'Portuguese',
};

const REVIEW_NAMES = ['相关性', '自然度', '风格匹配', '品牌一致性', '事实准确性', '真实性', '营销风险', '商业透明度', '社区规则'];

function languageInstruction(lang) {
  if (!lang || !lang.id || lang.id === 'auto') {
    return 'Write the content in the same language as the original content.';
  }
  if (lang.id === 'other') {
    return `Write the content in ${lang.name || 'the requested language'}.`;
  }
  return `Write the content in ${LANG_EN[lang.id] || lang.name || 'English'}.`;
}

function lengthInstruction(length) {
  if (length === '简短') return 'short: roughly 60-90 English words, or 100-160 CJK characters';
  if (length === '详细') return 'long: roughly 220-320 English words, or 400-600 CJK characters';
  return 'medium: roughly 110-160 English words, or 200-300 CJK characters';
}

function s(value, max = 500) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

const paramProfiles = new Map();

async function callChat({ system, user, maxTokens, temperature, jsonMode }) {
  if (!isConfigured()) {
    throw new AiError('AI_NOT_CONFIGURED', '尚未配置 AI 服务（缺少环境变量 AI_API_KEY）', 503);
  }
  const modelId = defaultModelId();
  const info = await findModel(modelId);
  if (!info) {
    throw new AiError('MODEL_NOT_ALLOWED', '不支持的模型：' + modelId, 400);
  }
  if (!info.capabilities.includes('text')) {
    throw new AiError('MODEL_NOT_CHAT', '模型 ' + modelId + ' 不支持文本对话', 400);
  }

  const startedAt = Date.now();
  const profile = paramProfiles.get(modelId) || { temperature: true, jsonMode: Boolean(jsonMode), tokenKey: 'max_tokens', thinking: true };
  profile.jsonMode = profile.jsonMode && Boolean(jsonMode);
  console.log('[ai] model=' + modelId + ' thinking=' + (profile.thinking ? 'disabled' : 'default'));

  let lastDetail = '';
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const body = {
      model: modelId,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    };
    if (profile.thinking) body.thinking = THINKING_DISABLED;
    if (profile.temperature) body.temperature = temperature;
    body[profile.tokenKey] = maxTokens;
    if (profile.jsonMode) body.response_format = { type: 'json_object' };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let res;
    try {
      res = await fetch(`${BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      if (err.name === 'AbortError') {
        throw new AiError('AI_TIMEOUT', `模型 ${modelId} 响应超时（${Math.round(TIMEOUT_MS / 1000)} 秒），可换用更快的模型或重试`, 504);
      }
      throw new AiError('AI_UPSTREAM_ERROR', '无法连接 AI 服务，请检查 AI_BASE_URL 是否可用', 502);
    } finally {
      clearTimeout(timer);
    }

    if (res.ok) {
      paramProfiles.set(modelId, profile);
      const data = await res.json().catch(() => null);
      const choice = data && data.choices && data.choices[0];
      const message = choice && choice.message;
      let content = message && message.content;
      if (Array.isArray(content)) {
        content = content.map((part) => (typeof part === 'string' ? part : (part && part.text) || '')).join('');
      }
      if (!content || typeof content !== 'string') {
        if (choice && choice.finish_reason === 'length') {
          throw new AiError('AI_OUTPUT_TRUNCATED', '模型输出达到长度上限，结果被截断，请重试或把回复长度调短', 502);
        }
        if (message && message.reasoning_content) {
          throw new AiError('AI_INVALID_OUTPUT', `模型 ${modelId} 只返回了推理过程，没有给出最终内容，请换用非推理模型`, 502);
        }
        throw new AiError('AI_INVALID_OUTPUT', 'AI 返回内容为空', 502);
      }
      if (choice && choice.finish_reason === 'length') {
        throw new AiError('AI_OUTPUT_TRUNCATED', '模型输出达到长度上限，结果被截断，请重试或把回复长度调短', 502);
      }
      console.log(
        '[perf] upstream model=' + modelId +
        ' ms=' + (Date.now() - startedAt) +
        ' finish=' + (choice && choice.finish_reason) +
        ' chars=' + content.length +
        ' usage=' + JSON.stringify((data && data.usage) || {}),
      );
      return content;
    }

    lastDetail = (await res.text().catch(() => '')).slice(0, 300).replace(/\s+/g, ' ');
    console.error('[ai] upstream HTTP ' + res.status + ' model=' + modelId + ' detail=' + lastDetail);

    if (res.status === 400) {
      const lower = lastDetail.toLowerCase();
      if (profile.thinking && lower.includes('thinking')) {
        profile.thinking = false;
      } else if (profile.jsonMode && (lower.includes('response_format') || lower.includes('json'))) {
        profile.jsonMode = false;
      } else if (profile.temperature && lower.includes('temperature')) {
        profile.temperature = false;
      } else if (profile.tokenKey === 'max_tokens' && lower.includes('max_tokens')) {
        profile.tokenKey = 'max_completion_tokens';
      } else if (profile.thinking) {
        profile.thinking = false;
      } else if (profile.jsonMode) {
        profile.jsonMode = false;
      } else if (profile.temperature) {
        profile.temperature = false;
      } else if (profile.tokenKey === 'max_tokens') {
        profile.tokenKey = 'max_completion_tokens';
      } else {
        throw new AiError('AI_PARAM_UNSUPPORTED', `模型 ${modelId} 不支持当前请求参数：${lastDetail || '未返回具体原因'}`, 502);
      }
      console.log('[ai] retry model=' + modelId + ' thinking=' + (profile.thinking ? 'disabled' : 'default') + ' json=' + profile.jsonMode + ' temp=' + profile.temperature + ' tokens=' + profile.tokenKey);
      continue;
    }

    if (res.status === 404) {
      throw new AiError('AI_MODEL_NOT_FOUND', `模型 ${modelId} 不存在，或当前账号未开通该模型`, 502);
    }
    if (res.status === 401) {
      throw new AiError('AI_UNAUTHORIZED', 'AI 服务鉴权失败，请检查 AI_API_KEY', 502);
    }
    if (res.status === 403) {
      throw new AiError('AI_FORBIDDEN', `当前 API Key 无权使用模型 ${modelId}`, 502);
    }
    if (res.status === 402 || /insufficient|quota|balance|余额|额度/i.test(lastDetail)) {
      throw new AiError('AI_INSUFFICIENT_QUOTA', '模型账户余额不足或额度已用完，请检查服务商账户', 502);
    }
    if (res.status === 429) {
      throw new AiError('AI_RATE_LIMIT', '模型服务限流，请稍后重试', 503);
    }
    throw new AiError('AI_UPSTREAM_ERROR', `AI 服务返回错误（${res.status}）${lastDetail ? '：' + lastDetail : ''}`, 502);
  }

  throw new AiError('AI_PARAM_UNSUPPORTED', `模型 ${modelId} 无法接受当前请求参数${lastDetail ? '：' + lastDetail : ''}`, 502);
}

function parseJSON(text) {
  let raw = String(text || '').trim();
  if (raw.startsWith('```')) {
    raw = raw.replace(/^```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '');
  }
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  if (first === -1 || last === -1) {
    throw new AiError('AI_INVALID_OUTPUT', 'AI 返回的不是结构化 JSON', 502);
  }
  const sliced = raw.slice(first, last + 1);
  try {
    return JSON.parse(sliced);
  } catch {
    throw new AiError('AI_INVALID_OUTPUT', 'AI 返回的 JSON 无法解析', 502);
  }
}

async function chatJSON({ system, user, maxTokens = 1800, temperature = 0.6 }) {
  let text;
  try {
    text = await callChat({ system, user, maxTokens, temperature, jsonMode: true });
  } catch (err) {
    if (err.code === 'AI_JSON_MODE_UNSUPPORTED') {
      text = await callChat({ system, user, maxTokens, temperature, jsonMode: false });
    } else {
      throw err;
    }
  }
  return parseJSON(text);
}

function describePayload(payload) {
  const lines = [];
  lines.push(`Task type: ${payload.task_type === 'create' ? 'create a new post' : 'reply to existing content'}`);
  const platform = payload.platform || {};
  lines.push(`Platform: ${platform.name || 'unknown'}`);
  lines.push(`Space: ${payload.space || '(not specified)'}`);
  const content = payload.content || {};
  if (payload.task_type === 'create') {
    lines.push(`Topic: ${content.topic || ''}`);
    lines.push(`Writing goal: ${content.purpose || ''}`);
    lines.push(`Key points: ${(content.key_points || []).join(' | ') || '(none)'}`);
    lines.push(`Reference material: ${content.references || '(none)'}`);
  } else {
    lines.push(`Original title: ${content.title || '(none)'}`);
    lines.push(`Original content:\n${content.body || ''}`);
    const comments = content.comments || [];
    lines.push(`Comment context:\n${comments.length ? comments.join('\n') : '(none)'}`);
  }
  const analysis = payload.analysis;
  if (analysis) {
    lines.push('Earlier analysis of this discussion (stay consistent with it):');
    lines.push(`- Judgment: ${analysis.conclusion || ''}`);
    lines.push(`- Participation value: ${analysis.participation_value || analysis.value || ''}`);
    lines.push(`- Recommended strategy: ${analysis.strategy || ''}`);
    lines.push(`- Core need: ${analysis.need || ''}`);
    lines.push(`- Discussion intent: ${analysis.intent || ''}`);
    if (Array.isArray(analysis.risks) && analysis.risks.length) {
      lines.push(`- Risks: ${analysis.risks.join(' | ')}`);
    }
  }
  const brand = payload.brand || {};
  lines.push(`Brand: ${brand.name || ''} (${brand.website || ''})`);
  lines.push(`Brand intro: ${brand.intro || ''}`);
  lines.push(`Brand audience: ${brand.users || ''}`);
  lines.push(`Brand advantages: ${brand.advantages || ''}`);
  const voice = brand.voice || {};
  lines.push(`Brand expression style tags: ${(voice.tags || []).join(', ') || '(none)'}`);
  lines.push(`Brand expression style description: ${voice.description || ''}`);
  lines.push(`Brand taboos (never do these): ${(voice.taboos || []).join(', ') || '(none)'}`);
  const brandStyle = payload.brand_style || {};
  lines.push(`Selected brand tone for this task: ${brandStyle.name || '(default)'} — ${brandStyle.description || ''} (${(brandStyle.tags || []).join(', ')})`);
  const style = payload.platform_style;
  if (style) {
    lines.push(`Platform style profile — ${style.platform || ''} ${style.space || ''}: ${style.summary || ''}`);
    lines.push(`Platform style tags: ${(style.tags || []).join(', ')}; formality: ${style.formality || '-'}; typical length: ${style.length || '-'}`);
    if (style.samples && style.samples.length) {
      lines.push(`Reference replies from this space:\n${style.samples.map((x) => `- ${x}`).join('\n')}`);
    }
  } else {
    lines.push('Platform style profile: not provided, infer the norms from the platform and space.');
  }
  lines.push(`Reply length: ${payload.length || '适中'} (${lengthInstruction(payload.length)})`);
  lines.push(languageInstruction(payload.language));
  if (payload.extra) lines.push(`Additional user requirements: ${payload.extra}`);
  return lines.join('\n');
}

export async function analyzeContent(payload) {
  const system = `You are a senior community content strategist. You read an online discussion (or a content brief) and judge whether and how a brand should take part.

Return exactly one JSON object with these keys:
{
  "conclusion": "the single most important judgment, one sentence, max 40 Chinese characters",
  "participation_value": "高" or "中" or "低",
  "strategy": "2-3 sentences of concrete participation advice built on details from the post and comments",
  "need": "the core need behind the post, short Chinese noun phrase",
  "sentiment": "emotional tone, 2-5 Chinese words",
  "intent": "discussion intent, 2-5 Chinese words",
  "topic": "topic name, max 12 Chinese characters",
  "context": "1-2 sentences on the platform and space norms that matter here",
  "key_comments": ["up to 3 short observations drawn from the comment context"],
  "risks": ["up to 3 concrete risks for the brand"]
}

Rules:
- Write every text field in Simplified Chinese.
- Judge participation_value by relevance to the brand, whether the brand can add unique value, and how tolerant this platform is of brand participation.
- conclusion must be a judgment an operator would say out loud, not a summary of the post.
- strategy must cite at least one concrete detail from the post or the comments (a number, a claim, an objection), then say what to do first, what to avoid, and why that works in this specific space. 2-3 sentences.
- If participation_value is 低, strategy must say plainly that the brand should not reply, and what signal would change that.
- If the brand cannot add unique value here, say so instead of inventing a reason to join.
- Never restate the user's question back as advice. Never write filler such as "提供有价值的内容", "保持真诚", "建立信任", "结合自身经验".
- If task_type is "create", conclusion states the sharpest angle for the new post and need describes the target reader.
- Output JSON only, no markdown fences.`;
  const user = `${describePayload(payload)}

Analyze this and return the JSON object.`;
  const raw = await chatJSON({ system, user, maxTokens: 6000, temperature: 0.4 });
  return normalizeAnalysis(raw);
}

function normalizeAnalysis(raw) {
  const a = raw && raw.analysis ? raw.analysis : raw || {};
  const conclusion = s(a.conclusion, 200);
  if (!conclusion) throw new AiError('AI_INVALID_OUTPUT', 'AI 分析结果缺少核心结论', 502);
  const value = ['高', '中', '低'].includes(a.participation_value) ? a.participation_value : '中';
  return {
    conclusion,
    value,
    strategy: s(a.strategy, 600),
    need: s(a.need, 200),
    sentiment: s(a.sentiment, 60),
    intent: s(a.intent, 60),
    topic: s(a.topic, 60),
    context: s(a.context, 600),
    keyComments: Array.isArray(a.key_comments) ? a.key_comments.map((x) => s(x, 240)).filter(Boolean).slice(0, 3) : [],
    risks: Array.isArray(a.risks) ? a.risks.map((x) => s(x, 240)).filter(Boolean).slice(0, 3) : [],
  };
}

const GENERATE_SYSTEM = `You write replies and posts for a brand inside online communities. You always produce three plans that differ in substance, not in wording.

Return exactly one JSON object:
{
  "plans": [
    { "name": "short Chinese name of the approach, 2-8 characters", "angle": "the entry angle, max 20 Chinese characters", "content": "the full reply in the target language", "risk": "one short Chinese sentence about the main risk, or empty string" }
  ]
}

Rules:
- Exactly 3 plans. Never fewer.
- Plan 1 answers the question directly and gives a clear recommendation.
- Plan 2 opens from a concrete usage scenario or first-hand experience.
- Plan 3 reframes the question or argues from a different angle.
- The three plans must not share the same opening sentence or the same structure.
- name must describe the approach itself (e.g. 先给结论, 场景切入, 换个角度). Never use 方案一/方案二/方案三.
- content is the finished text only: no headings, no "Here is a reply", no meta commentary, no markdown fences. Match the requested language and length.
- Sound like a real community member. No marketing language, no feature lists, no calls to action unless the platform allows it.
- Never invent statistics, customer quotes, credentials, or personal experiences the brand does not have.
- Obey the brand taboos and the platform style profile.
- Output JSON only.`;

function buildGenerateMessages(payload) {
  return {
    system: GENERATE_SYSTEM,
    user: `${describePayload(payload)}\n\nWrite the three plans now. All three must follow the requested language and length.`,
  };
}

/* 推理模型会先消耗大量 reasoning token，预算必须把推理与正文一起覆盖。
   过小的 max_tokens 会导致正文为空或 JSON 被截断（历史故障根因）。 */
function generateBudget(length) {
  if (length === '详细') return 20000;
  if (length === '简短') return 12000;
  return 16000;
}

function normalizePlans(raw) {
  const arr = Array.isArray(raw) ? raw : raw.plans || raw.replies || [];
  const plans = arr
    .slice(0, 3)
    .map((p) => ({
      name: s(p && p.name, 40) || '未命名方案',
      angle: s(p && p.angle, 80),
      content: s(p && p.content, 8000),
      risk: s(p && p.risk, 240),
    }))
    .filter((p) => p.content.length > 20);
  if (plans.length < 3) {
    throw new AiError('AI_INVALID_OUTPUT', 'AI 返回的有效方案不足 3 个，请重新生成', 502);
  }
  return plans;
}

export async function generateReplies(payload) {
  const { system, user } = buildGenerateMessages(payload);
  const raw = await chatJSON({ system, user, maxTokens: generateBudget(payload.length), temperature: 0.9 });
  return normalizePlans(raw);
}

/* 流式生成：仅用于已确认支持 SSE 的服务商；失败时由上层回退到普通生成 */
export async function generateRepliesStream(payload, onProgress, signal) {
  if (!isConfigured()) {
    throw new AiError('AI_NOT_CONFIGURED', '尚未配置 AI 服务（缺少环境变量 AI_API_KEY）', 503);
  }
  const modelId = defaultModelId();
  const info = await findModel(modelId);
  if (!info) throw new AiError('MODEL_NOT_ALLOWED', '不支持的模型：' + modelId, 400);

  const { system, user } = buildGenerateMessages(payload);
  const streamStart = Date.now();
  console.log('[ai] stream start model=' + modelId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const relay = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', relay, { once: true });
  }
  const body = {
    model: modelId,
    temperature: 0.9,
    max_tokens: generateBudget(payload.length),
    stream: true,
    stream_options: { include_usage: true },
    response_format: { type: 'json_object' },
    thinking: THINKING_DISABLED,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  };
  let res;
  try {
    for (let attempt = 0; ; attempt += 1) {
      res = await fetch(`${BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (res.ok) break;
      const detail = (await res.text().catch(() => '')).slice(0, 200).replace(/\s+/g, ' ');
      const lower = detail.toLowerCase();
      /* 网关不支持某个可选参数时，去掉该参数重试一次，避免流式整体不可用 */
      let dropped = '';
      if (attempt === 0 && res.status === 400) {
        if (body.thinking && lower.includes('thinking')) {
          delete body.thinking;
          dropped = 'thinking';
        } else if (body.stream_options && lower.includes('stream_options')) {
          delete body.stream_options;
          dropped = 'stream_options';
        } else if (body.response_format && (lower.includes('response_format') || lower.includes('json'))) {
          delete body.response_format;
          dropped = 'response_format';
        }
      }
      if (dropped) {
        console.log('[ai] stream retry without ' + dropped + ' model=' + modelId);
        continue;
      }
      clearTimeout(timer);
      console.error('[ai] stream HTTP ' + res.status + ' model=' + modelId + ' detail=' + detail);
      throw new AiError('AI_STREAM_UNSUPPORTED', `流式生成不可用（${res.status}）${detail ? '：' + detail : ''}`, 502);
    }
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof AiError) throw err;
    if (signal && signal.aborted) throw new AiError('AI_ABORTED', '请求已取消', 499);
    if (err.name === 'AbortError') throw new AiError('AI_TIMEOUT', '模型响应超时，请重试', 504);
    throw new AiError('AI_UPSTREAM_ERROR', '无法连接 AI 服务', 502);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let reasoning = 0;
  let finishReason = '';
  let usage = null;
  let lastTick = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const line = block.split('\n').find((l) => l.startsWith('data:'));
        if (!line) continue;
        const rawLine = line.slice(5).trim();
        if (!rawLine || rawLine === '[DONE]') continue;
        let chunk;
        try { chunk = JSON.parse(rawLine); } catch { continue; }
        /* usage 常出现在 choices 为空的最后一个分片里，必须先于 choice 判断收集 */
        if (chunk.usage) usage = chunk.usage;
        const choice = chunk.choices && chunk.choices[0];
        if (!choice) continue;
        if (choice.finish_reason) finishReason = choice.finish_reason;
        const delta = choice.delta || choice.message || {};
        if (typeof delta.content === 'string') content += delta.content;
        const think = delta.reasoning_content || delta.reasoning;
        if (typeof think === 'string') reasoning += think.length;
        const now = Date.now();
        if (onProgress && now - lastTick > 120) {
          lastTick = now;
          onProgress({ chars: content.length, reasoning, phase: content ? 'writing' : 'thinking' });
        }
      }
    }
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', relay);
  }

  console.log(
    '[ai] stream done model=' + modelId +
    ' finish=' + (finishReason || 'unknown') +
    ' contentChars=' + content.length +
    ' reasoningChars=' + reasoning +
    ' usage=' + JSON.stringify(usage || {}),
  );

  if (finishReason === 'length') {
    throw new AiError(
      'AI_OUTPUT_TRUNCATED',
      '模型输出达到长度上限，结果被截断。请重试，或把回复长度调短。',
      502,
    );
  }

  if (!content.trim()) {
    if (reasoning > 0) {
      throw new AiError(
        'AI_INVALID_OUTPUT',
        `模型只返回了推理内容（${reasoning} 字），没有给出最终结果，请重试。`,
        502,
      );
    }
    throw new AiError('AI_INVALID_OUTPUT', '模型没有返回有效内容（响应为空），请重试。', 502);
  }

  let parsed;
  try {
    parsed = parseJSON(content);
  } catch (err) {
    console.error('[ai] stream parse failed model=' + modelId + ' chars=' + content.length + ' finish=' + finishReason);
    throw err;
  }

  console.log('[perf] upstream stream model=' + modelId + ' ms=' + (Date.now() - streamStart) + ' chars=' + content.length);
  return normalizePlans(parsed);
}

export async function translateDiscussion(payload) {
  const content = payload.content || payload;
  const comments = Array.isArray(content.comments) ? content.comments.slice(0, 40) : [];
  const system = `You translate online community discussions into Simplified Chinese for reading assistance.

Return exactly one JSON object:
{
  "language": "the detected source language, written in Chinese, e.g. 英文 / 日文 / 德文",
  "title": "translated title, empty string when there is no title",
  "body": "translated main post body",
  "comments": [{ "text": "translated comment text" }]
}

Rules:
- Translate faithfully. Never summarize, shorten, merge, reorder or add information.
- Keep usernames, links, numbers, code, quoted text structure and line breaks intact.
- Translate only the post body and the comment texts; do not translate the title's proper nouns that should stay as-is.
- Return exactly the same number of comments, in the same order.
- If a comment is already Simplified Chinese, keep it unchanged.
- Output JSON only.`;

  const user = `${JSON.stringify({
    platform: payload.platform || null,
    space: payload.space || '',
    title: content.title || '',
    body: content.body || '',
    comments: comments.map((c) => (typeof c === 'string' ? c : c.text || '')),
  })}

Translate the title, body and every comment into Simplified Chinese now. Return the same number of comments.`;

  const raw = await chatJSON({ system, user, maxTokens: 6000, temperature: 0.2 });
  const outComments = Array.isArray(raw.comments) ? raw.comments : [];
  if (outComments.length !== comments.length) {
    throw new AiError('AI_INVALID_OUTPUT', '翻译结果不完整，请重试', 502);
  }
  return {
    language: s(raw.language, 20) || '原文',
    title: s(raw.title, 300),
    body: s(raw.body, 12000),
    comments: outComments.map((c) => ({ text: s(c && c.text, 4000) })),
  };
}

export async function translateReplies(payload) {
  const texts = (Array.isArray(payload.texts) ? payload.texts : [])
    .map((t) => String(t || '').trim())
    .slice(0, 3);
  if (!texts.length) {
    throw new AiError('BAD_REQUEST', '缺少需要翻译的内容', 400);
  }

  const system = `You translate AI-generated community replies into Simplified Chinese so the operator can check what they say. The source text may be written in English, Japanese, French or any other language.

Return exactly one JSON object:
{ "translations": ["translated item 1", "translated item 2"] }

Rules:
- Detect the source language automatically, then translate faithfully into Simplified Chinese.
- Never assume the source is English; do not leave non-English text untranslated.
- Never summarize, shorten, merge or add information.
- Keep paragraph breaks, line breaks, emojis, numbers, links and usernames unchanged.
- Keep the original tone; do not turn casual replies into marketing copy.
- Return exactly the same number of items, in the same order.
- Output JSON only.`;

  const user = `${JSON.stringify({ texts })}

Translate every item now and return the same number of items.`;

  const raw = await chatJSON({ system, user, maxTokens: 6000, temperature: 0.2 });
  const list = Array.isArray(raw.translations) ? raw.translations : [];
  if (list.length !== texts.length) {
    throw new AiError('AI_INVALID_OUTPUT', '翻译结果不完整，请重试', 502);
  }
  return list.map((x) => s(x, 8000));
}

export async function reviewReply(payload) {
  const system = `You audit one community reply before it is published.

Return exactly one JSON object:
{
  "items": [
    { "name": "相关性", "status": "通过" | "需要注意" | "存在问题", "reason": "short Chinese reason, max 30 characters", "suggestion": "one concrete Chinese edit instruction, empty string when status is 通过" }
  ]
}

Rules:
- Return exactly these 9 items, in this order: 相关性, 自然度, 风格匹配, 品牌一致性, 事实准确性, 真实性, 营销风险, 商业透明度, 社区规则.
- 相关性: does it actually answer or address the original content.
- 自然度: does it read like a native community member, free of translationese.
- 风格匹配: does it fit the platform style profile and the requested length.
- 品牌一致性: does it follow the brand expression style and taboos.
- 事实准确性: are all claims supported by the provided brand facts.
- 真实性: does it avoid invented personal experience or identity.
- 营销风险: does it avoid pushing the product where the community forbids it.
- 商业透明度: is brand affiliation disclosed when the content promotes the brand.
- 社区规则: does it follow the platform and space rules.
- reason must be concrete and point at the actual text.
- suggestion must be an actionable edit, not a restatement of the problem. Never leave it empty when status is 需要注意 or 存在问题.
- Output JSON only.`;
  const user = `${describePayload(payload)}

Reply under review (plan: ${payload.plan_name || '未命名'}):
${payload.reply}

Audit it and return the 9 items.`;
  const raw = await chatJSON({ system, user, maxTokens: 6000, temperature: 0.2 });
  const items = Array.isArray(raw.items) ? raw.items : [];
  return REVIEW_NAMES.map((name) => {
    const item = items.find((i) => i && i.name === name);
    if (!item) return { name, status: '需要注意', reason: 'AI 未返回该项结果', suggestion: '' };
    const status = ['通过', '需要注意', '存在问题'].includes(item.status) ? item.status : '需要注意';
    return {
      name,
      status,
      reason: s(item.reason, 200) || '—',
      suggestion: status === '通过' ? '' : s(item.suggestion, 240),
    };
  });
}

export async function extractStyle(payload) {
  const system = `You analyze reference replies from one community space and describe how people write there.

Return exactly one JSON object:
{
  "tags": ["3-5 short Chinese labels describing the writing style"],
  "summary": "1-2 Chinese sentences on how people write here and what they dislike",
  "formality": "口语化" or "半正式" or "正式",
  "length": "简短" or "适中" or "详细"
}

Rules:
- Base every conclusion on the provided samples, not on general knowledge of the platform.
- Tags must be concrete (e.g. 先给结论, 举例说明, 反感推销), not vague.
- Output JSON only.`;
  const refs = (payload.refs || []).map((x) => String(x).trim()).filter(Boolean).slice(0, 10);
  const user = `Platform: ${payload.platform && payload.platform.name ? payload.platform.name : ''}
Space: ${payload.space || ''}

Reference replies:
${refs.map((x, i) => `${i + 1}. ${x}`).join('\n')}`;
  const raw = await chatJSON({ system, user, maxTokens: 4000, temperature: 0.3 });
  const tags = Array.isArray(raw.tags) ? raw.tags.map((x) => s(x, 20)).filter(Boolean).slice(0, 5) : [];
  if (!tags.length) throw new AiError('AI_INVALID_OUTPUT', 'AI 未提炼出表达特点', 502);
  return {
    tags,
    summary: s(raw.summary, 400),
    formality: ['口语化', '半正式', '正式'].includes(raw.formality) ? raw.formality : '半正式',
    length: ['简短', '适中', '详细'].includes(raw.length) ? raw.length : '适中',
  };
}
