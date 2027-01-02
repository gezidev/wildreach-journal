import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { availableStock, itemTitle } from "../extension/economy.js";
import { estimateSale } from "../extension/calculations.js";
import { buildAdviser, bondScore, giftChoices } from "../extension/strategy.js";
import { bankSuggestions, clanBudget, saleAdvice } from "../extension/trading.js";

const bread = { name: "面包", rarity: "rarity-0", enhance: 0, id: "bread", tradable: true };
const iron = { ...bread, name: "铁锭", id: "iron" };
const goods = [bread, iron];
const library = { byName: new Map(goods.map(item => [item.name, item])), byId: new Map(goods.map(item => [item.id, item])) };
const quote = { source: "depth", ask: { price: 30, quantity: 12 }, bid: { price: 25, quantity: 2 },
  merchant: 8, merchantRaw: 8, merchantEstimated: true };
const book = { lookup: () => quote };
const pile = (quantity, overrides) => ({ ...bread, quantity, ...overrides });
const stock = { sources: { bag: { items: [pile(2)] },
  bank: { items: [pile(8), pile(2, { locked: true }), pile(3, { rarity: "rarity-2" }), pile(1, { enhance: 1 })] } } };
const person = { id: "guide", name: "莉雅", likes: { 面包: 2 }, avoid: [], reward: "面包" };
const bond = { points: 15, line: 0, gifted: false, talked: false };
const adventure = { known: true, people: [person], bonds: { guide: bond }, forbidden: new Set(), accepted: [{ id: "goal" }],
  quests: [{ id: "goal", npc: "guide", kind: "hand", step: 1, branch: "line", need: 6, name: "面包", min: 20 }] };

test("仓库先比较右一税后加余货回收与整批回收，挂售仅作参考", () => {
  const split = saleAdvice(quote, 20);
  assert.equal(split.count, 2);
  assert.equal(split.market, 49);
  assert.equal(split.leftover, 144);
  assert.equal(split.net, 193);
  assert.equal(split.advantage, 33);
  assert.equal(split.listing, 582);
  assert.equal(split.estimated, true);
  assert.equal(saleAdvice(quote, 1).estimated, false);
  const vendor = saleAdvice({ ...quote, merchantRaw: 25.25 }, 20);
  assert.equal(vendor.useBid, false);
  assert.equal(vendor.net, 505);
  assert.equal(saleAdvice(quote, 0), null);
});

test("总量不当右一量；无商人、无报价和不可交易分别处理", () => {
  const pending = saleAdvice({ ...quote, bid: { price: 25, volume: 9999 } }, 20);
  assert.equal(pending.pending, true);
  assert.equal(pending.market, null);
  assert.equal(pending.net, 160);
  const blocked = saleAdvice({ ...quote, merchantBlocked: true }, 20);
  assert.equal(blocked.net, 49);
  assert.equal(blocked.unsold, 18);
  assert.equal(blocked.vendor, null);
  const unknown = saleAdvice(null, 5);
  assert.equal(unknown.net, null);
  assert.equal(unknown.unsold, 5);
  assert.equal(unknown.unknown, true);
  const bound = saleAdvice(quote, 20, false);
  assert.equal(bound.market, null);
  assert.equal(bound.listing, null);
  assert.equal(bound.net, 160);
});

test("交付先占背包再占普通仓库，锁定与预留不重复扣，品级和强化分开", () => {
  const adviser = buildAdviser(adventure, stock, availableStock(stock));
  const rows = bankSuggestions(stock, adviser, library, book);
  assert.equal(rows.length, 3);
  const plain = rows.find(item => item.rarity === "rarity-0" && !item.enhance);
  assert.equal(adviser.held(bread), 6);
  assert.equal(plain.total, 10);
  assert.equal(plain.locked, 2);
  assert.equal(plain.reserved, 4);
  assert.equal(plain.free, 4);
  assert.equal(plain.advice.net, 65);
  assert.equal(rows.find(item => item.rarity === "rarity-2").free, 3);
  assert.equal(rows.find(item => item.enhance).free, 1);
});

test("捐献按工程未付减持有，不再扣输入框，银币余额只用一次", () => {
  const rows = [{ id: "iron", need: 50, paid: 14, have: 20, n: 3 }, { id: "silver", need: 180, paid: 80, have: 400, n: 70 }];
  const result = clanBudget(rows, library, book, 999);
  assert.equal(result.materials[0].owed, 36);
  assert.equal(result.materials[0].gap, 16);
  assert.equal(result.cost, 480);
  assert.equal(result.short, 1);
  assert.equal(result.silver, 100);
  assert.equal(result.total, 580);
  assert.equal(result.deficit, 180);
  assert.deepEqual(clanBudget(rows.map(row => ({ ...row, n: 0 })), library, book, 999), result);
});

