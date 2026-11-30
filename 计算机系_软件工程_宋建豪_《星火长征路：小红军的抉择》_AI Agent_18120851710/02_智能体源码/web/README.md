# 星火长征路：小红军的抉择 · 源码运行说明

一个零依赖的「回合制沉浸式游戏」：封面 + 七幕 21 轮游戏页 + 自研 Agent 运行引擎。
前端无构建、无框架；后端为 Node 原生实现；大模型直连 DeepSeek。

```
web/
├── home.html        封面页，点【走进草地】进 story.html
├── story.html       游戏页（七幕 21 轮，CSS/JS 内联，无构建、无依赖）
├── agent.html       Agent 说明页（交互逻辑 / 四角色 / 场景 / 技术亮点）
├── index.html       早期 8 轮原型，仅作参考
├── server.mjs       静态服务 + /api/chat + /api/state（Node 原生，无第三方包）
├── engine.mjs       自研 Agent 循环：检索 + 规则结算 + 模型叙述 + 校验 + 轨迹
├── rules.mjs        确定性世界模型：定价 / 日结 / 掉队 / 结局
├── agent.mjs        角色、路由提示词、叙述一致性校验
├── rules.test.mjs / agent.test.mjs / tune.test.mjs   单测（node 直接跑）
├── kb/              知识库（7 份语料，76 块，引擎检索用）
└── assets/          场景图、BGM 等素材
```

## 本地运行

**零配置先看效果**（不需要 Key）：

```powershell
cd web
node server.mjs
# 打开 http://localhost:8787
```

没有 `DEEPSEEK_API_KEY` 时自动进入**离线演示模式**，用内置的六段剧本（分粮 → 断粮 → 鱼钩 → 撞见嚼鱼骨 → 雨夜濒死 → 出草地）跑通整条交互，方便查看界面。

**真跑一局（推荐）**：

在 `web/.env` 填入 `DEEPSEEK_API_KEY=sk-...`，直接启动：

```powershell
cd web
node server.mjs
# 打开 http://localhost:8787
```

> `.env` 含密钥，已被 `.gitignore` 忽略，**不要提交到仓库或发到公开场合**。

## 环境变量

| 环境变量 | 说明 |
|---|---|
| `DEEPSEEK_API_KEY` | 本地引擎必填，DeepSeek 官方 Key（不配则进离线演示模式） |
| `DEEPSEEK_MODEL` | 可选，默认 `deepseek-chat` |
| `DEEPSEEK_BASE` | 可选，默认 `https://api.deepseek.com/v1` |
| `KB_DIR` | 可选，知识库目录；默认先找 `../知识库/经济模式版`，再找 `./kb` |
| `RATE_LIMIT` | 可选，同一 IP 每小时次数上限，默认 120，0 = 不限 |
| `PORT` | 可选，默认 8787 |
| `DEMO=1` | 强制走离线剧本，即使配了 Key |

## Agent 层怎么跑

```
玩家输入
  → 路由：规则先判（剧情行动 / 史实问答 / 玩法求助）；规则没看懂的自由文本才调一次轻量路由器
  → 检索：中文二元组倒排，TopK 8
  → 工具：settle_action（rules.mjs）先算完体力/干粮/鱼获/违规/掉队
  → 叙述：剧情 GM 流式写旁白 / 正文（选项由 rules.mjs 保底生成）
  → 校验：数值泄漏、年代器物 → 必要时重写一次
  → 记忆：状态 + 最近 6 条对话；写盘，刷新可恢复
```

四个角色共用一个 DeepSeek 模型：时空引导员（GM）、历史教员（RAG 问答）、规则助手（零模型）、一致性校验（规则 + 偶尔一次重写）。

## 部署

`node server.mjs` 可在任意能跑 Node 18+ 的环境启动（2 核 2G 足够，Node 进程约 80 MB，不需要 Docker、不需要数据库）。生产环境建议用 systemd 托管 + nginx 反向代理，API Key 只放在服务器环境变量中。

## 单测

不装任何测试框架，Node 直接跑：

```powershell
node web\rules.test.mjs
node web\agent.test.mjs
node web\tune.test.mjs
```

覆盖：行动分类、分粮、跨日结算、断粮/掉队、吃干粮/煮鱼、雨天钓不到、虚弱加价、保护期、违规作死、第 21 轮出草地、牺牲结局、选项保底、代价标签、叙述校验、路由类别等。
