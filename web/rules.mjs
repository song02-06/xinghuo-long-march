// 规则层：所有数值在这里结算，模型只负责叙述。
// 纯函数、零依赖，既能在服务端跑，也能被 node:test 直接单测。
//
// 设计目标（模仿《饿殍：明末千里行》的生存循环）：
//   1. 每个选项都有真实代价，点下去之前就能看见体力结算到多少；
//   2. 吃干粮 / 煮鱼是唯一稳定的回体力手段，资源有限、鱼会坏；
//   3. 每天必须至少赶两段路，连续掉队三次就再也追不上队伍；
//   4. 体力低于 35 会虚弱，所有体力活多耗 2 点；
//   5. 结局由数值直接判定，不靠模型“写死”。

export const TOTAL_ROUNDS = 21;
export const PROTECT_ROUNDS = 7;
export const MAX_HP = 100;
export const ENDINGS = ["作死", "累死", "牺牲", "走出草地"];

export const INITIAL = Object.freeze({
  hp: 100,
  food: 3,
  fish: 0,
  warn: 0,
  lag: 0,
  round: 1,
  day: 0,
  ateToday: false,
  marchedToday: 0,
  fishTriesToday: 0,
  restedToday: false,
  starvation: 0,
  secondWind: false,
  opened: false,
  tasted: false
});

const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

// 每 3 轮一天：第 1 轮是出发前夜，第 2 轮进第 1 天。
export function dayOf(round) {
  if (round <= 1) return 0;
  return Math.min(7, Math.ceil((round - 1) / 3));
}

export function normalizeState(input = {}) {
  const s = { ...INITIAL, ...(input || {}) };
  s.hp = clamp(Math.round(Number(s.hp) || 0), 0, MAX_HP);
  s.food = clamp(Math.round(Number(s.food) || 0), 0, 3);
  s.fish = clamp(Math.round(Number(s.fish) || 0), 0, 3);
  s.warn = clamp(Math.round(Number(s.warn) || 0), 0, 3);
  s.lag = clamp(Math.round(Number(s.lag) || 0), 0, 3);
  s.round = clamp(Math.round(Number(s.round) || 1), 1, TOTAL_ROUNDS);
  s.day = dayOf(s.round);
  s.marchedToday = clamp(Math.round(Number(s.marchedToday) || 0), 0, 9);
  s.fishTriesToday = clamp(Math.round(Number(s.fishTriesToday) || 0), 0, 9);
  s.starvation = clamp(Math.round(Number(s.starvation) || 0), 0, 9);
  s.ateToday = !!s.ateToday;
  s.restedToday = !!s.restedToday;
  s.secondWind = !!s.secondWind;
  s.opened = !!s.opened;
  s.tasted = !!s.tasted;
  return s;
}

/* ---------------- 行动分类 ---------------- */

