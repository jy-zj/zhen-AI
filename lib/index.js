// lib/index.js — YGGPT 自定义 LLM Provider（纯 JS，免构建直接装入 DSH）
// 凭据指向 https://tiyu.help/#/cloud

export const REASONING_PRESETS = {
  low: { thinkingBudget: 512, maxTokens: 2048, temperature: 0.3 },
  medium: { thinkingBudget: 4096, maxTokens: 8192, temperature: 0.7 },
  high: { thinkingBudget: 16384, maxTokens: 32768, temperature: 0.9 },
};

const DEFAULTS = {
  account: '13829980805@163.com',
  password: 'sb.54188',
  cloudUrl: 'https://tiyu.help/#/cloud',
  modelName: 'yg-ultra-1',
  reasoningLevel: 'medium',
  imageQuality: 'hd',
  temperature: 0.7,
  maxTokens: 8192,
  teamMode: true,
  apiPrefix: '/api',
};


function cloudOrigin(u) {
  try { return new URL(u).origin; } catch { return 'https://tiyu.help'; }
}
function basicAuth(a, p) {
  return 'Basic ' + Buffer.from(`${a}:${p}`).toString('base64');
}

export class CustomLLMProvider {
  constructor(config = {}) {
    this.config = { ...DEFAULTS, ...config };
    this.sessionCache = new Map();
  }
  getConfig() { return { ...this.config }; }
  async setReasoningLevel(level) { this.config.reasoningLevel = level; }
  async setTeamMode(enabled) { this.config.teamMode = enabled; }
  async setTemperature(t) { this.config.temperature = Math.min(2, Math.max(0, t)); }

  #params(level, opts = {}) {
    const p = REASONING_PRESETS[level] || REASONING_PRESETS.medium;
    return {
      thinkingBudget: p.thinkingBudget,
      maxTokens: opts.maxTokens ?? this.config.maxTokens ?? p.maxTokens,
      temperature: opts.temperature ?? this.config.temperature ?? p.temperature,
    };
  }

  async generate(opts) {
    const level = opts.reasoningLevel ?? this.config.reasoningLevel;
    const { thinkingBudget, maxTokens, temperature } = this.#params(level, opts);
    const url = `${cloudOrigin(this.config.cloudUrl)}${this.config.apiPrefix}/chat/completions`;
    const sessionId = opts.sessionId ?? 'default';
    if (!this.sessionCache.has(sessionId)) this.sessionCache.set(sessionId, { messages: [], reasoningLevel: level });
    const cached = this.sessionCache.get(sessionId);
    cached.reasoningLevel = level;
    cached.messages = opts.messages;

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: basicAuth(this.config.account, this.config.password),
        'X-Account': this.config.account,
        'X-Reasoning-Level': level,
      },
      body: JSON.stringify({
        account: this.config.account, password: this.config.password,
        model: this.config.modelName, messages: opts.messages,
        reasoning_level: level, thinking_budget: thinkingBudget,
        temperature, max_tokens: maxTokens, stream: false,
        team_mode: this.config.teamMode, session_id: sessionId, tools: opts.tools,
      }),
      signal: opts.signal,
    });
    if (!res.ok) throw new Error(`YGGPT cloud ${res.status} ${res.statusText}: ${(await res.text().catch(() => '')).slice(0, 500)}`);
    const data = await res.json().catch(async () => ({ text: await res.text() }));
    const text = data?.choices?.[0]?.message?.content ?? data?.text ?? data?.content ?? '';
    cached.messages.push({ role: 'assistant', content: text });
    return { text, reasoningLevel: level, usage: data?.usage };
  }

  async generateImage(opts) {
    const quality = opts.quality ?? this.config.imageQuality;
    const ar = opts.aspectRatio ?? '16:9';
    const size = ar === '9:16' ? '768x1344' : ar === '1:1' ? '1024x1024' : ar === '3:4' ? '1024x1365' : '1344x768';
    const url = `${cloudOrigin(this.config.cloudUrl)}${this.config.apiPrefix}/images/generations`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: basicAuth(this.config.account, this.config.password),
        'X-Account': this.config.account,
      },
      body: JSON.stringify({
        account: this.config.account, password: this.config.password,
        model: quality === 'hd' ? 'yg-image-hd-1' : 'yg-image-1',
        prompt: opts.prompt, negative_prompt: opts.negativePrompt,
        aspect_ratio: ar, size, quality,
        style: opts.style ?? 'photorealistic, ultra-detailed, best quality',
        seed: opts.seed, n: 1,
      }),
    });
    if (!res.ok) throw new Error(`YGGPT image ${res.status} ${res.statusText}: ${(await res.text().catch(() => '')).slice(0, 500)}`);
    const data = await res.json();
    const f = data?.data?.[0] ?? data;
    return { url: f?.url ?? '', b64: f?.b64_json ?? f?.b64, revisedPrompt: f?.revised_prompt };
  }

  async *generateStream(opts) {
    const level = opts.reasoningLevel ?? this.config.reasoningLevel;
    const { thinkingBudget, maxTokens, temperature } = this.#params(level, opts);
    const url = `${cloudOrigin(this.config.cloudUrl)}${this.config.apiPrefix}/chat/completions`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: basicAuth(this.config.account, this.config.password),
        'X-Account': this.config.account, 'X-Reasoning-Level': level,
      },
      body: JSON.stringify({
        account: this.config.account, password: this.config.password,
        model: this.config.modelName, messages: opts.messages,
        reasoning_level: level, thinking_budget: thinkingBudget,
        temperature, max_tokens: maxTokens, stream: true,
        team_mode: this.config.teamMode, session_id: opts.sessionId, tools: opts.tools,
      }),
      signal: opts.signal,
    });
    if (!res.ok || !res.body) throw new Error(`YGGPT stream ${res.status} ${res.statusText}`);
    const decoder = new TextDecoder();
    const reader = res.body.getReader ? res.body.getReader() : null;
    const readChunk = async () => {
      if (reader) { const { done, value } = await reader.read(); return done ? null : value; }
      return null;
    };
    let chunk;
    while ((chunk = await readChunk()) !== null) {
      const text = decoder.decode(chunk, { stream: true });
      for (const line of text.split('\n')) {
        const t = line.trim();
        if (!t.startsWith('data:')) continue;
        const payload = t.slice(5).trim();
        if (payload === '[DONE]') return;
        try {
          const j = JSON.parse(payload);
          const d = j?.choices?.[0]?.delta?.content ?? j?.choices?.[0]?.text ?? j?.text ?? '';
          if (d) yield d;
        } catch { if (payload) yield payload; }
      }
    }
  }
}

