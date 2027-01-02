import { gearCandidates, rankGear, toolReturn } from "./equipment.js";
import { itemKey, itemTitle } from "./economy.js";
import { parseValue } from "./calculations.js";
import { createDepthProbe, rankPrices } from "./ranking.js";
import { byId, put, element, fmt, signed, tone, duration, markItem, paintRows, setChoices, validate } from "./view.js";

const gearLabels = {
  dps: "普攻 DPS", hit: "命中", phys: "物防", magicDef: "魔防", dodge: "闪避", pierce: "穿透",
  move: "招式伤害", ride: "骑行速度", speed: "工具速度", yield: "额外产量"
};
const gearPercent = stat => ["pierce", "move", "ride", "speed", "yield"].includes(stat);

function metricChoices(slot) {
  if (slot.startsWith("tool:")) return ["speed", "yield"];
  if (slot === "mount") return ["ride"];
  if (slot === "neck") return ["pierce", "move", "dps", "hit", "phys", "magicDef", "dodge"];
  if (slot === "ring") return ["dps", "move", "hit", "phys", "magicDef", "dodge"];
  if (slot === "main" || slot === "off") return ["dps", "hit", "phys", "magicDef", "dodge"];
  return ["phys", "magicDef", "dodge", "hit", "dps"];
}

function gearLine(name, value, color = "") {
  const line = element("div", null, "line");
  const number = element("strong", value);
  number.dataset.tone = color;
  line.append(element("span", name), number);
  return line;
}

function gearRouteBox(route, best) {
  const box = element("div", null, "gear-route rank-price" + (best ? " selected" : ""));
  const price = route.cost == null ? "无法估价" : (route.attempts ? "期望 " : "") + fmt(route.cost) + " 银";
  box.append(gearLine(route.name, price, best ? "good" : ""));
  const parts = [];
  if (route.fees) parts.push("银费 " + fmt(route.fees));
  for (const { item, need, price } of route.lines) {
    const title = item.enhance || item.rarity !== "rarity-0" ? itemTitle(item) : item.name;
    parts.push(title + " × " + fmt(need) + " @ " + (price == null ? "缺价" : fmt(price)));
  }
  if (parts.length) box.append(element("p", parts.join("，"), "hint"));
  if (route.attempts) box.append(element("p", "无保护，平均 " + fmt(route.attempts) + " 次 · 失败归零", "hint"));
  if (route.short.length) box.append(element("small", route.short.join("、") + " 左一不足，不参与推荐", "warn"));
  if (route.pending.length) box.append(element("small", route.pending.join("、") + " 一档量待核"));
  return box;
}