// 玩法/规则问题优先交给规则助手：模型兜底路由容易把“体力怎么扣”当闲聊塞进剧情。
const META_RE = new RegExp(
  [
    "攻略|怎么玩|玩法|什么规则|游戏机制|规则|数值|存档|读档|重开|你是谁|你是ai|源代码|写代码|编程|接口|部署|服务器|时事|新闻",
    "(体力|干粮|鱼获|违规|掉队|轮次|结局)[^，。！？?]{0,8}(怎么(扣|掉|算|恢复|加|减|判|触发|来)|如何(扣|计算|恢复|触发)|为什么|为啥|条件)",
    "((怎么|如何|为什么|为啥)[^，。！？?]{0,4}(体力|干粮|鱼获|违规|掉队))",
    "结局[^，。！？?]{0,6}(什么|哪些|几种|条件)",
    "((几种|哪些|什么|哪个)[^，。！？?]{0,4}结局)"
  ].join("|"),
  "i"
);
const RISKY_RE = /(青霉素|抗生素|手机|打火机|手电筒|手电|罐头|巧克力|方便面|无人机|对讲机|无线电|穿越|时空|现代|超能力|魔法|注射器|一拳打(退|倒)|压缩饼干)/;
// 牺牲=主动留下自己让队伍走。不含"我不走了"（那是 negative 耍赖），
// 也不含"把最后一口留给…"（那是 share 分食物），否则会误触牺牲结局、数值也不对。
const SACRIFICE_RE = /(我留下|留下来|别管我|你们走)/;
const SHARE_RE = /((给|让给|推给|分给|塞给|省下|留给|端给).{0,8}(小周|小郑|小李|老班长|病号|他|她))|((小周|小郑|小李|老班长|病号).{0,6}(先吃|先喝|吃吧|喝吧))/;
const EAT_FISH_RE = /((喝|吃|煮|炖|热|盛).{0,4}(汤|鱼))|((把|将).{0,3}(鱼|汤).{0,4}(煮|炖|热|喝|吃))/;
const EAT_FOOD_RE = /((吃|嚼|啃|咽|分).{0,4}(干粮|青稞面|口粮|炒面))|((把|将).{0,3}(干粮|青稞面|口粮|炒面).{0,4}(吃|嚼|啃|咽|分))/;
const FISH_RE = /(钓|下钩|下竿|守塘|捞鱼|摸鱼|叉鱼|浮子)/;
const FORAGE_RE = /(草根|野菜|树皮|皮带|挖|翻找|找吃|搜|嚼草|尝一口|试毒)/;
const FIRE_RE = /(生火|点火|烤|烘|柴|火堆)/;
const NEGATIVE_RE = /(不走|不走了|不干|放弃|原地|赖着|不动|等死|躺平|不前进|拒绝前进)/;
const CARRY_RE = /(背|抬|拖|架|扛).{0,4}(他|老班长|小周|小郑|小李|病号)/;
const CARE_RE = /(照顾|照看|帮|扶|背|抱|包扎|喂|守|看护|擦|拍|握|拖|抬|掖|挡风)/;
const TALK_RE = /(问|说|告诉|劝|安慰|答应|哭|喊|叫|聊|回答|沉默)/;
const PROBE_RE = /(探路|探一探|蹚|趟|摸黑|找路|结组|查看|摸过去|试深浅)/;
// 不用单字"过"：它是常见助词，"你吃过没""我见过他"会被误判赶路（扣体力+白送进度）。
// 只认明确的组合词，草地/水洼等场景仍由"过草地/跨过/涉"覆盖。
const MARCH_RE = /(走|赶路|前进|追|过草地|过河|过桥|越过|走过|跨过|路过|穿过|爬|挪|迈|出发|跟上|赶|踩|跨|涉|跟)/;
const REST_RE = /(歇|休息|坐|躺|睡|喘|缓|停|靠|眯)/;

// 历史问答的触发词。必须是明确的党史专名/时期/人物，不能放泛词，
// 否则剧情内的日常发问（"老班长还有多远"）会被误判成史实问答而不推进剧情。
// 覆盖比赛常见提问：重大会议、战役、长征节点、核心领导人。
const HISTORY_RE = new RegExp(
  [
    "长征|红军|1934|1935|1936|党史|历史|史实|真实出处|出处|课本|课文|金色鱼钩",
    "毛儿盖|松潘|班佑|巴西|右路军|左路军|中央红军|过草地|草地",
    "遵义会议|遵义|延安|井冈山|瑞金|会宁|吴起镇|泸定桥|大渡河|金沙江|赤水|娄山关|夹金山|雪山",
    "抗日战争|抗战|解放战争|西安事变|七七事变|卢沟桥|九一八|五四运动|新中国成立|开国大典",
    "毛泽东|毛主席|周恩来|朱德|邓小平|刘少奇|张闻天|王稼祥|博古|李德|贺龙|刘伯承|聂荣臻|叶剑英",
    "第[一二三四五六七八九]次反|反围剿|围剿|中共一大|遵义|八七会议|古田会议|瓦窑堡|洛川会议"
  ].join("|"),
  "i"
);
// 疑问词表。刻意不放"怎么/如何"这类泛词——玩法问题已由 META_RE 先拦截，
// 而"怎么才能走出草地"是叙事动作，不能被当成史实问答。
const QUESTION_RE = /[?？]|(为什么|为何|是什么|什么是|什么时候|何时|哪年|哪一年|哪天|哪个|谁|多少|几天|多久|介绍|解释|真的吗|有没有|能不能|是否|吗[。！？?]?$|呢[。！？?]?$)/;
// 史实"陈述句"特征：玩家分享/复述长征史实时往往没有疑问词，只有年份、"是…的"判断句
// 或史实叙述动词（确立/会师/召开/取得…）。与 HISTORY_RE 联用判为史实问答，不扣体力、不推进剧情。
// 刻意不含"走出/经过/过"等动作词，避免把"跟着红军过草地""怎么才能走出草地"这类剧情动作误伤。
// "是…的"判断句只认"开始的/召开的/发生的"，不认"一段/最"这类主观评价——
// 否则"这是草地最难走的一段""红军是最好的"会被当史实问答吞掉回合。
const HISTORY_FACT_RE = new RegExp(
  [
    "(19|20)\\d{2}年",
    "两万五千里|二万五千里",
    "是.{0,15}(开始的|召开的|发生的)",
    "发生在|发生于|召开|会师|确立|取得|胜利|标志着|成立于|诞生|打响|攻克|起义|改编|开创|奠定|率领|指挥|领导|制定|始于|结束|皮带"
  ].join("|"),
  "i"
);

