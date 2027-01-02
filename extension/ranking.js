import { duration, element, fmt, signed, tone } from "./view.js";
import { parseValue } from "./calculations.js";
import { itemKey, itemTitle, optionKey } from "./economy.js";
import { platform } from "./platform.js";

const orderKey = item => itemKey({ ...item, rarity: item.rarity || "rarity-0" });

export function rankPrices(book, details, now = Date.now()) {
  return {
    lookup(item) {
      const base = book.lookup(item);
      const detail = details.get(orderKey(item));
      if (!detail || now - detail.updated >= 60000 || base?.updated > detail.updated) return base;
      return { ...base, ...detail, source: "depth", recent: detail.recent ?? base?.recent };
    }
  };
}

// 每次只核一小组，避免在“全部技能”里遍历整个市场。下一组由用户触发。
export function checkItems(results, book, limit) {
  const requests = new Map();
  function add(item) {
    const key = orderKey(item);
    if (!requests.has(key)) requests.set(key, item);
  }
  for (const entry of results.slice(0, limit)) {
    for (const row of entry.sales ?? []) add(row.item);
  }
  for (const entry of results.slice(0, limit)) {
    for (const row of [entry, entry.alternate]) {
      for (const { item } of row?.inputs ?? []) if (book.lookup(item)?.ask) add(item);
    }
  }
  return [...requests.values()].filter(item => book.lookup(item)?.source !== "depth");
}

