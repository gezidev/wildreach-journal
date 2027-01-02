import { estimateSale, merchantIncome } from "./calculations.js";
import { itemKey } from "./economy.js";

export function saleAdvice(quote, quantity, tradable = true) {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) return null;
  const merchant = quote?.merchantBlocked ? null : quote?.merchantRaw ?? quote?.merchant;
  const vendor = merchantIncome(merchant, quantity);
  const bid = tradable ? quote?.bid : null;
  const ask = tradable ? quote?.ask : null;
  const pending = !!bid && bid.quantity == null;
  const count = pending || !bid ? 0 : Math.min(quantity, bid.quantity);
  const market = count ? estimateSale({ price: bid.price, quantity: count }).net ?? null : null;
  const rest = quantity - count;
  const leftover = !rest ? 0 : merchantIncome(merchant, rest);
  const split = market == null ? null : market + (leftover ?? 0);
  const useBid = split != null && (vendor == null || split > vendor);
  const net = useBid ? split : vendor;
  const unsold = useBid ? (leftover == null ? rest : 0) : vendor == null ? quantity : 0;
  const listing = ask ? estimateSale({ price: ask.price, quantity }).net ?? null : null;
  return {
    vendor, count, market, leftover, listing, net, useBid, unsold, pending,
    advantage: net != null && vendor != null ? net - vendor : null,
    unknown: tradable && (!quote?.source || quote.source === "merchant"),
    estimated: !!quote?.merchantEstimated && (useBid ? rest > 0 && leftover != null : vendor != null),
    blocked: !!quote?.merchantBlocked
  };
}

export function bankSuggestions(stock, adviser, library, book) {
  const holdings = new Map();
  for (const item of stock.sources.bank?.items ?? []) {
    const identity = { name: item.name, rarity: item.rarity || "rarity-0", enhance: item.enhance ?? 0 };
    const key = itemKey(identity);
    if (!holdings.has(key)) holdings.set(key, { ...identity, total: 0, locked: 0 });
    const group = holdings.get(key);
    group.total += item.quantity;
    if (item.locked) group.locked += item.quantity;
  }
  const rows = [...holdings.values()].map(item => {
    const reserved = adviser.held(item, "bank");
    const free = Math.max(0, item.total - item.locked - reserved);
    const tradable = library?.byName.get(item.name)?.tradable !== false;
    const quote = book.lookup(item);
    const advice = saleAdvice(quote, free, tradable);
    return { ...item, free, reserved, tradable, quote, advice };
  });
  return rows.sort((first, second) => Number(!!second.free) - Number(!!first.free) ||
    (second.advice?.advantage ?? 0) - (first.advice?.advantage ?? 0) ||
    (second.advice?.net ?? 0) - (first.advice?.net ?? 0) || first.name.localeCompare(second.name, "zh-CN"));
}

export function clanBudget(rows, library, book, balance) {
  let cost = 0, silver = 0, missing = 0, short = 0, pending = 0;
  const materials = [];
  for (const source of rows) {
    const { id, paid, need, have } = source;
    if (!id || ![paid, need, have].every(value => Number.isSafeInteger(value) && value >= 0)) {
      missing++;
      continue;
    }
    const owed = Math.max(0, need - paid);
    const gap = Math.max(0, owed - have);
    const row = { id, owed, gap, have };
    materials.push(row);
    if (id === "silver") {
      silver += owed;
      balance = have;
      continue;
    }
    if (!gap) continue;
    const item = library?.byId.get(id);
    const ask = item && item.tradable !== false && book.lookup(item)?.ask;
    row.item = item;
    if (!ask?.price || !Number.isSafeInteger(ask.price * gap)) {
      missing++;
      continue;
    }
    row.price = ask.price;
    row.amount = gap * ask.price;
    row.short = (ask.quantity ?? ask.volume ?? Infinity) < gap;
    row.pending = !row.short && ask.quantity == null && gap > 1;
    if (row.short) short++;
    if (row.pending) pending++;
    cost += row.amount;
  }
  const total = cost + silver;
  const deficit = missing || balance == null ? null : Math.max(0, total - balance);
  return { materials, cost, silver, total, deficit, missing, short, pending };
}
