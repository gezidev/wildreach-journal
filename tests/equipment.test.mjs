import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { availableStock } from "../extension/economy.js";
import {
  createEquipmentReader, enhanceEstimate, gearCandidates, gearRoutes, rankGear, toolReturn, toolSeconds
} from "../extension/equipment.js";

const names = { sword: "短剑", axe: "利斧", slow: "重锤", bow: "大弓", great: "巨剑", shield: "小盾",
  "copper-mail": "铜甲", pick: "铁镐", iron: "铁锭" };
const byId = new Map(Object.entries(names).map(([id, name]) => [id, { id, name, rarity: "rarity-0", enhance: 0, tradable: true }]));
const weapon = (attack, intervalMs, tier = 1, skill = "melee") => ({ slot: "main", tier, weapon: { skill, attack, intervalMs } });
const content = {
  items: {
    sword: weapon(12, 2000), axe: weapon(21, 2100, 2), slow: weapon(16, 3000), great: weapon(50, 2100, 4),
    bow: { ...weapon(20, 2000, 2, "ranged"), hands: 2 }, "copper-mail": { slot: "body", phys: 6 },
    shield: { slot: "off", phys: 2 }, pick: { slot: "main", tool: { skill: "mining", bonus: 0.25 } }, iron: {}
  },
  recipes: { axe: { output: "axe", level: 2, enhanceBasis: { hours: 1, bulk: { iron: 15 } } } }
};
const axe = byId.get("axe");
const iron = byId.get("iron");
const recipe = { ...axe, kind: "制作", output: 1, materials: [{ ...iron, need: 2 }], fee: 5 };
const library = { byId, options: [recipe] };
const readGear = createEquipmentReader(content, new Map([["skill.melee", "近战"]]));
const character = () => ({
  skills: { melee: { level: 25 }, ranged: { level: 25 }, mining: { level: 25 } },
  equipment: { main: "sword" }, equipMeta: {}, toolBelt: {}
});
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, actual + " ≠ " + expected);

test("按攻击间隔计算普攻 DPS，攻击更高但更慢不一定升级", () => {
  const state = character();
  const gear = readGear(state, {}, library);
  assert.equal(readGear(state, {}, library), gear);
  const upgrade = gear.compare(axe);
  assert.equal(upgrade.badge, "up");
  assert.equal(upgrade.before.attack, 18);
  assert.equal(upgrade.before.dps, 9);
  assert.equal(upgrade.after.dps, 15);
  near(upgrade.percent, 200 / 3);
  const slow = gear.compare(byId.get("slow"));
  assert.equal(slow.after.attack, 24);
  assert.equal(slow.changes.dps, -1);
  assert.equal(slow.badge, "");
  assert.equal(gear.compare(iron), null);
  assert.equal(gear.compare(byId.get("great")).badge, "locked");
  assert.match(gear.compare(byId.get("great")).reason, /近战需 45 级/);
  state.skills.melee.level = 45;
  assert.equal(readGear(state, {}, library).compare(byId.get("great")).badge, "up");
});

test("跨系混穿、卸副手和双持规则会反映到换装对照", () => {
  const state = character();
  Object.assign(state.equipment, { body: "copper-mail", off: "shield" });
  const gear = readGear(state, {}, library);
  const change = gear.compare(byId.get("bow"));
  assert.equal(change.badge, "trade");
  assert.equal(change.different, true);
  assert.equal(change.removed, true);
  assert.equal(change.changes.phys, -2);
  assert.equal(change.after.penalty, 8);
  near(change.after.dps, 13.8);
  const unlocked = readGear(state, { armorStylePenalty: false, dualWield: false }, library);
  assert.equal(unlocked.compare(byId.get("bow")).after.dps, 15);
  assert.equal(unlocked.compare(byId.get("sword"), "off"), null);
  near(gear.compare(byId.get("sword"), "off").after.dps, 9 * 1.09);
});

