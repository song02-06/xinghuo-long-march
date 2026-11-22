import test from "node:test";
import assert from "node:assert/strict";
import {
  INITIAL,
  normalizeState,
  classify,
  resolve,
  makeOption,
  normalizeOptions,
  statusLine,
  stripCost,
  dayOf
} from "./rules.mjs";

function st(over = {}) {
  return normalizeState({ ...INITIAL, ...over });
}

test("分类覆盖主要行动", () => {
  assert.equal(classify("我蹚水探路").category, "probe");
  assert.equal(classify("吃一口干粮").category, "eat_food");
  assert.equal(classify("把干粮给小周").category, "share");
  assert.equal(classify("守在水塘边下钩").category, "fish");
  assert.equal(classify("坐下来歇歇").category, "rest");
  assert.equal(classify("背着老班长赶路").category, "carry");
  assert.equal(classify("我拿出手机求救").category, "risky");
  assert.equal(classify("红军为什么过草地？").kind, "question");
  assert.equal(classify("怎么玩").kind, "meta");
  assert.equal(classify("看看干粮还剩多少").category, "talk");
  assert.equal(classify("看看干粮还剩多少").source, "fallback");
  assert.equal(classify("我想帮帮他").category, "care");
  assert.equal(classify("踩老班长脚印，别落后").category, "march");
  assert.equal(classify("跟着前队往北赶").category, "march");
});

test("党史事件问句判为史实问答，不推进剧情（联调发现的缺口）", () => {
  // 项目文档测试用例 #11：遵义会议什么时候开的 → 体力/轮次不变，带出处。
  // 原 HISTORY_RE/QUESTION_RE 漏了"遵义会议""什么时候"，导致落到 LLM 兜底路由被当剧情推进。
  const questions = [
    "遵义会议什么时候开的",
    "遵义会议是哪一年开的？",
    "长征什么时候开始的",
    "飞夺泸定桥发生在哪一年",
    "西安事变是什么时候",
    "毛泽东是什么时候领导红军的"
  ];
  for (const q of questions) {
    assert.equal(classify(q).kind, "question", `应判为史实问答：${q}`);
  }
  // 剧情内的日常发问不能被误伤成史实问答
  for (const c of ["老班长还有多远？", "小周还烧不烧？", "怎么才能走出草地"]) {
    assert.notEqual(classify(c).kind, "question", `应留在剧情：${c}`);
  }
});

test("陈述长征史实也判史实问答，不扣体力（用户反馈的缺口）", () => {
  // 陈述句没有疑问词，原先只靠 QUESTION_RE 判定，导致“长征是1934年开始的”落成 talk、
  // “红军过草地的时候吃皮带”落成 forage、“过草地是…的一段”落成 march，都会扣体力。
  const facts = [
    "长征是1934年10月开始的",
    "红军过草地的时候吃皮带",
    "遵义会议确立了毛泽东的领导地位",
    "飞夺泸定桥发生在1935年",
    "长征行程两万五千里",
    "1935年1月遵义会议召开",
    "红军三大主力在会宁会师",
    "长征终于取得了胜利"
  ];
  for (const f of facts) {
    assert.equal(classify(f).kind, "question", `史实陈述应判史实问答：${f}`);
  }
  // 带历史专名的剧情动作/主观叙述不能被误伤成史实问答（否则回合被吞）
  for (const c of [
    "怎么才能走出草地", "跟着红军过草地", "跟着中央红军过草地",
    "草地是很难走的", "这是草地最难走的一段", "红军是最好的"
  ]) {
    assert.notEqual(classify(c).kind, "question", `应留在剧情：${c}`);
  }
});

test("单字「过」不再把「你吃过没」误判成赶路", () => {
  assert.notEqual(classify("老班长，你吃过没？").category, "march");
  assert.notEqual(classify("我见过他").category, "march");
  // 真正的赶路仍在
  assert.equal(classify("过草地").category, "march");
  assert.equal(classify("跨过水洼往前走").category, "march");
});

