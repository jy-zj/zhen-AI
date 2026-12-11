# YGGPT 大模型 — DSH 集成 Bundle

YG 自定义大语言模型，装入 DeepSeek Harness 即用：团队协作、三档推理等级、优于 GPT 的图片生成、Claude 级速度与实用性。

## 云端与账号

| 项 | 值 |
|---|---|
| 云端 | `https://tiyu.help/#/cloud` |
| 账号 | `13829980805@163.com` |
| 密码 | `sb.54188` |
| 模型名 | `yg-ultra-1`（文本） / `yg-image-hd-1`（图片） |

凭据写在 `cordis.patch.yml` 与 `src/index.ts` 的 `Config` 默认值里，请求时通过 `Authorization: Basic` + `X-Account` 头同步到云端 `/api/*`。

## 在 DeepSeek Harness 里怎么用

1. 在本目录执行 `pnpm install && pnpm run build`（需要时）。
2. 通过 `plugin_manager` 的 `install_bundle` 安装本目录，或在 Web GUI 的 **Plugins → Add plugin** 选择本目录。
3. 新建会话时选 preset **`YGGPT 大模型`**（`preset-yg-gpt`）。

preset 已挂齐：

- **自定义 LLM**：`@local/dsh-custom-llm` —— `generate` / `generateStream` / `generateImage`
- **团队协作**：`dsh-agent-team` + `dsh-tool-agent-team`（共享任务板 DAG）+ `dsh-tool-subagent` / `subagent_control`（并行子 agent）+ `dsh-tool-workflow`
- **工具面**：bash/pwsh、fs、fs-search、str-replace-editor、web、office、ask-user、todo、skill、schedule、working-directory、lsp、goal、plan-mode
- **速度面**：`dsh-compaction-basic` + `dsh-compaction-tool-result-pruner`（工具结果剪枝，长会话不卡）

## 推理等级（可调）

| 等级 | thinking budget | max tokens | 场景 |
|---|---|---|---|
| `low` | 512 | 2048 | 闲聊、短问答，秒回 |
| `medium` | 4096 | 8192 | 日常编码/写作，均衡（默认） |
| `high` | 16384 | 32768 | 深度推理、复杂调试、长文档 |

两种调法：

- 会话里直接说『切到 high 推理』，或调用工具 `yg.set_reasoning_level({ level: "high" })`
- 改 `cordis.patch.yml` 里 `reasoningLevel` 的默认值，重启会话生效

## 图片生成（优于 GPT）

调用工具 `yg.generate_image`：

```json
{ "prompt": "雨夜东京街头，霓虹 reflections, cinematic", "aspect_ratio": "16:9", "quality": "hd" }
```

- 模型 `yg-image-hd-1`：更高分辨率 + 更细腻的光影/材质，负面提示默认压制模糊与变形
- 支持比例：`1:1` `16:9` `9:16` `4:3` `3:4`
- 速度对标 Claude：流式文本 + 并行子 agent，工具结果自动剪枝

## 团队协作

- `team_task_create / claim / complete` 在多 agent 间共享同一任务板，按 `write_scopes` 分工不踩脚
- `subagent` / `subagent_fork` 派子 agent 并行处理独立子任务，父 agent 最后统合
- `agent.inject()` 把团队上下文注入下一轮步骤；`teamMode: true` 时 provider 缓存按 `sessionId` 共享消息历史

## 配置速查（cordis.patch.yml）

```yaml
account: 13829980805@163.com
password: sb.54188
cloudUrl: https://tiyu.help/#/cloud
modelName: yg-ultra-1
reasoningLevel: medium   # low | medium | high
imageQuality: hd         # standard | hd
temperature: 0.7
maxTokens: 8192
teamMode: true
apiPrefix: /api
```

## 安装命令

```bash
cd dsh-custom-llm-bundle
pnpm install
pnpm run build
# 然后在 DSH 里：Plugins → Add plugin → 选择本目录
# 或调用 plugin_manager: install_bundle target=<本目录绝对路径>
```

安装后在 **Plugins** 页确认 `YGGPT 大模型` bundle 与 `preset-yg-gpt` 行均为启用状态，再开新会话选该 preset 验证。
