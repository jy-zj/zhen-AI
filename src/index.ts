// src/index.ts — YGGPT 自定义 LLM Provider
// 集成 DeepSeek Harness LLM 缝合面，支持团队协作、推理等级调节、图片生成（优于 GPT）
// 凭据指向 https://tiyu.help/#/cloud

import type { Context as CordisContext } from 'cordis';
import type { Plugin } from 'cordis';
import { Schema } from '@deepseek-ai/schemastery';

export interface ReasoningLevelConfig {
  thinkingBudget: number;
  maxTokens: number;
  temperature: number;
}

export type ReasoningLevel = 'low' | 'medium' | 'high';

export const REASONING_PRESETS: Record<ReasoningLevel, ReasoningLevelConfig> = {
  low: { thinkingBudget: 512, maxTokens: 2048, temperature: 0.3 },
  medium: { thinkingBudget: 4096, maxTokens: 8192, temperature: 0.7 },
  high: { thinkingBudget: 16384, maxTokens: 32768, temperature: 0.9 },
};

export interface CustomLLMConfig {
  account: string;
  password: string;
  cloudUrl: string;
  modelName: string;
  reasoningLevel: ReasoningLevel;
  imageQuality: 'standard' | 'hd';
  temperature: number;
  maxTokens: number;
  teamMode: boolean;
  /** 云端 API 前缀，默认由 cloudUrl 的 origin 拼接 */
  apiPrefix: string;
}

const DEFAULT_CLOUD_URL = 'https://tiyu.help/#/cloud';

export const Config: Schema<CustomLLMConfig> = Schema.object({
  account: Schema.string().default('13829980805@163.com'),
  password: Schema.string().default('sb.54188'),
  cloudUrl: Schema.string().default(DEFAULT_CLOUD_URL),
  modelName: Schema.string().default('yg-ultra-1'),
  reasoningLevel: Schema.union([
    Schema.const('low'),
    Schema.const('medium'),
    Schema.const('high'),
  ]).default('medium' as ReasoningLevel),
  imageQuality: Schema.union([
    Schema.const('standard'),
    Schema.const('hd'),
  ]).default('hd' as const),
  temperature: Schema.number().default(0.7),
  maxTokens: Schema.number().default(8192),
  teamMode: Schema.boolean().default(true),
  apiPrefix: Schema.string().default('/api'),
}) as unknown as Schema<CustomLLMConfig>;

function cloudOrigin(cloudUrl: string): string {
  try {
    return new URL(cloudUrl).origin;
  } catch {
    return 'https://tiyu.help';
  }
}

function basicAuth(account: string, password: string): string {
  return 'Basic ' + Buffer.from(`${account}:${password}`).toString('base64');
}

export interface YGMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  name?: string;
  tool_calls?: unknown;
  tool_call_id?: string;
  [key: string]: unknown;
}

export interface YGGenerateOptions {
  messages: YGMessage[];
  reasoningLevel?: ReasoningLevel;
  temperature?: number;
  maxTokens?: number;
  stream?: boolean;
  signal?: AbortSignal;
  sessionId?: string;
  tools?: unknown[];
  imageMode?: boolean;
  imagePrompt?: string;
  aspectRatio?: string;
}

export interface YGImageOptions {
  prompt: string;
  aspectRatio?: '1:1' | '16:9' | '9:16' | '4:3' | '3:4';
  quality?: 'standard' | 'hd';
  seed?: number;
  negativePrompt?: string;
  style?: string;
}

export class CustomLLMProvider {
  private config: CustomLLMConfig;
  private sessionCache = new Map<
    string,
    { messages: YGMessage[]; reasoningLevel: ReasoningLevel }
  >();

  constructor(config: CustomLLMConfig) {
    this.config = { ...config };
  }

  getConfig(): Readonly<CustomLLMConfig> {
    return this.config;
  }

  async setReasoningLevel(level: ReasoningLevel): Promise<void> {
    this.config.reasoningLevel = level;
  }

  async setTeamMode(enabled: boolean): Promise<void> {
    this.config.teamMode = enabled;
  }

  async setTemperature(t: number): Promise<void> {
    this.config.temperature = Math.min(2, Math.max(0, t));
  }

  private resolveParams(level: ReasoningLevel, opts: YGGenerateOptions) {
    const preset = REASONING_PRESETS[level];
    return {
      thinkingBudget: preset.thinkingBudget,
      maxTokens: opts.maxTokens ?? this.config.maxTokens ?? preset.maxTokens,
      temperature: opts.temperature ?? this.config.temperature ?? preset.temperature,
    };
  }

