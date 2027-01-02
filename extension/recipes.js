import { byId, all, fmt, signed, tone, put, element, action, markItem, pressGroup, setChoices } from "./view.js";
import { itemTitle, itemKey, stockTurns } from "./economy.js";
import { estimateSale } from "./calculations.js";
import { dropChance, goalVerbs } from "./strategy.js";
import { platform } from "./platform.js";

function warehouseCount(bank, item) {
  if (!bank) return "未读取";
  const key = itemKey({ ...item, rarity: item.rarity || "rarity-0" });
  return bank.items.reduce((total, row) => itemKey(row) === key ? total + row.quantity : total, 0);
}

function recipePrice(side, order) {
  const label = side === "ask" ? "左一" : "右一";
  if (!order) return label + (order === null ? "无单" : "未读取");
  const qty = order.quantity;
  const depth = qty >= 1000 ? Number((qty / 1000).toFixed(1)) + "k" : qty ?? "?";
  return label + fmt(order.price) + "*" + depth;
}

const atlasSymbols = [
  [/技能书|卷轴|纸|图纸|典/, "M3 5q5-2 9 1 4-3 9-1v14q-5-2-9 1-4-3-9-1Zm9 1v14M6 9h3m6 0h3M6 12h3m6 0h3", "lilac"],
  [/锭|金条|晶砖/, "M3 13 7 7h11l3 5-4 5H5Zm4-6 2 5h12M9 12l-4 5m4-9h7", "sky"],
  [/矿|水晶|碎片|宝石|晶石|钻|琥珀|星尘/, "M3 15 6 7l6-4 6 3 3 9-7 6H8Zm3-8 6 3 6-4m-6 4 2 11m-2-11-4 11m-5-6 6 1m4-1 8 0", "sky"],
  [/剑|刀|矛|枪|刺/, "M8 14 18 3l3 0v4L10 17M5 12l7 7M8 16l-5 5m-1-2 3 3M11 13l6-6", "rose"],
  [/盔|冠|帽/, "M4 12V10a8 8 0 0 1 16 0v2l-2 8-4 1v-7h3l1-3H6l1 3h3v7l-4-1Zm8-10v6m-2 9h4", "sky"],
  [/腰带|腰封|皮带/, "M8 7H4q-2 0-2 2v6q0 2 2 2h4m8-10h6v10h-6M8 6h8v12H8Zm8 6h-4m-7-1v2m14-1h.2", "amber"],
  [/项链|耳环|手链|挂坠|护符|戒指/, "M3 4c0 6 3 9 7 10m4 0c4-1 7-4 7-10M7 4l1 3m9-3-1 3m-4 4 4 5-4 5-4-5Zm-3 5h6", "lilac"],
  [/袍|胸甲|铠|衣|披风|铁甲|皮甲|布甲/, "m8 3-5 3 2 6h2l-1 8h12l-1-8h2l2-6-5-3c-1 4-7 4-8 0Zm-1 6 5 3 5-3m-5 3v5m-5 0h10", "mint"],
  [/甲|盾|靴|护/, "M12 3 4 6v5c0 5 3 8 8 10 5-2 8-5 8-10V6ZM12 3v18M5 8l7 3 7-3", "sky"],
  [/镐|镰/, "M11 10 3 19l2 2 9-9m-2-5 3-4 3 3-3 3M4 4q13-1 16 15l-7-8-3-3Z", "sky"],
  [/斧/, "M3 19 16 4l2 2L6 21Zm6-7Q4 10 3 5l8 1 5 4 3 7q-5 1-8-3", "rose"],
  [/钳|剪/, "M6 3 8 9l4 3 4-3 2-6m-8 1 2 4 2-4M5 21l3-6 4-3 4 3 3 6M8 21l2-4m6 4-2-4", "rose"],
  [/耙|叉/, "M3 19 13 9l2 2L5 21ZM10 5l9 9m-9-9 3-3m0 6 3-3m0 6 3-3m0 6 3-3", "mint"],
  [/管|筒/, "M4 13 14 3c4-2 9 3 7 7L11 20C7 23 1 17 4 13Zm0 0c4-2 9 3 7 7M7 9c4-2 9 3 7 7M6 16l2 2", "sky"],
  [/鱼竿|钓竿/, "M3 21 11 9q4-6 9-6v12c0 5-6 5-6 0l2 1M6 15l3 2M4 19l2 1", "mint"],
  [/木|枝|板|炭|原材/, "M4 13 15 4c3-2 7 2 5 5L9 20M4 13c-4 3 1 10 5 7s-1-10-5-7Zm2 2c-2 1 0 4 1 3m3-5 8-7", "amber"],
  [/药|剂|茶|饮|露|汁|瓶|精华|液/, "M9 3h6v3H9Zm1 3v4l-5 7q-2 4 3 4h8q5 0 3-4l-5-7V6M7 15q3-2 5 0t5 0m-6 3h.1", "rose"],
  [/草|花|苔|莲|菇|叶|果|根|蕨|藤|香/, "M4 21 17 8M7 18C0 5 14 7 21 3c0 9-1 18-14 15Zm4-4v-4m1 3h5", "mint"],
  [/鱼|鳟|鳗|鲑|鲤|鳕/, "M7 12c4-7 11-6 15 0-4 6-11 7-15 0Zm0 0L2 8v8Zm9-2h.1M12 8l-2-4 6 3m-4 9-2 4 6-3", "sky"],
  [/肉|炖|馅|汤|食|面|肠|派|烤|粮|粥/, "M3 12h18q-1 7-9 7t-9-7Zm5 9h8M8 9c2-2-2-3 0-5m4 5c2-2-2-4 1-6m3 6c2-2-2-3 0-5", "amber"],
  [/锤|杆|竿|针|铲/, "M5 20 16 9l-2-2L3 18Zm4-14 4-3 8 8-4 4Zm-2 2 2-2", "sky"],
  [/皮|布|绸|毛|绒|丝|纱|线/, "M5 6c2-4 6-2 7 1v11c-1-3-5-5-7-1ZM12 7l7-3v12l-7 2M6 9l4 1m4 0 3-1m-3 4 3-1", "lilac"],
  [/弓|弩|箭|羽/, "M4 20 20 4m-5 0h5v5M5 5c9 0 14 5 14 14ZM4 16v4h4", "mint"],
  [/杖|符|戒|印|石|尘|核|坠|魂/, "m12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3Zm6 1v4m-2-2h4M5 17v4m-2-2h4", "lilac"]
];
const atlasArt = new Map();
let lastArtScan = -Infinity;

