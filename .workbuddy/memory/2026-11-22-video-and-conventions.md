# 2026-11-22

## 演示视频录制
- 交付物：`演示视频/星火长征路：小红军的抉择_演示视频.mp4`（H.264, 1280×800, 约75秒, 9MB）。
- 方式：playwright-core 驱动本机 Chrome，真实操作 `node server.mjs` 的本地页面并录像；ffmpeg 转 MP4。脚本在 `C:\Users\26329\WorkBuddy AI\spaces\2026_11_22_21-05-12\.video-work\record.js`。
- 录制要点（复用时照此配置）：
  - 服务用真实引擎模式启动：`cd web && node server.mjs`（`.env` 已有 DEEPSEEK_API_KEY）；**不要**用 DEMO=1，否则没有真实判定轨迹。
  - 必须跳到 `story.html?judge=1` 才会自动展开「判定轨迹」。注意 home.html 的「进入」按钮在 JS 里硬编码跳 `story.html?from=home`，改 a.href 无效，需在页面加载后显式 goto judge=1，再视情况点 `#enterBtn`。
  - 开场要点击 `#guideSkip` 关掉新手引导层，否则遮挡对话与轨迹。
  - 每轮等 `#choices .choice:not([disabled])` 出现再点下一个；史实提问填 `#say` 后点 `#sendBtn`，不消耗回合。
  - Playwright 录 video 需要专属 ffmpeg：把系统 ffmpeg 复制到 `C:\Users\26329\AppData\Local\ms-playwright\ffmpeg-1013\ffmpeg-win64.exe`。

## 重要约定（用户明确纠正）
- **本项目用户没有使用 Dify**。对外文案/字幕/讲解一律描述为「本地可解释叙事引擎 + 多 Agent 协同 + RAG 史实约束 + 规则确定性结算」，不要提 Dify。项目书里虽保留 Dify 版说明，但实际运行与演示都以 `web/server.mjs` 本地引擎为准。
- 判定轨迹在对话流左侧（不是右侧）；字幕里不要写错方位。

## 完整演示视频（用户追加需求）
- 交付物：`演示视频/星火长征路：小红军的抉择_完整演示.mp4`（H.264+AAC, 1280×800, 74秒, 13MB）。走完 21 轮到「走出草地」结局（标题「金色的鱼钩」、体力20、第7天）。
- 用户要求：不要评委模式（真实对话视角）、完整全程、云希男声旁白、保留游戏 BGM、解说精简、适当加速（原始仅74秒故未加速）。
- 脚本：`record_full.js`（录制+时间点记录）、`make_narration.py`（edge-tts 生成旁白）、`make_audio.py`（BGM分段+旁白+ducking 合成音轨）。
- 关键坑与解法：
  - `roundLabel` 显示的是「第 N 天」不是轮次！轮次要自己计数（分粮=第1轮，之后点一次选项+1）。用错会导致选项组合错乱、断粮死。
  - 走到结局的策略：`posInDay=(roundNo-1)%3`，位置2选「恢复」(选项索引2)、其余选位置0(推进)。纯规则模拟 `simulate.mjs` 验证可到走出草地。
  - 新手引导层会在中途复现！需注入 setInterval 每400ms 自动点 `#guideSkip` 持续关闭，开头关一次不够。
  - Playwright 录像无声，需后期合成音频：记录 BGM 切换时间点（读 `document.body` 的 `data-bgm` 属性）+ 旁白字幕时间点，用 ffmpeg 按时间轴拼接。BGM 三段：main=dawn-of-the-prairie, sad=temple-of-hangzhou, end=the-rice-fields。
  - sidechaincompress 做 ducking 时输出长度跟随侧链，必须先把侧链 `apad` 到完整时长，否则音轨被截断到旁白总长。
  - amix 默认归一化会把音量减半，加 `normalize=0`，最后再 volume 提升+alimiter 限幅。
  - edge-tts 音色 `zh-CN-YunxiNeural`（云希男声），rate `-8%` 更沉稳。

## 完整演示视频 v3（融入智能体交互性展示）
- 用户追加：要通过「自己输入判断」展现智能体交互性；视频可以长一点。
- 三类自由输入（均用输入框 `#say` + `#sendBtn`，逐字 type 展示“人在打字”）：
  - 史实问答(RAG) 第3轮前：「《金色的鱼钩》发生在哪段时间？老班长有真实原型吗？」→ 历史教员/RAG（不消耗回合，固定等待约10s 展示回答）。
  - 自由行动(让食) 第10轮：「我把干粮掰一半，悄悄塞给旁边的病号小郑」→ 规则路由·把吃的让给别人（food-1）。
  - 逆天改命(防出戏) 第18轮：「我从口袋里掏出打火机，点燃一堆干草取暖」→ 拿了这个年代没有的东西（warn+1, hp-8）。
- 决策：插这两次非常规动作后仍能到走出草地（用 `simulate2.mjs` 验证，结局 round21、触发回光 secondWind hp35、warn1）。
- 最终交付：`演示视频/星火长征路：小红军的抉择_完整演示.mp4`（H.264+AAC, 1280×800, 112.9秒/约1分53秒, 20MB）。8段旁白（含3段交互解说），BGM三段随状态切换，音量 mean -29.6dB。
- 史实问答第一版走了「LLM 兜底路由」（措辞问题）。用户要求重录 → 换成验证过的原句「《金色的鱼钩》这个故事发生在哪段时间？有真实的历史原型吗？」，判定轨迹正确显示「历史教员 · 史实问答」。**这个原句是稳定命中历史教员的写法，以后复用。**
- v4 最终交付（覆盖旧版）：`演示视频/星火长征路：小红军的抉择_完整演示.mp4`（H.264+AAC, 1280×800, 120.7秒/约2分钟, 22MB）。三类交互齐全、判定轨迹标签正确、走到走出草地结局、BGM+旁白同步。
