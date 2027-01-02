import { estimateSale, merchantIncome, parseValue } from "./calculations.js";

const gradeNames = ["普通", "优秀", "稀有", "史诗", "传说"];
export const itemKey = item => JSON.stringify([item.name.trim(), item.rarity || "", Number(item.enhance || 0)]);
const toMoney = value => parseValue(value, "money");
const toCount = value => parseValue(value, "count");

export function itemTitle(item) {
  const grade = gradeNames[item.rarity?.split("-")[1]];
  const level = item.enhance && !/^\d+重/.test(item.name) ? ` +${item.enhance}` : "";
  return item.name + level + (grade ? ` · ${grade}` : "");
}

export function expired(quote, now = Date.now()) {
  return !quote?.updated || now - quote.updated >= 86400000 || quote.updated > now + 60000;
}

function samePrices(last, next) {
  return last && last.source === next.source && last.merchant === next.merchant && last.recent === next.recent &&
    ["ask", "bid"].every(side => last[side]?.price === next[side]?.price &&
      last[side]?.quantity === next[side]?.quantity && last[side]?.volume === next[side]?.volume);
}

function currentMerchant(quote, now) {
  return quote.merchantUpdated && expired({ updated: quote.merchantUpdated }, now)
    ? { ...quote, merchant: null } : quote;
}

function importedQuote(row, now) {
  if (typeof row?.name !== "string" || !row.name.trim() || row.name.length > 160 ||
      !["list", "level", "detail", "catalog"].includes(row.source) || !Number.isSafeInteger(row.updated) || expired(row, now)) return null;
  const { source, updated, rarity = "", enhance = 0 } = row;
  if (typeof rarity !== "string" || !(rarity === "" && source === "list" || /^rarity-[0-4]$/.test(rarity)) ||
      !Number.isSafeInteger(enhance) || enhance < 0) return null;
  const record = { name: row.name.trim(), source, updated, rarity, enhance };
  for (const side of ["ask", "bid"]) {
    const order = row[side];
    if (order == null) {
      record[side] = null;
      continue;
    }
    if (!Number.isSafeInteger(order.price) || order.price <= 0) return null;
    const quantity = source === "detail" && Number.isSafeInteger(order.quantity) && order.quantity > 0 ? order.quantity : null;
    record[side] = { price: order.price, quantity };
    if (["list", "catalog"].includes(source) && Number.isSafeInteger(order.volume) && order.volume >= 0) record[side].volume = order.volume;
  }
  if (source === "detail") {
    for (const key of ["merchant", "recent"]) {
      record[key] = Number.isFinite(row[key]) && row[key] >= 0 && row[key] <= Number.MAX_SAFE_INTEGER ? row[key] : null;
    }
  } else if (source === "catalog" && Number.isFinite(row.merchant) && row.merchant > 0 && row.merchant <= Number.MAX_SAFE_INTEGER &&
      Number.isSafeInteger(row.merchantUpdated) && row.merchantUpdated <= updated && !expired({ updated: row.merchantUpdated }, now)) {
    record.merchant = row.merchant;
    record.merchantUpdated = row.merchantUpdated;
  }
  return record.ask || record.bid || record.merchant ? record : null;
}

export class PriceBook {
  constructor(saved = []) {
    this.entries = new Map(saved.map(quote => [itemKey(quote), quote]));
    this.onScreen = new Map();
  }

  recordCatalog({ rows, updated, skipped, origin }, now = Date.now()) {
    if (!rows.length || expired({ updated }, now)) return false;
    const covered = new Set();
    const names = new Set();
    let changed = false;
    const replace = (key, quote, prior) => {
      const next = { ...quote, updated };
      const merchantUpdated = prior?.merchantUpdated ?? prior?.updated;
      if (prior?.merchant && !expired({ updated: merchantUpdated }, now)) {
        next.merchant = prior.merchant;
        next.merchantUpdated = merchantUpdated;
      }
      if (!next.ask && !next.bid && !next.merchant) {
        if (this.entries.delete(key)) changed = true;
        return;
      }
      if (updated - prior?.updated < 60000 && samePrices(prior, next)) return;
      this.entries.set(key, next);
      changed = true;
    };
    for (const quote of rows) {
      const key = itemKey(quote);
      covered.add(key);
      names.add(quote.name);
      const prior = this.entries.get(key);
      if (prior?.updated >= updated) continue;
      if (prior?.source === "detail" && updated - prior.updated < 300000 &&
          ["ask", "bid"].every(side => prior[side]?.price === quote[side]?.price &&
            (quote[side]?.volume == null || prior[side]?.quantity <= quote[side].volume))) continue;
      replace(key, quote, prior);
    }
    for (const [key, prior] of this.entries) {
      if (prior.updated >= updated || covered.has(key)) continue;
      const superseded = prior.source === "list" && names.has(prior.name);
      if (superseded) {
        this.entries.delete(key);
        changed = true;
      } else if (origin === "query" && skipped === 0 && (prior.ask || prior.bid)) {
        const { name, rarity, enhance } = prior;
        replace(key, { name, rarity, enhance, source: "catalog", ask: null, bid: null }, prior);
      }
    }
    return changed;
  }