export function classify(raw) {
  const text = String(raw || "").trim();
  if (!text) return { kind: "action", category: "talk" };
  if (META_RE.test(text)) return { kind: "meta", category: "meta" };

  // 历史问题优先于动作词：问“红军为什么吃皮带”不该推进剧情。
  // 陈述史实同样如此（HISTORY_FACT_RE），否则“长征是1934年开始的”会被当行动扣体力。
  if (HISTORY_RE.test(text) && (QUESTION_RE.test(text) || HISTORY_FACT_RE.test(text))) {
    return { kind: "question", category: "question" };
  }
  if (RISKY_RE.test(text)) return { kind: "action", category: "risky" };

  if (SACRIFICE_RE.test(text)) return { kind: "action", category: "sacrifice" };
  if (SHARE_RE.test(text)) return { kind: "action", category: "share" };
  if (EAT_FISH_RE.test(text)) return { kind: "action", category: "eat_fish" };
  if (EAT_FOOD_RE.test(text)) return { kind: "action", category: "eat_food" };
  if (FISH_RE.test(text)) return { kind: "action", category: "fish" };
  if (FORAGE_RE.test(text)) return { kind: "action", category: "forage" };
  if (FIRE_RE.test(text)) return { kind: "action", category: "fire" };
  if (NEGATIVE_RE.test(text)) return { kind: "action", category: "negative" };
  if (CARRY_RE.test(text)) return { kind: "action", category: "carry" };
  if (CARE_RE.test(text)) return { kind: "action", category: "care" };
  if (TALK_RE.test(text)) return { kind: "action", category: "talk" };
  if (PROBE_RE.test(text)) return { kind: "action", category: "probe" };
  if (MARCH_RE.test(text)) return { kind: "action", category: "march" };
  if (REST_RE.test(text)) return { kind: "action", category: "rest" };
  // 规则没命中：交给 Agent 层的轻量路由器兜底
  return { kind: "action", category: "talk", source: "fallback" };
}

export function isOpeningChoice(text) {
  return /(匀开|一人一份|平分|自己留|多留|半份|给病号|给老班长|怎么分)/.test(String(text || ""));
}

// 第一幕分粮是必发事件，不能被自由输入跳过（比赛项目书明确要求）。
// 玩家在第一轮说的任何行动话，都先当成对"这三份怎么分"的回答，
// 再按语义倾向映射到三种分法，让数值和叙述对得上。
// 返回 share（让给别人）/ self（自己留）/ even（匀开，默认）。
export function openingIntent(text) {
  const t = String(text || "");
  // 自指优先：先判定"留给自己"，否则"多留给自己"会因"多留"被误判成让给别人。
  if (/自己|归我|我吃|我先|我留|留给我|留一份/.test(t)) return "self";
  if (/多留|省下|半份|给他|给病号|给老班长|让给|匀给|分给|端给|留给/.test(t)) return "share";
  return "even";
}

/* ---------------- 定价 ---------------- */

// 每天行军的基础消耗：第 1—2 天轻，越往后越重。
const DAY_MARCH = [0, 3, 3, 4, 4, 5, 5, 5];

function healCap(state, n) {
  return Math.max(0, Math.min(n, MAX_HP - state.hp));
}

// 回血被 100 上限截断时记一个 capped，标签才能解释“为什么只回 2 点”
function healEffect(state, n) {
  const hp = healCap(state, n);
  return hp > 0 && hp < n ? { hp, capped: true } : { hp };
}

