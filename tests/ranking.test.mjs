import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { craftIndex, evaluateOption, rankExperience, gatheringIncome } from "../extension/economy.js";

const knife = { code: "craft:knife", kind: "制作", name: "星铁猎刀", experience: 295.26,
  seconds: 22.9, output: 1, fee: 4, materials: [{ name: "锭", need: 3 }] };
const ingot = { code: "craft:ingot", kind: "制作", name: "锭", experience: 10,
  seconds: 10, output: 2, fee: 5, materials: [{ name: "矿", need: 2 }] };
const quotes = (bid = { price: 7111, quantity: 1 }, ask = { price: 1500, quantity: 500 }) => ({
  lookup: item => ({
    星铁猎刀: { source: "detail", bid, merchant: 2606, ask: { price: 8960, quantity: 4 } },
    锭: { ask }, 矿: { ask: { price: 10, quantity: 9000 } }
  })[item.name]
});
const target = 16215.7;

test("55 件只成交右一的 1 件，未售部分不计收入", () => {
  const row = evaluateOption(knife, quotes(), "bid", target);
  assert.equal(row.runs, 55);
  assert.equal(row.sales[0].sold, 1);
  assert.equal(row.expenses, 247720);
  assert.equal(row.receipts, 6898);
  assert.equal(row.value, -240822);
  assert.equal(row.sales[0].merchantNet, 143330);
  assert.equal(evaluateOption(knife, quotes(), "merchant", target).receipts, 143330);
  assert.equal(evaluateOption(knife, quotes(), "ask", target).receipts, 478016);
});

test("总挂单量不能代替一档量，无单、缺价、缺量不参与排名", () => {
  for (const bid of [null, { price: 7111, volume: 99999 }]) {
    const row = evaluateOption(knife, quotes(bid), "bid", target);
    assert.equal(row.value, null);
    assert.ok(!row.receipts);
  }
  for (const ask of [null, { price: 20, volume: 9999 }, { price: 10, quantity: 164 }]) {
    assert.equal(evaluateOption(knife, quotes(undefined, ask), "bid", target).value, null);
  }
});

test("税后与商人按相同数量比较，时薪和手填方案也只扣一次右一库存", () => {
  const book = quotes({ price: 2606, quantity: 2 });
  const result = evaluateOption(knife, book, "bid");
  assert.equal(result.sales[0].advantage, 156);
  assert.equal(result.receipts, 5056);
  const manual = evaluateOption({ ...knife, code: undefined }, book, "bid", target);
  assert.equal(manual.receipts, 5056);
  assert.equal(manual.value, 5056 - 247720);
  assert.equal(evaluateOption({ ...knife, output: 3 }, quotes(), "bid", target).sales[0].quantity, 165);
});

test("从零制作按整批向上取整、复用余料，计算全部制作费和工时", () => {
  const split = { ...knife, materials: [{ name: "锭", need: 1 }, { name: "锭", need: 2 }] };
  const recipes = craftIndex([knife, ingot]);
  const row = evaluateOption(split, quotes(), "bid", target, recipes);
  assert.equal(row.fees, 55 * 4 + 83 * 5);
  assert.equal(row.inputs[0].need, 166);
  assert.equal(row.expenses, row.fees + 1660);
  assert.equal(row.receipts, 6898);
  assert.equal(row.time, 55 * 22.9 + 830);
  const hourly = evaluateOption(knife, quotes(), "bid", null, recipes);
  assert.ok(hourly.time <= 3600);
  assert.ok((hourly.runs + 1) * 22.9 + Math.ceil((hourly.runs + 1) * 3 / 2) * 10 > 3600);
  for (const bad of [{ ...ingot, locked: "等级不足" }, { ...ingot, materials: [{ name: knife.name, need: 1 }] }]) {
    assert.equal(evaluateOption(knife, quotes(), "bid", target, craftIndex([knife, bad])).value, null);
  }
});

const source = file => readFileSync(new URL("../userscript/" + file + ".js", import.meta.url), "utf8");
test("商人价在未指定折扣阶段时与游戏物品基价一致", () => {
  const load = runInNewContext(source("library") + "\ncreateWorkLibrary");
  const library = load({ items: { knife: { price: 2606 } } }, new Map(), () => ({ name: knife.name }));
  assert.equal(library({}, {}).merchant(knife), 2606);
  assert.equal(library({}, { econStep: 2 }).merchant(knife), 325.75);
});

