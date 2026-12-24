// AI 调用：三家服务统一成「给提示词和 JSON Schema，拿回对象」

import { getAIConfig } from './store.js';

const CLAUDE_API_VERSION = '2026-10-21';
// 支持服务端拒答回退（fallbacks: "default"）的 Claude 模型；Haiku 不支持
const CLAUDE_FALLBACK = /^claude-(opus-5(-[56])?|sonnet-5-[56]|fable-5-[12])$/;
const TIMEOUT_MS = 180000;

export class AIError extends Error {
  constructor(message, { retryable = false, retryAfter = 0 } = {}) {
    super(message);
    this.retryable = retryable;
    this.retryAfter = retryAfter;
  }
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
});

export async function askAI({ system, user, schema, maxTokens = 16000, signal, config }) {
  const cfg = config || await getAIConfig();
  if (!cfg.apiKey) throw new AIError(`请先在设置里填写 ${cfg.label} API 密钥`);
  const call = { claude: callClaude, gemini: callGemini, openai: callOpenAI }[cfg.provider];

  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    try {
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      const text = await call({ system, user, schema, maxTokens, signal: signal ? AbortSignal.any([signal, timeout]) : timeout }, cfg);
      return parseJson(text);
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      const wrapped = error instanceof AIError ? error
        : error.name === 'TimeoutError' ? new AIError(`${cfg.label} 响应超时，请稍后再试`)
          : new AIError(`连接不上 ${cfg.label}，请检查网络或代理`, { retryable: true });
      if (!wrapped.retryable || attempt >= 2) throw wrapped;
      await sleep(Math.min(wrapped.retryAfter * 1000 || 1500 * 2 ** attempt, 30000), signal);
    }
  }
}

async function request(label, url, headers, body, signal) {
  const response = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal
  });
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;

  const status = response.status;
  const detail = String(data.error?.message || response.statusText || '').slice(0, 300);
  if (status === 401 || status === 403) throw new AIError(`${label} 拒绝了这个密钥（${status}）：${detail}`);
  if (status === 404) throw new AIError(`${label} 找不到这个模型，请到设置里检查模型名：${detail}`);
  throw new AIError(`${label} 请求失败（${status}）：${detail}`, {
    retryable: status === 429 || status >= 500,
    retryAfter: Number(response.headers.get('retry-after')) || 0
  });
}

async function callClaude({ system, user, schema, maxTokens, signal }, { apiKey, model }) {
  const headers = {
    'x-api-key': apiKey,
    'anthropic-version': CLAUDE_API_VERSION,
    'anthropic-dangerous-direct-browser-access': 'true' // 扩展直接从浏览器调用时必须带上
  };
  const body = {
    model,
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content: user }],
    // 分类是简单任务，低推理强度更快、更省额度
    output_config: { effort: 'low', format: { type: 'json_schema', schema } }
  };
  if (CLAUDE_FALLBACK.test(model)) {
    headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
    body.fallbacks = 'default';
  }
  const data = await request('Claude', 'https://api.anthropic.com/v1/messages', headers, body, signal);
  if (data.stop_reason === 'refusal') throw new AIError('Claude 拒绝处理这批内容');
  if (data.stop_reason === 'max_tokens') throw new AIError('内容太多，Claude 的输出被截断了，请缩小范围再试');
  if (data.stop_reason === 'schema_enforcement_failed') throw new AIError('Claude 返回的格式不对，请重试', { retryable: true });
  const text = data.content?.filter(block => block.type === 'text').pop()?.text;
  if (!text) throw new AIError('Claude 没有返回结果', { retryable: true });
  return text;
}

// Gemini 的 responseSchema 用大写类型，且不认识 additionalProperties
export function toGeminiSchema(schema) {
  const { type, properties, items, required, enum: values, description } = schema;
  return {
    type: type.toUpperCase(),
    ...(description && { description }),
    ...(values && type === 'string' && { enum: values }),
    ...(required && { required }),
    ...(items && { items: toGeminiSchema(items) }),
    ...(properties && { properties: Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, toGeminiSchema(v)])) })
  };
}

async function callGemini({ system, user, schema, maxTokens, signal }, { apiKey, model }) {
  const data = await request('Gemini',
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    { 'x-goog-api-key': apiKey }, {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { maxOutputTokens: maxTokens, responseMimeType: 'application/json', responseSchema: toGeminiSchema(schema) }
    }, signal);
  const candidate = data.candidates?.[0];
  if (candidate?.finishReason === 'MAX_TOKENS') throw new AIError('内容太多，Gemini 的输出被截断了，请缩小范围再试');
  const text = candidate?.content?.parts?.filter(part => !part.thought).map(part => part.text || '').join('');
  if (!text) throw new AIError('Gemini 没有返回结果', { retryable: true });
  return text;
}

async function callOpenAI({ system, user, schema, maxTokens, signal }, { apiKey, model }) {
  const body = {
    model,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    response_format: { type: 'json_schema', json_schema: { name: 'result', strict: true, schema } },
    max_completion_tokens: maxTokens
  };
  if (/^(gpt-5|o\d)/.test(model)) body.reasoning_effort = 'low';
  const data = await request('OpenAI', 'https://api.openai.com/v1/chat/completions', { authorization: `Bearer ${apiKey}` }, body, signal);
  const choice = data.choices?.[0];
  if (choice?.message?.refusal) throw new AIError('OpenAI 拒绝处理这批内容');
  if (choice?.finish_reason === 'length') throw new AIError('内容太多，OpenAI 的输出被截断了，请缩小范围再试');
  if (!choice?.message?.content) throw new AIError('OpenAI 没有返回结果', { retryable: true });
  return choice.message.content;
}

export function parseJson(text) {
  const cleaned = String(text || '').replace(/```(?:json)?/g, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch { /* 有些模型会在 JSON 前后加说明文字 */ }
  try {
    return JSON.parse(cleaned.match(/\{[\s\S]*\}/)[0]);
  } catch {
    throw new AIError('AI 返回的内容无法解析，请重试', { retryable: true });
  }
}