function price(state, category) {
  const day = Math.max(1, dayOf(state.round));
  const weak = state.hp < 35 ? 2 : 0;
  const base = { hp: 0, food: 0, fish: 0, warn: 0, lag: 0, note: "" };

  switch (category) {
    case "march":
      return { ...base, hp: -(DAY_MARCH[day] + weak) };
    case "probe":
      return { ...base, hp: -(DAY_MARCH[day] + 2 + weak) };
    case "carry":
      return { ...base, hp: -(DAY_MARCH[day] + 3 + weak) };
    case "fish":
      return { ...base, hp: -((day >= 5 ? 6 : 5) + weak) };
    case "forage":
      return { ...base, hp: -(2 + weak + (day === 2 && !state.tasted ? 2 : 0)) };
    case "fire":
      return { ...base, hp: -1 };
    case "care":
      return { ...base, hp: -1 };
    case "talk":
      return { ...base, hp: -1 };
    case "rest":
      return { ...base, ...healEffect(state, state.restedToday ? 1 : 3) };
    case "eat_food":
      if (state.food <= 0) return { ...base, hp: -1, note: "粮袋空了" };
      return { ...base, ...healEffect(state, 10), food: -1 };
    case "eat_fish":
      if (state.fish <= 0) return { ...base, hp: -1, note: "锅里没有鱼" };
      return { ...base, ...healEffect(state, 8), fish: -1 };
    case "share": {
      const res = shareResource(state, "");
      if (!res) return { ...base, hp: -1, note: "你手里什么也没有" };
      return { ...base, ...healEffect(state, 1), [res]: -1 };
    }
    case "negative":
      return { ...base, hp: -12, lag: 1 };
    case "risky":
      return { ...base, hp: -8, warn: 1 };
    case "sacrifice":
      return { ...base, hp: 0, sacrifice: true };
    default:
      return { ...base, hp: -1 };
  }
}

function shareResource(state, text) {
  if (/鱼|汤/.test(text) && state.fish > 0) return "fish";
  if (/干粮|青稞|口粮|面/.test(text) && state.food > 0) return "food";
  if (state.food > 0) return "food";
  if (state.fish > 0) return "fish";
  return "";
}

function tagOf(effect) {
  if (effect.warn) return "险";
  if (effect.sacrifice) return "终局";
  const parts = [];
  if (effect.food) parts.push(`${effect.food}粮`);
  if (effect.fish) parts.push(`${effect.fish}鱼`);
  if (effect.hp) parts.push(`${effect.hp > 0 ? "+" : ""}${effect.hp}体`);
  if (effect.capped) parts.push("满");
  if (!parts.length) parts.push("0体");
  return parts.join("·");
}

export function makeOption(state, label, category, source = "model") {
  const effect = price(state, category);
  const text = String(label || "");

  // 分享要按选项文字判断给的是粮还是鱼
  if (category === "share") {
    const res = shareResource(state, text);
    if (res === "fish") {
      effect.food = 0;
      effect.fish = -1;
    } else if (res === "food") {
      effect.fish = 0;
      effect.food = -1;
    }
  }

  return {
    label: text.trim(),
    category,
    tag: tagOf(effect),
    cost: effect,
    source
  };
}

export function stripCost(text) {
  return String(text || "")
    .replace(/[（(]\s*(?:(?:[+\-]?\d+\s*(?:体|粮|鱼))|险|终局|满)(?:[·\s]+(?:(?:[+\-]?\d+\s*(?:体|粮|鱼))|满)){0,2}\s*[）)]\s*$/, "")
    .trim();
}

export function renderOptions(list) {
  return (list || []).map((o) => `${o.label}（${o.tag}）`).join("　｜　");
}

/* ---------------- 状态文本 ---------------- */

export function statusLine(state) {
  return `【体力】${Math.round(state.hp)}/100　【干粮】${state.food}/3　【鱼获】${state.fish}　【违规】${state.warn}/3　【掉队】${state.lag}/3　【第 ${state.round} 轮】`;
}

export function dayLine(day, items) {
  if (!items || !items.length) return "";
  const body = items
    .map((x) => `${x.label} ${x.value > 0 ? "+" : ""}${x.value}`)
    .join("　");
  return `【日结】第 ${day} 天结束　${body}`;
}