test("捐献数量足够无须买料，缺价不报已够，目录总量不能确认一档充足", () => {
  const need = { id: "iron", need: 10, paid: 1, have: 3 };
  const catalog = { lookup: () => ({ ask: { price: 30, volume: 100 } }) };
  const known = clanBudget([need, { ...need, id: "bread", have: 9 }], library, catalog, 200);
  assert.equal(known.pending, 1);
  assert.equal(known.total, 180);
  assert.equal(known.deficit, 0);
  const partial = clanBudget([need, { ...need, id: "unknown" }], library, book, 200);
  assert.equal(partial.missing, 1);
  assert.equal(partial.total, 180);
  assert.equal(partial.deficit, null);
});

const source = file => readFileSync(new URL("../userscript/" + file + ".js", import.meta.url), "utf8");
const { nativeGiftInfo, nativeQuoteLines } = runInNewContext(source("insights") + "\n({ nativeGiftInfo, nativeQuoteLines })", {
  itemTitle, estimateSale, saleAdvice, bondScore, giftChoices, fmt: String, signed: value => (value > 0 ? "+" : "") + value
});

test("地图送礼同时显示任务差距与各品级可用量，不把聊天可达标说成要买礼", () => {
  function info(status) {
    const live = { adventure: { ...adventure, bonds: { guide: status }, accepted: [] } };
    const adviser = buildAdviser(live.adventure, stock, availableStock(stock));
    return nativeGiftInfo(adviser.residents.get("guide"), live, adviser, book);
  }
  const data = info(bond);
  assert.match(data.summary, /今日未送 · 省钱选 面包 \+2/);
  assert.match(data.lines.join("\n"), /还差 5 进度点/);
  assert.match(data.lines.join("\n"), /面包 \+2 · 可用 13 · 30 银/);
  const held = buildAdviser(adventure, stock, availableStock(stock));
  const reserved = nativeGiftInfo(held.residents.get("guide"), { adventure }, held, book);
  assert.match(reserved.lines.join("\n"), /可用 7 ·/);
  assert.match(info({ ...bond, points: 19 }).summary, /聊天即可达标/);
  assert.match(info({ ...bond, points: 180, gifted: true }).summary, /今日已送 · 好感已满/);
  assert.match(info(null).summary, /好感未同步/);
});

test("提示卡区分挂单量和一档量，税后按一件比较，未知回收价不假设为零", () => {
  const lines = (data, tradable = true) => nativeQuoteLines(data, tradable, null, []).map(line => line[0]).join("\n");
  assert.match(lines(quote), /最低卖价 30 银 ×12\n最高收购价 25 银 ×2\n商人 约 8 银/);
  assert.match(lines(quote), /收购税后 25 银 · 卖收购约多 17 银/);
  assert.match(lines({ ...quote, bid: { price: 100, volume: 2000 } }), /100 银 · 量待核[\s\S]*收购税后 97 银/);
  assert.match(lines(null), /商人 未知/);
  assert.doesNotMatch(lines(quote, false), /收购税后|最高收购价/);
});

test("按同一规格合并最优档报价，排除其他档，并复用一分钟内的读数", async () => {
  let reads = 0;
  const runtime = { state: () => ({}), market: { book: async (item, rarity, enhance) => {
    reads++;
    return { item, rarity, enhance,
      asks: [{ price: 40, qty: 99 }, { price: 30, qty: 4 }, { price: 30, qty: 6 }],
      bids: [{ price: 22, qty: 5 }, { price: 14, qty: 99 }, { price: 22, qty: 2 }] };
  } } };
  const root = { __reactProps$test: { children: [{ props: { rt: runtime } }] } };
  const doc = { querySelector: () => root };
  const data = runInNewContext(source("game-data") + "\ncreateGameData()", {
    GM_getValue: (key, fallback) => fallback, location: {}, navigator: { onLine: true }, document: doc
  });
  data.read("loading", false);
  const result = await data.recipeBook("iron", 0, 0);
  assert.equal(result.ask.price, 30);
  assert.equal(result.ask.quantity, 10);
  assert.equal(result.bid.price, 22);
  assert.equal(result.bid.quantity, 7);
  await data.recipeBook("iron", 0, 0);
  assert.equal(reads, 1);
  doc.hidden = true;
  assert.equal(data.recipeBook("iron", 1, 0), undefined);
  assert.equal(reads, 1);
});