function gearCard(row, index, metric, expanded) {
  const winner = index === 0 && row.score != null;
  const card = markItem(element("article", null, "card pad stack rank-card gear-card" + (winner ? " winner" : "")), row.item);
  const title = element("div", null, "heading");
  const rank = row.score != null ? String(index + 1).padStart(2, "0") + "  " : "";
  title.append(element("h2", rank + itemTitle(row.item)), element("small", row.piece.label + " " + row.piece.required + " 级"));
  const unit = gearPercent(metric) ? "%" : "";
  const change = fmt(row.before[metric]) + unit + " → " + fmt(row.after[metric]) + unit;
  const gain = signed(row.gain) + (unit ? " 个百分点" : "");
  card.append(title, gearLine(gearLabels[metric] + "　" + change, gain, tone(row.gain)));
  const flags = [];
  if (row.reason) flags.push(row.reason);
  if (row.different) flags.push("跨流派，仅对照");
  if (row.removed) flags.push("会卸下副手");
  if (row.after.penalty) flags.push("混穿 −" + row.after.penalty + "%");
  const losses = Object.entries(row.changes).filter(([key, value]) => key !== metric && value < 0);
  if (losses.length) flags.push(lossText(losses));
  if (flags.length) {
    const note = element("p", flags.join(" · "), "hint");
    note.dataset.tone = "warn";
    card.append(note);
  }
  if (row.best) {
    const { cost, name, pending, attempts } = row.best;
    const price = (attempts || pending.length ? "约 " : "") + fmt(cost) + " 银";
    const summary = gearLine(name + (pending.length ? " · 量待核" : ""), price);
    summary.lastChild.classList.add("rank-score");
    card.append(summary);
    if (Number.isFinite(row.value)) {
      const value = row.value < 0.01 ? "<0.01" : fmt(row.value);
      card.append(element("p", "每千银提升 " + value + (unit ? " 个百分点" : " " + gearLabels[metric]), "hint"));
    }
  } else {
    const partial = row.routes.find(route => route.short.length && route.cost != null);
    const reason = partial ? "左一不足，约 " + fmt(partial.cost) + " 银" : row.routes.length ? "缺价，暂不排名" : "暂无可估路线";
    card.append(element("p", reason, "hint"));
  }
  const result = row.payback;
  if (result) {
    const box = element("div", null, "gear-return");
    const earned = result.income == null ? "待核价" : signed(result.income) + " 银/时";
    const recovery = result.hours != null ? result.hours === 0 ? "无需投入" : "约 " + duration(result.hours * 3600) + " 回本"
      : result.income != null && result.income <= 0 ? "净收益未增加" : "暂不估回本";
    box.append(gearLine(fmt(result.before.option.seconds) + " → " + fmt(result.seconds) + " 秒/次", earned, tone(result.income)));
    box.append(element("strong", recovery, "gold"));
    if (result.notes.length) box.append(element("p", result.notes.join(" · "), "hint"));
    card.append(box);
  }
  const detail = element("details", null, "gear-details");
  const key = row.slot + itemKey(row.item);
  detail.open = expanded.has(key);
  detail.addEventListener("toggle", () => {
    if (!detail.isConnected) return;
    if (detail.open) expanded.add(key);
    else expanded.delete(key);
  });
  detail.append(element("summary", "属性与花费明细" + (row.routes.length ? " · " + row.routes.length + " 条路线" : "")));
  const lines = element("div", null, "stack small-gap");
  if (row.slot === "main") {
    const percent = Number.isFinite(row.percent) ? "（" + signed(row.percent) + "%）" : "";
    lines.append(gearLine("理论攻击", fmt(row.before.attack) + " → " + fmt(row.after.attack)),
      gearLine("普攻间隔", fmt(row.before.interval) + " → " + fmt(row.after.interval) + " 秒"),
      gearLine("理论普攻 DPS", fmt(row.before.dps) + " → " + fmt(row.after.dps) + percent));
  }
  for (const [stat, diff] of Object.entries(row.changes)) {
    if (!diff || (row.slot === "main" && stat === "dps")) continue;
    const unit = gearPercent(stat) ? "%" : "";
    lines.append(gearLine(gearLabels[stat], fmt(row.before[stat]) + unit + " → " + fmt(row.after[stat]) + unit, tone(diff)));
  }
  if (result) {
    lines.append(gearLine("每小时次数", fmt(result.before.runs) + " → " + fmt(result.after.runs)));
    lines.append(gearLine("每小时预计产量", fmt(result.before.units) + " → " + fmt(result.after.units)));
    if (result.income != null) lines.append(gearLine("每小时净银", fmt(result.before.profit) + " → " + fmt(result.after.profit)));
  }
  for (const route of row.routes) lines.append(gearRouteBox(route, row.best === route));
  if (row.unavailable.length) lines.append(element("p", row.unavailable.join(" · "), "hint"));
  detail.append(lines);
  card.append(detail);
  return card;
}

function lossText(losses) {
  return losses.map(([stat, value]) => gearLabels[stat] + " " + signed(value) + (gearPercent(stat) ? " 点" : "")).join("、");
}