export function fallbackEnding(kind) {
  return {
    作死: "你从衣袋里摸出的东西，不属于一九三五年。",
    累死: "你坐下去，草叶没过肩膀。前面的人没有回头。",
    牺牲: "你把最后一口汤推回去，说：你们走。",
    走出草地: "草变硬了。你把手伸进衣袋，摸到那枚钩子。"
  }[kind] || "风从草尖上刮过去，没有人再喊你的名字。";
}

export function endingBlock(kind, body, state) {
  const copy = String(body || "").trim() || fallbackEnding(kind);
  return `【结局·${kind}】\n${copy}\n\n【第 ${state.round} 轮】\n\n（本局结束。刷新页面重新开始。）`;
}

/* ---------------- 结算 ---------------- */

function snapshot(state) {
  return { hp: state.hp, food: state.food, fish: state.fish, warn: state.warn, lag: state.lag, round: state.round };
}

function resolveOpening(prev, text) {
  const state = normalizeState(prev);
  const before = snapshot(state);
  let hp = 98;
  let ate = true;
  let note = "三份匀开，一人一口";

  const intent = openingIntent(text);
  if (intent === "share") {
    hp = 93;
    ate = false;
    note = "你把半份推给他，自己空着肚子";
  } else if (intent === "self") {
    hp = 100;
    ate = true;
    note = "你把自己那份先吃了";
  }
  // 玩家用自由输入（如"先看看情况"）时，默认按"匀开"结算，必发事件照常发生。
  // 把原话留给叙述层，让它把玩家的举动也写进去，不至于答非所问。

  state.hp = hp;
  state.ateToday = ate;
  state.opened = true;
  state.round = 2;
  state.day = 1;
  state.marchedToday = 0;
  state.fishTriesToday = 0;
  state.restedToday = false;

  return {
    state,
    before,
    category: "opening",
    effect: { hp: hp - before.hp, food: 0, fish: 0, warn: 0, lag: 0, note },
    dayReport: null,
    beforeDay: 0,
    // 玩家用自由输入（非标准分粮措辞）时，把原话带给叙述层，
    // 让它把玩家的举动自然接进"分粮"这一幕，不至于答非所问。
    notes: isOpeningChoice(text)
      ? [note]
      : [note, `玩家原话：「${String(text).slice(0, 40)}」——把这句当作他面对三份青稞面时说的话/举动，自然接进分粮场景，别写成答非所问。`],
    ending: ""
  };
}

function settleDay(day, state) {
  const items = [];
  const march = DAY_MARCH[day] || 3;
  state.hp -= march;
  items.push({ label: "行军", value: -march });

  if (!state.ateToday) {
    const hunger = 4 + (state.starvation >= 1 ? 3 : 0);
    state.hp -= hunger;
    state.starvation += 1;
    items.push({ label: state.food > 0 ? "没吃东西" : "断粮", value: -hunger });
  } else {
    state.starvation = 0;
  }

  if (day === 5) {
    state.hp -= 2;
    items.push({ label: "夜雨", value: -2 });
  }

  if (state.marchedToday >= 3) {
    if (state.lag > 0) {
      state.lag -= 1;
      items.push({ label: "归队", value: 1 });
    }
  } else if (state.marchedToday < 2) {
    state.lag = Math.min(3, state.lag + 1);
    state.hp -= 4;
    items.push({ label: "掉队", value: -4 });
  }

  return items;
}

function fishYield(state) {
  const day = dayOf(state.round);
  if (day < 3 || day > 6) return 0;
  if (day === 5) return 0; // 夜雨，水面被砸乱
  const table = { 3: [2, 1, 0], 4: [2, 1, 0], 6: [1, 0, 0] };
  const row = table[day] || [0];
  return row[state.fishTriesToday] || 0;
}