test("先看一天，不足 10 件只取近三天，不重复累加，不混入更早成交", async () => {
  const calls = [];
  const now = Date.now();
  const point = (hours, qty, avg) => ({ at: now - hours * 3600000, qty, avg });
  const rt = { state: () => ({}), market: {
    history: async (id, grade, range) => {
      calls.push(range);
      return { range, points: range === "1d" ? [point(2, id === "busy" ? 10 : 2, 100)]
        : [point(2, 2, 100), point(60, 4, 40), point(73, 100, 5000)] };
    }
  }};
  const root = { __reactProps$test: { children: [{ props: { rt } }] } };
  const doc = { querySelector: () => root };
  const data = runInNewContext(source("game-data") + "\ncreateGameData()", {
    GM_getValue: (_, d) => d, location: {}, navigator: { onLine: true }, document: doc
  });
  data.read("loading", false);
  const day = await data.rankHistory("busy", 0, 0);
  assert.equal(day.days, 1);
  assert.equal(day.volume, 10);
  const few = await data.rankHistory("slow", 0, 0);
  assert.equal(few.days, 3);
  assert.equal(few.volume, 6);
  assert.equal(few.average, 60);
  await data.rankHistory("slow", 0, 0);
  assert.deepEqual(calls, ["1d", "1d", "7d"]);
});

test("经验按秒折算到每分钟，纯经验排名不依赖市场报价", () => {
  const missing = evaluateOption(knife, { lookup: () => null }, "bid", target);
  assert.equal(missing.value, null);
  assert.ok(Math.abs(rankExperience(missing, null).score - 295.26 * 60 / 22.9) < 1e-9);
  assert.equal(rankExperience(missing, 100).score, null);
  const locked = evaluateOption({ ...knife, locked: "等级不足" }, quotes(), "bid", target);
  assert.equal(rankExperience(locked, null).score, null);
});

test("综合成本以补赚净亏损所需分钟折算，盈利不虚增经验", () => {
  const fast = { ...knife, experience: 100, seconds: 30, materials: [], fee: 3606 };
  const steady = { ...fast, seconds: 40, fee: 1000 };
  const a = evaluateOption(fast, quotes(), "merchant", 500);
  const b = evaluateOption(steady, quotes(), "merchant", 500);
  assert.equal(a.value, -5000);
  assert.equal(b.value, 8030);
  assert.equal(rankExperience(a, null).score, 200);
  assert.equal(rankExperience(b, null).score, 150);
  assert.equal(rankExperience(a, 1000).funding, 5);
  assert.equal(rankExperience(a, 1000).score, 500 / 7.5);
  assert.equal(rankExperience(b, 1000).score, 150);
  assert.ok(rankExperience(a, 10000).score > rankExperience(b, 10000).score);
});

test("从零制作按同技能实得经验减少成品批次，其他技能只计时间", () => {
  const end = { ...knife, skill: "锻造", experience: 100, seconds: 30 };
  const base = { ...ingot, skill: "锻造", experience: 25 };
  const same = evaluateOption(end, quotes(), "merchant", 550, craftIndex([base]));
  assert.equal(same.runs, 4);
  assert.equal(same.experience, 550);
  assert.equal(same.time, 180);
  assert.equal(same.xpRate, 550 / 3);
  const other = evaluateOption(end, quotes(), "merchant", 550, craftIndex([{ ...base, skill: "木工" }]));
  assert.equal(other.runs, 6);
  assert.equal(other.experience, 600);
  assert.equal(other.time, 270);
  assert.equal(other.xpRate, 600 / 4.5);
});

test("赚银基准只取可做采集中卖商人的最高收入", () => {
  const gather = { ...knife, materials: [], kind: "采集", fee: 0, seconds: 30 };
  assert.equal(gatheringIncome([knife, gather, { ...gather, seconds: 10, locked: "等级不足" }], quotes()), 5212);
  assert.equal(gatheringIncome([], quotes()), null);
});
