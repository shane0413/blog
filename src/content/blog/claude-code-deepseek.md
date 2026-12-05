---
title: 把 Claude Code 接到 DeepSeek：一份省钱配置笔记
description: Claude Code 官方模型不便宜，DeepSeek 客户端又有额度限制。DeepSeek 已经提供 Anthropic 兼容接口，这篇把配置、模型映射、能力边界和踩坑点讲清楚。
heroImage: ../../assets/covers/claude-deepseek-cover.webp
pubDate: 2026-12-03
updatedDate: 2026-12-03
category: 工具
tags:
  - Claude Code
  - DeepSeek
  - AI 编程
  - Anthropic API
  - 教程
---

Claude Code 是 Anthropic 的终端编程 agent。它能在项目里读文件、改代码、跑命令，适合那种“我不想一条条贴报错，你自己去看”的场景。

问题也很现实：

- Claude Code 的官方模型按 token 计费，长上下文、多轮工具调用一叠加，成本会明显上来；
- DeepSeek 的网页端和客户端有额度与限流，重度使用会碰到天花板；
- 但 DeepSeek 的 **API** 是另一套按量计费的东西，而且它已经官方支持 Anthropic API 格式。

所以，可以把 Claude Code 的请求指向 DeepSeek。不是“免费”，而是换一种计费方式：你付 DeepSeek API 的钱，不再按 Anthropic 官方模型的价格走。

这篇把配置和边界写清楚。

## 先确认：官方支持，不是野路子

DeepSeek 官方文档里有一页 “使用 Anthropic API”，明确给出：

- Base URL：`https://api.deepseek.com/anthropic`
- 认证：`x-api-key` 或 `Authorization: Bearer`
- 支持 Messages API 的常用字段、流式输出、工具调用、部分图片输入
- 也提供了 Claude Code 的接入指南

也就是说，Claude Code 以为自己在跟 Anthropic API 说话，实际对面是 DeepSeek。只要协议兼容，工具循环就能跑。

## 配置：环境变量就够了

### 1. 拿 API Key

去 DeepSeek 开放平台创建 API Key：

```text
https://platform.deepseek.com/api_keys
```

这个 Key 是给 API 用的，不是网页客户端的登录密码。不要提交到仓库，也不要写进前端代码。

### 2. macOS / Linux

官方 Claude Code 接入指南给出的变量如下：

```bash
export ANTHROPIC_BASE_URL="https://api.deepseek.com/anthropic"
export ANTHROPIC_AUTH_TOKEN="<你的 DeepSeek API Key>"

export ANTHROPIC_MODEL="deepseek-flash[1m]"
export ANTHROPIC_DEFAULT_OPUS_MODEL="deepseek-flash[1m]"
export ANTHROPIC_DEFAULT_SONNET_MODEL="deepseek-flash[1m]"
export ANTHROPIC_DEFAULT_HAIKU_MODEL="deepseek-flash"
export CLAUDE_CODE_SUBAGENT_MODEL="deepseek-flash"

export CLAUDE_CODE_EFFORT_LEVEL="max"
export CLAUDE_CODE_AUTO_COMPACT_WINDOW="786432"
```

然后进入项目目录：

```bash
cd /path/to/your-project
claude
```

### 3. Windows PowerShell

```powershell
$env:ANTHROPIC_BASE_URL="https://api.deepseek.com/anthropic"
$env:ANTHROPIC_AUTH_TOKEN="<你的 DeepSeek API Key>"

$env:ANTHROPIC_MODEL="deepseek-flash[1m]"
$env:ANTHROPIC_DEFAULT_OPUS_MODEL="deepseek-flash[1m]"
$env:ANTHROPIC_DEFAULT_SONNET_MODEL="deepseek-flash[1m]"
$env:ANTHROPIC_DEFAULT_HAIKU_MODEL="deepseek-flash"
$env:CLAUDE_CODE_SUBAGENT_MODEL="deepseek-flash"

$env:CLAUDE_CODE_EFFORT_LEVEL="max"
$env:CLAUDE_CODE_AUTO_COMPACT_WINDOW="786432"
```

这些变量只对当前终端会话生效。想长期使用，可以写进 `~/.zshrc`、`~/.bashrc` 或 PowerShell 的 profile，但要确认那台机器是你自己的，别把 Key 带进共享环境。

## 模型是怎么映射的

DeepSeek 的 Anthropic 兼容层会把 Claude 的模型名映射到自己的模型：

| Claude Code 里的名字 | 实际模型 | 说明 |
| --- | --- | --- |
| `claude-opus*` | `deepseek-v4-pro` | 按 V4 Pro 价格计费 |
| `claude-sonnet*` | `deepseek-flash` | 日常任务 |
| `claude-haiku*` | `deepseek-flash` | 轻量任务 |
| `deepseek-flash[1m]` | `deepseek-flash` 的 1M 上下文版本 | 主模型可以用这个 |