export function createLoadout({ data, details, refresh }) {
  const expanded = new Set();
  const probe = createDepthProbe(details, () => !byId("rankPane").hidden && !byId("gearFilters").hidden, () => refresh(false, false));
  function display(limit, automatic) {
    const { live, state, stock, owned } = data();
    const { library, gear } = live;
    const select = byId("gearSlot");
    const slots = [...gear?.slots ?? []].sort(([first], [second]) => Number(first.startsWith("tool:")) - Number(second.startsWith("tool:")));
    const slot = setChoices(select, slots, select.value || "main");
    const isTool = slot.startsWith("tool:");
    byId("gearWorkField").hidden = byId("gearSaleField").hidden = !isTool;
    byId("gearWallet").disabled = stock.silver == null;
    const stat = byId("gearMetric");
    const metric = setChoices(stat, metricChoices(slot).map(name => [name, gearLabels[name]]), stat.value);
    const orders = [["value", "性价比"], ["power", "提升最多"], ["price", "花费最少"]];
    if (isTool) orders.push(["return", "回本最快"]);
    const order = setChoices(byId("gearOrder"), orders, byId("gearOrder").value);
    const budgetField = byId("gearBudget");
    const budget = parseValue(budgetField.value, "count");
    let error = "";
    if (!slot || !library) error = "进入角色后自动读取装备、工具和技能。";
    else if (budgetField.value.trim() && budget == null) error = "预算请填整数银币，或留空不限。";
    const prior = gear?.current[slot]?.item;
    put("gearCurrent", !slot ? "" : "当前 · " + (prior ? itemTitle(prior) : "未装备") +
      (stock.silver == null ? "" : "　余额 " + fmt(stock.silver) + " 银"));
    const jobs = isTool ? library.options.filter(option => option.skillId === slot.slice(5) && !option.locked).reverse() : [];
    const selector = byId("gearWork");
    const code = setChoices(selector, jobs.map(job => [job.code, (job.code === live.work?.code ? "正在 · " : "") +
      (job.place ?? job.name) + " · " + job.level + "级"]), selector.value || live.work?.code);
    const job = jobs.find(option => option.code === code);
    const side = byId("gearSale").value;
    const prices = rankPrices(state.book, details);
    const target = byId("gearTarget").value;
    const candidates = error ? [] : gearCandidates({
      gear, slot, library, stock, owned, book: state.book, prices, enhance: target === "" ? null : Number(target)
    });
    if (job) {
      for (const change of candidates) change.payback = toolReturn(change, job, prices, side, change.best?.cost);
    }
    const rows = rankGear(candidates, {
      metric, order, budget, all: byId("gearScope").value === "all", search: byId("gearSearch").value.trim()
    });
    const count = rows.filter(row => row.score != null).length;
    put("rankCount", count + " 已排名 / " + rows.length + " 项");
    const status = isTool ? !job ? "没有已解锁的同技能工作，暂不估回本。" : side === "ask" ? "假设全部挂售成交，非即时收益。"
      : side === "bid" ? "只计右一收量，余货不计。" : "按商人整批回收估算。"
      : "同部位比较，点开卡片看买、做、强化。";
    put("gearStatus", error ? "" : status);
    const pending = [];
    if (live.sync?.auto && !error) {
      function request(item, side) {
        const quote = prices.lookup(item);
        if (quote?.[side] && quote[side].quantity == null && quote.source !== "depth") pending.push(item);
      }
      if (job) {
        if (side === "bid") for (const item of job.products ?? [job]) request(item, "bid");
        for (const item of job.materials) request(item, "ask");
      }
      for (const row of rows.slice(0, limit)) {
        for (const route of row.routes) {
          if (route.cost == null || route.short.length) continue;
          for (const line of route.lines) if (line.need > 1) request(line.item, "ask");
        }
      }
    }
    probe.offer(byId("gearVerify"), pending, automatic);
    paintRows("rank", rows, limit, (row, index) => gearCard(row, index, metric, expanded),
      error || "没有符合条件的装备。换个属性、放宽预算，或选「全部对照」。");
  }
  function start() {
    const targets = Array.from({ length: 21 }, (_, level) => [String(level), "+" + level]);
    setChoices(byId("gearTarget"), [["", "现有规格"], ...targets], "");
    for (const id of ["gearSlot", "gearTarget", "gearMetric", "gearOrder", "gearWork", "gearSale", "gearBudget", "gearScope", "gearSearch"]) {
      const field = byId(id);
      field.addEventListener(field.tagName === "INPUT" ? "input" : "change", () => {
        if (id === "gearSlot") {
          byId("gearMetric").value = byId("gearWork").value = byId("gearSearch").value = "";
          expanded.clear();
        }
        probe.stop();
        validate(field);
        refresh(true, true);
      });
    }
    byId("gearWallet").addEventListener("click", () => {
      const field = byId("gearBudget");
      field.value = String(data().stock.silver ?? "");
      validate(field);
      refresh(true, true);
    });
  }
  return { start, display, stop: probe.stop, reset() { probe.stop(); expanded.clear(); } };
}
