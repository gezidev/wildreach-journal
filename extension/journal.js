import { platform } from "./platform.js";
import { byId, all, fmt, pad, put, toast, element, action, markItem, paintRows, pressGroup, stepSize } from "./view.js";
import { PriceBook, itemTitle, expired, evaluateWorth, availableStock, makeBatch } from "./economy.js";
import { createWorkshop } from "./workshop.js";
import { createAdventure } from "./adventure.js";
import { buildAdviser } from "./strategy.js";
import { bankSuggestions } from "./trading.js";
import { createDepthProbe, rankPrices } from "./ranking.js";

const sourceNames = { bag: "背包", bank: "仓库", gear: "装备", tools: "工具" };
const siteNames = ["cn.wildreachidle.com", "wildreachidle.com"];
const freshStock = () => ({ sources: {}, visible: [], silver: null, caps: null, owner: "" });

function stamp(value, withDate = false) {
  const date = new Date(value);
  const time = pad(date.getHours()) + ":" + pad(date.getMinutes());
  return withDate ? `${date.getMonth() + 1}/${date.getDate()} ${time}` : time;
}

function stockRow(item, side, chooseSale) {
  const row = markItem(element("div", null, "stock-row"), item);
  const line = element("div", null, "line");
  const left = element("div");
  const locations = Object.entries(item.locations).map(([key, qty]) => `${sourceNames[key]} ${fmt(qty)}`);
  left.append(action(itemTitle(item), () => chooseSale(item)), element("small", locations.join(" · ")));
  const right = element("div");
  right.append(element("strong", item.amount == null ? "缺价" : fmt(item.amount) + " 银", item.amount == null ? "muted" : "gold"));
  right.append(element("small", `${fmt(item.quantity)} × ${fmt(item.unit)}`));
  line.append(left, right);
  row.append(line);
  if (side === "merchant") {
    const label = item.quote?.merchantBlocked ? "商人不收" : item.quote?.merchantEstimated ? "按物品资料估算" : "商人回收";
    row.append(element("small", label));
  } else if (item.quote?.updated) {
    const detail = item.quote.source === "list" ? "未分级列表价" : "分级报价";
    const depth = item.covered ? ` · 右一覆盖 ${fmt(item.covered)} 件` : "";
    row.append(element("small", `${detail} ${stamp(item.quote.updated, true)}${depth}`));
  }
  return row;
}

function bankRow(item, chooseSale) {
  const { advice, free, quote } = item;
  const card = markItem(element("div", null, "stock-row bank-row"), item);
  const amounts = ["仓库 " + fmt(item.total)];
  if (item.locked) amounts.push("锁定 " + fmt(item.locked));
  if (item.reserved) amounts.push("预留 " + fmt(item.reserved));
  amounts.push("可卖 " + fmt(free));
  const head = element("div", null, "heading");
  const title = itemTitle(item);
  head.append(free ? action(title, () => chooseSale(item, free)) : element("strong", title));
  const total = advice?.net == null ? free ? "待核价" : "保留" :
    (advice.estimated ? "约 " : "") + fmt(advice.net) + " 银";
  head.append(element("strong", total, advice?.net != null ? "gold" : "muted"));
  card.append(head, element("small", amounts.join(" · ")));
  if (!advice) return card;
  const plan = [];
  if (advice.useBid) {
    plan.push("右一 " + fmt(advice.count) + " 件，税后 " + fmt(advice.market));
    if (advice.unsold) plan.push("剩 " + fmt(advice.unsold) + " 件保留");
    else if (advice.count < free) plan.push("余下卖商人 " + fmt(advice.leftover));
    if (advice.advantage > 0) plan.push("比全卖商人多 " + fmt(advice.advantage));
  } else if (advice.vendor != null) plan.push(advice.pending || advice.unknown ? "商人可收 " + fmt(free) + " 件" : "全卖商人");
  if (advice.pending) plan.push("右一量待核，暂不计");
  else if (advice.unknown) plan.push("市场缺价");
  else if (!item.tradable) plan.push("不可交易");
  else if (!quote?.bid) plan.push("暂无收购");
  const decision = element("p", plan.join(" · "), "bank-plan");
  if (advice.useBid) decision.dataset.tone = "good";
  card.append(decision);
  const comparison = [advice.blocked ? "商人不收" : advice.vendor == null ? "商人价未知" :
    "全卖商人 " + (quote.merchantEstimated ? "约 " : "") + fmt(advice.vendor)];
  if (item.tradable && quote?.bid) comparison.push("右一 " + fmt(quote.bid.price) + " × " + (quote.bid.quantity == null ? "?" : fmt(quote.bid.quantity)));
  if (advice.listing != null) comparison.push("若左一全成交 " + fmt(advice.listing));
  card.append(element("small", comparison.join(" · ")));
  return card;
}