test("品级、强化、角色增益和工具槽分别计算，装备变化使缓存失效", () => {
  const state = character();
  state.equipMeta.main = { rarity: 2, enhance: 5 };
  state.boostSlots = [{ effects: [{ kind: "attack", amount: 0.1 }] }];
  const gear = readGear(state, {}, library);
  const change = gear.compare({ ...axe, rarity: "rarity-3", enhance: 2 });
  near(change.before.dps, 9 * 1.1 * 1.1 * 1.1);
  near(change.after.dps, 15 * 1.2 * 1.04 * 1.1);
  const tool = gear.compare(byId.get("pick"));
  assert.equal(tool.slot, "tool:mining");
  assert.equal(tool.changes.speed, 25);
  state.toolBelt.mining = "pick";
  state.toolMeta = { mining: { rarity: 2, enhance: 5 } };
  const changed = readGear(state, {}, library);
  assert.notEqual(changed, gear);
  near(changed.compare(byId.get("pick")).before.speed, 30.25);
  assert.equal(changed.compare(byId.get("pick")).badge, "");
});

test("无保护强化按失败归零算期望；已有强化仅扣已走过的阶段", () => {
  const piece = { tier: 1, basis: content.recipes.axe.enhanceBasis };
  const first = enhanceEstimate(piece, 0, 1, byId);
  near(first.attempts, 1 / 0.95);
  near(first.fees, 278 / 0.95);
  near(first.materials[0].need, 2 / 0.95);
  const second = enhanceEstimate(piece, 1, 2, byId);
  const chance = 0.95 * Math.exp(-0.05);
  near(second.fees, (first.fees + 417) / chance - first.fees);
  near(second.attempts, (first.attempts + 1) / chance - first.attempts);
  near(second.materials[0].need, (first.materials[0].need + 3) / chance - first.materials[0].need);
  assert.equal(enhanceEstimate(piece, 0, 21, byId), null);
  assert.equal(enhanceEstimate(piece, 0, 2, new Map()), null);
  assert.equal(enhanceEstimate({ ...piece, basis: null }, 0, 1, byId), null);
});

const market = (supply = { price: 30, quantity: 20 }) => ({
  all: () => [],
  lookup: item => item.name === iron.name ? { ask: supply, merchant: 10 } :
    item.name === axe.name && !item.enhance ? { ask: { price: 500, quantity: 1 } } : null
});

test("路线保留库存、买成品、自制对照；左一不足、缺价、不同品级不冒充便宜路线", () => {
  const gear = readGear(character(), {}, library);
  const change = gear.compare(axe);
  const recipes = new Map([[axe.name, [recipe]]]);
  const run = (book, source = "") => gearRoutes(change, [{ item: axe, source }], library, recipes, book);
  assert.equal(run(market()).best.cost, 65);
  assert.deepEqual(run(market(), "用库存").routes.map(route => route.name), ["用库存", "自制", "买成品"]);
  assert.deepEqual(run(market({ price: 30, volume: 100 })).best.pending, ["铁锭"]);
  assert.equal(run(market({ price: 30, quantity: 1 })).best.name, "买成品");
  assert.equal(run(market(null)).best.name, "买成品");
  assert.equal(run({ lookup: () => null }).best, undefined);
  const rare = { ...axe, rarity: "rarity-2" };
  const higher = gearRoutes(gear.compare(rare), [{ item: rare }], library, recipes, market());
  assert.deepEqual(higher.routes.map(route => route.name), ["买成品"]);
  const enhanced = gearRoutes(gear.compare({ ...axe, enhance: 1 }), [{ item: axe }], library, recipes, market());
  assert.equal(enhanced.best.name, "自制再强化");
  near(enhanced.best.cost, 65 + (572 + 2 * 30) / 0.95);
});

test("预算与排行只选能用的同系升级；库存不花银，锁定物品不当底装", () => {
  const stock = { sources: { bag: { items: [] }, bank: { items: [{ ...axe, quantity: 1, locked: true }] } } };
  const gear = readGear(character(), {}, library);
  const candidates = () => gearCandidates({ gear, stock, library, slot: "main", owned: availableStock(stock),
    book: market(), prices: market(), enhance: 0 });
  const filters = { metric: "dps", order: "value", budget: 65 };
  const ranked = rankGear(candidates(), filters);
  assert.equal(ranked.length, 1);
  near(ranked[0].score, 6 * 1000 / 65);
  assert.equal(rankGear(candidates(), { ...filters, budget: 64 }).length, 0);
  stock.sources.bank.items[0].locked = false;
  const owned = rankGear(candidates(), { ...filters, budget: 0 });
  assert.equal(owned[0].value, Infinity);
  assert.equal(owned[0].best.name, "用库存");
  const compare = rankGear(candidates(), { ...filters, budget: null, all: true, search: "大弓" });
  assert.equal(compare.length, 1);
  assert.equal(compare[0].score, null);
});