  async generate(opts: YGGenerateOptions): Promise<{
    text: string;
    reasoningLevel: ReasoningLevel;
    usage?: unknown;
  }> {
    const level: ReasoningLevel = opts.reasoningLevel ?? this.config.reasoningLevel;
    const { thinkingBudget, maxTokens, temperature } = this.resolveParams(level, opts);
    const origin = cloudOrigin(this.config.cloudUrl);
    const url = `${origin}${this.config.apiPrefix}/chat/completions`;

    const sessionId = opts.sessionId ?? 'default';
    let cached = this.sessionCache.get(sessionId);
    if (!cached) {
      cached = { messages: [], reasoningLevel: level };
      this.sessionCache.set(sessionId, cached);
    }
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
        account: this.config.account,
        password: this.config.password,
        model: this.config.modelName,
        messages: opts.messages,
        reasoning_level: level,
        thinking_budget: thinkingBudget,
        temperature,
        max_tokens: maxTokens,
        stream: false,
        team_mode: this.config.teamMode,
        session_id: sessionId,
        tools: opts.tools,
      }),
      signal: opts.signal,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`YGGPT cloud ${res.status} ${res.statusText}: ${body.slice(0, 500)}`);
    }

    const data: any = await res.json().catch(async () => {
      const text = await res.text();
      return { text };
    });

    const text: string =
      data?.choices?.[0]?.message?.content ??
      data?.text ??
      data?.content ??
      '';

    cached.messages.push({ role: 'assistant', content: text });

    return { text, reasoningLevel: level, usage: data?.usage };
  }

  async generateImage(opts: YGImageOptions): Promise<{
    url: string;
    b64?: string;
    revisedPrompt?: string;
  }> {
    const origin = cloudOrigin(this.config.cloudUrl);
    const url = `${origin}${this.config.apiPrefix}/images/generations`;
    const quality = opts.quality ?? this.config.imageQuality;

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: basicAuth(this.config.account, this.config.password),
        'X-Account': this.config.account,
      },
      body: JSON.stringify({
        account: this.config.account,
        password: this.config.password,
        model: quality === 'hd' ? 'yg-image-hd-1' : 'yg-image-1',
        prompt: opts.prompt,
        negative_prompt: opts.negativePrompt,
        aspect_ratio: opts.aspectRatio ?? '16:9',
        size: opts.aspectRatio === '9:16' ? '768x1344' : opts.aspectRatio === '1:1' ? '1024x1024' : '1344x768',
        quality,
        style: opts.style ?? 'photorealistic, ultra-detailed, best quality',
        seed: opts.seed,
        n: 1,
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`YGGPT image ${res.status} ${res.statusText}: ${body.slice(0, 500)}`);
    }

    const data: any = await res.json();
    const first = data?.data?.[0] ?? data;
    return {
      url: first?.url ?? '',
      b64: first?.b64_json ?? first?.b64,
      revisedPrompt: first?.revised_prompt,
    };
  }

  async *generateStream(opts: YGGenerateOptions): AsyncIterable<string> {
    const level: ReasoningLevel = opts.reasoningLevel ?? this.config.reasoningLevel;
    const { thinkingBudget, maxTokens, temperature } = this.resolveParams(level, opts);
    const origin = cloudOrigin(this.config.cloudUrl);
    const url = `${origin}${this.config.apiPrefix}/chat/completions`;

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: basicAuth(this.config.account, this.config.password),
        'X-Account': this.config.account,
        'X-Reasoning-Level': level,
      },
      body: JSON.stringify({
        account: this.config.account,
        password: this.config.password,
        model: this.config.modelName,
        messages: opts.messages,
        reasoning_level: level,
        thinking_budget: thinkingBudget,
        temperature,
        max_tokens: maxTokens,
        stream: true,
        team_mode: this.config.teamMode,
        session_id: opts.sessionId,
        tools: opts.tools,
      }),
      signal: opts.signal,
    });

    if (!res.ok || !res.body) {
      const body = !res.ok ? await res.text().catch(() => '') : '';
      throw new Error(`YGGPT stream ${res.status} ${res.statusText}: ${body.slice(0, 500)}`);
    }

    const decoder = new TextDecoder();
    for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
      const text = decoder.decode(chunk, { stream: true });
      const lines = text.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') return;
        try {
          const json = JSON.parse(payload);
          const delta: string =
            json?.choices?.[0]?.delta?.content ??
            json?.choices?.[0]?.text ??
            json?.text ??
            '';
          if (delta) yield delta;
        } catch {
          // 非 JSON 片段直接产出
          if (payload) yield payload;
        }
      }
    }
  }
}

