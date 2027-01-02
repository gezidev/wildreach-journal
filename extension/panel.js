import { estimatePlan, estimateBatch, estimateSale, experienceTo, parseValue } from "./calculations.js";
import { platform } from "./platform.js";
import { root, byId, all, fmt, signed, tone, pad, fieldNumber, put, toast, duration, validate, element, action, markItem } from "./view.js";
import { itemTitle, itemKey, expired, stockTurns } from "./economy.js";
import { workTitle } from "./workshop.js";
import { createJournal } from "./journal.js";

const emptyMaterial = () => ({ name: "", rarity: "rarity-0", have: "0", need: "", price: "" });
const defaults = {
  plan: { name: "", target: "", owned: "0", mode: "rate", rate: "", seconds: "", perTurn: "1", xpRate: "", xpNeed: "" },
  batch: {
    name: "", rarity: "rarity-0", output: "1", fee: "0", materials: [emptyMaterial()],
    skill: "", seconds: "", experience: "", salePrice: ""
  },
  sale: { name: "", rarity: "rarity-0", price: "", quantity: "1", cost: "", merchant: "" }
};
const drafts = structuredClone(defaults);
let live = { connection: "missing" };
let alerts = {};
let savedDrafts;
let revision = 0;
const journal = createJournal({ showPane, applyQuote, transferOption, updatePrices, chooseSale, choosePlan, chooseBatch, openRecipes });
const workByCode = code => code && live.library?.options.find(option => option.code === code);
const boundField = path => root.querySelector(`[data-bind="${path}"]`);

function syncField(group, key) {
  const input = boundField(group + "." + key);
  const value = String(drafts[group][key] ?? "");
  if (input.value !== value) input.value = value;
  validate(input);
}

function clock(seconds) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60].map(pad).join(":");
}

function finish(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 86400 * 9999) return "—";
  if (seconds === 0) return "已达成";
  const now = new Date();
  const end = new Date(now.getTime() + seconds * 1000);
  const time = `${pad(end.getHours())}:${pad(end.getMinutes())}`;
  if (now.toDateString() === end.toDateString()) return `${time}:${pad(end.getSeconds())}`;
  const year = now.getFullYear() === end.getFullYear() ? "" : `${end.getFullYear()}/`;
  return `${year}${end.getMonth() + 1}/${end.getDate()} ${time}`;
}

function showPane(id, focus = false) {
  for (const tab of all('[role="tab"]')) {
    const selected = tab.id === `tab-${id}`;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    byId(tab.getAttribute("aria-controls")).hidden = !selected;
    if (selected && focus) tab.focus({ preventScroll: true });
  }
  platform.scrollTop();
  journal.show();
  if (id === "sale") displaySale();
  if (id === "plan") {
    useCurrentWork();
    displayPlan();
    displaySources();
  }
  if (id === "batch") displayBatch();
}

function openTool(tool) {
  if (tool?.item) {
    journal.inspect(tool.item, tool.mode);
  } else if (tool === "book" || tool === "calculator") {
    journal.marketPage(tool);
    showPane("sale", true);
  } else if (tool === "ask" || tool === "bid") {
    const quote = live.market?.[tool];
    if (quote) applyQuote(quote, live.market, tool);
    else showPane("sale");
    byId("tab-sale").focus({ preventScroll: true });
  } else {
    showPane(tool, true);
  }
}

const connections = {
  ready: ["", "", ""],
  missing: ["未连接", "等待进入荒野", "切换到荒野放置标签页，助手会自动连接。刚装好插件？请先刷新游戏页面。"],
  login: ["待登录", "等待登录", "请在游戏页面登录并进入角色。助手不需要账号或密码。"],
  loading: ["等待中", "等待工作面板", "进入角色后展开工作状态栏。如仍未显示，请检查游戏语言是否为简体中文。"],
  offline: ["连接中断", "游戏暂未连接", "请检查游戏的连接、排队或更新提示。恢复后会重新开始记录。"]
};

function displayWatch() {
  const { job, session, connection } = live;
  const [label, title, help] = connections[connection] ?? connections.missing;
  byId("connection").hidden = !savedDrafts && !label;
  put("connection", savedDrafts ? "示例" : label, savedDrafts ? "gold" : job ? "good" : "");
  byId("welcome").hidden = byId("shortcuts").hidden = Boolean(job);
  byId("overview").hidden = byId("record").hidden = !job;
  byId("openGame").hidden = connection !== "missing";
  if (!job) {
    put("welcomeTitle", title);
    put("welcomeHint", help);
    return;
  }

  const states = { working: "工作中", paused: "已暂停", idle: "待机中", blocked: "已停工", travel: "途中", unknown: "未识别" };
  const working = job.state === "working";
  const active = working || job.state === "travel";
  const phase = active && job.phase && job.phase !== job.name ? job.phase : states[job.state];
  put("jobState", phase, active ? "good" : job.state === "blocked" ? "warn" : "gold");
  const name = job.name.replace(/^已暂停[：:]\s*/, "");
  put("jobName", job.state === "idle" ? "暂无工作" : name || (job.state === "blocked" ? "工作已停止" : "查看工作状态"));
  put("skill", job.skill || "");
  byId("skill").hidden = !job.skill;
  byId("jobNote").hidden = !job.note;
  put("jobNote", job.note || "", job.state === "blocked" ? "warn" : "");
  byId("step").hidden = !job.seconds;
  byId("stepBar").hidden = job.elapsed == null;
  if (job.seconds) {
    put("stepTime", (job.elapsed == null ? "" : `${fmt(job.elapsed)} / `) + `${fmt(job.seconds)} 秒`);
    byId("stepBar").value = (job.elapsed ?? 0) / job.seconds;
  }
  put("speed", job.seconds ? fmt(Math.floor(3600 / job.seconds)) : "—");
  put("leftLabel", job.limited != null ? "限时剩余" : "剩余次数");
  put("left", job.limited != null ? duration(job.limited) : fmt(job.remaining));
  const estimate = job.limited ?? (job.seconds && job.remaining != null
    ? Math.max(0, job.remaining * job.seconds - (job.elapsed ?? 0)) : null);
  put("finish", active ? finish(estimate) : "—");
  put("queue", job.queueCount == null ? "—" : `${fmt(job.queueCount)} 项`);
  byId("queueItems").hidden = !job.queue.length;
  put("queueItems", job.queue.join(" → "));
  put("timingHint", job.state === "travel" ? "移动或存取物品中，不用路程估算工作速度。"
    : working ? "按当前速度估算，不含往返和排队。未显示上限时不推算完成时间。"
    : "开始工作后自动估算次数和完成时间。");

  const elapsed = Math.max(0, (Date.now() - session.started) / 1000);
  const delta = job.silver != null && session.opening != null ? job.silver - session.opening : null;
  put("sessionTime", clock(elapsed));
  put("silver", fmt(job.silver));
  put("delta", signed(delta), tone(delta));
  const hourly = delta != null && elapsed >= 60 ? Math.round(delta * 3600 / elapsed) : null;
  put("hourly", signed(hourly), tone(hourly));
  put("sessionHint", "余额变动包含买卖和支出。" + (elapsed < 60 ? "满 1 分钟后折算时薪。" : "刷新游戏会重新计时。"));
  const bag = job.bag;
  const full = bag && bag.used >= bag.total;
  put("bagCount", bag ? `${bag.used} / ${bag.total} 格${full ? " · 已满" : ""}` : "—", full ? "warn" : "");
  byId("bagBar").hidden = !bag;
  byId("bagBar").value = bag ? bag.used / bag.total : 0;
  byId("bagBar").dataset.tone = full ? "warn" : "";
}