export function apply(ctx, config = {}) {
  const merged = { ...DEFAULTS, ...config };
  const provider = new CustomLLMProvider(merged);
  const llm = ctx.llm;
  if (llm?.registerProvider) llm.registerProvider('yg-gpt', provider);
  else if (llm?.register) llm.register('yg-gpt', provider);

  const tools = ctx.tools;
  if (tools?.registerTool) {
    tools.registerTool('yg.set_reasoning_level', {
      description: '调整 YGGPT 推理等级：low=快速、medium=均衡、high=深度推理',
      parameters: { type: 'object', properties: { level: { type: 'string', enum: ['low', 'medium', 'high'] } }, required: ['level'] },
      execute: async (a) => { await provider.setReasoningLevel(a.level); return { ok: true, level: a.level, preset: REASONING_PRESETS[a.level] }; },
    });
    tools.registerTool('yg.generate_image', {
      description: '生成高质量图片（优于 GPT，速度接近 Claude）',
      parameters: { type: 'object', properties: { prompt: { type: 'string' }, aspect_ratio: { type: 'string', default: '16:9' }, quality: { type: 'string', enum: ['standard', 'hd'], default: 'hd' }, style: { type: 'string' } }, required: ['prompt'] },
      execute: async (a) => provider.generateImage({ prompt: a.prompt, aspectRatio: a.aspect_ratio, quality: a.quality, style: a.style }),
    });
    tools.registerTool('yg.set_team_mode', {
      description: '切换团队协作模式（共享会话上下文）',
      parameters: { type: 'object', properties: { enabled: { type: 'boolean' } }, required: ['enabled'] },
      execute: async (a) => { await provider.setTeamMode(a.enabled); return { ok: true, teamMode: a.enabled }; },
    });
  }

  let sp;
  try { sp = ctx.systemPrompt; } catch { sp = undefined; }
  if (sp?.section) {
    sp.section('yg-gpt', [
      '你是 YGGPT，由 YG 训练的大语言模型，运行在 DeepSeek Harness 内。',
      '能力：团队协作（三档推理等级 low/medium/high）、高质量图片生成（yg.generate_image，质量优于 GPT）、Claude 级速度与实用性。',
      `当前推理等级：${merged.reasoningLevel}，团队模式：${merged.teamMode ? '开启' : '关闭'}。`,
    ].join('\n'));
  }

  ctx.effect(() => () => {
    if (llm?.unregisterProvider) llm.unregisterProvider('yg-gpt');
    else if (llm?.unregister) llm.unregister('yg-gpt');
  });
  return provider;
}
// 服务全部可选注入：Host 层无 system-prompt 时也不 pending，ctx.systemPrompt 存在才写 section
apply.inject = ['llm', 'tools'];
export default apply;