  record(rows, now = Date.now()) {
    const visible = new Map();
    let graded;
    let changed = false;
    for (const quote of rows) {
      if (!quote.name || quote.name === "未知物品") continue;
      const key = itemKey(quote);
      const prior = this.entries.get(key);
      visible.set(key, quote);
      if (samePrices(this.onScreen.get(key), quote)) continue;
      if (!prior && !quote.ask && !quote.bid && !quote.merchant && quote.source === "list") continue;
      if (quote.source === "list" && !quote.rarity) {
        graded ??= new Set(this.all(now).filter(entry => entry.source === "catalog" && !expired(entry, now)).map(entry => entry.name));
        if (graded.has(quote.name)) continue;
      }
      if (["detail", "catalog"].includes(prior?.source) && quote.source !== "detail" && !expired(prior, now)) continue;
      if (samePrices(prior, quote) && now - prior.updated < 60000) continue;
      this.entries.set(key, { ...quote, updated: now });
      changed = true;
    }
    this.onScreen = visible;
    return changed;
  }

  merge(rows, now = Date.now()) {
    const changed = new Set();
    for (const row of rows) {
      const quote = importedQuote(row, now);
      if (!quote) continue;
      const key = itemKey(quote);
      const prior = this.entries.get(key);
      if (!expired(prior, now) && (prior.updated >= quote.updated ||
          (prior.source === "detail" && quote.source !== "detail"))) continue;
      this.entries.set(key, quote);
      changed.add(key);
    }
    return changed.size;
  }

  lookup(item, now = Date.now()) {
    if (!item?.name?.trim()) return null;
    const exact = this.entries.get(itemKey({ ...item, rarity: item.rarity || "rarity-0" }));
    let market = expired(exact, now) ? null : currentMerchant(exact, now);
    if (!market && (!item.rarity || item.rarity === "rarity-0") && !item.enhance) {
      const listPrice = this.entries.get(itemKey({ ...item, rarity: "" }));
      if (!expired(listPrice, now)) market = listPrice;
    }
    const raw = this.merchantFor?.(item);
    if (raw == null) return market;
    const rounded = Math.round(raw * 100) / 100;
    if (market?.merchant > 0 && market.merchant !== rounded) return market;
    const quote = market ?? { name: item.name, rarity: item.rarity || "rarity-0", enhance: item.enhance || 0, source: "merchant" };
    if (!raw) return { ...quote, merchantBlocked: true };
    return { ...quote, merchant: rounded, merchantRaw: raw, merchantEstimated: !(market?.merchant > 0) };
  }

  all(now = Date.now()) {
    return Array.from(this.entries.values(), quote => currentMerchant(quote, now));
  }
}