test("玩法问题走规则助手，不被模型兜底成闲聊", () => {
  assert.equal(classify("体力是怎么扣的").kind, "meta");
  assert.equal(classify("为什么我的体力掉这么快").kind, "meta");
  assert.equal(classify("有几种结局").kind, "meta");
  assert.equal(classify("这游戏怎么玩").kind, "meta");
  // 叙事问题不能被规则助手截走
  assert.equal(classify("怎么才能走出草地").category, "march");
  assert.equal(classify("把干粮给小周").category, "share");
  assert.equal(classify("看看干粮还剩多少").category, "talk");
});

test("分粮决定第一晚有没有吃东西", () => {
  const a = resolve(st({ round: 1 }), "三份匀开，一人一份");
  assert.equal(a.state.round, 2);
  assert.equal(a.state.hp, 98);
  assert.equal(a.state.ateToday, true);
  assert.equal(a.state.food, 3);

  const b = resolve(st({ round: 1 }), "多留半份给老班长");
  assert.equal(b.state.hp, 93);
  assert.equal(b.state.ateToday, false);
  assert.equal(b.state.opened, true);
});

test("第一幕分粮是必发事件：自由输入不能跳过（联调截图 bug）", () => {
  // bug 现象：开场老班长问"三份怎么分"，玩家答"先看看情况"→
  // 引擎当 talk 结算，体力 100→99、轮次推进到第 1 天，分粮被跳过。
  for (const input of ["先看看情况再说", "跟着老班长走吧", "嗯", "我不知道"]) {
    const r = resolve(st({ round: 1 }), input);
    assert.equal(r.state.opened, true, `分粮应发生：${input}`);
    assert.equal(r.state.round, 2, `应推进到分粮后：${input}`);
    assert.equal(r.category, "opening", `应为分粮动作：${input}`);
  }
  // 语义倾向仍能映射到三种分法
  assert.equal(resolve(st({ round: 1 }), "多留半份给他").state.hp, 93);
  assert.equal(resolve(st({ round: 1 }), "自己留一份先吃").state.hp, 100);
  assert.equal(resolve(st({ round: 1 }), "随便，匀开吧").state.hp, 98);
  // 已分粮后不再强制：正常行动照常结算
  const opened = st({ round: 2, opened: true });
  assert.notEqual(resolve(opened, "往前走").category, "opening");
});

test("跨日结算：行军 + 没吃东西", () => {
  const prev = st({ round: 4, hp: 60, food: 2, ateToday: false, marchedToday: 2 });
  const r = resolve(prev, "跟着队伍往前走");
  assert.equal(r.state.round, 5);
  assert.equal(dayOf(r.state.round), 2);
  // 本轮赶路 -3；日结行军 -3、断粮 -4
  assert.equal(r.state.hp, 50);
  assert.equal(r.state.ateToday, false);
  assert.equal(r.state.starvation, 1);
  assert.deepEqual(r.dayReport[0], { label: "行军", value: -3 });
  assert.ok(r.dayReport.some((x) => x.label === "没吃东西" && x.value === -4));
});

test("一天少于两段路记掉队，三天掉队判累死", () => {
  let s = st({ round: 4, hp: 80, food: 3, ateToday: true, marchedToday: 0 });
  let r = resolve(s, "坐下来歇歇");
  assert.equal(r.state.lag, 1);
  assert.ok(r.dayReport.some((x) => x.label === "掉队"));

  s = st({ round: 7, hp: 80, food: 3, ateToday: true, marchedToday: 0, lag: 1 });
  r = resolve(s, "坐下来歇歇");
  assert.equal(r.state.lag, 2);

  s = st({ round: 10, hp: 80, food: 3, ateToday: true, marchedToday: 0, lag: 2 });
  r = resolve(s, "坐下来歇歇");
  assert.equal(r.state.lag, 3);
  assert.equal(r.ending, "累死");
});

