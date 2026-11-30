// 本地推理引擎：关键词检索（经济索引 RAG）+ 确定性规则结算 + DeepSeek 叙述
// 数值全部由 rules.mjs 先算完，模型只写旁白/正文/选项，所以刷新、重试、换模型都不会漂。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  INITIAL,
  TOTAL_ROUNDS,
  classify,
  resolve,
  normalizeState,
  normalizeOptions,
  stripCost,
  renderOptions,
  statusLine,
  dayLine,
  endingBlock,
  fallbackEnding,
  dayOf
} from "./rules.mjs";
import {
  ROLES,
  validateNarration,
  isRepairable,
  buildRepairPrompt,
  ROUTER_PROMPT,
  normalizeRoute
} from "./agent.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

const KB_FILES = [
  "A1_史实QA_关键词版.md",
  "A2_时空卡片版.md",
  "B1_老班长语料_关键词版.md",
  "B2_濒死与口语_关键词版.md",
  "C1_草地环境_关键词版.md",
  "C2_战地医疗_关键词版.md",
  "D1_七天七夜_剧情锚点_关键词版.md"
];

const HISTORY_TURNS = 6;
const TOP_K = 8;
const LLM_TIMEOUT_MS = Number(process.env.DEEPSEEK_TIMEOUT_MS || 60000);

// 流式叙述温度：正文靠 few-shot 定文风，低一点更克制，减少偶发跑偏/话痨。
// 提为导出常量，便于离线测试锁定，防止后续误调回高值。
export const NARRATION_TEMPERATURE = 0.6;

/* ---------------- 知识库：切块 + 倒排 ---------------- */

function resolveKbDir(explicit) {
  const candidates = [
    explicit,
    process.env.KB_DIR,
    path.join(here, "..", "知识库", "经济模式版"),
    path.join(here, "kb")
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) return dir;
  }
  return "";
}

// 中文取二元组，拉丁/数字整词；单个汉字才保留单字
function tokens(text) {
  const out = [];
  String(text || "")
    .toLowerCase()
    .split(/[^\p{Script=Han}a-z0-9]+/u)
    .filter(Boolean)
    .forEach((part) => {
      if (/[a-z0-9]/.test(part)) {
        if (part.length >= 2) out.push(part);
        return;
      }
      const chars = [...part];
      if (chars.length === 1) out.push(chars[0]);
      for (let i = 0; i < chars.length - 1; i += 1) out.push(chars[i] + chars[i + 1]);
    });
  return out;
}

function addTokens(map, text, weight) {
  tokens(text).forEach((t) => {
    map.set(t, Math.min(3, (map.get(t) || 0) + weight));
  });
}