官方指南里有一个细节：主模型和 Opus/Sonnet 变量用 `deepseek-flash[1m]`，Haiku 和子 agent 用 `deepseek-flash`。不要把所有变量都写成同一个名字，照指南来最稳。

另外，不以 `claude` 开头、又不在支持列表里的模型名会返回 400。所以不要随便填一个“看起来像”的名字。

## 能做什么，不能做什么

从官方文档看，常用能力是支持的：

- `messages`、流式输出、`system`、`stop_sequences`、`temperature`
- 工具调用、工具结果、deferred tool loading
- `deepseek-flash` 的图片输入
- 服务端 web search / 读取 URL 工具

但有几条边界要知道：

- `container`、`mcp_servers`、`service_tier`、`top_k`、`cache_control`、`citations` 等字段会被忽略；
- `deepseek-v4-pro` 不支持图片，会返回 `[Unsupported Image]`；
- `deepseek-flash` 的 assistant 消息里带图片会返回 400；
- thinking 模式下 temperature 固定为 `1.0`，`budget_tokens` 会被忽略；
- 某些 thinking 条件下，`tool_choice: "tool"` / `"any"` 可能返回 400；
- 官方还提醒：在 Claude Code / OpenCode 的某些主 agent thinking 请求里，实际 `max_tokens` 可能被提高，不能把它当作严格上限。

这些不是“不能用了”，而是**不要假设它和 Anthropic 官方模型完全一致**。涉及 Anthropic 专有缓存、service tier、容器、服务端 MCP 的功能，先在测试项目里跑一遍。

## 适合谁

**适合：**

- 日常改代码、写脚本、读项目、跑测试；
- 想把 Claude Code 当终端 agent 用，但不想长期按官方模型价格付费；
- 已经习惯 Claude Code 的交互，不想换编辑器或插件；
- 能接受“兼容层不是 100% 等价”，愿意看官方文档和报错。

**不太适合：**

- 需要 Anthropic 官方模型最强推理、缓存或特定企业功能的场景；
- 对稳定性要求极高、不能接受第三方兼容层变化的生产环境；
- 把 API Key 到处乱放、没有成本监控习惯的人。

## 省钱的小习惯

1. **日常用 flash，难题再切 pro。** 大部分改文件、跑命令的任务不需要最重的模型。
2. **控制上下文。** 不要把整个仓库一次性塞进去；用 `CLAUDE.md` 写项目约定，让 agent 少猜。
3. **把自动压缩打开。** 官方指南里的 `CLAUDE_CODE_AUTO_COMPACT_WINDOW` 就是干这个的。
4. **给 API Key 单独记账。** 在 DeepSeek 平台看用量，别等账单出来才发现。
5. **不要把密钥写进仓库。** 环境变量、本地 `.env`、系统钥匙串，选一个；提交前检查 `.gitignore`。
6. **先小项目试。** 兼容层的模型名、字段支持会变，正式用之前先在测试仓库跑一轮。

## 最后

Claude Code 的价值在于“agent 工作流”，不一定要绑死在某一家模型上。DeepSeek 官方提供 Anthropic 兼容接口之后，至少在“日常写代码”这个场景里，多了一个更便宜的选择。

但省钱的前提是知道边界：它不是 Anthropic 官方模型的完全替代品，API 也不是免费。把它当成一个可切换的后端，按任务选模型，才是比较稳的用法。

<div class="doc-cards">
  <a class="doc-card" href="https://api-docs.deepseek.com/zh-cn/guides/anthropic_api/" target="_blank" rel="noreferrer">
    <strong>DeepSeek：使用 Anthropic API</strong>
    <span>Base URL、认证、模型映射、支持与忽略的字段。</span>
    <em>api-docs.deepseek.com</em>
  </a>
  <a class="doc-card" href="https://api-docs.deepseek.com/zh-cn/quick_start/agent_integrations/claude_code" target="_blank" rel="noreferrer">
    <strong>DeepSeek：接入 Claude Code</strong>
    <span>官方环境变量、安装步骤和模型配置。</span>
    <em>api-docs.deepseek.com</em>
  </a>
  <a class="doc-card" href="https://platform.deepseek.com/api_keys" target="_blank" rel="noreferrer">
    <strong>DeepSeek 开放平台</strong>
    <span>创建 API Key、查看用量和计费。</span>
    <em>platform.deepseek.com</em>
  </a>
  <a class="doc-card" href="https://code.claude.com/docs/en/overview" target="_blank" rel="noreferrer">
    <strong>Claude Code 官方文档</strong>
    <span>安装、命令和项目配置的参考。</span>
    <em>code.claude.com</em>
  </a>
</div>

> 本文写于 2026 年 12 月。DeepSeek 的兼容接口、模型名和 Claude Code 的变量都可能更新，配置前请以官方文档为准。