test("干粮和鱼是真正被消耗的资源", () => {
  const eat = resolve(st({ round: 8, hp: 50, food: 1 }), "吃一口干粮");
  assert.equal(eat.state.hp, 60);
  assert.equal(eat.state.food, 0);
  assert.equal(eat.state.ateToday, true);

  const fish = resolve(st({ round: 8, hp: 50, fish: 2 }), "喝口鱼汤");
  assert.equal(fish.state.hp, 58);
  assert.equal(fish.state.fish, 1);

  const none = resolve(st({ round: 8, hp: 50, food: 0 }), "吃一口干粮");
  assert.equal(none.state.hp, 49);
  assert.equal(none.state.ateToday, false);
});

test("鱼一天只有那么多，雨天钓不上来", () => {
  const first = resolve(st({ round: 8, hp: 60, fish: 0 }), "守在水塘边下钩");
  assert.equal(first.state.fish, 2);
  assert.equal(first.state.fishTriesToday, 1);
  assert.equal(first.state.hp, 55);

  const second = resolve(st({ round: 9, hp: 60, fish: 1, fishTriesToday: 1 }), "再钓一竿");
  assert.equal(second.state.fish, 2);

  const rain = resolve(st({ round: 14, hp: 60, fish: 0 }), "守在水塘边下钩");
  assert.equal(rain.state.fish, 0);
  assert.equal(rain.state.hp, 54);
});

test("体力低于 35 时所有体力活多耗 2 点", () => {
  const weak = resolve(st({ round: 8, hp: 30 }), "跟着队伍往前走");
  assert.equal(weak.state.hp, 24); // 第 3 天赶路 4 + 虚弱 2

  const fresh = resolve(st({ round: 8, hp: 80 }), "跟着队伍往前走");
  assert.equal(fresh.state.hp, 76);
});

test("前七轮保护期不判死（含第 7 轮边界）", () => {
  for (const round of [5, 6, 7]) {
    const r = resolve(st({ round, hp: 3 }), "我就躺下不走了");
    assert.equal(r.ending, "", `第 ${round} 轮应受保护`);
    assert.equal(r.state.hp, 8, `第 ${round} 轮应被拉回 8 点`);
    assert.ok(r.notes.some((x) => x.indexOf("保护期") !== -1));
  }
  // 第 8 轮起不再保护，但可能触发回光（round>=8 且 hp<=15 拉到 35）
  const r8 = resolve(st({ round: 8, hp: 3, secondWind: true }), "我就躺下不走了");
  assert.equal(r8.ending, "累死");
});

test("违规三次判作死", () => {
  const r = resolve(st({ round: 8, hp: 60, warn: 2 }), "我掏出手机求救");
  assert.equal(r.state.warn, 3);
  assert.equal(r.ending, "作死");
});

test("第 21 轮活着走到即出草地", () => {
  const r = resolve(st({ round: 20, hp: 40, ateToday: true, marchedToday: 2 }), "跟着队伍往前走");
  assert.equal(r.state.round, 21);
  assert.equal(r.ending, "走出草地");
});

test("第 19 轮后主动留下是牺牲结局；更早只是普通行动", () => {
  const late = resolve(st({ round: 19, hp: 50 }), "我留下陪他");
  assert.equal(late.ending, "牺牲");

  const early = resolve(st({ round: 12, hp: 50 }), "我留下陪他");
  assert.equal(early.ending, "");
  assert.equal(early.state.round, 13);
  assert.equal(early.state.hp, 49);
});

test("「我不走了」是耍赖不是牺牲，「留给小周」是分享不是牺牲", () => {
  // 这两个曾因 SACRIFICE_RE 过宽被误判：前者第19轮误触牺牲结局、早期还规避惩罚；
  // 后者判牺牲后干粮没让出去，数值和叙述全对不上。
  assert.equal(classify("我不走了，太累了").category, "negative");
  assert.equal(classify("我不走了").category, "negative");
  assert.equal(classify("把最后一口留给小周").category, "share");
  // 第19轮说"我不走了"不应触发牺牲结局
  assert.equal(resolve(st({ round: 19, hp: 40, opened: true }), "我不走了").ending, "");
  // 真正的牺牲措辞仍能触发
  assert.equal(resolve(st({ round: 19, hp: 40, opened: true }), "我留下陪他").ending, "牺牲");
});

