/* 模型目录：模型列表、能力标签与默认模型统一维护在这里 */

const EXCLUDE_KEYWORDS = ["3d","image","video","speech","voice","music","asr","tts","embedding","dubbing","role","realtime","simulmt","world","panorama","previs","motion","retopology","rigging","texture","polygen","mesh","uv","format","component","effects","humanactor","nomas","mt2"];

const FALLBACK_MODELS = [
  {
    "id": "hy4-flash",
    "name": "Hy4 flash",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "hy4",
    "name": "Hy4",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "deepseek-v4.1-flash-1214",
    "name": "DeepSeek-V4.1-Flash-1214",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "glm-5.4",
    "name": "GLM-5.4",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "glm-5.3-flashx",
    "name": "GLM-5.3-FlashX",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "glm-5.3-flash",
    "name": "GLM-5.3-Flash",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "kimi-k3.1-pro",
    "name": "Kimi K3.1 Pro",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "minimax-m4",
    "name": "MiniMax-M4",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "minimax-m4-highspeed",
    "name": "MiniMax-M4-Highspeed",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "minimax-m3.1-flash",
    "name": "MiniMax-M3.1-Flash",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "step-5",
    "name": "Step 5",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "deepseek/deepseek-flash",
    "name": "DeepSeek-V4.1-Flash-1214",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "glm-5.3",
    "name": "GLM-5.3",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "deepseek-v4-pro-0813",
    "name": "DeepSeek-V4-Pro 0813 正式版",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "kimi-k3.1-pro-highspeed",
    "name": "Kimi K3.1 Pro HighSpeed",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "kimi-k3",
    "name": "Kimi K3",
    "context": 1000000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "glm-5.2",
    "name": "GLM-5.2",
    "context": 1000000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "minimax-m3",
    "name": "MiniMax-M3",
    "context": 1000000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "deepseek-v4-pro-202606",
    "name": "DeepSeek-V4-Pro 0813 正式版",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "kimi-k2.7-code-highspeed",
    "name": "Kimi K2.7 Code HighSpeed",
    "context": 256000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "kimi-k2.7-code",
    "name": "Kimi K2.7 Code",
    "context": 256000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "mimo-v2.6-pro",
    "name": "MiMo-V2.6-Pro",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "mimo-v2.6-flash",
    "name": "MiMo-V2.6-Flash",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "deepseek-v4.1-flash-economy",
    "name": "DeepSeek V4.1 Flash 经济版",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "deepseek-v4.1-flash-1017",
    "name": "DeepSeek-V4.1-Flash-1017",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "hy-vision-2.0-instruct",
    "name": "HY-Vision-2.0-Instruct",
    "context": 44000,
    "capabilities": [
      "text",
      "vision"
    ]
  },
  {
    "id": "hunyuan-t1-vision-20250916",
    "name": "HY-Vision-1.5-Thinking",
    "context": 40000,
    "capabilities": [
      "text",
      "vision"
    ]
  },
  {
    "id": "hy3",
    "name": "Hy3",
    "context": 256000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "kimi-k2.8-preview",
    "name": "Kimi K2.8 Preview",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "kimi-k2.6",
    "name": "Kimi K2.6",
    "context": 256000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "deepseek-v4.1-flash",
    "name": "DeepSeek-V4.1-Flash",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "step-5-preview",
    "name": "Step 5 Preview",
    "context": 1000000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "deepseek-v4-flash-0731",
    "name": "DeepSeek-V4-Flash 0731 正式版",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "deepseek-v4-flash-202605",
    "name": "DeepSeek-V4-Flash 0731 正式版",
    "context": 1024000,
    "capabilities": [
      "text",
      "long-context"
    ]
  },
  {
    "id": "deepseek/deepseek-v4-flash-vision-exp",
    "name": "DeepSeek-V4-Flash-Vision-Exp",
    "context": 1024000,
    "capabilities": [
      "text",
      "vision",
      "long-context"
    ]
  },
  {
    "id": "deepseek-v4-pro",
    "name": "DeepSeek-V4-Pro",
    "context": 1000000,
    "capabilities": [
      "text",
      "long-context"
    ]
  }
];

const CACHE_TTL = 10 * 60 * 1000;

function providerBase() {
  return (process.env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
}

export function defaultModelId() {
  return 'deepseek-v4.1-flash';
}

function capabilitiesOf(id, name, context) {
  const hay = (id + ' ' + (name || '')).toLowerCase();
  const caps = ['text'];
  if (hay.includes('vision')) caps.push('vision');
  if ((context || 0) >= 200000) caps.push('long-context');
  return caps;
}

export function normalizeCatalog(raw) {
  const list = [];
  const seen = new Set();
  for (const item of Array.isArray(raw) ? raw : []) {
    const id = String((item && item.id) || '').trim();
    if (!id || seen.has(id)) continue;
    const name = String(item.name || id);
    const hay = (id + ' ' + name).toLowerCase();
    if (EXCLUDE_KEYWORDS.some((word) => hay.includes(word))) continue;
    seen.add(id);
    const context = Number(item.context_length) || null;
    list.push({ id, name, context, capabilities: capabilitiesOf(id, name, context) });
  }
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

let cache = { at: 0, models: FALLBACK_MODELS, source: 'fallback', error: '' };

export async function getModels(force = false) {
  if (!force && cache.at && Date.now() - cache.at < CACHE_TTL) return cache;

  const key = process.env.AI_API_KEY || '';
  if (!key) {
    return { models: FALLBACK_MODELS, source: 'fallback', error: '尚未配置 AI 服务' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(providerBase() + '/models', {
      headers: { Authorization: 'Bearer ' + key },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error('模型列表接口返回 ' + res.status);
    const data = await res.json();
    const list = normalizeCatalog(data && data.data);
    if (!list.length) throw new Error('模型列表为空');
    cache = { at: Date.now(), models: list, source: 'provider', error: '' };
  } catch (err) {
    cache = {
      at: Date.now(),
      models: FALLBACK_MODELS,
      source: 'fallback',
      error: err.name === 'AbortError' ? '模型列表获取超时' : err.message,
    };
  } finally {
    clearTimeout(timer);
  }
  return cache;
}

export async function findModel(id) {
  const { models } = await getModels();
  return models.find((m) => m.id === id) || null;
}