export async function checkPrices(items, details, active) {
  const queue = items.slice(0, 30);
  async function worker() {
    while (queue.length && active()) {
      const item = queue.shift();
      const pending = platform.recipeBook(item);
      if (!pending) continue;
      const result = await pending;
      if (active() && result?.ask !== undefined && result.bid !== undefined) {
        const key = orderKey(item);
        details.set(key, result);
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
}

export function createDepthProbe(details, visible, redraw) {
  let timer, request;
  function stop() {
    clearTimeout(timer);
    request = null;
  }
  function offer(button, items, automatic) {
    const queue = [...new Map(items.map(item => [orderKey(item), item])).values()].slice(0, 10);
    button.hidden = !queue.length || !platform.recipeBook;
    button.disabled = !!request;
    button.textContent = request ? "核价中…" : "核对一档量";
    if (button.hidden) return stop();
    async function run() {
      clearTimeout(timer);
      if (request || !visible() || document.hidden) return;
      const token = {};
      request = token;
      button.disabled = true;
      button.textContent = "核价中…";
      try {
        await checkPrices(queue, details, () => token === request && visible() && !document.hidden);
      } finally {
        if (token === request) {
          request = null;
          if (visible()) redraw();
        }
      }
    }
    button.onclick = run;
    if (automatic && !request) {
      clearTimeout(timer);
      timer = setTimeout(run, 450);
    }
  }
  return { offer, stop };
}

export function earnings(amount) {
  if (amount == null) return "收益待核";
  if (Math.abs(amount) < 0.005) return "持平 0 银";
  return (amount > 0 ? "盈利 " : "亏损 ") + signed(amount) + " 银";
}

function rankFormula(result) {
  const { option, target, runs, steps, inputs, sales, expenses, receipts, fees, value, side, units } = result;
  const body = element("div", null, "rank-formula");
  const line = text => body.append(element("p", text));
  if (steps) {
    if (target && steps.some(({ row }) => row !== option && row.skill && row.skill === option.skill)) {
      line("目标 " + fmt(target) + " 经验，含同技能前置经验，至少完成 " + fmt(runs) + " 次成品");
    } else if (target) line("目标 " + fmt(target) + " ÷ " + fmt(parseValue(option.experience)) + " 经验" +
      (option.perHour ? " = " : "，向上取整 ") + fmt(runs) + (option.perHour ? " 小时" : " 次"));
    else line("一小时内完成 " + fmt(runs) + " 次，产出 " + fmt(units) + " 件");
    for (const { row, turns, fee, seconds } of steps) {
      const count = turns * parseValue(row.output, "count");
      line(row.name + " × " + fmt(turns) + (row.perHour ? " 小时" : " 次") + " → " + fmt(row.perHour ? Math.floor(count) : count) +
        " 件 · " + fmt(seconds * turns) + " 秒 · 制作费 " + fmt(fee) + " × " + fmt(turns) + " = " + fmt(fee * turns));
      if (result.experienceMode && (row === option || (option.skill && row.skill === option.skill))) {
        line((option.skill || "技能") + "经验 " + fmt(parseValue(row.experience)) + " × " + fmt(turns) + " = " + fmt(parseValue(row.experience) * turns));
      }
      if (row.materials.length) line("用料 " + row.materials.map(m => m.name + " × " + fmt(parseValue(m.need, "count") * turns)).join("、"));
    }
    for (const { item, need, price, available, manual } of inputs) {
      const label = manual ? "手填" : "左一" + (available == null ? "量未知" : "有 " + fmt(available));
      line(itemTitle(item) + "（" + label + "） " + fmt(need) + " × " + fmt(price) + " = " + fmt(price == null ? null : need * price));
    }
    if (expenses != null) line("采购 " + fmt(expenses - fees) + " + 制作费 " + fmt(fees) + " = " + fmt(expenses));
    for (const row of sales) {
      const { item, price, sold, net, quantity } = row;
      if (sales.length > 1) line(item.name + " 预计 " + fmt(units) + " × " + fmt(item.weight) + " ÷ " +
        fmt(sales.reduce((sum, sale) => sum + sale.item.weight, 0)) + " = " + fmt(quantity) + " 件");
      if (sold == null || price == null) continue;
      if (side === "bid") line("右一取产量 " + fmt(quantity) + " 与挂单 " + fmt(row.quote.bid.quantity) + " 的较小值，余 " +
        fmt(quantity - sold) + " 件不计收入");
      if (side === "merchant") line("商人免税 ⌊" + price + " × " + fmt(sold) + "⌋ = " + fmt(net));
      else {
        const gross = price * sold;
        line((side === "ask" ? "假设挂售成交 " : "右一成交 ") + fmt(price) + " × " + fmt(sold) + " = " + fmt(gross));
        if (Number.isInteger(sold)) line("税 ⌊" + fmt(gross) + " × 3%⌋ = " + fmt(Math.floor(gross * 3 / 100)) +
          "，税后 " + fmt(net));
        else line("相邻整数分别扣 ⌊成交额 × 3%⌋，按小数部分加权，税后约 " + fmt(net));
      }
    }
    if (result.profit != null) line((value == null ? "参考 · " : "") + (target ? "本次净收益 " : "每小时净收益 ") +
      fmt(receipts) + " − " + fmt(expenses) + " = " + signed(result.profit) + " 银");
    if (result.xpRate != null && result.experienceMode) {
      line("实得 " + fmt(result.experience) + " 经验 ÷ " + fmt(result.time) + " 秒 × 60 = " + fmt(result.xpRate) + " 经验/分");
      if (result.adjusted != null) {
        line("补赚用时 " + fmt(Math.max(0, -value)) + " 银 ÷ " + fmt(result.income) + " 银/分 = " + fmt(result.funding) + " 分");
        line("综合 " + fmt(result.experience) + " ÷ (" + fmt(result.time / 60) + " + " + fmt(result.funding) + ") ≈ " +
          fmt(result.adjusted) + " 经验/分");
      }
    }
  }
  if (result.missing.length) line(result.missing.join(" · "));
  return body;
}

export function priceBreakdown(result, scratch, selected, expanded) {
  const { option, value, profit, expenses, receipts, runs, time, side } = result;
  const key = JSON.stringify([optionKey(option), scratch, result.experienceMode]);
  const wrap = element("div", null, "rank-price" + (selected ? " selected" : ""));
  const button = element("button", null, "rank-amount");
  const top = element("span", null, "line");
  const text = !option.materials.length ? "直接产出" : scratch ? "从零制作" : "左一直购";
  const label = (value == null && profit != null ? "参考 · " : "") + earnings(profit);
  const price = element("strong", label);
  price.dataset.tone = value == null ? "" : tone(profit);
  top.append(element("b", text), price);
  button.append(top);
  if (result.steps) {
    if (result.xpRate != null && result.experienceMode) {
      const rates = element("span", null, "rank-rates");
      rates.append(element("span", "实得 " + fmt(result.xpRate) + " 经验/分"));
      if (result.income != null) rates.append(element("span", result.adjusted == null ? "综合待核" : "综合 " + fmt(result.adjusted) + " 经验/分"));
      button.append(rates);
    }
    button.append(element("small", fmt(runs) + (option.perHour ? " 小时" : " 次") + " · " + duration(time) +
      " · 成本 " + fmt(expenses) + " · " + (side === "ask" ? "预收 " : "实收 ") + fmt(receipts)));
  }
  if (result.missing.length) button.append(element("small",
    result.missing.length > 2 ? result.missing[0] + " 等 " + result.missing.length + " 项 · 展开查看" : result.missing.join(" · "), "gold"));
  button.setAttribute("aria-label", text + " " + label + "，展开或收起计算过程");
  const body = rankFormula(result);
  const show = open => {
    button.setAttribute("aria-expanded", String(open));
    body.hidden = !open;
  };
  show(expanded.has(key));
  button.addEventListener("pointerenter", event => {
    if (event.pointerType === "mouse" && !button.closest("[data-wr-phone]")) show(true);
  });
  wrap.addEventListener("pointerleave", () => show(expanded.has(key)));
  button.addEventListener("click", () => {
    if (expanded.has(key)) expanded.delete(key);
    else expanded.add(key);
    show(expanded.has(key));
  });
  wrap.append(button, body);
  return wrap;
}

export function marketSummary(row, observe) {
  const { item, quote, atBid, quantity, bidNet, merchant, merchantNet, advantage } = row;
  const box = element("div", null, "rank-market");
  const bid = quote?.bid;
  const ask = quote?.ask;
  const supply = quote?.asks ?? ask?.volume;
  const demand = quote?.bids ?? bid?.volume;
  const order = bid ? "右一 " + fmt(bid.price) + " × " + (bid.quantity == null ? "?" : fmt(bid.quantity)) : "";
  const count = atBid == null ? "即卖量待核" : "即卖 " + fmt(atBid) + " / " + fmt(quantity) + " 件";
  const summary = element("strong", [count, order, atBid ? "税后 " + fmt(bidNet) : "",
    atBid != null && quantity > atBid ? "余 " + fmt(quantity - atBid) + " 件" : ""].filter(Boolean).join(" · "));
  summary.dataset.tone = atBid === quantity ? "good" : "warn";
  box.append(summary);
  const merchantText = quote?.merchantBlocked ? "商人不收" : merchant == null ? "商人价未知" :
    "全卖商人 " + (quote?.merchantEstimated ? "约 " : "") + fmt(merchantNet) + " 银 · 单价 " + fmt(merchant);
  box.append(element("p", merchantText));
  if (advantage > 0) {
    const warning = element("strong", "右一税后低于商人 · 同卖 " + fmt(atBid) + " 件，商人多得 " + fmt(advantage) + " 银");
    warning.dataset.tone = "warn";
    box.append(warning);
  }
  const listing = element("p");
  const signal = element("p");
  box.append(listing, signal);
  function paint(history) {
    const { volume, average, days } = history ?? {};
    const recent = quote?.recent;
    const change = bid && average > 0 ? (bid.price / average - 1) * 100 : null;
    listing.textContent = ["在售 " + fmt(supply), "收购 " + fmt(demand), "近期成交 " + fmt(recent),
      change == null ? "" : "右一较均价 " + signed(change) + "%"].filter(Boolean).join(" · ");
    const pressure = supply == null || volume == null ? "饱和度未知" : !supply ? "暂无在售" :
      !volume ? "有卖单，无成交" : supply >= volume ? "在售饱和" : supply * 2 >= volume ? "在售偏多" : "在售较少";
    signal.textContent = days ? "近 " + days + " 天成交 " + fmt(volume) + " · 均价 " + fmt(average) + " · " + pressure +
      (volume < 10 ? " · 样本少" : "") : "成交量待核 · 饱和度未知";
    signal.dataset.tone = supply > 0 && volume != null && supply * 2 >= volume ? "warn" : "";
  }
  paint();
  if (observe && platform.rankHistory) observe(box, () => {
    platform.rankHistory(item)?.then(history => {
      if (history && box.isConnected) paint(history);
    });
  });
  return box;
}