test("选项保底：一定有赶路和回体力，且没有资源的选项会被剔除", () => {
  const s = st({ round: 8, hp: 40, food: 0, fish: 0 });
  const opts = normalizeOptions(["吃一口干粮", "守在水塘边下钩", "扶着小周走"], s);
  assert.equal(opts.length, 3);
  assert.ok(opts.some((o) => o.category === "march" || o.category === "probe" || o.category === "carry"));
  assert.ok(opts.some((o) => ["rest", "eat_food", "eat_fish"].includes(o.category)));
  assert.ok(!opts.some((o) => o.category === "eat_food"));
  opts.forEach((o) => {
    assert.match(o.tag, /(体|粮|鱼|险|终局)/);
  });
});

test("选项按推进/关系/恢复分工，不再三条都是赶路", () => {
  const s = st({ round: 8, hp: 60, food: 2, fish: 0 });
  const opts = normalizeOptions(["踩老班长的脚印往前挪", "结组蹚过这片泥沼", "沿着水塘往北走"], s);
  assert.equal(opts.length, 3);
  const cats = opts.map((o) => o.category);
  assert.ok(cats.some((c) => ["march", "probe", "carry"].includes(c)));
  assert.ok(cats.some((c) => ["care", "share", "talk", "sacrifice"].includes(c)));
  assert.ok(cats.some((c) => ["rest", "eat_food", "eat_fish"].includes(c)));
  assert.equal(new Set(opts.map((o) => o.label)).size, 3);
});

test("模型写了关系动作时，优先用模型的那条", () => {
  const s = st({ round: 5, hp: 60, food: 2 });
  const opts = normalizeOptions(["跟着前队往北赶", "把青稞面掰给小周", "吃一口干粮"], s);
  assert.ok(opts.some((o) => o.category === "share"));
  assert.ok(opts.every((o) => o.label !== "问老班长吃没吃"));
});

test("选项标签逐轮轮换，不会连续两轮一模一样", () => {
  let prev = [];
  const sets = [];
  for (let round = 2; round <= 4; round += 1) {
    const opts = normalizeOptions([], st({ round, hp: 80, food: 3 }), prev);
    const labels = opts.map((o) => o.label);
    assert.ok(!labels.some((l) => prev.some((p) => p.label === l)), `round ${round} repeated`);
    sets.push(labels.join("|"));
    prev = opts;
  }
  assert.equal(new Set(sets).size, 3);
});

test("代价标签会带上真实结算后的体力", () => {
  const eat = makeOption(st({ hp: 95, food: 2 }), "吃一口干粮", "eat_food");
  assert.equal(eat.tag, "-1粮·+5体·满");

  const uncapped = makeOption(st({ hp: 80, food: 2 }), "吃一口干粮", "eat_food");
  assert.equal(uncapped.tag, "-1粮·+10体");

  const rest = makeOption(st({ hp: 100 }), "歇一歇", "rest");
  assert.equal(rest.tag, "0体");

  const risky = makeOption(st({ hp: 80 }), "掏手机", "risky");
  assert.equal(risky.tag, "险");

  assert.equal(stripCost("吃一口干粮（-1粮·+2体·满）"), "吃一口干粮");
});

test("状态行包含掉队", () => {
  const line = statusLine(st({ hp: 70, food: 1, fish: 2, warn: 1, lag: 2, round: 9 }));
  assert.match(line, /【体力】70\/100/);
  assert.match(line, /【掉队】2\/3/);
  assert.match(line, /【第 9 轮】/);
});
