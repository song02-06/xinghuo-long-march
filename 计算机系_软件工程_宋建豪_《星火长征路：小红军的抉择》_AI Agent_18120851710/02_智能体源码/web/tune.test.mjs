// 智能体输出质量 · 离线调试测试
// 没有 API Key 也能验证「提示词结构」与「校验层行为」这两层决定输出质量的东西。
// 先写出目标行为（当前代码会挂几项 = 基线），再逐项改到全绿。
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildNarratorTextPrompt,
  buildNarratorPrompt,
  buildQuestionPrompt,
  lastNarrationOf,
  NARRATION_TEMPERATURE
} from "./engine.mjs";
import {
  validateNarration,
  isRepairable,
  buildRepairPrompt
} from "./agent.mjs";

const prev = { hp: 100, food: 3, fish: 0, warn: 0, lag: 0, round: 2 };
const state = { ...prev, hp: 97, round: 3 };
const result = {
  state,
  before: prev,
  category: "march",
  effect: { hp: -3, food: 0, fish: 0, warn: 0, lag: 0 },
  fishGain: 0,
  dayReport: null,
  notes: [],
  ending: ""
};

/* ---------- 一、提示词结构：few-shot ---------- */

test("流式叙述提示词带有输出示例（few-shot）", () => {
  const p = buildNarratorTextPrompt({ prev, result, text: "蹚水探路", chunks: [] });
  assert.match(p, /输出示例|示例[:：]/);
});

test("非流式叙述提示词带有输出示例（few-shot）", () => {
  const p = buildNarratorPrompt({ prev, result, text: "蹚水探路", chunks: [], lastOptions: [] });
  assert.match(p, /输出示例|示例[:：]/);
});

test("提示词不再塞「一局最多用两次」这类模型无法执行的约束", () => {
  const a = buildNarratorTextPrompt({ prev, result, text: "蹚水探路", chunks: [] });
  const b = buildNarratorPrompt({ prev, result, text: "蹚水探路", chunks: [], lastOptions: [] });
  assert.doesNotMatch(a, /一局最多用两次/);
  assert.doesNotMatch(b, /一局最多用两次/);
});

test("few-shot 示例本身不泄漏数值、不带现代器物", () => {
  const p = buildNarratorTextPrompt({ prev, result, text: "蹚水探路", chunks: [] });
  const example = p.split(/输出示例/)[1] || "";
  assert.ok(example.length > 0, "应能取到示例段");
  assert.doesNotMatch(example, /体力值|【体力】|\d+\/\d+/);
});

test("few-shot 示例不再用「风/暮色」做开头（防意象雷同源头）", () => {
  const a = buildNarratorTextPrompt({ prev, result, text: "蹚水探路", chunks: [] });
  const b = buildNarratorPrompt({ prev, result, text: "蹚水探路", chunks: [], lastOptions: [] });
  const exampleA = a.split(/输出示例/)[1] || "";
  const exampleB = b.split(/输出示例/)[1] || "";
  assert.doesNotMatch(exampleA.slice(0, 40), /风卷|暮色压/);
  assert.doesNotMatch(exampleB.slice(0, 90), /风卷|暮色压/);
});

/* ---------- 一之二、旁白意象去重 ---------- */

test("lastNarrationOf 提取上一轮旁白首行", () => {
  const hist = [
    { role: "user", content: "蹚水探路" },
    { role: "assistant", content: "风卷着草叶贴地跑。\n\n你踩着草墩往前挪。" }
  ];
  assert.equal(lastNarrationOf(hist), "风卷着草叶贴地跑。");
  assert.equal(lastNarrationOf([]), "");
  // 只有 user 消息时不应误取
  assert.equal(lastNarrationOf([{ role: "user", content: "往前走" }]), "");
});

test("传入上一轮旁白后，提示词要求换意象开头", () => {
  const a = buildNarratorTextPrompt({
    prev, result, text: "蹚水探路", chunks: [], lastNarration: "风卷着草叶贴地跑。"
  });
  const b = buildNarratorPrompt({
    prev, result, text: "蹚水探路", chunks: [], lastOptions: [], lastNarration: "暮色压着草甸。"
  });
  assert.match(a, /上一轮旁白开头/);
  assert.match(a, /风卷着草叶贴地跑/);
  assert.match(a, /声音|气味|触觉/);
  assert.match(b, /上一轮旁白开头/);
  assert.match(b, /暮色压着草甸/);
});