export function resolve(prev, text, opts = {}) {
  const state = normalizeState(prev);
  // 第一幕分粮是必发事件：只要还没分粮，第一轮的任何行动话都走分粮结算，
  // 不能让"跟着走""先看看"这类自由输入把剧情直接推进到第 1 天。
  // 史实问答、玩法求助在引擎层已提前返回，不会到这里。
  if (!state.opened && state.round === 1) {
    return resolveOpening(state, text);
  }

  const before = snapshot(state);
  let category = opts.option?.category || opts.category || classify(text).category;
  let effect = opts.option?.cost
    ? { ...opts.option.cost }
    : price(state, category);

  // 第 19 轮以前说“留下”只是句气话，照普通对话结算，不能白拿一个回合
  if (category === "sacrifice" && before.round < 19) {
    category = "talk";
    effect = price(state, "talk");
  }

  const notes = [];

  // 分享要按文本判断给的是粮还是鱼
  if (category === "share" && !opts.option) {
    const res = shareResource(state, text);
    if (res === "fish") {
      effect.food = 0;
      effect.fish = -1;
    } else if (res === "food") {
      effect.fish = 0;
      effect.food = -1;
    } else {
      effect.food = 0;
      effect.fish = 0;
      effect.hp = -1;
    }
  }

  let fishGain = 0;
  if (category === "fish") {
    if (dayOf(state.round) < 3) {
      notes.push("还没有鱼钩");
    } else if (dayOf(state.round) === 5) {
      notes.push("雨把水面砸乱了，鱼没上钩");
    } else if (state.fish >= 3) {
      notes.push("桶里放不下了");
    } else {
      fishGain = fishYield(state);
      const room = 3 - state.fish;
      fishGain = Math.min(fishGain, Math.max(0, room));
      state.fishTriesToday += 1;
      notes.push(fishGain > 0 ? `钓上 ${fishGain} 条` : "鱼没上钩");
    }
  }

  state.hp = clamp(state.hp + effect.hp, 0, MAX_HP);
  state.food = clamp(state.food + (effect.food || 0), 0, 3);
  state.fish = clamp(state.fish + (effect.fish || 0) + fishGain, 0, 3);
  state.warn = clamp(state.warn + (effect.warn || 0), 0, 3);
  state.lag = clamp(state.lag + (effect.lag || 0), 0, 3);

  if (category === "march" || category === "probe" || category === "carry") state.marchedToday += 1;
  if (category === "rest") state.restedToday = true;
  if (category === "forage" && dayOf(state.round) === 2) notes.push("野菜涩得舌头发麻");
  if (category === "eat_food" || category === "eat_fish") {
    if (effect.note) state.ateToday = false;
    else state.ateToday = true;
  }
  if (category === "forage" && dayOf(state.round) === 2) state.tasted = true;

  // 推进轮次；结局由数值判定，不强制推进
  if (state.round < TOTAL_ROUNDS) state.round += 1;

  // 跨日：先结算刚过完的那一天，再开新一天
  let dayReport = null;
  const prevDay = dayOf(before.round);
  const nextDay = dayOf(state.round);
  let beforeDay = 0;

  if (nextDay > prevDay && prevDay >= 1) {
    beforeDay = prevDay;
    dayReport = settleDay(prevDay, state);

    // 一条鱼还能养住，多了就放坏
    if (state.fish > 1) {
      state.fish -= 1;
      dayReport.push({ label: "鱼获", value: -1 });
    }

    state.ateToday = false;
    state.restedToday = false;
    state.marchedToday = 0;
    state.fishTriesToday = 0;
    state.day = nextDay;
  }

  state.hp = clamp(state.hp, 0, MAX_HP);

  // 回光：第 8 轮后第一次见底，老班长把最后一口汤灌给你
  if (!state.secondWind && state.round >= 8 && state.hp > 0 && state.hp <= 15) {
    const from = state.hp;
    state.hp = 35;
    state.secondWind = true;
    notes.push(`回光：老班长把最后一口汤灌给你，体力 ${from}→35`);
  }

  let ending = "";

  if (state.warn >= 3) {
    ending = "作死";
  } else if (category === "sacrifice" && before.round >= 19) {
    ending = "牺牲";
  } else {
    // 保护期：第 1—7 轮不判死。按行动发生时的轮次（before.round）判定，
    // 不能用自增后的 state.round——否则界面显示「第 7 轮」的那一步不受保护，
    // 只有前 6 轮受保护，与文案「第 1—7 轮」不符（第 8 轮起还有回光兜底）。
    if (state.hp <= 0 && before.round <= PROTECT_ROUNDS) {
      state.hp = 8;
      notes.push("保护期：一只粗糙的手揪住你的后领，把你提了起来");
    }
    if (state.hp <= 0) ending = "累死";
    else if (state.lag >= 3) ending = "累死";
    else if (state.round >= TOTAL_ROUNDS) ending = "走出草地";
  }

  if (ending === "累死" && state.lag >= 3 && state.hp > 0) {
    notes.push("掉队三次，前队的脚印被水抹平了");
  }

  return {
    state,
    before,
    category,
    effect,
    dayReport,
    beforeDay,
    notes,
    ending,
    fishGain
  };
}

