import test from "node:test";
import assert from "node:assert/strict";
import {
  validateNarration,
  isRepairable,
  normalizeRoute,
  ROUTER_PROMPT
} from "./agent.mjs";

test("干净的叙述通过校验", () => {
  const v = validateNarration({
    narration: "风从草尖上刮过去。",
    body: "你把脚从泥里拔出来，腿在抖。",
    category: "march"
  });
  assert.equal(v.ok, true);
  assert.deepEqual(v.issues, []);
});

test("叙述里漏出数值会被抓出来", () => {
  const v = validateNarration({
    narration: "你的体力值下降了。",
    body: "你现在是【体力】72/100。",
    category: "march"
  });
  assert.equal(v.ok, false);
  assert.ok(v.issues.some((x) => x.indexOf("数值") !== -1));
  assert.equal(isRepairable(v.issues), true);
});

test("非违规回合出现现代器物会被抓出来", () => {
  const v = validateNarration({
    narration: "远处有手电筒的光。",
    body: "你摸了摸口袋里的手机。",
    category: "march"
  });
  assert.equal(v.ok, false);
  assert.ok(v.issues.some((x) => x.indexOf("器物") !== -1));
});

test("违规回合允许出现现代器物；历史问答也不查器物", () => {
  const risky = validateNarration({
    narration: "你从衣袋里摸出手机。",
    body: "屏幕亮了一下，又灭了。",
    category: "risky"
  });
  assert.equal(risky.ok, true);

  const qa = validateNarration({
    narration: "",
    body: "当时没有青霉素，伤员只能靠清洗和包扎。",
    category: "question"
  });
  assert.equal(qa.ok, true);
});

test("空正文不可重写，直接判失败", () => {
  const v = validateNarration({ narration: "风停了。", body: "", category: "march" });
  assert.equal(v.ok, false);
  assert.equal(isRepairable(v.issues), false);
});

test("路由器只接受规则里存在的类别", () => {
  assert.equal(normalizeRoute({ category: "fish" }), "fish");
  assert.equal(normalizeRoute({ category: "question" }), "");
  assert.equal(normalizeRoute({ category: "乱写" }), "");
  assert.equal(normalizeRoute({}), "");
  assert.match(ROUTER_PROMPT, /eat_fish/);
});