function mergeInventory(stock, inventory, now) {
  const visible = Object.keys(inventory.sources);
  let changed = stock.visible.join() !== visible.join() || stock.filtered !== inventory.filtered;
  for (const key of ["silver", "caps", "owner"]) {
    const value = inventory[key];
    if (value != null && value !== "" && value !== stock[key]) {
      stock[key] = value;
      changed = true;
    }
  }
  for (const [name, source] of Object.entries(inventory.sources)) {
    const previous = stock.sources[name];
    if (stock.visible.includes(name) && previous?.direct === source.direct && previous?.skipped === source.skipped &&
        JSON.stringify(previous?.items) === JSON.stringify(source.items)) continue;
    stock.sources[name] = { ...source, updated: now };
    changed = true;
  }
  stock.visible = visible;
  stock.filtered = inventory.filtered;
  return changed;
}

export function createJournal({ showPane, applyQuote, transferOption, updatePrices, chooseSale, choosePlan, chooseBatch, openRecipes }) {
  const records = new Map();
  let site = siteNames.includes(platform.site) ? platform.site : siteNames[0];
  let state;
  let live = {};
  let page;
  let stock = freshStock();
  let demoBackup;
  let worthSide = "bid";
  let stockMode = "detail";
  const bankDetails = new Map();
  const bankProbe = createDepthProbe(bankDetails, () => !demoBackup && stockMode === "bank" && !byId("worthPane").hidden,
    () => displayWorth(false));
  let owned = availableStock(stock);
  let adviser = buildAdviser(null, stock, owned);
  let bookLimit = stepSize;
  let lastCatalog;
  let stockLimit = stepSize;
  let lastMinute = 0;
  let clearAction;
  const data = () => ({ state, stock, live, owned: adviser.available, adviser });
  const workshop = createWorkshop({
    data, saveOptions: () => save("options"), saveStars: () => save("stars"),
    openAdventure: (...args) => adventure.open(...args),
    showPane, openRecipes, chooseBatch, chooseSale, choosePlan, transferOption
  });
  const adventure = createAdventure({ data, showPane, inspect: workshop.inspect, choosePlan, chooseBatch });

  function save(key) {
    if (demoBackup) return;
    const value = key === "prices" ? state.book.all() : state[key];
    platform.save({ [key + ":" + site]: value }).catch(() => toast("本机存储失败，请检查可用空间"));
  }

  function confirmClear(message, callback) {
    clearAction = callback;
    put("clearMessage", message);
    byId("clearDialog").showModal();
  }

  function marketPage(pageName) {
    pressGroup("market-page", pageName);
    byId("bookCard").hidden = pageName !== "book";
    for (const card of all("[data-calculator]")) card.hidden = pageName !== "calculator";
    if (pageName === "book") displayBook();
  }

  function priceRow(quote) {
    const row = markItem(element("div", null, "price-grid price-row"), quote);
    const title = element("div");
    const stale = expired(quote);
    const type = { list: "列表", detail: "详情", level: "分级", catalog: "目录" }[quote.source];
    const label = element("small", `${stale ? "过期" : type} · ${stamp(quote.updated, true)}`);
    if (stale) label.dataset.tone = "warn";
    title.append(action(itemTitle(quote), () => chooseSale(quote)), label);
    row.append(title);
    for (const side of ["ask", "bid"]) {
      const order = quote[side];
      const button = action(null, () => applyQuote(order, quote, side), "");
      button.disabled = !order || stale;
      const depth = order?.quantity != null ? "× " + fmt(order.quantity)
        : order?.volume ? "总 " + fmt(order.volume) : "量未知";
      button.append(element("strong", fmt(order?.price)), element("small", order ? depth : "缺价"));
      const direction = side === "ask" ? "左一" : "右一";
      button.setAttribute("aria-label", `${itemTitle(quote)} ${direction} ${fmt(order?.price)} 银，带入试算`);
      row.append(button);
    }
    return row;
  }

  function displayBook() {
    const entries = state.book.all();
    const search = byId("bookSearch").value.trim().toLowerCase();
    const rows = entries.filter(item => itemTitle(item).toLowerCase().includes(search))
      .sort((first, second) => second.updated - first.updated || first.name.localeCompare(second.name, "zh-CN"));
    const priced = entries.filter(item => !expired(item) && (item.ask || item.bid)).length;
    put("bookTab", `行情簿 · ${entries.length}`);
    put("bookTip", `${priced} 条有效报价 · ${search ? "匹配 " : "共 "}${rows.length} 条记录`);
    byId("importPrices").disabled = Boolean(demoBackup);
    byId("exportPrices").disabled = byId("clearPrices").disabled = !entries.length;
    const empty = live.sync && !demoBackup ? "暂无行情。可读取市场目录、打开游戏市场或导入报价。" : "尚无行情。打开市场列表或商品详情，停留约 2 秒。";
    paintRows("book", rows, bookLimit, priceRow, search ? "没有匹配的商品" : empty);
  }

  function displayBank(search, automatic) {
    const prices = rankPrices(state.book, bankDetails);
    const rows = bankSuggestions(stock, adviser, live.library, prices)
      .filter(item => (itemTitle(item) + "仓库").toLowerCase().includes(search));
    const net = rows.reduce((sum, row) => sum + (row.advice?.net ?? 0), 0);
    const pending = rows.filter(row => row.advice?.pending);
    const unsold = rows.filter(row => row.advice?.unsold > 0).length;
    const warning = !demoBackup && stock.sources.bank && (!stock.sources.bank.direct || !stock.visible.includes("bank"))
      ? "快照可能未反映最新锁定或委托。" : "";
    const pendingOnly = rows.some(row => row.free) && !rows.some(row => row.advice?.net != null);
    put("bankNet", pendingOnly ? "到手金额待核" : (search ? "匹配项" : "已知") + "到手约 " + fmt(net) + " 银");
    put("bankHint", warning + "只算仓库，扣锁定和已接委托预留。按右一已知量扣税 3%，剩余与商人整批回收比较；挂售不计入。" +
      (pending.length ? pending.length + " 种收量待核。" : "") + (unsold ? unsold + " 种有余货。" : "") + "点物品名试算。");
    const checks = !demoBackup && live.sync?.auto ? rows.slice(0, stockLimit).filter(row => row.advice?.pending) : [];
    bankProbe.offer(byId("bankVerify"), checks, automatic);
    paintRows("stock", rows, stockLimit, item => bankRow(item, chooseSale), search ? "没有匹配的仓库物品" :
      stock.sources.bank ? "仓库暂无物品。" : "尚未读取仓库。进入角色后会自动同步。");
  }

  function displayWorth(automatic = true) {
    pressGroup("worth-side", worthSide);
    const result = evaluateWorth(stock, state.book, worthSide);
    const count = Object.keys(stock.sources).length;
    put("worthTotal", fmt(result.total));
    put("worthSummary", `已读取 ${count}/4 处 · ${result.rows.length} 种物品`);
    put("worthSilver", fmt(stock.silver));
    put("worthGoods", fmt(result.goods));
    put("worthMissing", String(result.missing), result.missing ? "warn" : "");
    put("worthLiquid", result.liquid == null ? "—" : fmt(result.liquid) + " 银", result.liquid != null ? "good" : "");
    const info = [worthSide === "merchant" ? "按商人回收价，不扣市场税。无详情时按物品资料估算，整批取整。" : "物品按全部数量估值，同品合计扣 3% 卖方税。"];
    if (stock.silver == null) info.push("余额未读取。");
    if (stock.caps != null) info.push(`${fmt(stock.caps)} 金币不折银。`);
    if (result.missing || result.skipped) info.push(`缺价与未识别物品不计入。${result.skipped ? "跳过 " + result.skipped + " 格。" : ""}`);
    if (result.indicative) info.push(`${result.indicative} 种采用未分级列表价。`);
    if (result.partial) info.push(`${result.partial} 种右一量不足或未知。`);
    info.push("可卖额只计已知右一量，不含余额。");
    put("worthHint", info.join(""));
    const sources = Object.entries(sourceNames).map(([key, label]) => {
      const source = stock.sources[key];
      const card = element("div");
      const line = element("div", null, "status");
      const unreadable = source?.skipped && !source.items.length;
      const total = unreadable ? "未识别" : source ? `${source.items.length} 格` : "未读取";
      const count = element("strong", total);
      const active = stock.visible.includes(key);
      if (active) count.dataset.tone = source.skipped ? "warn" : "good";
      line.append(element("span", label), count);
      const when = active ? (source.direct ? "角色直读" : "画面识别") : source ? "快照 " + stamp(source.updated) : "未同步";
      card.append(line, element("small", source?.skipped ? `${when} · 跳过 ${source.skipped} 格` : when));
      return card;
    });
    byId("stockSources").replaceChildren(...sources);
    const direct = stock.visible.filter(key => {
      const source = stock.sources[key];
      return source.direct && (source.items.length || !source.skipped);
    }).length;
    const mode = live.sync?.mode;
    const help = demoBackup ? "示例库存，不影响当前角色。"
      : direct === 4 ? "四处库存随角色自动更新，无需打开背包、仓库或装备页。"
      : stock.filtered ? "仓库筛选中，未替换快照。请清空搜索并选「全部」。"
      : mode === "dictionary" ? "正在加载物品名，稍后自动读取库存。"
      : mode === "waiting" ? "等待进入角色或恢复连接。未同步的快照不是实时库存。"
      : direct ? `${direct} 处已直读，其余请打开对应页面补充。`
      : "画面识别：依次打开背包、仓库（全部）和角色装备页。转移物品后请重看相关页面。";
    put("stockHint", (stock.owner ? stock.owner + " · " : "") + help + "库存只留在本页。", stock.filtered ? "warn" : "");
    byId("clearInventory").disabled = !count && stock.silver == null;
    const search = byId("stockSearch").value.trim().toLowerCase();
    pressGroup("stock-mode", stockMode);
    byId("bankSummary").hidden = stockMode !== "bank";
    if (stockMode === "bank") return displayBank(search, automatic);
    bankProbe.stop();
    const rows = result.rows.filter(item => {
      const locations = Object.keys(item.locations).map(key => sourceNames[key]).join("");
      return (itemTitle(item) + locations).toLowerCase().includes(search);
    });
    paintRows("stock", rows, stockLimit, item => stockRow(item, worthSide, chooseSale), search ? "没有匹配的库存" : "尚无已读取的物品。");
  }

  function show() {
    if (!byId("salePane").hidden) displayBook();
    if (!byId("worthPane").hidden) displayWorth();
    else bankProbe.stop();
    workshop.show();
    adventure.show();
  }

  function observe(status) {
    const now = Date.now();
    const minute = Math.floor(now / 60000);
    let pricesChanged = lastMinute !== minute;
    const formulas = status.library?.options !== live.library?.options;
    const gearChanged = status.gear !== live.gear || status.work?.code !== live.work?.code;
    const progress = status.library?.skills !== live.library?.skills;
    const socialChanged = status.adventure?.socialKey !== live.adventure?.socialKey ||
      status.adventure?.people !== live.adventure?.people;
    const routeChanged = status.adventure?.routeKey !== live.adventure?.routeKey;
    let stockChanged = status.sync?.mode !== live.sync?.mode;
    lastMinute = minute;
    if (!demoBackup && status.site !== site && records.has(status.site)) {
      site = status.site;
      bankProbe.stop();
      bankDetails.clear();
      state = records.get(site);
      lastCatalog = null;
      stock = freshStock();
      stockChanged = true;
      pricesChanged = true;
    }
    if ((status.page && page !== status.page) || (status.connection === "login" && live.connection !== "login") ||
        (status.inventory?.owner && stock.owner && status.inventory.owner !== stock.owner)) {
      state.recent = [];
      bankProbe.stop();
      bankDetails.clear();
      workshop.reset();
      adventure.reset();
      stock = freshStock();
      stockChanged = true;
    }
    if (status.page) page = status.page;
    live = status;
    state.book.merchantFor = live.library?.merchant;
    if (status.inventory && mergeInventory(stock, status.inventory, now)) stockChanged = true;
    if (!status.inventory && stock.visible.length) {
      stock.visible = [];
      stock.filtered = false;
      stockChanged = true;
    }
    let newCatalog = false;
    if (!demoBackup && status.catalog && status.catalog !== lastCatalog) {
      lastCatalog = status.catalog;
      newCatalog = state.book.recordCatalog(lastCatalog, now);
    }
    if (state.book.record(status.quotes ?? [], now) || newCatalog) {
      save("prices");
      pricesChanged = true;
    }
    if (stockChanged) owned = availableStock(stock);
    if (stockChanged || socialChanged || formulas) adviser = buildAdviser(live.adventure, stock, owned);
    if (pricesChanged && !byId("salePane").hidden) displayBook();
    if ((pricesChanged || stockChanged || formulas || socialChanged) && !byId("worthPane").hidden) displayWorth(pricesChanged || formulas);
    const changes = { pricesChanged, stockChanged: stockChanged || socialChanged, formulas, progress, socialChanged, routeChanged };
    workshop.observe(pricesChanged, changes.stockChanged, formulas, progress, gearChanged);
    adventure.observe(changes);
    if (!demoBackup) platform.renderInline?.(status, state.book, stock, pricesChanged || changes.stockChanged || formulas || gearChanged, pricesChanged, adviser);
    return changes;
  }

  function demo(status) {
    bankProbe.stop();
    bankDetails.clear();
    const fields = ["stockSearch", "bookSearch"];
    const values = status ? { stockSearch: "", bookSearch: "" } : demoBackup.values;
    if (!status) {
      ({ state, stock, live, owned, adviser, worthSide, stockMode, bookLimit, stockLimit } = demoBackup);
      demoBackup = null;
      workshop.preview(false);
      adventure.reset();
      adventure.observe({ pricesChanged: true, stockChanged: true });
    } else {
      workshop.preview(true);
      demoBackup = {
        state, stock, live, owned, adviser, worthSide, stockMode, bookLimit, stockLimit,
        values: Object.fromEntries(fields.map(id => [id, byId(id).value]))
      };
      worthSide = "bid";
      stockMode = "detail";
      bookLimit = stockLimit = stepSize;
      stock = freshStock();
      state = { book: new PriceBook(), options: [], stars: [], recent: [] };
      adventure.reset();
      const sample = (name, ask, bid, merchant) => ({
        name, source: "detail", rarity: "rarity-0", merchant,
        ask: { price: ask, quantity: 120 }, bid: { price: bid, quantity: 60 }
      });
      const pile = (name, quantity) => ({ name, rarity: "rarity-0", quantity });
      const crafting = { kind: "制作", skill: "锻造", output: 1, rarity: "rarity-0", fee: 1 };
      const options = [
        { ...crafting, code: "craft:copper", name: "铜锭", level: 1, seconds: 6, experience: 6,
          materials: [{ name: "铜矿石", need: 2 }, { name: "煤炭", need: 1 }] },
        { ...crafting, code: "craft:iron", name: "铁锭", level: 10, seconds: 8.5, experience: 9,
          materials: [{ name: "铁矿石", need: 2 }, { name: "煤炭", need: 2 }] },
        { code: "gather:copper", name: "铜矿石", place: "开采铜矿", skill: "采矿", kind: "采集", level: 1,
          products: [{ name: "铜矿石", weight: 1 }], output: 1, seconds: 3.6, experience: 6, fee: 0, materials: [] }
      ];
      const skills = new Map([["锻造", { kind: "制作", name: "锻造", level: 11, xp: 20 }],
        ["采矿", { kind: "采集", name: "采矿", level: 16, xp: 60 }]]);
      status.library = { options, items: [], skills };
      status.work = options[2];
      observe({
        ...status,
        quotes: [status.market, sample("铜矿石", 5, 4, 2), sample("煤炭", 3, 2, 1),
          sample("铁矿石", 8, 6, 3), sample("铁锭", 35, 29, 13)],
        inventory: {
          silver: status.job.silver, sources: {
            bag: { items: [pile("铜矿石", 24), pile("煤炭", 32)] },
            bank: { items: [pile("铜锭", 40), pile("铁矿石", 80), pile("铜矿石", 40)] }
          }
        }
      });
    }
    for (const id of fields) byId(id).value = values[id];
    marketPage("book");
    platform.preview?.(Boolean(status));
    return live;
  }

  function exportPrices() {
    const data = { site, demo: Boolean(demoBackup), exported: new Date().toISOString(), quotes: state.book.all() };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const link = element("a");
    link.href = url;
    link.download = `wildreach-${demoBackup ? "demo-" : ""}prices-${Date.now()}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function refreshBook() {
    bankProbe.stop();
    bankDetails.clear();
    save("prices");
    updatePrices({ pricesChanged: true });
    displayBook();
    workshop.observe(true);
    adventure.observe({ pricesChanged: true });
    if (!demoBackup) platform.renderInline?.(live, state.book, stock, true, true, adviser);
  }

  async function importPrices(event) {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file || demoBackup) return;
    if (file.size > 2 * 1024 * 1024) return toast("行情文件不能超过 2 MB");
    const current = state;
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      return toast("无法读取，请选择手札导出的 JSON 文件");
    }
    if (demoBackup || current !== state) return;
    if (data?.site !== site || data.demo !== false || !Array.isArray(data.quotes)) {
      return toast("请使用同一游戏站点导出的非示例行情");
    }
    const count = state.book.merge(data.quotes);
    if (count) refreshBook();
    toast(count ? `已合并 ${count} 条行情，保留原记录时间` : "没有可合并的新行情，已跳过重复、过期或无效记录");
  }

  async function start() {
    const keys = siteNames.flatMap(name => ["prices:" + name, "options:" + name, "stars:" + name]);
    const stored = await platform.load(keys).catch(() => ({}));
    for (const name of siteNames) {
      const stars = stored["stars:" + name];
      records.set(name, {
        book: new PriceBook(stored["prices:" + name] ?? []),
        options: stored["options:" + name] ?? [],
        stars: Array.isArray(stars) ? [...new Set(stars.filter(value => typeof value === "string" && value.trim()))] : [],
        recent: []
      });
    }
    state = records.get(site);
    for (const button of all("[data-market-page]")) button.addEventListener("click", () => marketPage(button.dataset.marketPage));
    for (const button of all("[data-worth-side]")) button.addEventListener("click", () => {
      worthSide = button.dataset.worthSide;
      displayWorth();
    });
    for (const button of all("[data-stock-mode]")) button.addEventListener("click", () => {
      bankProbe.stop();
      stockMode = button.dataset.stockMode;
      stockLimit = stepSize;
      displayWorth();
    });
    byId("bookSearch").addEventListener("input", () => { bookLimit = stepSize; displayBook(); });
    byId("bookMore").addEventListener("click", () => { bookLimit += stepSize; displayBook(); });
    byId("stockSearch").addEventListener("input", () => { bankProbe.stop(); stockLimit = stepSize; displayWorth(); });
    byId("stockMore").addEventListener("click", () => { stockLimit += stepSize; displayWorth(); });
    byId("toBook").addEventListener("click", () => marketPage("book"));
    byId("importPrices").addEventListener("click", () => byId("priceFile").click());
    byId("priceFile").addEventListener("change", importPrices);
    byId("exportPrices").addEventListener("click", exportPrices);
    byId("clearPrices").addEventListener("click", () => confirmClear("清空本站行情簿？下次读取的市场报价会重新记录。", () => {
      state.book = new PriceBook();
      state.book.merchantFor = live.library?.merchant;
      refreshBook();
    }));
    byId("clearInventory").addEventListener("click", () => confirmClear("清空本次库存快照？可直读或当前可见的库存会重新读取。", () => {
      stock = freshStock();
      owned = availableStock(stock);
      adviser = buildAdviser(live.adventure, stock, owned);
      updatePrices({ stockChanged: true });
      displayWorth();
      workshop.observe(false, true);
      adventure.observe({ stockChanged: true });
      if (!demoBackup) platform.renderInline?.(live, state.book, stock, true, false, adviser);
    }));
    byId("cancelClear").addEventListener("click", () => byId("clearDialog").close());
    byId("confirmClear").addEventListener("click", () => {
      byId("clearDialog").close();
      clearAction?.();
    });
    workshop.start();
    adventure.start();
  }

  return {
    start, show, marketPage, observe, demo, add: workshop.add, togglePick: workshop.togglePick, isPicked: workshop.isPicked,
    viewPicks: workshop.viewPicks,
    inspect: workshop.inspect, linkPlan: adventure.linkPlan,
    hints: item => adviser.hints(item), held: item => adviser.held(item),
    lookup: item => state.book.lookup(item), owned: item => adviser.available(item),
    batch: (option, turns) => makeBatch(option, turns, state.book, adviser.available)
  };
}