const work = { ...iron, skillId: "mining", kind: "采集", baseSeconds: 10, seconds: 10,
  speedBase: 1, output: 1, yieldEligible: true, materials: [], fee: 0, experience: 12 };
const pick = readGear(character(), {}, library).compare(byId.get("pick"));

test("工具加速兼容加算和乘算，回本用每小时完整批次的净增收", () => {
  assert.equal(toolSeconds({ ...work, speedBase: 1.25, additive: true }, 0.25), 6.7);
  assert.equal(toolSeconds({ ...work, speedBase: 1.25, additive: false, adjustment: 0.1 }, 0.25), 6.3);
  const result = toolReturn(pick, work, market(), "merchant", 1800);
  assert.equal(result.before.runs, 360);
  assert.equal(result.after.runs, 450);
  assert.equal(result.income, 900);
  assert.equal(result.hours, 2);
  assert.equal(toolReturn(pick, { ...work, skillId: "cooking" }, market(), "merchant", 1800), null);
  assert.equal(toolReturn(pick, { ...work, locked: "等级不足" }, market(), "merchant", 1800), null);
});

test("工具额外产量每次最多加一件，不按整批翻倍；装备和必掉首领材料不加", () => {
  const source = readFileSync(new URL("../userscript/library.js", import.meta.url), "utf8");
  const create = runInNewContext(source + "\ncreateWorkLibrary", { toolSeconds });
  const craft = (id, material) => ({ id, skill: "mining", level: 1, output: id, outputQty: 3, inputs: { [material]: 1 } });
  const data = { items: { iron: {}, gem: {}, dust: {}, axe: { slot: "main" }, rock: {} },
    recipes: { iron: craft("iron", "dust"), axe: craft("axe", "dust"), rock: craft("rock", "gem") },
    enemies: { king: { boss: true, drops: [{ item: "gem", chance: 1 }] } } };
  const options = create(data, new Map(), id => ({ name: id }))(character(), {}).options;
  assert.deepEqual(Array.from(options, option => option.yieldEligible), [true, false, false]);
  const high = { ...pick, before: { speed: 0, yield: 5 }, after: { speed: 25, yield: 10 } };
  const result = toolReturn(high, { ...work, output: 3 }, market(), "merchant", 1800);
  assert.equal(result.before.units, 360 * 3 + 18);
  assert.equal(result.after.units, 450 * 3 + 45);
  assert.equal(result.income, 2970);
  const skipped = toolReturn(high, { ...work, output: 3, yieldEligible: false }, market(), "merchant", 1800);
  assert.equal(skipped.income, 2700);
});

test("缺材料价、左一不足、右一未核量或不足时不承诺回本时间", () => {
  const job = { ...work, materials: [{ ...axe, need: 1 }] };
  const supply = (ask, bid) => ({ lookup: item => item.name === axe.name ? { ask } : { source: "catalog", bid, merchant: 10 } });
  for (const ask of [null, { price: 1, quantity: 440 }]) {
    assert.equal(toolReturn(pick, job, supply(ask), "merchant", 100).hours, null);
  }
  const pending = toolReturn(pick, work, supply(null, { price: 15, volume: 800 }), "bid", 1800);
  assert.equal(pending.hours, null);
  assert.deepEqual(pending.notes, ["铁锭右一数量待核"]);
  const partial = toolReturn(pick, work, supply(null, { price: 15, quantity: 400 }), "bid", 1800);
  assert.equal(partial.hours, null);
  assert.ok(partial.notes.includes("右一不足一小时产量"));
  const loss = toolReturn(pick, { ...work, fee: 12 }, market(), "merchant", 1800);
  assert.ok(loss.income < 0);
  assert.equal(loss.hours, null);
});