function collectArt() {
  if (performance.now() - lastArtScan < 12000) return;
  lastArtScan = performance.now();
  const prefix = location.origin + "/assets/";
  for (const resource of performance.getEntriesByType("resource")) {
    if (!resource.name.startsWith(prefix)) continue;
    const match = resource.name.slice(prefix.length).match(/^([\w-]+)-[\w-]{8}\.(?:png|webp)$/i);
    if (match) atlasArt.set(match[1], resource.name);
  }
  for (const image of document.querySelectorAll(".item-chip[data-item] img")) {
    if (!image.complete || !image.naturalWidth || !image.currentSrc.startsWith(prefix)) continue;
    atlasArt.set(image.closest(".item-chip").dataset.item, image.currentSrc);
  }
}

export function emblem(item, library) {
  const node = element("span", null, "item-emblem");
  node.setAttribute("aria-hidden", "true");
  const definition = library?.byName?.get(item.name);
  const src = atlasArt.get(definition?.id) ?? atlasArt.get(definition?.art);
  const symbol = atlasSymbols.find(([match]) => match.test(item.name));
  node.dataset.hue = symbol?.[2] ?? "amber";
  if (symbol) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", symbol[1]);
    svg.append(path);
    node.append(svg);
  } else node.textContent = item.name[0];
  if (src) {
    const image = element("img");
    image.alt = "";
    const glyph = node.firstChild;
    image.addEventListener("load", () => glyph?.replaceWith(image), { once: true });
    image.src = src;
  }
  return node;
}