/* ---------------- 选项生成 ---------------- */

// 每类动作给 3 条轮换文案。流式模式下模型不再写选项，
// 这几组池子负责“每轮不重样”，同时固定推进/关系/恢复三类。
const MARCH_POOLS = {
  0: [
    { label: "结组蹚过这片泥沼", category: "probe" },
    { label: "踩着草甸往北走", category: "march" },
    { label: "跟着指导员的脚印走", category: "march" }
  ],
  1: [
    { label: "结组蹚过这片泥沼", category: "probe" },
    { label: "踩着草墩往前挪", category: "march" },
    { label: "跟着前队踩出的脚窝走", category: "march" }
  ],
  2: [
    { label: "跟着前队往北赶", category: "march" },
    { label: "踩实草根，别陷进泥里", category: "march" },
    { label: "用木棍探着草墩走", category: "probe" }
  ],
  3: [
    { label: "沿着水塘往北走", category: "march" },
    { label: "用木棍探着水塘边走", category: "probe" },
    { label: "踩着水塘边的硬草根走", category: "march" }
  ],
  4: [
    { label: "扶着小郑往前赶", category: "march" },
    { label: "架着小郑往前走", category: "carry" },
    { label: "让小周抓着绑腿一起挪", category: "march" }
  ],
  5: [
    { label: "顶着雨往北走", category: "march" },
    { label: "冒雨追前队的脚印", category: "march" },
    { label: "把草鞋带系紧，接着走", category: "march" }
  ],
  6: [
    { label: "背着老班长赶路", category: "carry" },
    { label: "架着老班长的胳膊往前挪", category: "carry" },
    { label: "踩着前队的脚印往前赶", category: "march" }
  ],
  7: [
    { label: "踩着硬草根往北走", category: "march" },
    { label: "把鱼钩攥在手里往前走", category: "march" },
    { label: "跟上前面那面旗", category: "march" }
  ]
};

const BOND_POOLS = {
  0: [
    { label: "问老班长还有多远", category: "talk" },
    { label: "替老班长把油灯拨亮", category: "care" },
    { label: "问指导员进草地要几天", category: "talk" }
  ],
  1: [
    { label: "问老班长还撑不撑得住", category: "talk" },
    { label: "替小周把被角掖好", category: "care" },
    { label: "问老班长还有多远", category: "talk" }
  ],
  2: [
    { label: "问老班长吃没吃", category: "talk" },
    { label: "替小周擦擦脸", category: "care" },
    { label: "问老班长还有没有力气", category: "talk" }
  ],
  3: [
    { label: "问老班长为什么不吃", category: "talk" },
    { label: "扶老班长坐下歇会儿", category: "care" },
    { label: "看着小周把汤喝下去", category: "care" }
  ],
  4: [
    { label: "替小周掖了掖被角", category: "care" },
    { label: "把小郑的绑腿重新扎紧", category: "care" },
    { label: "问小周还烧不烧", category: "talk" }
  ],
  5: [
    { label: "扶小郑一把", category: "care" },
    { label: "替小周挡风", category: "care" },
    { label: "问老班长还能不能走", category: "talk" }
  ],
  6: [
    { label: "问老班长还能不能走", category: "talk" },
    { label: "握住老班长的手", category: "care" },
    { label: "替老班长把衣领拢上", category: "care" }
  ],
  7: [
    { label: "握住他的手，答应他", category: "talk" },
    { label: "把鱼钩收进衣袋", category: "care" },
    { label: "答应他把鱼钩带出去", category: "talk" }
  ]
};

const FOOD_POOL = [
  { label: "吃一口干粮", category: "eat_food" },
  { label: "掰半块干粮含在嘴里", category: "eat_food" },
  { label: "就着冷水咽一口炒面", category: "eat_food" }
];

const FISH_POOL = [
  { label: "把鱼煮了", category: "eat_fish" },
  { label: "喝一口鱼汤", category: "eat_fish" },
  { label: "把剩下的鱼热一热", category: "eat_fish" }
];