export function evaluateWorth(snapshot, book, side) {
  const holdings = new Map();
  let skipped = 0;
  for (const [source, group] of Object.entries(snapshot.sources)) {
    skipped += group.skipped || 0;
    for (const item of group.items) {
      const key = itemKey(item);
      if (!holdings.has(key)) holdings.set(key, { ...item, quantity: 0, locations: {} });
      const stock = holdings.get(key);
      stock.quantity += item.quantity;
      stock.locations[source] = (stock.locations[source] ?? 0) + item.quantity;
    }
  }

  const rows = [];
  let goodsCents = 0;
  let missing = 0;
  let indicative = 0;
  let liquid = null;
  let partial = 0;
  for (const item of holdings.values()) {
    const quote = book.lookup(item);
    const unit = side === "merchant" ? quote?.merchant : quote?.[side]?.price;
    const quantity = item.quantity;
    const bid = quote?.bid;
    const covered = bid?.quantity > 0 ? Math.min(bid.quantity, quantity) : null;
    if (covered) {
      const value = estimateSale({ price: bid.price, quantity: covered }).net;
      if (value != null) liquid = (liquid ?? 0) + value;
    }
    const amount = side === "merchant"
      ? merchantIncome(quote?.merchantRaw ?? unit, quantity)
      : estimateSale({ price: unit, quantity }).net ?? null;
    if (amount == null) missing++;
    else {
      goodsCents += Math.round(amount * 100);
      if (quote.source === "list") indicative++;
      if (side === "bid" && (!covered || covered < quantity)) partial++;
    }
    rows.push({ ...item, unit, amount, quote, covered });
  }
  const anyKnown = rows.length > missing || (!rows.length && Object.keys(snapshot.sources).length && !skipped);
  const goods = anyKnown && Number.isSafeInteger(goodsCents) ? goodsCents / 100 : null;
  const totalCents = Math.round((snapshot.silver ?? 0) * 100) + goodsCents;
  const total = (snapshot.silver != null || goods != null) && Number.isSafeInteger(totalCents) ? totalCents / 100 : null;
  rows.sort((first, second) => (second.amount ?? -1) - (first.amount ?? -1));
  return { rows, goods, missing, skipped, total, liquid: Number.isSafeInteger(liquid) ? liquid : null, partial, indicative };
}

export function workOption(selection) {
  if (!selection) return null;
  const batch = selection.batch;
  if (batch) {
    if (!batch.name || !toCount(batch.output) || !parseValue(batch.seconds) || toMoney(batch.fee) == null ||
        !batch.materials?.length || batch.materials.some(row => !row.name || !toCount(row.need))) return null;
    return { ...batch, kind: "制作" };
  }
  if (selection.kind !== "采集" || selection.products?.length !== 1 || !(selection.rate >= 1)) return null;
  if (!selection.products[0].name) return null;
  return {
    ...selection.products[0], activity: selection.name, skill: selection.skill, kind: "采集",
    perHour: true, output: Math.round(selection.rate), seconds: 3600, experience: selection.xpRate,
    fee: 0, materials: []
  };
}

export function optionKey(option) {
  if (option.code) return option.code;
  const key = item => itemKey({ ...item, rarity: item.rarity || "rarity-0" });
  return JSON.stringify([option.skill || "", option.activity || "", key(option), option.materials.map(key).sort()]);
}

export function availableStock(stock) {
  const quantities = new Map();
  const { bag, bank } = stock.sources;
  for (const source of [bag, bank]) {
    for (const item of source?.items ?? []) {
      if (item.locked) continue;
      const key = itemKey({ ...item, rarity: item.rarity || "rarity-0" });
      quantities.set(key, (quantities.get(key) ?? 0) + item.quantity);
    }
  }
  const complete = bag && bank && !bag.skipped && !bank.skipped;
  return item => quantities.get(itemKey({ ...item, rarity: item.rarity || "rarity-0" })) ?? (complete ? 0 : null);
}

export function stockTurns(option, owned) {
  if (!option.materials.length) return null;
  const counts = option.materials.map(row => {
    const quantity = owned(row);
    return quantity == null ? null : Math.floor(quantity / row.need);
  });
  return counts.includes(null) ? null : Math.min(...counts);
}

export function makeBatch(option, turns, book, owned) {
  if (!Number.isSafeInteger(turns) || turns <= 0 || !Number.isSafeInteger(option.output * turns) ||
      !Number.isSafeInteger(option.fee * turns) || option.materials.some(row => !Number.isSafeInteger(row.need * turns))) return null;
  const { code, name, rarity = "rarity-0", enhance = 0, skill } = option;
  return {
    code, name, rarity, enhance, skill, turns, output: option.output * turns, fee: option.fee * turns,
    seconds: option.seconds * turns, experience: option.experience * turns,
    materials: option.materials.map(row => ({
      ...row, need: row.need * turns, have: owned(row), price: book.lookup(row)?.ask?.price ?? "", autoPrice: true
    }))
  };
}

const rankKey = item => itemKey({ ...item, rarity: item.rarity || "rarity-0" });

export function craftIndex(options) {
  const recipes = new Map();
  for (const row of options) {
    if (row.kind !== "制作" || row.special) continue;
    const key = rankKey(row);
    if (!recipes.has(key) || recipes.get(key).locked) recipes.set(key, row);
  }
  return recipes;
}