test("不传上一轮旁白时，不出现换意象指令", () => {
  const p = buildNarratorTextPrompt({ prev, result, text: "蹚水探路", chunks: [] });
  assert.doesNotMatch(p, /上一轮旁白开头/);
});

/* ---------- 一之三、结局视角锚定 ---------- */

test("结局提示词锁定「你=小梁」视角，防止牺牲结局错写成老班长", () => {
  const endingResult = { ...result, ending: "牺牲", state: { ...state, round: 20 } };
  const a = buildNarratorTextPrompt({
    prev, result: endingResult, text: "我留下", chunks: []
  });
  const b = buildNarratorPrompt({
    prev, result: endingResult, text: "我留下", chunks: [], lastOptions: []
  });
  // 无论哪条链路，结局叙述都要有第一人称视角锚定
  assert.match(a, /你.*小梁|小梁.*你/);
  assert.match(a, /不能写成老班长|不是老班长|不要写成老班长|老班长.*另一个/);
  assert.match(b, /不能写成老班长|不是老班长|不要写成老班长|老班长.*另一个/);
  // 结局本身点名牺牲：留下的是小梁
  assert.match(a, /留下/);
});

test("结局提示词给出 30 字以内的收束示例", () => {
  const endingResult = { ...result, ending: "走出草地", state: { ...state, round: 21 } };
  const a = buildNarratorTextPrompt({ prev, result: endingResult, text: "往前走", chunks: [] });
  const b = buildNarratorPrompt({ prev, result: endingResult, text: "往前走", chunks: [], lastOptions: [] });
  assert.match(a, /收束示例/);
  assert.match(b, /收束示例/);
  assert.match(a, /草叶|钩子|肩膀/); // 示例取自内置的克制文案
});

/* ---------- 二、关键契约仍在（防改坏） ---------- */

test("提示词仍保留结局规则、字数约束、器物红线", () => {
  const p = buildNarratorTextPrompt({ prev, result, text: "蹚水探路", chunks: [] });
  assert.match(p, /旁白.*30/);
  assert.match(p, /15\s*字/);
  assert.match(p, /搪瓷缸|罐头|手电|青霉素/);
});

test("历史教员提示词仍要求出处与「知识库未确认」", () => {
  const p = buildQuestionPrompt("遵义会议什么时候开的", []);
  assert.match(p, /出处/);
  assert.match(p, /知识库未确认/);
});

/* ---------- 三、校验层缺口 ---------- */

test("校验层拦截超长旁白（>30 字）", () => {
  const v = validateNarration({
    narration: "风从草尖上刮过去又从草根里绕回来掠过整片没有边际的 swamp 和远处低垂的云一直压到地上来",
    body: "你往前走了一步。",
    category: "march"
  });
  assert.equal(v.ok, false);
  assert.ok(v.issues.some((x) => x.indexOf("旁白") !== -1));
});

test("校验层拦截话痨正文（>180 字）", () => {
  const long = "你往前走。".repeat(40);
  const v = validateNarration({ narration: "风停了。", body: long, category: "march" });
  assert.equal(v.ok, false);
  assert.ok(v.issues.some((x) => x.indexOf("过长") !== -1));
});

test("长度类问题可触发重写（isRepairable）", () => {
  assert.equal(isRepairable(["旁白超过30字"]), true);
  assert.equal(isRepairable(["正文过长，像话痨"]), true);
});

test("修复提示词覆盖长度约束", () => {
  const p = buildRepairPrompt(["旁白超过30字", "正文过长，像话痨"]);
  assert.match(p, /30\s*字|旁白/);
  assert.match(p, /两三句/);
});

test("正常叙述仍通过校验（防误伤）", () => {
  const v = validateNarration({
    narration: "风从草尖上刮过去。",
    body: "你把脚从泥里拔出来，腿在抖，草鞋闷响一声。老班长在前头没回头。",
    category: "march"
  });
  assert.equal(v.ok, true);
});

/* ---------- 四、文风稳定性 ---------- */

test("流式叙述温度收敛到克制区间（0.4–0.65）", () => {
  assert.ok(
    NARRATION_TEMPERATURE >= 0.4 && NARRATION_TEMPERATURE <= 0.65,
    `当前 ${NARRATION_TEMPERATURE}，文风漂移风险偏高`
  );
});