function atlasIndex(library, fallback) {
  const entries = new Map();
  function remember(item) {
    if (!entries.has(item.name)) entries.set(item.name, { name: item.name, sources: [], uses: [] });
    return entries.get(item.name);
  }
  for (const item of library?.items ?? fallback) remember(item);
  for (const option of [...library?.options ?? [], ...library?.special ?? []]) {
    for (const product of option.products ?? [option]) remember(product).sources.push(option);
    for (const material of option.materials) remember(material).uses.push(option);
  }
  return entries;
}

export function createRecipeAtlas({ data, saveStars, openRecipes, chooseBatch, chooseSale, choosePlan, pickButton, openAdventure }) {
  const size = 12;
  const relatedSize = 6;
  let shelf = "craft";
  let page = 0;
  let selected;
  let trail = [];
  let cache;
  let index;
  let backup;

  function reset() {
    page = 0;
    selected = null;
    trail = [];
  }

  function select(item, mode = "source", fromGrid = false) {
    if (!item?.name) return;
    const { name, rarity = "rarity-0", enhance = 0 } = item;
    const next = { name, rarity: rarity || "rarity-0", enhance, mode, page: 0 };
    if (fromGrid) trail = [];
    else if (selected && itemKey(selected) !== itemKey(next)) {
      trail.push(selected);
      if (trail.length > 40) trail.shift();
    }
    selected = next;
    const { state } = data();
    state.recent = [name, ...state.recent.filter(entry => entry !== name)].slice(0, 30);
    openRecipes();
  }

  function tile(item, options = {}) {
    const { state, live, adviser, stock } = data();
    const button = markItem(action(null, () => select(item, options.mode, options.grid), "item-tile"), item);
    const symbol = emblem(item, live.library);
    if (options.need) {
      const free = adviser.available(item);
      const short = free == null ? null : Math.max(0, options.need - free);
      button.dataset.supply = short == null ? "unknown" : short ? "missing" : "ready";
      button.title = "需 " + options.need + " · 可用 " + fmt(free) + (short ? " · 缺 " + fmt(short) : "");
      symbol.append(element("b", "×" + fmt(options.need)));
    } else if (options.output) symbol.append(element("b", "×" + fmt(options.output)));
    const label = item.rarity && item.rarity !== "rarity-0" ? itemTitle(item) : item.name;
    button.append(symbol, element("span", label, "tile-title"));
    if (!options.grid) {
      const side = options.need ? "ask" : "bid";
      const quote = state.book.lookup(item);
      const count = warehouseCount(stock.sources.bank, item);
      const note = element("small");
      const price = element("span", recipePrice(side, quote?.[side]));
      note.append(element("span", "仓库" + count), element("span", "，", "separator"), price);
      button.append(note);
      if (!backup && (!quote?.[side]?.quantity || Date.now() - quote.updated >= 60000)) {
        platform.recipeBook?.(item)?.then(book => {
          if (note.isConnected && book?.[side] !== undefined) price.textContent = recipePrice(side, book[side]);
        });
      }
    }
    if (options.grid) {
      const option = options.option;
      const free = adviser.available(item);
      const info = option?.level ? option.level + " 级" : free ? "有 " + fmt(free) : options.kind;
      const note = element("small", info || "物品");
      if (option?.locked) note.textContent += " · 锁";
      else if (option && !option.special && stockTurns(option, adviser.available) > 0) note.dataset.tone = "good";
      button.append(note);
      if (state.stars.includes(item.name)) button.append(element("span", "★", "tile-star"));
      if (selected?.name === item.name) button.setAttribute("aria-current", "true");
    }
    button.setAttribute("aria-label", label + (button.title ? "，" + button.title : "") + "，查看" + (options.mode === "uses" ? "用途" : "来源"));
    return button;
  }

  function clearFilters() {
    shelf = "all";
    byId("recipeSkill").value = byId("recipeLevel").value = "";
    byId("recipeScope").value = "all";
    reset();
    show();
  }

  function matchesScope(option, scope, context) {
    if (scope === "next") return option.level > context.live.library?.skills.get(option.skill)?.level;
    if (scope !== "all" && (option.locked || option.special)) return false;
    return scope !== "ready" || stockTurns(option, context.adviser.available) > 0;
  }

  function displayIndex(context) {
    const { state, live } = context;
    const { library, adventure } = live;
    const recipes = [...library?.options ?? [], ...library?.special ?? []].filter(row => row.kind === "制作");
    const names = [...new Set(recipes.map(row => row.skill).filter(Boolean))];
    const skillBox = byId("recipeSkill");
    const skill = setChoices(skillBox, [["", "全部技能"], ...names.map(name => {
      const level = library?.skills.get(name)?.level;
      return [name, name + (level ? " · " + level : "")];
    })], skillBox.value);
    const levels = [...new Set(recipes.filter(row => row.level && (!skill || row.skill === skill))
      .map(row => Math.floor((row.level - 1) / 10) * 10))].sort((first, second) => first - second);
    const bandBox = byId("recipeLevel");
    const band = setChoices(bandBox, [["", "全级段"], ...levels.map(level => [String(level), level + 1 + "–" + (level + 10) + " 级"])], bandBox.value);
    const scope = byId("recipeScope").value;
    const query = byId("recipeSearch").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const crossSearch = shelf === "craft" && query.length && !skill && !band && scope === "all";
    const crafting = shelf === "craft" && !crossSearch;
    pressGroup("shelf", shelf);
    byId("atlasFilters").hidden = bandBox.hidden = shelf !== "craft";
    function distance(option) {
      if (!option) return Infinity;
      const level = library?.skills.get(option.skill)?.level;
      if (level == null || option.level == null) return 500 + (option.level ?? 0);
      const delta = option.level - level;
      return delta > 0 ? 240 + delta : option.locked ? 480 - delta : -delta;
    }
    function allowed(option) {
      if (option.kind !== "制作" || skill && option.skill !== skill) return false;
      if (band && !(option.level > Number(band) && option.level <= Number(band) + 10)) return false;
      return matchesScope(option, scope, context);
    }
    const namesToShow = shelf === "stars" ? state.stars : shelf === "recent" ? state.recent : index.keys();
    const rows = [];
    for (const name of namesToShow) {
      const entry = index.get(name) ?? { name, sources: [], uses: [] };
      const sources = crafting ? entry.sources.filter(allowed) : entry.sources;
      if (crafting && !sources.length) continue;
      const drops = adventure?.loot.get(name);
      if (query.length) {
        const haystack = [name, ...sources.flatMap(option => [option.skill, option.place, ...option.materials.map(row => row.name)]),
          ...drops?.map(row => row.enemy.name) ?? []].join(" ").toLowerCase();
        if (!query.every(word => haystack.includes(word))) continue;
      }
      const recipe = sources.filter(row => row.kind === "制作").sort((first, second) => distance(first) - distance(second))[0];
      const kind = recipe?.special || (recipe ? "制作" : sources.length ? "采集" : drops ? "掉落" : entry.uses.length ? "材料" : "物品");
      rows.push({ name, option: recipe, kind, priority: !query.length || name.includes(query[0]) ? 0 : 1, distance: distance(recipe) });
    }
    if (shelf === "craft" || shelf === "all") rows.sort((first, second) =>
      first.priority - second.priority || Number(second.name === query[0]) - Number(first.name === query[0]) ||
      (shelf === "craft" ? first.distance - second.distance : 0) || first.name.localeCompare(second.name, "zh-CN"));
    const pages = Math.max(1, Math.ceil(rows.length / size));
    page = Math.max(0, Math.min(page, pages - 1));
    put("recipeHint", rows.length + (crafting ? " 种产物 · 近级优先" : " 种物品"));
    const tiles = rows.slice(page * size, (page + 1) * size).map(row => tile({ name: row.name }, { ...row, grid: true }));
    if (!tiles.length) {
      const why = !index.size ? "进入角色后自动加载图鉴。" : query.length ? "当前条件下没找到，试试全物品搜索。"
        : shelf === "stars" ? "点物品详情的星标，把常用材料放在这里。" : shelf === "recent" ? "打开过的物品会出现在这里。"
        : scope === "ready" ? "当前可用材料不够或库存尚未读全。" : "没有符合这些条件的配方。";
      tiles.push(element("p", why, "empty-note"));
      if (index.size && shelf !== "all") tiles.push(action("在全部物品中查找", clearFilters, "compact"));
    }
    byId("recipeRows").replaceChildren(...tiles);
    byId("atlasPager").hidden = pages === 1;
    byId("atlasPrev").disabled = page === 0;
    byId("atlasNext").disabled = page === pages - 1;
    setChoices(byId("atlasPage"), Array.from({ length: pages }, (_, index) => {
      const levels = skill && crafting ? rows.slice(index * size, (index + 1) * size).map(row => row.option?.level).filter(Boolean) : [];
      const number = (index + 1) + "/" + pages;
      const range = levels.length ? [...new Set([Math.min(...levels), Math.max(...levels)])].join("–") + "级" : "";
      return [String(index), range ? number + " · " + range : "第 " + number + " 页"];
    }), String(page));
  }

  function priceLine(item, context) {
    const { state, adviser, stock } = context;
    const quote = state.book.lookup(item);
    const line = element("div", null, "atlas-prices");
    const vendor = quote?.merchantBlocked ? "不收" : (quote?.merchantEstimated ? "约" : "") + fmt(quote?.merchant);
    const available = adviser.available(item) ?? (stock.sources.bag && stock.sources.bank ? 0 : null);
    const pairs = [["左一 · 买入", fmt(quote?.ask?.price)], ["右一 · 卖出", fmt(quote?.bid?.price)],
      ["商人售价", vendor], ["可用库存", available == null ? "未读取" : fmt(available)]];
    for (const [label, amount] of pairs) {
      const block = element("div");
      block.append(element("small", label), element("strong", amount));
      line.append(block);
    }
    return line;
  }

  function recipeDiagram(option, context) {
    const { state, adviser } = context;
    const frame = element("div", null, "atlas-formula stack small-gap");
    const title = element("div", null, "heading");
    const demand = stockTurns(option, adviser.available);
    const message = option.special ? option.special + " · 仅看用料" : option.locked || (demand == null ? "库存未齐" : "能做 " + fmt(demand) + " 次");
    title.append(element("b", [option.skill, option.level ? option.level + " 级" : ""].filter(Boolean).join(" · ")), element("small", message, "gold"));
    const flow = element("div", null, "recipe-flow");
    const materials = element("div", null, "flow-inputs");
    materials.append(...option.materials.map(row => tile(row, { need: row.need })));
    flow.append(materials, element("span", "→", "flow-arrow"), tile(option, { output: option.output, mode: "uses" }));
    frame.append(title, flow);
    if (option.line && adviser.residents.has(option.line)) {
      const person = adviser.residents.get(option.line);
      frame.append(action(person.name + " · 主线二解锁 ↗", () => openAdventure("quest", person.id)));
    }
    if (option.special) {
      frame.append(element("p", "特殊工艺只展示配方表列出的用料，不计入收益或库存可做次数。", "hint"));
      return frame;
    }
    const prices = option.materials.map(row => state.book.lookup(row)?.ask?.price);
    const expense = prices.every(Boolean) ? option.materials.reduce((sum, row, index) => sum + prices[index] * row.need, option.fee) : null;
    const bid = state.book.lookup(option)?.bid?.price;
    const sale = estimateSale({ price: bid, quantity: option.output, cost: expense });
    const facts = element("div", null, "line");
    const gain = element("strong", sale.profit == null ? "净利 —" : "净利 " + signed(sale.profit));
    gain.dataset.tone = tone(sale.profit);
    facts.append(element("span", "成本 " + fmt(expense) + " 银 / 次"), gain);
    frame.append(facts, element("p", fmt(option.seconds) + " 秒 · " + fmt(option.experience) + " 经验 · 左一买料，右一税后卖出", "hint"));
    const buttons = element("div", null, "actions");
    buttons.append(action("批量试算", () => chooseBatch(option), "compact primary"));
    if (!option.locked) buttons.append(action("规划", () => choosePlan(option), "compact"));
    buttons.append(pickButton(option));
    frame.append(buttons);
    return frame;
  }

  function gatherCard(option, item) {
    const card = element("div", null, "atlas-formula stack small-gap");
    const weight = option.products.reduce((total, value) => total + value.weight, 0);
    const itemWeight = option.products.filter(row => row.name === item.name).reduce((total, value) => total + value.weight, 0);
    card.append(element("b", (option.place ?? option.name) + " · " + option.skill + " " + option.level + " 级"),
      element("p", "出现约 " + fmt(100 * itemWeight / weight) + "% · " + fmt(option.seconds) + " 秒 · " + fmt(option.experience) + " 经验/次", "hint"));
    const buttons = element("div", null, "actions");
    if (!option.locked) buttons.append(action("按此规划", () => choosePlan(option), "compact"));
    else buttons.append(element("small", option.locked));
    buttons.append(pickButton(option));
    card.append(buttons);
    return card;
  }

  function relations(item, context) {
    const reference = context.adviser.references.get(item.name);
    if (!reference) return null;
    const block = element("div", null, "atlas-relations stack small-gap");
    const likes = element("div", null, "atlas-tags");
    for (const { person, gain } of reference.likes) {
      likes.append(action(person.name + " +" + gain, () => openAdventure("gift", person.id), "journal-tag"));
    }
    if (likes.childElementCount) block.append(element("small", "喜爱 · 点名字看送礼比价"), likes);
    if (reference.avoid.length) {
      const note = element("small", "不喜欢 · " + reference.avoid.map(row => row.name).join("、"));
      note.dataset.tone = "warn";
      block.append(note);
    }
    for (const row of reference.tasks) {
      if (row.branch === "amends" && !row.active && row.status !== "可接") continue;
      const title = row.owner + " · " + goalVerbs[row.kind] + " " + row.need + (row.kind === "hand" ? " 件" : " 次") + " · " + row.status;
      block.append(action(title + "  ›", () => openAdventure(row.npc ? "quest" : "route", row.npc), "atlas-related"));
    }
    return block.childElementCount ? block : null;
  }

  function displayRelated(container, rows, render) {
    const total = Math.ceil(rows.length / relatedSize);
    selected.page = Math.max(0, Math.min(selected.page, total - 1));
    if (total > 1) {
      const pager = element("div", null, "atlas-pager");
      const previous = action("上一页", () => { selected.page--; show(); }, "compact");
      const next = action("下一页", () => { selected.page++; show(); }, "compact");
      const jump = element("select");
      jump.setAttribute("aria-label", "跳到关联项第几页");
      setChoices(jump, Array.from({ length: total }, (_, index) => [String(index), (index + 1) + " / " + total]), String(selected.page));
      jump.addEventListener("change", () => { selected.page = Number(jump.value); show(); });
      previous.disabled = !selected.page;
      next.disabled = selected.page >= total - 1;
      pager.append(previous, jump, next);
      container.append(pager);
    }
    container.append(...rows.slice(selected.page * relatedSize, (selected.page + 1) * relatedSize).map(render));
  }

  function displayDetail(context) {
    const { state, live, adviser } = context;
    const detail = byId("atlasResults");
    const top = byId("atlasTop");
    const item = selected;
    byId("atlasDetail").hidden = !item;
    byId("atlasLayout").toggleAttribute("data-detail", Boolean(item));
    detail.replaceChildren();
    if (!item) {
      top.replaceChildren();
      return;
    }
    const { sources = [], uses = [] } = index.get(item.name) ?? {};
    const bar = element("div", null, "heading atlas-trail");
    const back = action("‹ " + (trail.at(-1)?.name ?? "目录"), () => { selected = trail.pop(); openRecipes(); }, "link");
    bar.append(back);
    if (trail.length) bar.append(action("回目录", () => { selected = null; trail = []; openRecipes(); }, "link"));
    const starred = state.stars.includes(item.name);
    const pin = action(starred ? "★ 已收藏" : "☆ 收藏", () => {
      state.stars = starred ? state.stars.filter(name => name !== item.name) : [item.name, ...state.stars];
      saveStars();
      show();
    }, "compact atlas-star");
    pin.setAttribute("aria-pressed", String(starred));
    bar.append(pin);
    const hero = element("div", null, "atlas-hero stack small-gap");
    const heading = markItem(element("div", null, "heading"), item);
    const name = element("h2", item.rarity !== "rarity-0" || item.enhance ? itemTitle(item) : item.name);
    name.prepend(emblem(item, live.library));
    const buttons = element("div", null, "atlas-actions");
    buttons.append(action("售价试算", () => chooseSale(item)));
    if (platform.openMarket && !backup) {
      const jump = action("跳转市场", async () => {
        jump.disabled = true;
        try { await platform.openMarket(item); } finally { jump.disabled = false; }
      });
      buttons.append(jump);
    }
    heading.append(name, buttons);
    hero.append(heading, priceLine(item, context));
    const held = adviser.held(item);
    const quote = state.book.lookup(item);
    const demand = adviser.demands.get(item.name);
    const note = [quote?.source === "list" ? "市场为列表参考" : "",
      demand ? "交付共需 " + demand + " · 本档已留 " + held : ""].filter(Boolean).join(" · ");
    if (note) hero.append(element("small", note));
    const tabs = element("div", null, "segmented atlas-modes");
    const sourcesButton = action("R　配方与来源", () => select(item, "source"), "");
    const usesButton = action("U　用途 " + uses.length, () => select(item, "uses"), "");
    sourcesButton.setAttribute("aria-pressed", String(item.mode === "source"));
    usesButton.setAttribute("aria-pressed", String(item.mode === "uses"));
    tabs.append(sourcesButton, usesButton);
    top.replaceChildren(bar, hero, tabs);
    const filter = item.mode === "uses" && uses.length > relatedSize;
    byId("atlasUsesFilter").hidden = !filter;
    if (byId("atlasFind").value !== (item.query ?? "")) byId("atlasFind").value = item.query ?? "";
    byId("atlasScope").value = item.scope ?? "all";
    if (item.enhance || item.rarity !== "rarity-0") {
      detail.append(element("p", "报价和库存按所选品级；下方为基础物品的来源与用途，产物不保证该品级。", "hint"));
    }
    if (item.mode === "source") {
      const drops = live.adventure?.loot.get(item.name) ?? [];
      const rewards = adviser.references.get(item.name)?.rewards ?? [];
      const list = [...sources, ...drops];
      displayRelated(detail, list, row => {
        if (row.kind === "制作") return recipeDiagram(row, context);
        if (row.kind === "采集") return gatherCard(row, item);
        const { enemy, drop } = row;
        const battle = live.adventure.battle;
        const grade = enemy.areas.some(area => area.id === battle?.area) ? battle.grade : 0;
        const chance = dropChance(drop, enemy, battle, grade);
        const button = action(null, () => openAdventure(drop.book ? "book" : "fight", drop.book ? item.name : enemy.id), "atlas-related");
        button.append(element("b", enemy.name + " · " + fmt(chance * 100) + "%"), element("small", enemy.areas.map(area => area.name).join(" / ") || "战斗掉落"));
        return button;
      });
      for (const person of rewards) {
        detail.append(action(person.name + " · 主线二" + (person.type === "recipe" ? "解锁配方" : "奖励") + " ›",
          () => openAdventure("quest", person.id), "atlas-related"));
      }
      if (!list.length && !rewards.length) detail.append(element("p", quote?.ask ? "暂无制作或采集来源，市场有卖单，可点售价试算。" : "图鉴中未找到此物品的制作、采集或掉落途径。", "empty-note"));
      if (live.adventure?.moves.has(item.name)) detail.append(action("比较刷书和直接购买", () => openAdventure("book", item.name), "compact"));
      const hint = adviser.hints(item).filter(text => text.startsWith("喜爱") || text.startsWith("委托") || text.startsWith("忌送"));
      if (hint.length) detail.append(action(hint.join("\n") + "  ›", () => select(item, "uses"), "route-alert"));
    } else {
      const rel = relations(item, context);
      if (uses.length) {
        const words = (item.query ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
        const ranked = uses.filter(option => !filter || (matchesScope(option, item.scope ?? "all", context) &&
          words.every(word => [option.name, option.skill].join(" ").toLowerCase().includes(word))))
          .sort((first, second) => Number(Boolean(first.locked)) - Number(Boolean(second.locked)) || second.level - first.level);
        if (!ranked.length) detail.append(element("p", "没有符合条件的成品，试试其他关键词或「全部用途」。", "empty-note"));
        displayRelated(detail, ranked, option => {
          const row = element("div", null, "choice-row");
          const button = markItem(action(null, () => select(option), "atlas-related"), option);
          const material = option.materials.find(row => row.name === item.name);
          const body = element("div");
          body.append(element("b", option.name + " ×" + option.output), element("small",
            [option.skill, option.level && option.level + "级", "需 " + material.need + " 件", option.locked || option.special].filter(Boolean).join(" · ")));
          button.append(emblem(option, live.library), body);
          row.append(button);
          if (!option.special) row.append(pickButton(option));
          return row;
        });
      } else detail.append(element("p", "没有查到消耗它的配方。", "hint"));
      if (rel) detail.append(rel);
    }
  }

  function show() {
    if (byId("batchPane").hidden || byId("recipeCard").hidden) return;
    const context = data();
    const { live, state, stock } = context;
    if (!index || cache !== live.library?.options || !live.library) {
      const fallback = live.library ? [] : [...state.book.all(), ...Object.values(stock.sources).flatMap(group => group.items)];
      index = atlasIndex(live.library, fallback);
      cache = live.library?.options;
    }
    collectArt();
    put("openPicks", "查看自选 · " + state.options.length);
    displayIndex(context);
    displayDetail(context);
  }

  function start() {
    function filterUses() {
      if (selected?.mode !== "uses") return;
      selected.query = byId("atlasFind").value;
      selected.scope = byId("atlasScope").value;
      selected.page = 0;
      displayDetail(data());
    }
    byId("atlasFind").addEventListener("input", filterUses);
    byId("atlasScope").addEventListener("change", filterUses);
    byId("atlasFind").addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing) return;
      const first = byId("atlasResults").querySelector(".choice-row .atlas-related");
      if (first) {
        event.preventDefault();
        first.click();
      }
    });
    for (const button of all("[data-shelf]")) button.addEventListener("click", () => {
      shelf = button.dataset.shelf;
      if (shelf === "stars" || shelf === "recent") byId("recipeSearch").value = "";
      reset();
      show();
    });
    for (const id of ["recipeSearch", "recipeScope", "recipeSkill", "recipeLevel"]) {
      byId(id).addEventListener(id === "recipeSearch" ? "input" : "change", () => {
        if (id === "recipeSkill") byId("recipeLevel").value = "";
        reset();
        show();
      });
    }
    byId("recipeSearch").addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing) return;
      const first = byId("recipeRows").querySelector("button");
      if (first) {
        event.preventDefault();
        first.click();
      }
    });
    byId("atlasPrev").addEventListener("click", () => { page--; show(); });
    byId("atlasNext").addEventListener("click", () => { page++; show(); });
    byId("atlasPage").addEventListener("change", event => { page = Number(event.target.value); show(); });
  }

  function preview(active) {
    if (active) {
      backup = { shelf, page, selected, trail, levels: Array.from(byId("recipeLevel").options), band: byId("recipeLevel").value };
      shelf = "craft";
      reset();
      byId("recipeLevel").value = "";
    } else {
      ({ shelf, page, selected, trail } = backup);
      byId("recipeLevel").replaceChildren(...backup.levels);
      byId("recipeLevel").value = backup.band;
      backup = null;
    }
  }

  return { start, show, preview, inspect: select, reset };
}