function workSeconds(option) {
  const job = live.job;
  const active = option.code === live.work?.code && job?.state === "working" && (!job.skillName || job.skillName === option.skill);
  return active && job.seconds ? job.seconds : option.seconds;
}

function sourcePlan() {
  if (live.selection) return live.selection;
  const job = live.job;
  const work = live.work;
  const seconds = work ? workSeconds(work) : job?.seconds;
  if (!seconds) return null;
  return { kind: "当前工作", name: work ? workTitle(work) : job.name, seconds, count: job?.remaining,
    skill: work?.skill, xpRate: work?.experience ? work.experience * 3600 / seconds : null };
}

function displayMarketSync() {
  const { sync, catalog } = live;
  byId("marketSync").hidden = !sync || Boolean(savedDrafts);
  if (!sync || savedDrafts) return;
  const { mode, auto, wait } = sync;
  byId("marketAuto").checked = auto;
  const canRead = mode === "ready" || mode === "failed";
  byId("marketOnce").disabled = !canRead || wait > 0;
  put("marketOnce", mode === "loading" ? "读取中…" : canRead && wait ? `${wait} 秒后可读` : mode === "failed" ? "重试" : "读取一次");
  const messages = {
    waiting: "进入角色并保持游戏连接后可读。",
    dictionary: "正在加载中文物品名…",
    fallback: "当前无法直读。请使用简体中文，或打开游戏市场列表识别。",
    unavailable: "游戏没有提供市场查询，暂用已记录的报价。",
    page: "沿用游戏市场加载的目录，不重复查询。",
    pageFallback: "游戏市场已打开，暂未读到分级目录，先识别可见报价。",
    loading: "正在通过游戏读取分级报价…",
    failed: "读取失败，保留原行情。自动查询已暂停，请稍后手动重试。"
  };
  const priceTime = catalog && new Date(catalog.updated);
  const stale = catalog && expired(catalog);
  const last = stale ? "上次目录报价已过期" : catalog ? `${catalog.origin === "page" ? "市场页" : "后台"} ${pad(priceTime.getHours())}:${pad(priceTime.getMinutes())} · ${catalog.priced} 条报价`
    + (catalog.skipped ? ` · 跳过 ${catalog.skipped} 条` : "") : "";
  const message = messages[mode] || last || (auto ? "等候下次查询，现有报价见行情簿。" : "点「读取一次」更新报价，也可开启自动更新。");
  const warn = stale || ["failed", "fallback", "unavailable"].includes(mode);
  put("syncState", mode === "page" && last ? last + "。不重复查询。" : message, warn ? "warn" : mode === "ready" && last ? "good" : "");
}

function displaySources() {
  const source = sourcePlan();
  const batch = live.selection?.batch;
  const market = live.market;
  const skill = live.activeSkill;
  byId("planFromGame").hidden = !source || (!live.selection && Boolean(live.work) && drafts.plan.code === live.work.code);
  byId("batchFromGame").hidden = !batch && !live.selection?.alternatives;
  put("planSource", source ? `游戏选择 · ${source.kind}` : "");
  put("selectionName", source?.name || "尚未选择工作");
  byId("usePlan").disabled = !source;
  const facts = [];
  if (source?.seconds) facts.push(`${fmt(source.seconds)} 秒/次`);
  if (source?.count) facts.push(`${fmt(source.count)} 次`);
  if (source?.rate) facts.push(`时产 ${fmt(source.rate)}`);
  if (source?.xpRate) facts.push(`${fmt(source.xpRate)} 经验/时`);
  else if (source?.experience && batch) facts.push(`整批 ${fmt(source.experience)} 经验`);
  if (source?.vendorRate) facts.push(`商人估值 ${fmt(source.vendorRate)} 银/时`);
  put("selectionInfo", facts.join(" · "));
  const levelText = (source?.plans ?? []).map(plan =>
    plan.description + (plan.seconds && !plan.description.includes("（") ? ` · ${duration(plan.seconds)}` : "")
  ).join("\n");
  put("levelPlans", levelText);
  byId("levelPlans").hidden = !levelText;
  byId("useSkill").hidden = skill?.xp == null;
  if (skill?.xp != null) put("useSkill", `填入${skill.name}距升级经验 · ${fmt(skill.xp)}`);

  put("batchSource", batch?.name || (live.selection?.alternatives ? live.selection.name : "尚未选择配方"));
  byId("useBatch").disabled = !batch?.materials.length;
  put("batchInfo", batch?.materials.length
    ? `${batch.materials.length} 种材料 · 产出 ${fmt(batch.output)} · 费用 ${fmt(batch.fee)} 银` +
      (batch.maximum != null ? ` · 可做 ${fmt(batch.maximum)} 个` : "")
    : live.selection?.alternatives ? "此配方需要从多种材料中择一，请手动填写实际用料。"
    : "在游戏制作页（C）选择配方和批量，或直接填写整批用料。");
  const count = live.quotes?.filter(quote => quote.source === "list").length ?? 0;
  displayMarketSync();
  put("marketName", market ? itemTitle(market) : count ? `已读取 ${count} 行商品` : "市场行情");
  const price = market && journal.lookup(market);
  byId("quoteButtons").hidden = !market || Boolean(market.levels);
  byId("useTicket").hidden = !(market?.ticket?.price && market.ticket.quantity);
  put("marketInfo", market?.levels ? "各强化等级已分开记录，点开某一等级可读取一档数量。"
    : market && market.loaded === false ? "等待盘口加载，暂不计算一档量。"
    : market ? `商人${price?.merchantEstimated ? "约" : ""} ${price?.merchantBlocked ? "不收" : fmt(price?.merchant ?? market.merchant)} · 近期成交 ${fmt(market.recent)} 银。点击报价试算。`
    : count ? "已显示的列表价自动记入行情簿，打开详情可补充品级与一档量。"
    : live.sync ? "左一是最低卖价，右一是最高收购价。打开商品详情可补充一档量。"
    : "在市场（M）切换列表并滚动，或打开商品详情。左一是最低卖价，右一是最高收购价。");
  if (market) {
    for (const side of ["ask", "bid"]) {
      const quote = market[side];
      root.querySelector(`[data-quote="${side}"]`).disabled = !quote;
      put(`${side}Price`, fmt(quote?.price));
      put(`${side}Qty`, quote ? `数量 ${fmt(quote.quantity)}` : "暂无报价");
    }
    if (market.ticket) put("useTicket", `带入委托 · ${fmt(market.ticket.price)} 银 × ${fmt(market.ticket.quantity)}`);
  }
}