function loadKb(explicitDir) {
  const dir = resolveKbDir(explicitDir);
  const chunks = [];
  if (!dir) return { chunks, dir: "" };

  for (const file of KB_FILES) {
    const full = path.join(dir, file);
    if (!fs.existsSync(full)) continue;
    const text = fs.readFileSync(full, "utf8").replace(/\r/g, "");

    // 按二级标题切分知识块
    text.split(/\n(?=##\s)/).forEach((block) => {
      const body = block.trim();
      if (!body) return;
      const heading = (body.match(/^##\s+(.+)/) || [, ""])[1].trim();
      if (!heading) return;
      const kwLine = (body.match(/【关键词】(.+)/) || [, ""])[1].trim();
      const askLine = (body.match(/【问法】(.+)/) || [, ""])[1].trim();
      const keywords = kwLine.split(/\s+/).filter((x) => x.length >= 2);

      const index = new Map();
      addTokens(index, heading, 3);
      addTokens(index, kwLine, 3);
      addTokens(index, askLine, 2);
      addTokens(index, body, 1);

      chunks.push({ file, heading, keywords, body, tokens: index });
    });
  }
  return { chunks, dir };
}

function retrieve(kb, query) {
  const qText = String(query || "");
  const qTokens = [...new Set(tokens(qText))];
  const scored = kb.chunks.map((chunk) => {
    let score = 0;
    qTokens.forEach((t) => { score += chunk.tokens.get(t) || 0; });
    chunk.keywords.forEach((k) => { if (qText.includes(k)) score += 8; });
    return { chunk, score };
  });

  scored.sort((a, b) => b.score - a.score);
  let picked = scored.filter((s) => s.score > 0).slice(0, TOP_K).map((s) => s.chunk);

  // 一个字都没命中时给一块默认背景，避免提示词里出现空资料
  if (!picked.length) {
    const fallback = kb.chunks.filter((c) => /七天|草地|行程|沼泽/.test(c.heading)).slice(0, 2);
    picked = fallback.length ? fallback : kb.chunks.slice(0, 2);
  }
  return picked;
}

function contextOf(chunks) {
  return chunks
    .map((c, i) => {
      const body = c.body.length > 700 ? c.body.slice(0, 700) + "…" : c.body;
      return `【资料 ${i + 1} · ${c.heading}】\n${body}`;
    })
    .join("\n\n");
}

/* ---------------- 场景与提示词 ---------------- */

const SCENE_BEATS = [
  { no: "出发前夜", name: "毛儿盖", beat: "指导员把三个病号交给老班长，发下三份青稞面；今晚要决定怎么分。" },
  { no: "第 1 天", name: "进草地", beat: "踩泥沼、结组探路、有人陷进泥潭、夜里生火烤衣。" },
  { no: "第 2 天", name: "断粮", beat: "青稞面见底、挖野菜试毒、煮皮带。" },
  { no: "第 3 天", name: "弯钩", beat: "发现水塘有鱼、拆绑腿搓线、把缝衣针弯成钩、第一锅鱼汤和他那句“吃过了”。" },
  { no: "第 4 天", name: "鱼汤", beat: "鱼不够分、小李病重、小梁撞见老班长嚼草根和鱼骨头。" },
  { no: "第 5 天", name: "夜雨", beat: "低温风雨、夜盲迷路、鱼钓不上来、有人走不动。" },
  { no: "第 6 天", name: "失联", beat: "与前队拉开距离，必须往北赶，老班长倒下。" },
  { no: "第 7 天", name: "弥留", beat: "他拒绝最后一口汤，把鱼钩交给小梁，让他答应走出去。" },
  { no: "终幕", name: "出草地", beat: "草变硬，前面有队伍留下的痕迹；活着走到这里，给结局。" }
];

function sceneOf(round) {
  if (round >= TOTAL_ROUNDS) return SCENE_BEATS[SCENE_BEATS.length - 1];
  return SCENE_BEATS[Math.min(7, dayOf(round))];
}

const CATEGORY_LABEL = {
  opening: "分粮",
  march: "赶路",
  probe: "探路",
  carry: "背着人走",
  fish: "钓鱼",
  forage: "找吃的",
  fire: "生火",
  care: "照顾病号",
  talk: "说话",
  rest: "休息",
  eat_food: "吃干粮",
  eat_fish: "喝鱼汤",
  share: "把吃的让给别人",
  negative: "不肯走",
  risky: "拿出了这个年代没有的东西",
  sacrifice: "选择留下"
};

const fmt = (n) => (n > 0 ? `+${n}` : String(n));

function traceSources(chunks) {
  return (chunks || []).slice(0, 3).map((c) => `${c.file.replace(/\.md$/, "")} / ${c.heading}`);
}

function traceState(s) {
  return { hp: Math.round(s.hp), food: s.food, fish: s.fish, warn: s.warn, lag: s.lag, round: s.round };
}

function traceOptions(options) {
  return (options || []).map((o) => ({
    label: o.label,
    tag: o.tag,
    category: o.category,
    source: o.source || "model"
  }));
}

function optionStrings(options) {
  return (options || []).map((o) => `${o.label}（${o.tag}）`);
}

// 取上一轮叙述的旁白首行，喂给提示词做“换意象开头”的对照。
// history 里 assistant 内容是“旁白\n\n正文”，第一行即旁白；只取短句开头。
export function lastNarrationOf(history) {
  for (let i = (history || []).length - 1; i >= 0; i--) {
    const msg = history[i];
    if (!msg || msg.role !== "assistant") continue;
    const line = String(msg.content || "").split(/\n/).map((x) => x.trim()).find(Boolean);
    if (line) return line.slice(0, 40);
  }
  return "";
}

export function buildNarratorPrompt({ prev, result, text, chunks, lastOptions, lastNarration }) {
  const s = result.state;
  const day = dayOf(s.round);
  const dayText = day ? `第 ${day} 天` : "出发前夜";
  const scene = sceneOf(s.round);
  const report = (result.dayReport || []).map((x) => `${x.label} ${fmt(x.value)}`).join("；");
  const notes = (result.notes || []).filter(Boolean);
  const avoid = (lastOptions || []).length
    ? `\n上一轮给过的选项，不要重复：${lastOptions.map((o) => o.label).join("、")}`
    : "";
  const endingNote = result.ending
    ? `\n本轮触发结局【${result.ending}】：旁白留空，正文 30 字以内收束，不要给选项。${result.ending === "牺牲" ? "“你”是留下来的小梁，把鱼钩留给老班长他们；不是老班长牺牲——老班长是被留下的人之一，用“他”指代。" : ""}\n收束示例（就两三句、30 字以内，不要写完整场景或大段对话）："你坐下去，草叶没过肩膀。前面的人没有回头。"`
    : "";
  const avoidOpening = lastNarration
    ? `\n8. 上一轮旁白开头是“${lastNarration}”。本轮开头不要再用“风/暮色”或任何相同意象；换一个感官入口——声音（脚印的泥响、呼吸、铅桶磕碰）、气味（潮气、烟味、药味）或手上的触觉（绑腿的粗糙、水草的凉），从这句给的具体东西写起。`
    : "";

  return `你是《星火长征路：小红军的抉择·七天七夜》的叙述者。数值已经由系统结算完毕，你只写这一轮发生了什么，绝对不能改动任何数值、轮次或结局。

【本轮结算·不可更改】
玩家行动：${text}
行动类型：${CATEGORY_LABEL[result.category] || result.category}
体力：${prev.hp} → ${s.hp}（${fmt(result.effect.hp)}）
干粮：${prev.food} → ${s.food}${result.effect.food ? `（${fmt(result.effect.food)}）` : ""}
鱼获：${prev.fish} → ${s.fish}${result.fishGain ? `（钓上 ${result.fishGain} 条）` : ""}
违规：${prev.warn} → ${s.warn}${result.effect.warn ? "（+1，历史红线）" : ""}
掉队：${prev.lag} → ${s.lag}/3
轮次：${prev.round} → ${s.round}（${dayText}）
${report ? `日结：${report}` : ""}
${notes.length ? `系统提示：${notes.join("；")}` : ""}${endingNote}

【场景】${scene.no} · ${scene.name}：${scene.beat}
【本轮资料】
${contextOf(chunks)}

【人物·视角】
玩家是 14 岁的小红军小梁，病号之一，跟着炊事班长老班长、病号小周（高烧）、小郑（腿伤）、卫生员小李（第 4 天起病）往北走。
老班长四十上下，说话短、朴实，称玩家“小梁”；他隐瞒自己没吃东西，把鱼汤让给病号。小李只讲当时能做的事：包扎、固定、止血、保暖、后送。
叙述里的“你”永远是玩家小梁，不是老班长——绝不能把老班长的动作、身世或牺牲写成“你”做的。老班长是“你”身边另一个人，用“他”指代；牺牲结局里留下的是“你”（小梁），不是老班长。

【写作要求】
1. 旁白 ≤30 字，只写环境与后果，不评价、不教导。
2. 正文两三句，写清：这一轮发生了什么、玩家付出了什么代价、一个具体细节（声音/气味/动作/对话）。必须和结算一致：体力降就写腿沉、喘、手抖；吃到东西就写吞咽、胃里发热；钓到鱼就写钩上的鱼；掉队就写前队远了。只写景不写后果，算不合格。
3. 不要写具体数值，不要写“体力值”，不要输出【】状态行。
4. 老班长第 19 轮起每次说话不超过 15 字，大量省略号。
5. 不得出现课本与知识库以外的器物、药品、地名（搪瓷缸、罐头、手电、青霉素）；老班长不会得救，规定事件不能跳过。
6. 选项 3 条，每条 ≤14 字，第一人称动作。三条必须属于**不同的行动方向**（例如：往前走 / 照顾某人 / 省下吃的 / 停下休息 / 开口发问 / 探路——任取三个不同方向），禁止三条只是同一件事的措辞变体（反例：“三份匀开”“自己留一份”“多留半份”这三条都是“怎么分面”一种方向，算不合格）；要能反映当前场景里真实存在的具体物件或人物（水塘、鱼钩、青稞面、草鞋、绑腿、小周、老班长），但不要三条都围着同一件东西打转；不要带（-N体）这类代价，系统会加；不要给知识问答类选项。${avoid}
7. 不要复用上一轮写过的比喻和身体感受；换声音、气味、手上的动作来写代价，让每一轮的细节都不一样。${avoidOpening}

【输出示例·体力下降的赶路回合】
{"旁白":"泥水在草墩间咕嘟冒泡，前队的脚印半截埋进泥里。","正文":"你踩着草墩往前挪，草鞋一陷，凉水没过脚踝。腿沉得几乎抬不起来，喘了两口才跟上老班长。他没回头，只把绑腿的一头递过来。","选项":["蹚水往前探路","扶一把身边的小周","靠着草墩喘口气"]}

只输出 JSON，不要代码块、不要解释：
{"旁白":"一句环境描写，30 字内","正文":"两三句","选项":["...","...","..."]}`;
}

export function buildNarratorTextPrompt({ prev, result, text, chunks, lastNarration }) {
  const s = result.state;
  const day = dayOf(s.round);
  const dayText = day ? `第 ${day} 天` : "出发前夜";
  const scene = sceneOf(s.round);
  const report = (result.dayReport || []).map((x) => `${x.label} ${fmt(x.value)}`).join("；");
  const notes = (result.notes || []).filter(Boolean);
  const endingNote = result.ending
    ? `\n本轮触发结局【${result.ending}】：旁白可以省略，正文 30 字以内收束，不要给选项。${result.ending === "牺牲" ? "“你”是留下来的小梁，把鱼钩留给老班长他们；不是老班长牺牲——老班长是被留下的人之一，用“他”指代。" : ""}\n收束示例（就两三句、30 字以内，不要写完整场景或大段对话）："你坐下去，草叶没过肩膀。前面的人没有回头。"`
    : "";
  const avoidOpening = lastNarration
    ? `\n7. 上一轮旁白开头是“${lastNarration}”。本轮开头不要再用“风/暮色”或任何相同意象；换一个感官入口——声音（脚印的泥响、呼吸、铅桶磕碰）、气味（潮气、烟味、药味）或手上的触觉（绑腿的粗糙、水草的凉），从这句给的具体东西写起。`
    : "";

  return `你是《星火长征路：小红军的抉择·七天七夜》的叙述者。数值已经由系统结算完毕，你只写这一轮发生了什么，绝对不能改动任何数值、轮次或结局。

【本轮结算·不可更改】
玩家行动：${text}
行动类型：${CATEGORY_LABEL[result.category] || result.category}
体力：${prev.hp} → ${s.hp}（${fmt(result.effect.hp)}）
干粮：${prev.food} → ${s.food}${result.effect.food ? `（${fmt(result.effect.food)}）` : ""}
鱼获：${prev.fish} → ${s.fish}${result.fishGain ? `（钓上 ${result.fishGain} 条）` : ""}
违规：${prev.warn} → ${s.warn}${result.effect.warn ? "（+1，历史红线）" : ""}
掉队：${prev.lag} → ${s.lag}/3
轮次：${prev.round} → ${s.round}（${dayText}）
${report ? `日结：${report}` : ""}
${notes.length ? `系统提示：${notes.join("；")}` : ""}${endingNote}

【场景】${scene.no} · ${scene.name}：${scene.beat}
【本轮资料】
${contextOf(chunks)}

【人物·视角】
玩家是 14 岁的小红军小梁，病号之一，跟着炊事班长老班长、病号小周（高烧）、小郑（腿伤）、卫生员小李（第 4 天起病）往北走。
老班长四十上下，说话短、朴实，称玩家“小梁”；他隐瞒自己没吃东西，把鱼汤让给病号。
叙述里的“你”永远是玩家小梁，不是老班长——绝不能把老班长的动作、身世或牺牲写成“你”做的。老班长是“你”身边另一个人，用“他”指代。

【写作要求】
1. 第一行写一句旁白（≤30 字），只写环境与后果，不评价、不教导。
2. 空一行，写正文两三句：这一轮发生了什么、玩家付出了什么代价、一个具体细节（声音/气味/动作/对话）。必须和结算一致：体力降就写腿沉、喘、手抖；吃到东西就写吞咽、胃里发热。
3. 不写具体数值，不写“体力值”，不输出【】状态行，不写选项。
4. 老班长第 19 轮起每次说话不超过 15 字，大量省略号。
5. 不得出现课本与知识库以外的器物、药品、地名（搪瓷缸、罐头、手电、青霉素）；老班长不会得救，规定事件不能跳过。
6. 不要复用上一轮写过的比喻和身体感受；换声音、气味、手上的动作来写代价，让每一轮的细节都不一样。${avoidOpening}

【输出示例·体力下降的赶路回合】
泥水在草墩间咕嘟冒泡，前队的脚印半截埋进泥里。

你踩着草墩往前挪，草鞋一陷，凉水没过脚踝。腿沉得几乎抬不起来，喘了两口才跟上老班长。他没回头，只把绑腿的一头递过来。

只输出旁白和正文，不要 JSON、不要标题、不要解释。`;
}

// 流式叙述失败时的兜底：数值已经结算，不能让玩家卡在“半死”状态
function fallbackNarration(result) {
  const scene = sceneOf(result.state.round);
  const beat = String((scene && scene.beat) || "草甸上的风一直没停").split("；")[0];
  const label = CATEGORY_LABEL[result.category] || "这一段";
  return `${beat}。\n\n${label}之后，你跟着队伍继续往前，泥水一声声漫过鞋帮。`;
}

export function buildQuestionPrompt(query, chunks) {
  return `你是《星火长征路：小红军的抉择》的历史教员，只回答玩家的问题，不推进剧情、不写动作、不结算数值。

玩家问题：${query}
【资料】
${contextOf(chunks)}

要求：
- 2—4 句，直接回答；有依据的写出资料标题作为出处；没有依据就写“知识库未确认”。
- 不编造具体到日的天气、鱼群数量、伤亡数字、药材库存。
- 不用现代网络用语，不写与问题无关的剧情。
只输出 JSON：{"正文":"..."}`;
}

const HELP_TEXT = `【玩法】
每一轮选一个行动，系统按行动类型结算体力、干粮、鱼获、违规和掉队。选项后面的（-6体）就是真实代价，括号里的小箭头是结算后的体力。
- 吃一份干粮 +10 体力，煮一条鱼 +8；干粮一共 3 份，鱼隔天会坏。
- 每天至少赶两段路；一天少于两段记一次掉队，掉队 3 次就再也追不上队伍。
- 体力低于 35 会虚弱，赶路、探路、钓鱼、找吃的都多耗 2 点。
- 违规 3 次判作死；第 21 轮活着走到就是走出草地；第 19 轮后选择留下是另一种结局。`;

/* ---------------- 解析 ---------------- */

export function extractJson(text) {
  const raw = String(text || "");
  const start = raw.indexOf("{");
  if (start === -1) return {};
  const tail = raw.slice(start);
  let depth = 0;
  for (let i = 0; i < tail.length; i += 1) {
    if (tail[i] === "{") depth += 1;
    else if (tail[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(tail.slice(0, i + 1));
        } catch {
          break;
        }
      }
    }
  }
  let candidate = tail;
  while (candidate) {
    try {
      return JSON.parse(candidate);
    } catch {
      const pos = candidate.lastIndexOf("}");
      if (pos === -1) break;
      candidate = candidate.slice(0, pos);
    }
  }
  return {};
}

function pick(data, ...keys) {
  for (const k of keys) {
    const v = data[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

function clean(text) {
  return String(text || "")
    .replace(/```[a-z]*/gi, "")
    .replace(/```/g, "")
    .replace(/^\s*【[^】]*】.*$/gm, "")
    .trim();
}

/* ---------------- 会话存储 ---------------- */

function storePath() {
  return process.env.ENGINE_STORE || path.join(here, ".engine-store.json");
}

function loadStore() {
  try {
    const raw = fs.readFileSync(storePath(), "utf8");
    const obj = JSON.parse(raw);
    return new Map(Object.entries(obj).slice(-200));
  } catch {
    return new Map();
  }
}

function saveStore(map) {
  try {
    const obj = Object.fromEntries([...map.entries()].slice(-200));
    fs.writeFileSync(storePath(), JSON.stringify(obj));
  } catch {
    /* 磁盘不可写就只留内存，游戏照样能玩 */
  }
}

/* ---------------- 引擎 ---------------- */

export function createEngine(options = {}) {
  const apiKey = options.apiKey || process.env.DEEPSEEK_API_KEY || "";
  const base = (options.base || process.env.DEEPSEEK_BASE || "https://api.deepseek.com/v1").replace(/\/+$/, "");
  const model = options.model || process.env.DEEPSEEK_MODEL || "deepseek-chat";

  const kb = loadKb(options.kbDir);
  const store = loadStore();
  let saveTimer = null;

  function scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveStore(store);
    }, 800);
  }

  function newId() {
    return "local-" + Math.random().toString(36).slice(2, 10);
  }

  async function complete(messages, { jsonMode = true, temperature = 0.45, maxTokens = 500 } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
    try {
      const payload = { model, messages, temperature, max_tokens: maxTokens };
      if (jsonMode) payload.response_format = { type: "json_object" };
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      if (!res.ok) {
        const detail = (await res.text().catch(() => "")).slice(0, 200);
        throw new Error(`模型接口 ${res.status}${detail ? "：" + detail : ""}`);
      }
      const json = await res.json();
      const choice = (json.choices && json.choices[0]) || {};
      const content = (choice.message && choice.message.content) || "";
      if (!String(content).trim()) {
        console.log(`[engine] 空完成 finish=${choice.finish_reason} usage=${JSON.stringify(json.usage || {})}`);
      }
      return content;
    } catch (err) {
      if (err && err.name === "AbortError") throw new Error("模型接口超时");
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  // 流式叙述：DeepSeek 的 OpenAI 兼容流，边收边吐；只写旁白/正文纯文本，不再包 JSON
  async function completeStream(messages, { temperature = NARRATION_TEMPERATURE, maxTokens = 320 } = {}, onDelta) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
    try {
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, stream: true }),
        signal: controller.signal
      });
      if (!res.ok) {
        const detail = (await res.text().catch(() => "")).slice(0, 200);
        throw new Error(`模型接口 ${res.status}${detail ? "：" + detail : ""}`);
      }
      if (!res.body) throw new Error("模型没有返回流");

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let carry = "";
      let full = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        carry += decoder.decode(value, { stream: true });
        const lines = carry.split("\n");
        carry = lines.pop();
        for (const line of lines) {
          const s = line.trim();
          if (!s.startsWith("data:")) continue;
          const payload = s.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          let j;
          try { j = JSON.parse(payload); } catch { continue; }
          const choice = (j.choices && j.choices[0]) || {};
          const delta = (choice.delta && choice.delta.content) || "";
          if (delta) {
            full += delta;
            if (onDelta) onDelta(delta);
          }
        }
      }
      // 推理类模型（如 deepseek-reasoner / flash）会把大量 token 花在 reasoning_content 上，
      // content 可能整段为空。这里不能静默返回空让上层走固定兜底文案，否则玩家每次看到的
      // 都是同一句话。content 为空时抛错，由调用方（chat 里的 catch）决定是否重试/兜底。
      if (!full.trim()) throw new Error("模型流式返回空正文（可能是推理模型把 token 全用在思考上）");
      return full;
    } catch (err) {
      if (err && err.name === "AbortError") throw new Error("模型接口超时");
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  // 规则路由器没命中时，用一次极短的模型调用兜底；只在这类模糊输入上多花一次
  async function routeAction(text) {    try {
      const raw = await complete(
        [
          { role: "system", content: ROUTER_PROMPT },
          { role: "user", content: text }
        ],
        { temperature: 0.1, maxTokens: 60 }
      );
      const data = extractJson(raw);
      const category = normalizeRoute(data);
      if (category) {
        return { category, reason: String(data.reason || "").slice(0, 30) };
      }
    } catch (err) {
      console.log(`[router] 失败，按 talk 处理：${err.message}`);
    }
    return null;
  }

  function withStatusAndOptions(answer, state, options) {
    return [answer, statusLine(state), options.length ? `【参考行动】${renderOptions(options)}` : ""]
      .filter(Boolean)
      .join("\n\n");
  }

  async function chat({ query, conversationId, stream = false, onMeta, onDelta }) {
    const text = String(query || "").trim();
    if (!text) throw new Error("空的行动");

    let conv = conversationId && store.has(conversationId) ? conversationId : "";
    if (!conv) conv = newId();

    const entry = store.get(conv) || {
      state: normalizeState(INITIAL),
      history: [],
      options: [],
      ended: ""
    };
    entry.state = normalizeState(entry.state);
    entry.history = Array.isArray(entry.history) ? entry.history : [];
    entry.options = Array.isArray(entry.options)
      ? entry.options.map((o) => ({ ...o, label: stripCost(o.label) }))
      : [];

    const prev = entry.state;
    const matched = entry.options.find(
      (o) => o.label === text || text === `${o.label}（${o.tag}）`
    );
    let intent = matched
      ? { kind: "action", category: matched.category, source: "option" }
      : classify(text);
    let router = null;

    if (entry.ended) {
      return {
        answer: `本局已经结束（${entry.ended}）。刷新页面重新开始。`,
        conversationId: conv,
        kind: entry.ended,
        trace: null
      };
    }

    if (intent.kind === "meta") {
      return {
        answer: withStatusAndOptions(HELP_TEXT, prev, entry.options),
        conversationId: conv,
        kind: "",
        trace: {
          route: "玩法求助",
          role: ROLES.helper,
          sources: [],
          router: null,
          tool: null,
          validation: { ok: true, issues: [], repaired: false },
          options: traceOptions(entry.options),
          note: "规则助手直接回答，不调用模型、不推进剧情",
          model
        }
      };
    }

    if (intent.kind === "question") {
      const chunks = retrieve(kb, text);
      const raw = await complete(
        [
          { role: "system", content: buildQuestionPrompt(text, chunks) },
          { role: "user", content: text }
        ],
        { temperature: 0.2, maxTokens: 400 }
      );
      const data = extractJson(raw);
      let body = clean(pick(data, "正文", "回答", "内容"));
      if (!body) body = clean(raw);
      if (!body) body = "知识库未确认。";
      return {
        answer: withStatusAndOptions(body, prev, entry.options),
        conversationId: conv,
        kind: "",
        trace: {
          route: "史实问答",
          role: ROLES.teacher,
          sources: traceSources(chunks),
          router: null,
          tool: null,
          validation: { ok: true, issues: [], repaired: false },
          options: traceOptions(entry.options),
          note: "RAG 回答，不推进剧情、不结算数值",
          model
        }
      };
    }

    // 规则命中就不调模型；只有“规则没看懂”的自由文本才走一次轻量路由
    // 第一轮未分粮时，任何行动话都会走分粮结算，不必再问路由，否则会误判成赶路/闲聊
    const opening = !prev.opened && prev.round === 1 && intent.kind === "action";
    if (!matched && !opening && intent.kind === "action" && intent.source === "fallback" && text.length >= 4) {
      const routed = await routeAction(text);
      if (routed) {
        intent = { kind: "action", category: routed.category, source: "llm" };
        router = routed;
      }
    }

    const result = resolve(prev, text, matched ? { option: matched } : { category: intent.category });
    // 检索时把这一轮的场景词也带进去，行动回合更容易召回到剧情锚点和草地环境
    const scene = sceneOf(prev.round);
    const chunks = retrieve(kb, `${text} ${scene.name} ${scene.beat}`);
    const lastNarration = lastNarrationOf(entry.history);
    const sys = buildNarratorPrompt({
      prev,
      result,
      text,
      chunks,
      lastOptions: entry.options,
      lastNarration
    });
    const messages = [
      { role: "system", content: sys },
      ...entry.history.slice(-HISTORY_TURNS),
      { role: "user", content: text }
    ];

    // 两段式流式：规则先结算 + 选项先下发，模型只流式写旁白/正文。
    // 数值已经落账，叙述失败也只会退回兜底文案，不会把玩家卡住。
    if (stream) {
      const options = result.ending ? [] : normalizeOptions([], result.state, entry.options);
      const dayReport = result.dayReport && result.dayReport.length
        ? { title: `第 ${result.beforeDay} 天结束`, items: result.dayReport }
        : null;
      const trace = {
        route: matched ? "选项行动" : intent.source === "llm" ? "LLM 兜底路由" : "规则路由",
        role: ROLES.gm,
        sources: traceSources(chunks),
        router: router ? { category: router.category, reason: router.reason } : null,
        tool: {
          name: "settle_action",
          action: CATEGORY_LABEL[result.category] || result.category,
          before: traceState(result.before),
          after: traceState(result.state),
          deltas: {
            hp: result.effect.hp || 0,
            food: result.effect.food || 0,
            fish: (result.effect.fish || 0) + (result.fishGain || 0),
            warn: result.effect.warn || 0,
            lag: result.effect.lag || 0
          },
          dayReport: result.dayReport || [],
          notes: result.notes || []
        },
        validation: { ok: true, issues: [], repaired: false },
        options: traceOptions(options),
        note: "流式叙述；选项由规则保底",
        model
      };

      entry.state = result.state;
      entry.options = options;
      entry.ended = result.ending || "";
      store.set(conv, entry);
      scheduleSave();

      if (onMeta) {
        onMeta({
          event: "meta",
          trace,
          state: traceState(result.state),
          options: optionStrings(options),
          dayReport,
          ending: result.ending || "",
          conversation_id: conv
        });
      }

      const streamMessages = [
        { role: "system", content: buildNarratorTextPrompt({ prev, result, text, chunks, lastNarration }) },
        ...entry.history.slice(-HISTORY_TURNS),
        { role: "user", content: text }
      ];

      let body = "";
      try {
        body = await completeStream(
          streamMessages,
          { temperature: NARRATION_TEMPERATURE, maxTokens: result.ending ? 180 : 320 },
          onDelta
        );
      } catch (err) {
        console.log(`[stream] 叙述失败：${err.message}`);
        // 先做一次非流式重试（JSON 模式、明确要正文），避免直接落到固定兜底文案。
        // 兜底文案是写死的，玩家每次看到同一句会以为是“回复重复/没反应”。
        try {
          const retryRaw = await complete(
            [
              { role: "system", content: buildNarratorPrompt({ prev, result, text, chunks, lastNarration }) },
              { role: "user", content: text }
            ],
            { temperature: NARRATION_TEMPERATURE, maxTokens: 360 }
          );
          const parsed = extractJson(retryRaw);
          body = clean(pick(parsed, "正文", "内容", "叙事", "故事", "回答"));
          if (!body && retryRaw && !retryRaw.includes("{") && retryRaw.trim().length > 10) {
            body = clean(retryRaw);
          }
          if (body) console.log(`[stream] 非流式重试成功，正文 ${[...body].length} 字`);
        } catch (retryErr) {
          console.log(`[stream] 非流式重试也失败：${retryErr.message}`);
        }
        if (!body) body = result.ending ? fallbackEnding(result.ending) : fallbackNarration(result);
      }

      body = clean(body);
      if (!body) body = result.ending ? fallbackEnding(result.ending) : fallbackNarration(result);
      // 极少数模型会无视“不要 JSON”的指令；能解出正文就解
      if (/^\s*\{/.test(body)) {
        const parsed = extractJson(body);
        const fromJson = clean(pick(parsed, "正文", "内容", "叙事", "故事", "回答"));
        if (fromJson) body = fromJson;
      }

      // 流式正文已逐字吐给前端，事后用兜底覆盖会造成文字突然跳变（玩家先看到模型内容、
      // 又被替换成固定文案）。所以这里只把校验结果记进 trace 供观测，不替换 body。
      // 内容约束主要靠提示词（few-shot + 字数/器物要求）在生成时守住。
      const validation = validateNarration({ narration: "", body, category: result.category });
      if (!result.ending && !validation.ok) {
        console.log(`[stream] 校验提示（不覆盖正文）：${validation.issues.join("；")}，正文${[...body].length}字`);
      }
      trace.validation = { ok: validation.ok, issues: validation.issues, repaired: false };

      if (!result.ending) {
        entry.history.push({ role: "user", content: text });
        entry.history.push({ role: "assistant", content: body });
        entry.history = entry.history.slice(-HISTORY_TURNS);
      }
      store.set(conv, entry);
      scheduleSave();

      return {
        answer: body,
        conversationId: conv,
        kind: result.ending || "",
        trace,
        streamed: true,
        state: traceState(result.state),
        options: optionStrings(options),
        dayReport,
        ending: result.ending || ""
      };
    }

    let raw = "";
    try {
      raw = await complete(messages);
    } catch (err) {
      // 结局的数值已经定了，网络抖一下也不能把玩家卡在“半死”状态
      if (!result.ending) throw err;
      console.log(`[engine] 结局叙述失败，用兜底文案：${err.message}`);
    }

    let data = extractJson(raw);
    let narration = clean(pick(data, "旁白", "环境", "场景"));
    let body = clean(pick(data, "正文", "内容", "叙事", "故事", "回答"));

    // 模型偶尔不按 JSON 来，整段就是正文，别浪费一次重试
    if (!body && !result.ending && raw && !raw.includes("{") && raw.trim().length > 10) {
      body = clean(raw);
    }

    if (!body && !result.ending) {
      console.log(`[engine] 空正文，重试一次。raw=${JSON.stringify(String(raw).slice(0, 160))}`);
      const retry = messages.concat([
        { role: "assistant", content: "　" },
        {
          role: "user",
          content:
            "只输出 JSON。正文至少两句，写清这一轮发生了什么、付出什么代价；选项 3 条，不带代价括号。"
        }
      ]);
      raw = await complete(retry, { temperature: 0.7 });
      data = extractJson(raw);
      narration = clean(pick(data, "旁白", "环境", "场景"));
      body = clean(pick(data, "正文", "内容", "叙事", "故事", "回答"));
      if (!body && raw && !raw.includes("{") && raw.trim().length > 10) body = clean(raw);
    }

    if (!body && result.ending) body = fallbackEnding(result.ending);
    if (!body) throw new Error("模型没有给出正文，请重试");

    // 一致性校验：数值/状态行漏进叙述、非违规回合出现现代器物，就重写一次
    let validation = validateNarration({ narration, body, category: result.category });
    if (!result.ending && !validation.ok && isRepairable(validation.issues)) {
      try {
        const repairRaw = await complete(
          [
            { role: "system", content: buildRepairPrompt(validation.issues) },
            {
              role: "user",
              content: `上一轮旁白：${narration}\n上一轮正文：${body}`
            }
          ],
          { temperature: 0.4, maxTokens: 350 }
        );
        const rd = extractJson(repairRaw);
        const rn = clean(pick(rd, "旁白", "环境", "场景"));
        const rb = clean(pick(rd, "正文", "内容", "叙事", "故事", "回答"));
        if (rb) {
          narration = rn || narration;
          body = rb;
          validation = validateNarration({ narration, body, category: result.category });
          validation.repaired = true;
        }
      } catch (err) {
        console.log(`[critic] 重写失败，保留原文：${err.message}`);
      }
    }

    let options = [];
    if (!result.ending) {
      let rawOptions = data["选项"];
      if (typeof rawOptions === "string") rawOptions = rawOptions.split(/[｜|、,，]/);
      options = normalizeOptions(rawOptions, result.state, entry.options);
    }

    const trace = {
      route: matched ? "选项行动" : intent.source === "llm" ? "LLM 兜底路由" : "规则路由",
      role: ROLES.gm,
      sources: traceSources(chunks),
      router: router ? { category: router.category, reason: router.reason } : null,
      tool: {
        name: "settle_action",
        action: CATEGORY_LABEL[result.category] || result.category,
        before: traceState(result.before),
        after: traceState(result.state),
        deltas: {
          hp: result.effect.hp || 0,
          food: result.effect.food || 0,
          fish: (result.effect.fish || 0) + (result.fishGain || 0),
          warn: result.effect.warn || 0,
          lag: result.effect.lag || 0
        },
        dayReport: result.dayReport || [],
        notes: result.notes || []
      },
      validation: { ok: validation.ok, issues: validation.issues, repaired: !!validation.repaired },
      options: traceOptions(options),
      note: result.ending ? `触发结局：${result.ending}` : "",
      model
    };

    entry.state = result.state;
    entry.options = options;
    entry.ended = result.ending || "";

    if (!result.ending) {
      entry.history.push({ role: "user", content: text });
      entry.history.push({
        role: "assistant",
        content: [narration, body].filter(Boolean).join("\n")
      });
      entry.history = entry.history.slice(-HISTORY_TURNS);
    }

    store.set(conv, entry);
    scheduleSave();

    if (result.ending) {
      return {
        answer: endingBlock(result.ending, body, result.state),
        conversationId: conv,
        kind: result.ending,
        trace
      };
    }

    const parts = [];
    if (narration) parts.push(narration);
    if (body) parts.push(body);
    if (result.dayReport && result.dayReport.length) {
      parts.push(dayLine(result.beforeDay, result.dayReport));
    }
    parts.push(statusLine(result.state));
    if (options.length) parts.push(`【参考行动】${renderOptions(options)}`);

    return {
      answer: parts.join("\n\n"),
      conversationId: conv,
      kind: "",
      trace
    };
  }

  return {
    chat,
    // 刷新页面后恢复 HUD / 选项，避免“界面 100、后台第 5 轮”的错位
    stateOf(conversationId) {
      if (!conversationId || !store.has(conversationId)) return null;
      const entry = store.get(conversationId);
      const s = normalizeState(entry.state);
      return {
        state: traceState(s),
        options: entry.options || [],
        ended: entry.ended || ""
      };
    },
    // 调试检索用：/api/health 之外，也可在 node 里直接看命中哪几块
    search(query) {
      return retrieve(kb, query).map((c) => ({ file: c.file, heading: c.heading }));
    },
    stats() {
      return {
        kbDir: kb.dir,
        chunks: kb.chunks.length,
        conversations: store.size,
        model,
        base,
        rules: "v4"
      };
    }
  };
}