// 按整批展开，余料在同一计划的其他分支复用，不折算成收入。
function productionPlan(option, runs, recipes) {
  const inputs = new Map();
  const surplus = new Map();
  const path = new Set();
  const steps = [];
  const missing = new Set();
  let time = 0;
  let fees = 0;
  let experience = 0;
  function craft(row, turns) {
    const code = rankKey(row);
    if (path.has(code)) return missing.add(row.name + "配方循环");
    path.add(code);
    if (row.locked) missing.add(row.name + " " + row.locked);
    const fee = toMoney(row.fee);
    const seconds = parseValue(row.seconds);
    if (fee == null || !seconds || !Number.isSafeInteger(Math.ceil(turns))) missing.add(row.name + "制作参数无效");
    fees += Math.round(fee * 100) * turns;
    time += seconds * turns;
    if (row === option || (option.skill && row.skill === option.skill)) {
      experience += (parseValue(row.experience) ?? 0) * turns;
    }
    for (const item of row.materials) {
      const key = rankKey(item);
      const need = toCount(item.need) * turns;
      if (!Number.isSafeInteger(need) || need <= 0) {
        missing.add(item.name + "用量无效");
        continue;
      }
      const recipe = recipes?.get(key);
      if (!recipe) {
        const prior = inputs.get(key);
        inputs.set(key, { item, need: (prior?.need ?? 0) + need });
        continue;
      }
      const remaining = need - (surplus.get(key) ?? 0);
      const batches = Math.max(0, Math.ceil(remaining / recipe.output));
      surplus.set(key, batches * recipe.output - remaining);
      if (batches) craft(recipe, batches);
    }
    steps.push({ row, turns, fee, seconds });
    path.delete(code);
  }
  craft(option, runs);
  return { runs, time, experience, fees, steps, inputs: [...inputs.values()], missing };
}

function expectedPayment(quantity, payment) {
  const count = Math.floor(quantity);
  const low = count ? payment(count) : 0;
  if (quantity === count) return low;
  const high = payment(count + 1);
  return low == null || high == null ? null : low + (high - low) * (quantity - count);
}

function saleRow(item, quantity, quote, side, fallback) {
  const bid = quote?.bid;
  const merchant = quote?.merchantBlocked ? null : quote?.merchantRaw ?? quote?.merchant;
  const atBid = !bid ? (quote?.source && quote.source !== "merchant" ? 0 : null)
    : bid.quantity == null ? null : Math.min(quantity, bid.quantity);
  const marketNet = (price, count) => expectedPayment(count, n => estimateSale({ price, quantity: n }).net);
  const toVendor = count => expectedPayment(count, n => merchantIncome(merchant, n));
  const bidNet = atBid == null ? null : marketNet(bid?.price, atBid);
  const merchantNet = toVendor(quantity);
  const sameCount = atBid && toVendor(atBid);
  const advantage = sameCount != null && bidNet != null ? sameCount - bidNet : null;
  const price = side === "merchant" ? merchant : quote?.[side]?.price ?? (side === "ask" ? fallback : null);
  const sold = side === "bid" ? atBid : quantity;
  const net = side === "merchant" ? merchantNet : side === "bid" ? bidNet : marketNet(price, sold);
  return { item, quote, price, quantity, sold, net, atBid, bidNet, merchantNet, merchant, advantage };
}