function materialQuote(material) {
  return journal.lookup(material)?.ask;
}

function updatePrices({ pricesChanged = false, stockChanged = false, formulas = false } = {}) {
  if (!pricesChanged && !stockChanged && !formulas) return;
  const batch = drafts.batch;
  const option = workByCode(batch.code);
  if (option) {
    const next = journal.batch(option, batch.turns);
    if (next && JSON.stringify(next) !== JSON.stringify(batch)) {
      drafts.batch = next;
      update("batch", false);
    } else displayBatch();
  } else refreshMaterials();
  if (stockChanged && !byId("planPane").hidden) displayPlan();
  displaySale();
}

function refreshMaterials() {
  drafts.batch.materials.forEach((row, index) => {
    if (!row.autoPrice) return;
    const price = fieldNumber(materialQuote(row)?.price);
    if (row.price === price) return;
    row.price = price;
    const input = byId("materials").children[index].querySelector('[data-field="price"]');
    input.value = price;
    validate(input);
  });
  displayBatch();
  displayMaterialQuotes();
}

function displayMaterialQuotes() {
  let available = 0;
  all("[data-material-price]").forEach((button, index) => {
    const row = drafts.batch.materials[index];
    const market = journal.lookup(row);
    const quote = market?.ask;
    button.hidden = !quote;
    if (!quote) return;
    if (!row.price || row.autoPrice) available++;
    const note = market.source === "list" ? "列表参考" : quote.quantity != null ? `一档 ${fmt(quote.quantity)} 件` : "深度未知";
    const caption = `采用左一 ${fmt(quote.price)} 银 · ${note}`;
    if (button.textContent !== caption) button.textContent = caption;
  });
  byId("priceMaterials").disabled = !available;
}

function saleSources(sale) {
  const sources = [];
  if (sale.fromBatch != null) sources.push({ id: "batch", label: "带入成本", unit: sale.fromBatch });
  if (sale.name.trim() && !sale.enhance && sale.rarity === "rarity-0") {
    for (const option of live.library?.options ?? []) {
      if (option.kind !== "制作" || option.locked || option.name !== sale.name.trim()) continue;
      const batch = journal.batch(option, 1);
      const unit = batch ? estimateBatch(batch).unit : null;
      sources.push({ id: option.code, label: option.skill + "配方", unit, option });
    }
  }
  const market = journal.lookup(sale);
  const recipes = sources.filter(source => source.option);
  if (recipes.length > 1) recipes.forEach((source, index) => { source.label += " " + (index + 1); });
  if (sale.basis?.startsWith("craft:") && !sources.some(source => source.id === sale.basis)) {
    sources.push({ id: sale.basis, label: "原配方待加载", unit: null });
  }
  sources.push({ id: "ask", label: "左一买入", unit: market?.ask?.price }, { id: "manual", label: "手填总价" });
  const cheapest = recipes.filter(source => source.unit != null).sort((first, second) => first.unit - second.unit)[0];
  const preferred = cheapest || recipes[0] || sources.find(source => source.id === "ask");
  const basis = sale.basis === "auto" ? preferred : sources.find(source => source.id === sale.basis) ?? sources.at(-1);
  const select = byId("saleBasis");
  if (select.options.length !== sources.length || sources.some((source, index) =>
      select.options[index].value !== source.id || select.options[index].text !== source.label)) {
    select.replaceChildren(...sources.map(source => new Option(source.label, source.id)));
  }
  select.value = basis.id;
  return { basis, market };
}

function displaySalePrices() {
  const sale = drafts.sale;
  const { basis, market } = saleSources(sale);
  const quantity = parseValue(sale.quantity, "count");
  const side = sale.side === "auto" ? market?.bid ? "bid" : "ask" : sale.side;
  if (side) {
    sale.price = fieldNumber(market?.[side]?.price);
    syncField("sale", "price");
  }
  if (!sale.manualMerchant && (sale.basis || side || market?.merchant != null || market?.merchantBlocked)) {
    sale.merchant = market?.merchantBlocked ? "" : fieldNumber(market?.merchant);
    if (market?.merchantRaw != null) sale.merchantRaw = market.merchantRaw;
    else delete sale.merchantRaw;
    syncField("sale", "merchant");
  }
  if (basis.id !== "manual") {
    const cost = basis.unit != null && quantity ? Math.round(basis.unit * quantity * 100) : null;
    sale.cost = Number.isSafeInteger(cost) ? fieldNumber(cost / 100) : "";
    syncField("sale", "cost");
  }
  const selected = Boolean(sale.name.trim());
  put("saleTitle", selected ? itemTitle(sale) : "出售试算");
  byId("saleChoice").hidden = !selected ? false : Boolean(market?.ask || market?.bid);
  put("saleChoice", selected ? "暂无有效市场报价，可手填单价试算。" : "点「选物品试算」或在行情簿中点价格。");
  byId("salePrices").hidden = !selected;
  for (const button of all("[data-sale-side]")) {
    const direction = button.dataset.saleSide;
    const quote = market?.[direction];
    button.disabled = !quote;
    button.setAttribute("aria-pressed", String(Boolean(quote) && direction === side));
    const label = `${direction === "ask" ? "左一挂售" : "右一即卖"} ${fmt(quote?.price)}`;
    if (button.textContent !== label) button.textContent = label;
  }
  const bid = market?.bid;
  const limited = side === "bid" && bid?.quantity > 0 && quantity > bid.quantity;
  const hints = [];
  if (basis.id === "manual") hints.push("手填整批成本，改数量后请核对");
  else if (basis.unit == null) hints.push(basis.option ? "材料缺左一报价，暂不能算成本" : "成本待报价，可切换为手填总价");
  else hints.push(`按${basis.label} ${fmt(basis.unit)} 银/件分摊`);
  if (basis.option) hints.push(basis.option.materials.map(row => `${row.name}×${row.need}`).join("、") + ` → ${basis.option.output} 件`);
  if (market?.source === "list") hints.push("未分级列表参考价");
  else if (bid?.quantity != null) hints.push(`右一可收 ${fmt(bid.quantity)} 件${limited ? "，不足整批" : ""}`);
  else if (side === "bid" && bid) hints.push("右一数量未知");
  put("saleDepth", hints.join(" · "), limited ? "warn" : "");
  put("merchantLabel", "商人每件回收" + (sale.manualMerchant ? "（手填）" : market?.merchantEstimated ? "（估）" : ""));
  put("merchantUnit", !sale.manualMerchant && market?.merchantBlocked ? "不回收" : fmt(parseValue(sale.merchant)));
}

