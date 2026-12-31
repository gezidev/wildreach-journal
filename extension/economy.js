import { estimateBatch, estimateSale, merchantIncome, parseValue } from "./calculations.js";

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

function evaluateWork(option, book, side, target) {
  const missing = [];
  const notes = new Set();
  const runs = target ? Math.max(1, Math.ceil(target / option.experience - 1e-9)) : Math.floor(3600 / option.seconds + 1e-9);
  const time = runs * option.seconds;
  if (option.locked) missing.push(option.locked);
  if (!(runs > 0 && Number.isSafeInteger(runs) && time <= Number.MAX_SAFE_INTEGER)) missing.push("有效次数或耗时");
  const priceOf = (item, direction, quantity, input = false) => {
    const market = book.lookup(item);
    if (direction === "merchant") {
      if (market?.merchantEstimated) notes.add("商人价为估算");
      if (!(market?.merchantRaw || market?.merchant)) missing.push(itemTitle(item) + (market?.merchantBlocked ? "：商人不收" : "：缺回收价"));
      return market?.merchantRaw ?? market?.merchant;
    }
    const order = market?.[direction];
    if (!order) {
      missing.push(itemTitle(item) + (direction === "bid" ? "：缺右一收购价" : "：缺左一卖价"));
      return null;
    }
    if (market.source === "list") notes.add("含未分级列表价");
    if (input || direction === "bid") {
      const label = input ? "材料" : "产物";
      const depth = order.quantity ?? order.volume;
      if (depth != null && depth < quantity) notes.add(label + (order.quantity == null ? "挂单总量不足" : "一档量不足"));
      else if (order.quantity == null) notes.add(label + "一档量未知");
    }
    return order.price;
  };
  let cost = option.fee;
  for (const row of option.materials) {
    const price = priceOf(row, "ask", runs * row.need, true);
    cost = price != null && cost != null ? cost + row.need * price : null;
  }
  const expenses = cost != null && Number.isSafeInteger(cost * runs) ? cost * runs : null;
  const products = option.products ?? [{ ...option, weight: 1 }];
  const weights = products.reduce((total, item) => total + item.weight, 0);
  const mixed = products.length > 1;
  if (mixed) notes.add("按掉落权重估算");
  const sales = products.map(item => {
    const quantity = runs * option.output * item.weight / weights;
    const price = priceOf(item, side, quantity);
    const payout = count => count === 0 ? 0 : side === "merchant" ? merchantIncome(price, count) : estimateSale({ price, quantity: count }).net;
    const lower = Math.floor(quantity);
    const upper = Math.ceil(quantity);
    const low = payout(lower);
    const high = lower === upper ? low : payout(upper);
    const net = low == null || high == null ? null : low + (high - low) * (quantity - lower);
    return { item, price, quantity, net };
  });
  const receipts = sales.every(row => row.net != null) ? sales.reduce((total, row) => total + row.net, 0) : null;
  if (!missing.length && (expenses == null || receipts == null || receipts > Number.MAX_SAFE_INTEGER)) missing.push("可精确计算的金额");
  const profit = missing.length ? null : receipts - expenses;
  const netCost = profit != null && target ? -profit : null;
  const hourly = profit == null ? null : target ? profit * 3600 / time : profit;
  const price = mixed ? null : sales[0].price;
  const breakEven = mixed ? null : estimateSale({ cost: expenses, quantity: runs * option.output, merchant: book.lookup(option)?.merchant }).breakEven;
  return {
    option, cost, price, expenses, receipts, sales, profit, runs, time, breakEven, netCost, hourly,
    value: target ? netCost : hourly, missing, notes: [...notes]
  };
}

export function evaluateOption(option, book, side, target) {
  if (option.code) return evaluateWork(option, book, side, target);
  const output = toCount(option.output);
  const seconds = parseValue(option.seconds);
  const experience = parseValue(option.experience);
  const fee = toMoney(option.fee);
  const missing = [];
  const notes = new Set();
  const runs = target && experience ? (option.perHour ? target / experience : Math.ceil(target / experience)) : null;
  const scale = runs ?? (seconds ? 3600 / seconds : 1);
  if (!output) missing.push("产量");
  if (!seconds) missing.push("耗时");
  if (fee == null) missing.push("制作费");
  if (target && !experience) missing.push("经验");
  const product = book.lookup(option);
  const lookup = (item, direction, quantity, fallback) => {
    const market = item === option ? product : book.lookup(item);
    const quote = market?.[direction];
    const asks = direction === "ask";
    if (!quote) {
      const manual = asks && item !== option ? toMoney(fallback) : toCount(fallback) || null;
      if (manual == null) missing.push(`${itemTitle(item)}${asks ? "左一" : "右一"}`);
      else notes.add("含手填价");
      return manual;
    }
    if (market.source === "list") notes.add("含未分级列表价");
    if (item !== option || side === "bid") {
      if (quote.quantity == null) notes.add("深度未知");
      else if (quantity * scale > quote.quantity) notes.add("一档量不足");
    }
    return quote.price;
  };
  const materials = option.materials.map(row => {
    const need = toCount(row.need);
    if (!need) missing.push((row.name || "材料") + "用量");
    const price = lookup(row, "ask", need, row.autoPrice ? null : row.price);
    return { ...row, price };
  });
  const vendor = side === "merchant";
  const price = vendor ? product?.merchantRaw ?? product?.merchant : lookup(option, side, output, option.salePrice);
  if (vendor && !price) missing.push(itemTitle(option) + "回收价");
  if (vendor && product?.merchantEstimated) notes.add("商人价为估算");
  const cost = estimateBatch({ ...option, materials }).total;
  const sale = estimateSale({ price: vendor ? null : price, quantity: output, cost, merchant: product?.merchant, merchantRaw: product?.merchantRaw });
  if (vendor && sale.merchantNet != null && cost != null) sale.profit = sale.merchantNet - cost;
  if (sale.belowMinimum) notes.add("售价低于挂单下限");
  if (!missing.length && (cost == null || sale.profit == null)) missing.push("有效金额");
  const profit = missing.length ? null : sale.profit;
  let hourly = profit == null ? null : profit * 3600 / seconds;
  if (hourly != null && (!Number.isFinite(hourly) || Math.abs(hourly) > Number.MAX_SAFE_INTEGER)) hourly = null;
  let netCost = null;
  if (profit != null && runs) {
    if (option.perHour) {
      const units = Math.floor(output * runs);
      const revenue = units ? vendor ? merchantIncome(price, units) : estimateSale({ price, quantity: units }).net : 0;
      if (revenue != null) netCost = -revenue;
    } else {
      const costCents = -Math.round(profit * 100) * runs;
      if (Number.isSafeInteger(costCents)) netCost = costCents / 100;
    }
  }
  const time = runs && seconds ? runs * seconds : null;
  if (target && (!Number.isFinite(time) || time > Number.MAX_SAFE_INTEGER)) netCost = null;
  const value = target ? netCost : hourly;
  if (!missing.length && value == null) missing.push("可精确计算的金额或用时");
  return {
    option, price, cost, profit, hourly, netCost, runs, time, missing, notes: [...notes],
    value, breakEven: sale.breakEven
  };
}