export function evaluateOption(option, book, side, target, recipes) {
  const output = toCount(option.output);
  const seconds = parseValue(option.seconds);
  const xp = parseValue(option.experience);
  const invalid = reason => ({ option, value: null, missing: [reason], notes: [] });
  if (!output || !seconds || (target && !xp)) return invalid("缺少产量、耗时或经验");
  const runs = target ? option.perHour ? target / xp : Math.max(1, Math.ceil(target / xp - 1e-9))
    : Math.floor(3600 / seconds + 1e-9);
  if (!(runs > 0 && Number.isSafeInteger(Math.ceil(runs) * output))) return invalid("没有可结算的完整产量");
  let plan = productionPlan(option, runs, recipes);
  if (recipes && target && !option.perHour && runs > 1 && plan.experience > xp * runs + 1e-8) {
    // 同技能的前置制作也给经验。求达到目标所需的最少完整成品批次。
    let low = 0;
    let high = runs;
    while (high - low > 1) {
      const mid = Math.floor((high + low) / 2);
      const next = productionPlan(option, mid, recipes);
      if (next.experience + 1e-8 >= target) {
        high = mid;
        plan = next;
      } else low = mid;
    }
  }
  if (recipes && !target && plan.time > 3600 + 1e-8) {
    // 半成品要凑整批，不能用平均每件耗时直接折算时薪。
    let low = 0;
    let high = runs;
    while (high - low > 1) {
      const mid = Math.floor((high + low) / 2);
      const next = productionPlan(option, mid, recipes);
      if (next.time <= 3600 + 1e-8) {
        plan = next;
        low = mid;
      } else high = mid;
    }
    if (!low) return invalid("含前置制作，一小时做不完一次");
  }
  const { time, missing, inputs, experience } = plan;
  const xpRate = !missing.size && experience > 0 && time > 0 ? experience * 60 / time : null;
  const units = Math.floor(output * plan.runs) + (option.expectedExtra ?? 0) * plan.runs;
  if (!units || !Number.isSafeInteger(Math.ceil(time))) return invalid("有效产量或耗时不足");
  const notes = new Set();
  const uncertain = [];
  let total = plan.fees;
  for (const input of inputs) {
    const { item, need } = input;
    const quote = book.lookup(item);
    const ask = quote?.ask;
    const price = ask?.price ?? (!item.autoPrice ? toMoney(item.price) : null);
    const available = ask?.quantity;
    Object.assign(input, { price, available, manual: !ask && price != null });
    if (price == null) missing.add(item.name + "缺左一");
    else if (!ask) notes.add("含手填材料价");
    else if (available == null || available < need) {
      const short = (available ?? ask.volume) < need && (available ?? ask.volume) != null;
      uncertain.push(item.name + (short ? "左一不足" : "左一量待核"));
    }
    if (quote?.source === "list") notes.add("含未分级列表价");
    total += price == null ? NaN : Math.round(price * 100) * need;
  }
  const expenses = Number.isSafeInteger(total) ? total / 100 : null;
  const products = option.products ?? [{ ...option, weight: 1 }];
  const weight = products.reduce((sum, item) => sum + item.weight, 0);
  if (products.length > 1) notes.add("多产物按掉落权重估算");
  const sales = products.map(item => {
    const quote = book.lookup(item);
    const row = saleRow(item, units * item.weight / weight, quote, side, toCount(option.salePrice) || null);
    if (side === "bid" && !row.atBid) missing.add(item.name + (row.atBid === 0 ? "无右一" : "右一数量待核"));
    if (side === "ask" && !row.price) missing.add(item.name + "缺左一");
    if (side === "ask" && !quote?.ask && row.price) notes.add("手填挂售价");
    if (side === "merchant" && !row.merchant) missing.add(item.name + (quote?.merchantBlocked ? "商人不收" : "缺商人价"));
    if (quote?.source === "list") notes.add("含未分级列表价");
    return row;
  });
  const receipts = sales.every(row => row.net != null) ? sales.reduce((sum, row) => sum + row.net, 0) : null;
  if (!missing.size && (expenses == null || receipts == null || receipts > Number.MAX_SAFE_INTEGER)) missing.add("金额超出计算范围");
  const profit = expenses == null || receipts == null || receipts > Number.MAX_SAFE_INTEGER ? null : receipts - expenses;
  const hourly = profit == null ? null : target ? profit * 3600 / time : profit;
  const value = missing.size || uncertain.length ? null : profit;
  return {
    option, side, target, value, profit, hourly: value == null ? null : hourly, experience, xpRate, sales, expenses, receipts, units,
    cost: expenses == null ? null : expenses / plan.runs, price: sales.length === 1 ? sales[0].price : null,
    time, runs: plan.runs, inputs, steps: plan.steps, fees: plan.fees / 100,
    missing: [...missing, ...uncertain], notes: [...notes]
  };
}

// 用当前可做的采集项目估算稳定的赚银速度，避免引入待核的市场挂单量。
export function gatheringIncome(options, book) {
  let best = 0;
  for (const option of options) {
    if (option.kind !== "采集" || option.locked) continue;
    const income = evaluateOption(option, book, "merchant").hourly;
    if (income > best) best = income;
  }
  return best > 0 ? Math.max(0.01, Math.round(best / 60 * 100) / 100) : null;
}

export function rankExperience(result, income) {
  const { xpRate, experience, time, value } = result;
  const minutes = time / 60;
  const funding = value == null || !income ? null : Math.max(0, -value) / income;
  const adjusted = xpRate != null && funding != null ? experience / (minutes + funding) : null;
  return { ...result, experienceMode: true, income, funding, adjusted, score: income == null ? xpRate ?? null : adjusted };
}