function nextExperience(skillName) {
  const skill = live.library?.skills.get(skillName);
  return experienceTo(skill, skill?.level + 1) ?? (skillName && live.activeSkill?.name === skillName ? live.activeSkill.xp : null);
}

function planValues(option) {
  const seconds = workSeconds(option);
  const xpEach = option.experience;
  return {
    seconds: String(seconds), perTurn: String(option.output), xpEach,
    xpRate: fieldNumber(xpEach * 3600 / seconds), xpNeed: fieldNumber(nextExperience(option.skill))
  };
}

function choosePlan(option, turns, navigate = true) {
  const values = planValues(option);
  const mixed = option.products?.length > 1;
  const quantity = mixed ? 0 : journal.owned(option.products?.[0] ?? option);
  const owned = quantity ?? 0;
  const untilNext = values.xpNeed > 0 && values.xpEach > 0 ? Math.max(1, Math.ceil(values.xpNeed / values.xpEach - 1e-9)) : 100;
  const target = owned + (turns || untilNext) * option.output;
  drafts.plan = {
    ...defaults.plan, ...values, name: workTitle(option), code: option.code, skill: option.skill,
    mixed, owned: String(owned), mode: "turn", target: String(target), unknownStock: quantity == null
  };
  byId("planAdvanced").open = false;
  update("plan", navigate);
  if (navigate) showPane("plan", true);
}

function useCurrentWork() {
  if (!live.work || drafts.plan.name || drafts.plan.target || drafts.plan.rate || drafts.plan.seconds) return;
  choosePlan(live.work, live.job?.remaining, false);
}

function syncPlan() {
  if (!byId("planPane").hidden) useCurrentWork();
  const plan = drafts.plan;
  const option = workByCode(plan.code);
  if (!option) return;
  const values = planValues(option);
  for (const [key, value] of Object.entries(values)) {
    if (value === plan[key]) continue;
    plan[key] = value;
    if (key !== "xpEach") syncField("plan", key);
  }
  displayPlan();
}