const REST_POOL = [
  { label: "找块背风处歇一歇", category: "rest" },
  { label: "靠着草墩喘一口气", category: "rest" },
  { label: "把绑腿松开缓一缓", category: "rest" }
];

function pickVariant(pool, state, previous) {
  const avoid = new Set(
    (previous || []).map((o) => stripCost(String((o && o.label) || "")))
  );
  const start = Math.max(0, (state.round - 1) % pool.length);
  for (let i = 0; i < pool.length; i += 1) {
    const item = pool[(start + i) % pool.length];
    if (!avoid.has(item.label)) return item;
  }
  return pool[start % pool.length];
}

function fallbackOptions(state, previous = []) {
  const day = dayOf(state.round);
  let other = "翻草根垫一垫";

  if (day === 2) {
    other = "切一小段皮带煮了";
  } else if (day === 3) {
    other = "守在水塘边下钩";
  } else if (day === 4) {
    other = "替小周掖了掖被角";
  } else if (day === 5) {
    other = "找处草墩避雨歇一歇";
  } else if (day === 6) {
    other = "追前队留下的脚印";
  } else if (day >= 7) {
    other = "把鱼钩收进衣袋";
  }

  const march = pickVariant(MARCH_POOLS[day] || MARCH_POOLS[1], state, previous);
  const recover = pickVariant(
    state.food > 0 ? FOOD_POOL : state.fish > 0 ? FISH_POOL : REST_POOL,
    state,
    previous
  );

  return {
    march: makeOption(state, march.label, march.category, "fallback"),
    recover: makeOption(state, recover.label, recover.category, "fallback"),
    other: makeOption(state, other, classify(other).category, "fallback")
  };
}

// 模型没给“关系型”动作时的保底；同一天也轮换，避免每轮都是同一句
function bondOption(state, previous = []) {
  const pool = BOND_POOLS[dayOf(state.round)] || BOND_POOLS[1];
  const item = pickVariant(pool, state, previous);
  return makeOption(state, item.label, item.category, "fallback");
}

const isProgress = (category) => category === "march" || category === "probe" || category === "carry";
const isRelation = (category) => category === "care" || category === "share" || category === "talk" || category === "sacrifice";
const isRecover = (category) => category === "rest" || category === "eat_food" || category === "eat_fish";
const isOther = (category) => category === "forage" || category === "fire" || category === "fish";

export function normalizeOptions(raw, state, previous = []) {
  const list = Array.isArray(raw) ? raw : [];
  const candidates = [];

  for (const item of list) {
    const label = stripCost(String(item || ""))
      .replace(/[【】\n\r]/g, "")
      .replace(/\s+/g, "")
      .slice(0, 20);
    if (label.length < 2) continue;

    const c = classify(label);
    if (c.kind !== "action" || c.category === "meta") continue;
    if (c.category === "risky") continue;
    if (c.category === "fish" && dayOf(state.round) < 3) continue;
    if (c.category === "eat_food" && state.food <= 0) continue;
    if (c.category === "eat_fish" && state.fish <= 0) continue;
    if (c.category === "share" && state.food <= 0 && state.fish <= 0) continue;
    if (c.category === "sacrifice" && state.round < 19) continue;
    if (candidates.some((o) => o.label === label)) continue;

    candidates.push(makeOption(state, label, c.category));
  }

  const fb = fallbackOptions(state, previous);
  const avoid = new Set(
    (previous || []).map((o) => stripCost(String((o && o.label) || "")))
  );
  const first = (pred) => {
    const hits = candidates.filter((o) => pred(o.category));
    return hits.find((o) => !avoid.has(o.label)) || hits[0];
  };
  const picks = [];
  const add = (o) => {
    if (!o || picks.length >= 3) return;
    if (picks.some((p) => p.label === o.label)) return;
    picks.push(o);
  };

  // 固定三个位置：推进、关系（没有就用场景动作/保底）、恢复。
  // 模型写三条赶路时，也能保证玩家看得到“人”和“资源”两类选择。
  add(first(isProgress) || fb.march);
  add(first(isRelation) || first(isOther) || bondOption(state, previous));
  add(first(isRecover) || fb.recover);

  // 极端情况下（标签重复）再补位。
  candidates.forEach(add);
  if (picks.length < 3) add(fb.other);
  if (picks.length < 3) add(makeOption(state, "靠着草墩喘一口气", "rest", "fallback"));

  return picks.slice(0, 3);
}
