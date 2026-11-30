// Agent 层：角色、路由提示词、叙述一致性校验。
// 放在模型之外，保证“每一步为什么这么判”都能被看见、被复现。

export const ROLES = {
  gm: "剧情 GM · 时空引导员",
  teacher: "历史教员",
  helper: "规则助手",
  router: "意图路由器",
  critic: "一致性校验"
};

export const ACTION_CATEGORIES = new Set([
  "march",
  "probe",
  "carry",
  "fish",
  "forage",
  "fire",
  "care",
  "talk",
  "rest",
  "eat_food",
  "eat_fish",
  "share",
  "negative",
  "risky",
  "sacrifice"
]);

const ANACHRONISM_RE = /(手机|青霉素|抗生素|打火机|手电筒|罐头|巧克力|方便面|无人机|对讲机|无线电|穿越|超能力|魔法)/;

// 中文按码点数，一个汉字算一字，避免用 .length 把代理对拆开
const chars = (s) => [...String(s || "")].length;

const MAX_NARRATION = 30; // 与提示词「旁白 ≤30 字」一致
const MAX_BODY = 180;      // 正文两三句的上限，超过基本是话痨

/**
 * 硬校验：模型只该写故事，不该写数值，也不该在非违规回合塞进现代器物。
 * 同时把提示词里的字数约束落到代码：旁白过长、正文话痨都要拦。
 * 返回 issues 给重写节点和前端轨迹用。
 */
export function validateNarration({ narration = "", body = "", category = "" } = {}) {
  const issues = [];
  const text = `${narration}\n${body}`.trim();
  if (!String(body).trim()) issues.push("正文为空");
  if (/体力值|【体力】|体力\s*\d+\s*\/\s*100/.test(text)) {
    issues.push("叙述里出现了数值或状态行");
  }
  if (category !== "risky" && category !== "question" && ANACHRONISM_RE.test(text)) {
    issues.push("叙述里出现了这个年代没有的器物");
  }
  // 流式模式下 narration 为空（旁白合在 body 里），此时只校验 body，不对空旁白误报
  if (chars(narration) > MAX_NARRATION) issues.push(`旁白超过${MAX_NARRATION}字`);
  if (chars(body) > MAX_BODY) issues.push("正文过长，像话痨");
  return { ok: issues.length === 0, issues };
}

export function isRepairable(issues) {
  return issues.some((x) =>
    x.indexOf("数值") !== -1 ||
    x.indexOf("器物") !== -1 ||
    x.indexOf("旁白超过") !== -1 ||
    x.indexOf("正文过长") !== -1
  );
}

export function buildRepairPrompt(issues) {
  return `你上一轮的叙述违反了这些约束：${issues.join("；")}。
请只重写旁白和正文，不要改任何数值、轮次、结局或选项。
要求：不写具体数值、不写“体力值”、不输出【】状态行；不出现这个年代没有的器物；旁白一句不超过 30 字；正文两三句、不超过 180 字，写清发生了什么和代价。
只输出 JSON：{"旁白":"...","正文":"..."}`;
}

export const ROUTER_PROMPT = `你是《星火长征路：小红军的抉择》的动作路由器。把玩家的自由文本归到最合适的一类，只输出 JSON。

可选类别：
march 赶路 / probe 探路 / carry 背人走 / fish 钓鱼 / forage 找吃的 / fire 生火 / care 照顾病号 / talk 说话 / rest 休息 / eat_food 吃干粮 / eat_fish 喝鱼汤 / share 把吃的让给别人 / negative 不肯走 / risky 拿出这个年代没有的东西 / sacrifice 选择留下。

规则：
- 只输出一个类别，不要解释剧情。
- 拿不准就归 talk。
- 玩家在问历史问题，归 talk（历史问题由规则路由另行处理）。
输出：{"category":"...","reason":"不超过20字"}`;

export function normalizeRoute(data) {
  const c = String((data && data.category) || "").trim();
  return ACTION_CATEGORIES.has(c) ? c : "";
}