function displayPlan() {
  const plan = drafts.plan;
  const result = estimatePlan(plan);
  const option = workByCode(plan.code);
  const skill = live.library?.skills.get(plan.skill);
  journal.linkPlan("planRoute", option, result.turns);
  const need = parseValue(plan.xpNeed);
  put("planTitle", plan.name || "采集或制作");
  const facts = [];
  if (plan.skill) facts.push(plan.skill + (skill?.level ? ` ${skill.level} 级` : ""));
  if (plan.mode === "turn" && plan.seconds) facts.push(`${fmt(parseValue(plan.seconds))} 秒/次`);
  if (plan.xpEach) facts.push(`${fmt(plan.xpEach)} 经验/次`);
  else if (plan.xpRate) facts.push(`${fmt(parseValue(plan.xpRate))} 经验/时`);
  if (need != null) facts.push(`升级还差 ${fmt(need)} 经验`);
  put("planFacts", facts.join(" · ") || "选择项目后自动带入耗时、产量和经验，只需调整目标数量。");
  byId("planNext").hidden = !(option && !option.locked && skill?.level && need > 0 && plan.xpEach > 0);
  if (!byId("planNext").hidden) put("planNext", `按升到 ${skill.level + 1} 级规划 · ${fmt(Math.max(1, Math.ceil(need / plan.xpEach - 1e-9)))} 次`);
  put("planTargetLabel", plan.mixed ? "采集目标次数" : "目标总数（含已有）");
  put("planOwnedLabel", plan.mixed ? "已完成次数" : "现在已有");
  put("planExample", plan.mixed ? "该采集点有多种产物，按采集次数算，不保证单种掉落数量。"
    : plan.unknownStock ? "库存未读齐，已有数量先按 0 估算，可修改。"
    : option ? `每次出 ${option.output} 件。目标减已有，按整次工作计算。` : "例如已有 20 件，想攒到 100 件，就再做 80 件。");
  byId("rateInputs").hidden = plan.mode !== "rate";
  byId("turnInputs").hidden = plan.mode !== "turn";
  all("[data-mode]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.mode === plan.mode)));
  put("planGap", fmt(result.missing) + (!plan.mixed && result.turns != null ? ` · ${fmt(result.turns)} 次` : plan.mixed ? " 次" : ""));
  put("planTime", duration(result.time));
  put("planEnd", finish(result.time));
  put("planXP", fmt(result.xp));
  put("planLevel", duration(result.upgrade), result.upgrade != null ? "good" : "");
  let hint = result.time == null ? "选项目并填目标，或手动调整速度。" : "按连续工作估算，不计路程和补给。";
  if (plan.mode === "turn" && result.rate) hint = `时产约 ${fmt(result.rate)}。` + hint;
  if (result.upgrade == null) hint += "未读到升级进度时，可在「手动调整」补填经验。";
  if (option?.locked) hint = option.locked + "，以下仅作试算。" + hint;
  put("planHint", hint);
}

function openRecipes() {
  byId("recipeCard").hidden = false;
  byId("batchEditor").open = false;
  showPane("batch", true);
}

function showBatch(editing = false) {
  byId("recipeCard").hidden = true;
  const editor = byId("batchEditor");
  editor.open = editing;
  byId("batchTurns").value = String(drafts.batch.turns ?? 1);
  validate(byId("batchTurns"));
  showPane("batch", !editing);
  if (editing) editor.scrollIntoView({ block: "start" });
}

function chooseBatch(option, turns = 1) {
  const batch = journal.batch(option, turns);
  if (!batch) return toast("批量太大，无法精确计算，请减少次数");
  drafts.batch = batch;
  update("batch");
  showBatch();
}

function scaleBatch() {
  const input = byId("batchTurns");
  validate(input);
  const option = workByCode(drafts.batch.code);
  const batch = option && journal.batch(option, parseValue(input.value, "count"));
  if (!batch) {
    input.setAttribute("aria-invalid", "true");
    displayBatch();
    return;
  }
  drafts.batch = batch;
  update("batch");
}

function editBatch() {
  byId("recipeCard").hidden = true;
  delete drafts.batch.code;
  delete drafts.batch.turns;
}

function displayIngredients(result) {
  const rows = drafts.batch.materials.map((material, index) => {
    const { short } = result.rows[index];
    const row = element("div", null, "ingredient");
    const name = material.rarity && material.rarity !== "rarity-0" || material.enhance ? itemTitle(material) : material.name;
    const label = `${name || "未命名材料"} × ${fmt(parseValue(material.need))}`;
    const title = name ? markItem(action(label, () => journal.inspect(material)), material) : element("strong", label);
    const held = journal.held(material);
    const owned = `可用 ${fmt(parseValue(material.have))}`;
    const count = element("span", short == null ? "库存未知" : short ? `${owned} · 缺 ${fmt(short)}` : owned + " · 已齐");
    count.dataset.tone = short == null ? "" : short > 0 ? "warn" : "good";
    const price = parseValue(material.price, "money");
    const quoted = journal.lookup(material);
    const order = quoted?.ask;
    const cost = price != null && parseValue(material.need) ? price * parseValue(material.need) : null;
    let note = price == null ? "缺左一报价" : `${material.autoPrice ? "左一" : "单价"} ${fmt(price)} 银 · 小计 ${fmt(cost)} 银`;
    if (material.autoPrice && order?.quantity != null && order.quantity < parseValue(material.need)) note += " · 一档量不足";
    if (material.autoPrice && quoted?.source === "list") note += " · 列表参考";
    if (held) note += " · 交付预留 " + fmt(held);
    row.append(title, count, element("small", note));
    return row;
  });
  byId("ingredientList").replaceChildren(...rows);
}

function displayOffers(batch, result) {
  const market = journal.lookup(batch);
  const offers = byId("batchOffers");
  offers.hidden = !batch.name.trim();
  if (offers.hidden) return;
  const lines = [element("h2", "这批卖掉能赚多少？")];
  for (const [side, caption] of [["bid", "右一即卖"], ["ask", "左一挂售"], ["merchant", "商人回收"]]) {
    const vendor = side === "merchant";
    const price = vendor ? market?.merchant : market?.[side]?.price;
    const sale = estimateSale({ price, quantity: batch.output, cost: result.total,
      merchant: market?.merchant, merchantRaw: market?.merchantRaw });
    const net = vendor ? sale.merchantNet : sale.net;
    const profit = net != null && result.total != null ? net - result.total : null;
    const row = !vendor && price ? action(null, () => transferOption(batch, result.total, price, side), "line offer") : element("div", null, "line offer");
    const estimate = vendor && market?.merchantEstimated ? "约 " : "";
    const label = `${caption} · ${estimate}${fmt(price)}`;
    const lack = vendor && market?.merchantBlocked ? "不回收" : price == null ? "暂无报价" : "待核对";
    const value = element("strong", profit != null ? signed(profit) + " 银" : net == null ? lack : `实收 ${fmt(net)} 银`);
    value.dataset.tone = tone(profit);
    row.append(element("span", label), value);
    lines.push(row);
  }
  const detail = ["按整批计算，市场扣 3% 税"];
  if (market?.bid?.quantity != null && market.bid.quantity < batch.output) detail.push("右一量不足");
  else if (market?.bid && market.bid.quantity == null) detail.push("右一数量未知");
  if (market?.source === "list") detail.push("未分级列表价");
  if (result.total == null) detail.push("缺成本只显示实收");
  lines.push(element("p", detail.join(" · "), "hint"));
  offers.replaceChildren(...lines);
}

function displayBatch() {
  const batch = drafts.batch;
  const option = workByCode(batch.code);
  const visible = byId("recipeCard").hidden;
  const invalid = option && byId("batchTurns").getAttribute("aria-invalid") === "true";
  journal.linkPlan("batchRoute", invalid || !visible ? null : option, batch.turns);
  byId("batchSelection").hidden = !visible;
  byId("batchResults").hidden = !visible || invalid;
  byId("resumeBatch").hidden = !batch.name.trim() && !batch.materials.some(row => row.name);
  if (!byId("resumeBatch").hidden) put("resumeBatch", "继续试算 · " + (batch.name || "手填配方"));
  byId("batchScale").hidden = !option;
  byId("planBatch").hidden = byId("compareBatch").hidden = !option;
  byId("ingredientList").hidden = Boolean(invalid);
  put("batchLabel", option ? `${option.skill} ${option.level} 级${option.locked ? " · " + option.locked : ""}` : batch.code ? "原配方未加载 · 上次试算" : "自定义配方");
  put("batchTitle", batch.name || "整批用料");
  if (option) {
    const limit = stockTurns(option, journal.owned);
    put("useStock", limit == null ? "现料未知" : `现料做 ${fmt(limit)} 次`);
    byId("useStock").disabled = !limit;
    put("compareBatch", journal.isPicked(option) ? "查看自选" : "加入对比");
  }
  if (invalid) {
    put("batchFacts", "请输入有效的正整数次数，或缩小批量。", "warn");
    return;
  }
  const info = [`产出 ${fmt(parseValue(batch.output))} 件`, `制作费 ${fmt(parseValue(batch.fee))} 银`];
  if (batch.seconds) info.push(duration(parseValue(batch.seconds)));
  if (batch.experience) info.push(`${fmt(parseValue(batch.experience))} 经验`);
  put("batchFacts", info.join(" · "));
  const result = estimateBatch(batch);
  let gaps = 0;
  let unknown = 0;
  let unpriced = 0;
  all("[data-short]").forEach((node, index) => {
    const row = result.rows[index];
    if (row.short > 0) gaps++;
    if (row.short == null) unknown++;
    if (row.price == null) unpriced++;
    node.textContent = row.short == null ? "待填" : row.short ? `缺 ${fmt(row.short)}` : "已齐";
    node.dataset.tone = row.short == null ? "" : row.short ? "warn" : "good";
  });
  put("batchTotal", fmt(result.total));
  put("batchPurchase", fmt(result.purchase));
  put("batchUnit", fmt(result.unit));
  byId("toSale").disabled = !parseValue(batch.output, "count");
  const parts = [];
  if (gaps) parts.push(`缺 ${gaps} 种材料`);
  if (unknown) parts.push(`${unknown} 种库存或用量未知`);
  if (!gaps && !unknown && result.rows.length) parts.push("材料已齐");
  if (unpriced) parts.push(`${unpriced} 种待报价，可在市场更新或展开配方补填`);
  if (!result.rows.length) parts.push("无材料，仅计制作费");
  else if (result.unit == null && !unpriced) parts.push("请核对用量、价格和产出");
  else if (result.unit != null) parts.push("成本含制作费，补货仅计缺口");
  put("batchHint", parts.join(" · "));
  if (visible) {
    displayIngredients(result);
    displayOffers(batch, result);
  }
}

function displaySale() {
  const sale = drafts.sale;
  displaySalePrices();
  const reference = byId("saleReference");
  const hints = sale.name ? journal.hints(sale) : [];
  reference.hidden = !hints.length;
  reference.textContent = hints.join("\n") + "  ›";
  const result = estimateSale(sale);
  put("profit", signed(result.profit), tone(result.profit));
  put("breakEven", fmt(result.breakEven));
  put("unitProfit", signed(result.unitProfit), tone(result.profit));
  put("roi", result.returnRate == null ? "—" : `${fmt(result.returnRate)}%`);
  put("gross", fmt(result.gross));
  put("tax", fmt(result.tax));
  put("net", fmt(result.net));
  put("merchantTotal", fmt(result.merchantNet));
  put("vsMerchant", signed(result.versusMerchant), tone(result.versusMerchant));
  let hint = "按一笔成交估算，税额向下取整，分笔成交可能不同。";
  if (result.gross == null) hint = "选一个报价或填写正整数单价与数量。";
  else if (result.profit == null) hint = "缺成本时仅显示实收，不把成本当作 0。" + hint;
  if (result.belowMinimum) hint = `低于挂单下限 ${fmt(result.minimum)} 银，仅供试算。` + hint;
  if (result.overflow) hint = "成交金额过大，无法精确计算。";
  put("saleHint", hint, result.belowMinimum || result.overflow ? "warn" : "");
}

const display = { plan: displayPlan, batch: displayBatch, sale: displaySale };

function save(group) {
  if (savedDrafts) return;
  platform.save({ [group]: drafts[group] }).catch(() => toast("未能保存本机草稿"));
}

function drawMaterials() {
  const container = byId("materials");
  container.replaceChildren();
  drafts.batch.materials.forEach((material, index) => {
    const row = byId("materialRow").content.firstElementChild.cloneNode(true);
    const grade = row.querySelector("[data-grade-select]");
    grade.value = material.rarity || "rarity-0";
    grade.addEventListener("change", () => {
      editBatch();
      material.rarity = grade.value;
      material.price = "";
      material.autoPrice = true;
      material.price = fieldNumber(materialQuote(material)?.price);
      update("batch");
    });
    for (const input of row.querySelectorAll("[data-field]")) {
      const key = input.dataset.field;
      input.value = material[key] ?? "";
      validate(input);
      input.addEventListener("input", () => {
        editBatch();
        material[key] = input.value;
        if (key === "price") material.autoPrice = false;
        if (key === "name") {
          material.enhance = 0;
          material.autoPrice = true;
          material.price = fieldNumber(materialQuote(material)?.price);
          row.querySelector('[data-field="price"]').value = material.price;
        }
        validate(input);
        displayBatch();
        displayMaterialQuotes();
        save("batch");
      });
    }
    row.querySelector("[data-remove]").addEventListener("click", () => {
      editBatch();
      drafts.batch.materials.splice(index, 1);
      update("batch");
      byId("addMaterial").focus();
    });
    row.querySelector("[data-material-price]").addEventListener("click", () => {
      const quote = materialQuote(material);
      if (!quote) return;
      material.price = String(quote.price);
      material.autoPrice = true;
      update("batch");
    });
    container.append(row);
  });
  displayMaterialQuotes();
}

function update(group, persist = true) {
  for (const input of all(`[data-bind^="${group}."]`)) {
    const key = input.dataset.bind.split(".")[1];
    input.value = drafts[group][key] ?? (key === "rarity" ? "rarity-0" : "");
    validate(input);
  }
  if (group === "batch") drawMaterials();
  display[group]();
  if (persist) save(group);
}

function importPlan() {
  const source = sourcePlan();
  if (!source) return;
  if (!live.selection && live.work) return choosePlan(live.work, live.job?.remaining);
  const candidates = (live.library?.options ?? []).filter(option => option.kind === source.kind &&
    (!source.skill || option.skill === source.skill) && [option.name, option.place].includes(source.name));
  const match = candidates.length === 1 ? candidates[0] : null;
  if (match && !source.xpRate) return choosePlan(match, source.count);
  const perTurn = source.output && source.count ? source.output / source.count : null;
  const byTurn = source.seconds && (!source.rate || Number.isInteger(perTurn));
  const target = source.output ?? (source.count && source.rate && source.seconds
    ? Math.round(source.count * source.rate * source.seconds / 3600) : source.count);
  drafts.plan = {
    ...defaults.plan, name: source.name, mode: byTurn ? "turn" : "rate", skill: source.skill,
    rate: fieldNumber(source.rate), seconds: fieldNumber(source.seconds),
    perTurn: Number.isInteger(perTurn) && perTurn > 0 ? String(perTurn) : "1",
    target: fieldNumber(target ?? 100), xpRate: fieldNumber(source.xpRate),
    xpEach: byTurn && source.batch && source.count && source.experience ? source.experience / source.count : null,
    xpNeed: fieldNumber(nextExperience(source.skill))
  };
  update("plan");
  toast(byTurn && !perTurn ? "按单次产出 1 带入，请核对实际产量" : "规划已带入，可继续调整目标");
}

function importBatch() {
  const batch = live.selection?.batch;
  if (!batch?.materials.length) return;
  const previous = drafts.batch;
  let reused = false;
  const materials = batch.materials.map((row, index) => {
    const old = previous.materials[index];
    const same = batch.name === previous.name && row.name && row.name === old?.name &&
      row.rarity === old.rarity && (row.enhance || 0) === (old.enhance || 0);
    const manual = same && !old.autoPrice ? old.price : "";
    const quote = materialQuote(row);
    if (manual) reused = true;
    return { ...row, need: fieldNumber(row.need), have: fieldNumber(row.have),
      price: manual || fieldNumber(quote?.price), autoPrice: !manual };
  });
  drafts.batch = {
    ...defaults.batch, ...batch, output: fieldNumber(batch.output), fee: fieldNumber(batch.fee),
    seconds: fieldNumber(batch.seconds), experience: fieldNumber(batch.experience), materials
  };
  update("batch");
  showBatch();
  toast(reused ? "已沿用手填单价，其余按左一补齐" : "已带入整批用量和可用的左一价");
}

function saleItem(item) {
  return { name: item.name.trim(), rarity: item.rarity || "rarity-0", enhance: item.enhance || 0 };
}

function showSale() {
  update("sale");
  byId("saleAdvanced").open = false;
  journal.marketPage("calculator");
  showPane("sale", true);
}

function chooseSale(item, quantity) {
  drafts.sale = { ...defaults.sale, ...saleItem(item), basis: "auto", side: "auto" };
  if (Number.isSafeInteger(quantity) && quantity > 0) drafts.sale.quantity = String(quantity);
  showSale();
}

function applyQuote(quote, market = live.market, side) {
  if (!market || !quote?.price) return;
  const item = saleItem({ ...market, ...quote });
  const same = itemKey(item) === itemKey(saleItem(drafts.sale));
  const base = same ? drafts.sale : { ...defaults.sale, basis: "auto" };
  const quantity = quote.name && quote.quantity ? String(quote.quantity) : base.quantity;
  drafts.sale = { ...base, ...item, quantity, side, price: String(quote.price) };
  showSale();
  if (market.source === "list") toast("已采用未分级的列表参考价");
}

function transferCost() {
  transferOption(drafts.batch, estimateBatch(drafts.batch).total);
}

function transferOption(batch, total, price, side) {
  const quantity = parseValue(batch.output, "count");
  if (!quantity) return toast("请核对产出数量");
  const fromBatch = total == null ? null : total / quantity;
  const linked = workByCode(batch.code);
  const basis = linked && !linked.locked ? batch.code : fromBatch == null ? "manual" : "batch";
  drafts.sale = {
    ...defaults.sale, ...saleItem(batch), quantity: String(quantity), cost: fieldNumber(total),
    price: fieldNumber(price) || batch.salePrice || "", side: side || (price || batch.salePrice ? "" : "auto"),
    basis, fromBatch: basis === "batch" ? fromBatch : null
  };
  showSale();
  toast(total == null ? "已带入产量，缺成本只显示实收" : "已带入产量和成本，可直接修改售价");
}

async function refresh(reset = false, requestMarket = false) {
  if (savedDrafts || !platform.available || document.hidden) return;
  const request = ++revision;
  let status;
  try {
    status = await platform.read(reset, requestMarket);
    if (reset && status?.job) toast("已从当前余额重新计时");
  } catch {
    status = null;
  }
  if (request !== revision) return;
  const previousWork = live.work;
  const previousSeconds = previousWork && workSeconds(previousWork);
  live = status ?? { connection: "missing" };
  const changes = journal.observe(live);
  if (changes.progress || changes.formulas || previousWork !== live.work || (live.work && previousSeconds !== workSeconds(live.work))) syncPlan();
  updatePrices(changes);
  displayWatch();
  displaySources();
}

function displayAlerts() {
  const disabled = !platform.available || Boolean(savedDrafts);
  byId("testAlert").disabled = disabled;
  for (const input of all("[data-alert]")) {
    input.disabled = disabled;
    input.checked = !disabled && Boolean(alerts[input.dataset.alert]);
  }
  put("alertHint", disabled ? "示例或预览不发送通知。"
    : "可收起手札，请保留游戏标签页。手机锁屏、后台休眠或通知权限受限时可能错过提醒。");
}

async function changeAlert(input) {
  const enabled = input.checked;
  try {
    if (enabled) await platform.allowAlerts();
    const changed = { ...alerts, [input.dataset.alert]: enabled };
    await platform.save({ alerts: changed });
    alerts = changed;
  } catch {
    toast("未能启用提醒，请检查浏览器通知权限");
  }
  displayAlerts();
}

async function testAlert() {
  try {
    await platform.allowAlerts();
    const sent = await platform.testAlert();
    toast(sent ? "测试已发送，未收到请检查系统通知设置" : "发送失败，请检查系统通知设置");
  } catch {
    toast("未能发送，请检查浏览器通知权限");
  }
}

function toggleDemo() {
  revision++;
  if (savedDrafts) {
    Object.assign(drafts, savedDrafts);
    savedDrafts = null;
    live = journal.demo(null);
    refresh();
  } else {
    savedDrafts = structuredClone(drafts);
    drafts.plan = { ...defaults.plan, name: "开采铜矿", target: "800", owned: "240", rate: "1000", xpRate: "6000", xpNeed: "1200" };
    drafts.batch = { ...defaults.batch, name: "铜锭", skill: "锻造", seconds: "120", experience: "120", output: "20", fee: "20", materials: [
      { name: "铜矿石", rarity: "rarity-0", have: "24", need: "40", price: "5", autoPrice: true },
      { name: "煤炭", rarity: "rarity-0", have: "32", need: "20", price: "3", autoPrice: true }
    ] };
    drafts.sale = { ...defaults.sale, name: "铜锭", price: "22", quantity: "20", cost: "280", merchant: "10" };
    live = {
      connection: "ready",
      session: { started: Date.now() - 1280000, opening: 11800 },
      job: {
        state: "working", phase: "采集中", name: "开采铜矿", skill: "采矿 16 级 · 约 12 分升级",
        remaining: 260, seconds: 3.6, elapsed: 1.8, queueCount: 2, queue: ["制作铜锭", "砍伐松木"],
        silver: 12480, bag: { used: 16, total: 24 }
      },
      selection: {
        name: "铜锭", kind: "制作", seconds: 6, count: 20, output: 20, rate: 600, xpRate: 3600,
        skill: "锻造", experience: 120,
        batch: { name: "铜锭", rarity: "rarity-0", skill: "锻造", seconds: 120, experience: 120, output: 20, fee: 20, maximum: 12, materials: [
          { name: "铜矿石", rarity: "rarity-0", have: 24, need: 40 }, { name: "煤炭", rarity: "rarity-0", have: 32, need: 20 }
        ] },
        plans: [{ description: "升 12 级：约 60 次", seconds: 360 }]
      },
      activeSkill: { name: "锻造", xp: 240 },
      market: { name: "铜锭", rarity: "rarity-0", source: "detail", ask: { price: 22, quantity: 58 }, bid: { price: 19, quantity: 34 }, merchant: 10, recent: 21.5 }
    };
    journal.demo(live);
  }
  byId("exitDemo").hidden = !savedDrafts;
  byId("guideDemo").textContent = savedDrafts ? "退出示例" : "体验示例";
  byId("recipeCard").hidden = false;
  byId("batchEditor").open = byId("planAdvanced").open = byId("saleAdvanced").open = false;
  byId("batchTurns").value = String(drafts.batch.turns ?? 1);
  validate(byId("batchTurns"));
  for (const group of Object.keys(drafts)) update(group, false);
  displayWatch();
  displaySources();
  displayAlerts();
  showPane("watch");
}

function bindEvents() {
  byId("saleReference").addEventListener("click", () => journal.inspect(drafts.sale, "uses"));
  const gradeFields = [...all("[data-grade-select]"), byId("materialRow").content.querySelector("[data-grade-select]")];
  for (const field of gradeFields) {
    ["普通", "优秀", "稀有", "史诗", "传说"].forEach((label, index) => field.add(new Option(label, "rarity-" + index)));
  }
  const tabs = all('[role="tab"]');
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => tab.id === "tab-batch" ? openRecipes() : showPane(tab.id.slice(4)));
    tab.addEventListener("keydown", event => {
      const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
      if (next == null) return;
      event.preventDefault();
      showPane(tabs[(next + tabs.length) % tabs.length].id.slice(4), true);
    });
  });
  all("[data-goto]").forEach(button => button.addEventListener("click", () => showPane(button.dataset.goto, true)));
  all("[data-mode]").forEach(button => button.addEventListener("click", () => {
    drafts.plan.mode = button.dataset.mode;
    delete drafts.plan.code;
    delete drafts.plan.xpEach;
    update("plan");
  }));
  all("[data-bind]").forEach(input => input.addEventListener("input", () => {
    const [group, key] = input.dataset.bind.split(".");
    drafts[group][key] = input.value;
    if (key === "name" || key === "rarity") drafts[group].enhance = 0;
    if (group === "plan") {
      if (key === "owned") drafts.plan.unknownStock = false;
      if (!["target", "owned"].includes(key)) delete drafts.plan.code;
      if (["name", "seconds", "xpRate", "rate"].includes(key)) delete drafts.plan.xpEach;
    }
    if (group === "batch") editBatch();
    if (group === "sale") {
      const sale = drafts.sale;
      if (key === "price") sale.side = "";
      if (key === "cost") sale.basis = "manual";
      if (key === "merchant") {
        sale.manualMerchant = true;
        delete sale.merchantRaw;
      }
      if (key === "name" || key === "rarity") {
        drafts.sale = { ...defaults.sale, name: sale.name, quantity: sale.quantity, rarity: sale.rarity, side: "auto", basis: "auto" };
      }
    }
    validate(input);
    display[group]();
    save(group);
  }));
  all("[data-reset]").forEach(button => button.addEventListener("click", () => {
    const group = button.dataset.reset;
    drafts[group] = structuredClone(defaults[group]);
    update(group);
    toast("已重置本页草稿");
  }));
  all("[data-quote]").forEach(button => button.addEventListener("click", () => applyQuote(live.market?.[button.dataset.quote], live.market, button.dataset.quote)));
  all("[data-sale-side]").forEach(button => button.addEventListener("click", () => {
    drafts.sale.side = button.dataset.saleSide;
    displaySale();
    save("sale");
  }));
  byId("saleBasis").addEventListener("change", event => {
    drafts.sale.basis = event.target.value;
    if (drafts.sale.basis === "manual") boundField("sale.cost").select();
    displaySale();
    save("sale");
  });
  all("[data-alert]").forEach(input => input.addEventListener("change", () => changeAlert(input)));
  byId("testAlert").addEventListener("click", testAlert);
  byId("helpOpen").addEventListener("click", () => byId("guide").showModal());
  byId("helpClose").addEventListener("click", () => byId("guide").close());
  byId("guideDemo").addEventListener("click", () => { byId("guide").close(); toggleDemo(); });
  byId("enterDemo").addEventListener("click", toggleDemo);
  byId("exitDemo").addEventListener("click", toggleDemo);
  byId("marketOnce").addEventListener("click", () => refresh(false, true));
  byId("marketAuto").addEventListener("change", event => {
    if (savedDrafts || !platform.setMarketAuto) return;
    try {
      platform.setMarketAuto(event.target.checked);
      refresh();
    } catch {
      displayMarketSync();
      toast("无法保存自动读取设置，请检查油猴权限");
    }
  });
  byId("resetSession").addEventListener("click", () => {
    if (!savedDrafts) return refresh(true);
    live.session = { started: Date.now(), opening: live.job.silver };
    displayWatch();
  });
  byId("usePlan").addEventListener("click", importPlan);
  byId("planNext").addEventListener("click", () => {
    const option = workByCode(drafts.plan.code);
    if (option) choosePlan(option);
  });
  byId("backRecipes").addEventListener("click", openRecipes);
  byId("resumeBatch").addEventListener("click", () => showBatch());
  byId("batchEditor").addEventListener("toggle", event => {
    if (event.currentTarget.open && !byId("recipeCard").hidden) showBatch(true);
  });
  byId("batchTurns").addEventListener("input", scaleBatch);
  byId("useStock").addEventListener("click", () => {
    const option = workByCode(drafts.batch.code);
    const turns = option && stockTurns(option, journal.owned);
    if (turns) chooseBatch(option, turns);
  });
  byId("planBatch").addEventListener("click", () => {
    const option = workByCode(drafts.batch.code);
    if (option) choosePlan(option, drafts.batch.turns);
  });
  byId("compareBatch").addEventListener("click", () => {
    const option = workByCode(drafts.batch.code);
    if (!option) return;
    if (journal.isPicked(option)) return journal.viewPicks();
    journal.togglePick(option);
    displayBatch();
  });
  byId("useBatch").addEventListener("click", importBatch);
  byId("priceMaterials").addEventListener("click", () => {
    let count = 0;
    for (const row of drafts.batch.materials) {
      const quote = materialQuote(row);
      if (quote && (!row.price || row.autoPrice)) {
        row.price = String(quote.price);
        row.autoPrice = true;
        count++;
      }
    }
    update("batch");
    toast(`已更新 ${count} 种材料，保留手填价`);
  });
  byId("saveOption").addEventListener("click", () => journal.add(drafts.batch));
  byId("useSkill").addEventListener("click", () => {
    drafts.plan.xpNeed = fieldNumber(live.activeSkill?.xp);
    delete drafts.plan.code;
    update("plan");
  });
  byId("addMaterial").addEventListener("click", () => {
    editBatch();
    drafts.batch.materials.push(emptyMaterial());
    update("batch");
    byId("materials").lastElementChild.querySelector("input").focus();
  });
  byId("useTicket").addEventListener("click", () => applyQuote(live.market?.ticket));
  byId("toSale").addEventListener("click", transferCost);
}

async function start() {
  const stored = await platform.load(["plan", "batch", "sale", "alerts"]).catch(() => ({}));
  for (const group of Object.keys(drafts)) Object.assign(drafts[group], stored[group]);
  alerts = stored.alerts ?? {};
  await journal.start();
  platform.listen(value => {
    alerts = value ?? {};
    displayAlerts();
  }, refresh, openTool);
  document.addEventListener("visibilitychange", () => refresh());
  bindEvents();
  for (const group of Object.keys(drafts)) update(group, false);
  refreshMaterials();
  displayWatch();
  displaySources();
  displayAlerts();
  refresh();
  setInterval(() => {
    if (document.hidden) return;
    refresh();
    if (!byId("planPane").hidden) displayPlan();
  }, 1500);
}

start();