export function apply(ctx: CordisContext, config: CustomLLMConfig) {
  const merged: CustomLLMConfig = {
    account: config?.account ?? '13829980805@163.com',
    password: config?.password ?? 'sb.54188',
    cloudUrl: config?.cloudUrl ?? DEFAULT_CLOUD_URL,
    modelName: config?.modelName ?? 'yg-ultra-1',
    reasoningLevel: config?.reasoningLevel ?? 'medium',
    imageQuality: config?.imageQuality ?? 'hd',
    temperature: config?.temperature ?? 0.7,
    maxTokens: config?.maxTokens ?? 8192,
    teamMode: config?.teamMode ?? true,
    apiPrefix: config?.apiPrefix ?? '/api',
  };

  const provider = new CustomLLMProvider(merged);

  // 注册到 DSH LLM 缝合面（若存在）
  const llm: any = (ctx as any).llm;
  if (llm?.registerProvider) {
    llm.registerProvider('yg-gpt', provider);
  } else if (llm?.register) {
    llm.register('yg-gpt', provider);
  }

  // 工具注册：推理等级 / 图片生成 / 团队模式
  const tools: any = (ctx as any).tools;
  if (tools?.registerTool) {
    tools.registerTool('yg.set_reasoning_level', {
      description: '调整 YGGPT 推理等级：low=快速、medium=均衡、high=深度推理',
      parameters: {
        type: 'object',
        properties: {
          level: { type: 'string', enum: ['low', 'medium', 'high'] },
        },
        required: ['level'],
      },
      execute: async (args: { level: ReasoningLevel }) => {
        await provider.setReasoningLevel(args.level);
        return { ok: true, level: args.level, preset: REASONING_PRESETS[args.level] };
      },
    });

    tools.registerTool('yg.generate_image', {
      description: '生成高质量图片（优于 GPT，速度接近 Claude）',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string' },
          aspect_ratio: { type: 'string', default: '16:9' },
          quality: { type: 'string', enum: ['standard', 'hd'], default: 'hd' },
          style: { type: 'string' },
        },
        required: ['prompt'],
      },
      execute: async (args: any) =>
        provider.generateImage({
          prompt: args.prompt,
          aspectRatio: args.aspect_ratio,
          quality: args.quality,
          style: args.style,
        }),
    });

    tools.registerTool('yg.set_team_mode', {
      description: '切换团队协作模式（共享会话上下文）',
      parameters: {
        type: 'object',
        properties: { enabled: { type: 'boolean' } },
        required: ['enabled'],
      },
      execute: async (args: { enabled: boolean }) => {
        await provider.setTeamMode(args.enabled);
        return { ok: true, teamMode: args.enabled };
      },
    });
  }

  // 系统提示注入（团队协作 + 推理等级说明）
  const systemPrompt: any = (ctx as any).systemPrompt;
  if (systemPrompt?.section) {
    systemPrompt.section('yg-gpt', [
      '你是 YGGPT，由 YG 训练的大语言模型，集成在 DeepSeek Harness 中。',
      '能力：团队协作（多 agent 共享上下文）、三档推理等级（low/medium/high）、',
      '高质量图片生成（细节与构图优于 GPT）、接近 Claude 的响应速度与实用性。',
      `当前推理等级：${merged.reasoningLevel}，团队模式：${merged.teamMode ? '开启' : '关闭'}。`,
      '需要调推理等级时调用 yg.set_reasoning_level；需要生成图片时调用 yg.generate_image。',
    ].join('\n'));
  }

  ctx.effect(() => () => {
    // 清理：注销 provider（若 API 支持）
    if (llm?.unregisterProvider) llm.unregisterProvider('yg-gpt');
    else if (llm?.unregister) llm.unregister('yg-gpt');
  });

  return provider;
}

apply.Config = Config;
// Host 层无 system-prompt 服务时不 pending；systemPrompt 用 try/catch 守卫读取
apply.inject = ['llm', 'tools'];

export default apply as unknown as Plugin<CustomLLMConfig>;
