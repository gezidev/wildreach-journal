// ==UserScript==
// @name         荒野手札
// @namespace    urn:wildreach-journal
// @version      1.7.2
// @description  荒野放置增强：R 查来源、U 查用途、行情与身家、升级与换装排行、工具回本、仓库出售、送礼与委托、公会预算、出战与刷书比价、唱片封面导入。适配手机。
// @match        https://cn.wildreachidle.com/*
// @match        https://wildreachidle.com/*
// @exclude      https://cn.wildreachidle.com/legal/*
// @exclude      https://wildreachidle.com/legal/*
// @run-at       document-idle
// @author       gezi[3290300]-鸽子
// @updateURL    https://gezidev.github.io/wildreach-journal/%E8%8D%92%E9%87%8E%E6%89%8B%E7%A4%BC.meta.js
// @downloadURL  https://gezidev.github.io/wildreach-journal/%E8%8D%92%E9%87%8E%E6%89%8B%E7%A4%BC.user.js
// @noframes
// @sandbox      JavaScript
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        GM_notification
// ==/UserScript==

(() => {
"use strict";

if (window.top !== window.self || document.getElementById("wildreach-journal")) return;

function createWildreachReader(sendAlert, gameData) {
  const find = (root, selector) => root?.querySelector(selector);
  const list = (root, selector) => Array.from(root?.querySelectorAll(selector) ?? []);
  const shown = element => !element.closest('[hidden], [aria-hidden="true"], [inert], [data-goo-ghost]') && element.getClientRects().length > 0;
  const visible = selector => list(document, selector).find(shown);
  const clean = value => (value ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
  const text = (root, selector) => clean(find(root, selector)?.textContent);
  const label = element => clean(element?.getAttribute("aria-label"));
  const grades = ["普通", "优秀", "稀有", "史诗", "传说"];
  const rarityOf = element => {
    const level = element?.className?.match?.(/\brarity-(?:frame-)?([0-4])\b/)?.[1] ?? element?.dataset.rarity;
    return /^[0-4]$/.test(level) ? "rarity-" + level : "";
  };
  function itemIdentity(value, rarity, slot) {
    let name = clean(value);
    const prefix = name.match(/^(普通|优秀|稀有|史诗|传说)\s+/);
    if (prefix) {
      rarity ||= "rarity-" + grades.indexOf(prefix[1]);
      name = name.slice(prefix[0].length);
    }
    const plus = name.match(/\s*[+＋]\s*(\d+)$/);
    const enhance = number(text(slot, ".slot-enhance")) ?? Number(plus?.[1] ?? 0);
    if (plus) name = name.slice(0, -plus[0].length);
    return { name, rarity, enhance };
  }
  const compact = value => clean(value).normalize("NFKC").replace(/[,，]/g, "");
  const number = value => {
    const match = compact(value).match(/\d+(?:\.\d+)?\s*([KMBT万亿])?/i);
    if (!match) return null;
    const scale = { K: 1e3, M: 1e6, B: 1e9, T: 1e12, 万: 1e4, 亿: 1e8 };
    const result = parseFloat(match[0]) * (scale[match[1]?.toUpperCase()] ?? 1);
    return result <= Number.MAX_SAFE_INTEGER ? result : null;
  };
  const hourly = value => number(compact(value).match(/(\d+(?:\.\d+)?\s*[KMBT万亿]?)\s*(?:个|件|次|只|经验|银币)?\s*\/\s*小时/i)?.[1]);

  function duration(value) {
    const source = compact(value);
    const clock = source.match(/(?:(\d+):)?(\d+):(\d{2})$/);
    if (clock) return Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
    const factors = { 天: 86400, 小时: 3600, 时: 3600, 分: 60, 分钟: 60, 秒: 1, 毫秒: 0.001 };
    const parts = source.matchAll(/(\d+(?:\.\d+)?)\s*(天|小时|时|分钟|分|毫秒|秒)/g);
    let seconds = null;
    for (const part of parts) seconds = (seconds ?? 0) + Number(part[1]) * factors[part[2]];
    return seconds;
  }

  function jobTiming(hud, title, tab, state) {
    const counter = compact(text(hud, ".job-count"));
    const pair = counter.match(/(\d+)\s*\/\s*(\d+)/);
    const left = [title, tab].map(compact).map(value => value.match(/\((\d+(?:\.\d+)?[KMBT万亿]?)\)$/i)).find(Boolean);
    const remaining = pair ? Math.max(0, Number(pair[2]) - Number(pair[1])) : number(left?.[1]);
    const timer = [title, counter, tab].map(compact)
      .map(value => value.match(/剩余?\s*(\d.*)$/)?.[1] ?? value.match(/(?:^|\s)(\d+(?::\d{2}){1,2}|\d+时\d+分)$/)?.[1])
      .find(Boolean);
    const name = title.replace(/[（(][\d.,，]+[KMBT万亿]?[）)]$|\s*剩余?\s*\d.*$|\s+(?:\d+(?::\d{2}){1,2}|\d+时\d+分)$/i, "").trim();
    const result = { name, remaining, limited: duration(timer) };
    const step = compact(text(hud, ".glance-bar-text, .job-time"));
    if (state !== "working" || /路程|前往|米|距离/.test(step)) return result;
    const parts = step.split("/");
    const bar = find(hud, ".pbar.work[aria-valuemax]");
    const maximum = number(bar?.getAttribute("aria-valuemax"));
    const current = number(bar?.getAttribute("aria-valuenow"));
    const done = find(hud, ".step-done");
    const seconds = maximum && done ? maximum / 1000 : duration(parts.at(-1));
    if (seconds > 0) {
      result.seconds = seconds;
      const elapsed = done?.textContent ?? (parts.length > 1 ? parts[0] : "");
      result.elapsed = duration(elapsed) ?? number(elapsed) ?? (done && current != null ? current / 1000 : null);
    }
    return result;
  }

  function readStatus() {
    if (navigator.onLine === false || visible('.net-bar[data-state="down"], .net-gate, .net-gate-card, [data-testid="replaced-screen"], [data-testid="outdated-screen"]')) {
      return { connection: "offline" };
    }
    if (visible(".title-card, .net-login")) return { connection: "login" };
    const hud = visible(".glance, .job-card") ?? visible(".job-mini");
    const pageTitle = compact(document.title);
    const tabTitle = pageTitle.match(/^(.+?)\s*·\s*背包\s*(\d+)\s*\/\s*(\d+)$/);
    const tab = tabTitle?.[1] ?? (/^(已暂停|已停止|待机)/.test(pageTitle) ? pageTitle : "");
    if (!hud && !(tab && find(document, ".ui-root"))) return { connection: "loading" };

    const title = text(hud, ".glance-title, .job-head .job-name") || (/^已停止/.test(tab) ? "" : tab) || text(hud, ".job-mini-text");
    const phase = text(hud, ".glance-state, .glance-phase-text, .job-phase-text");
    const note = tab.match(/^(?:已停止|待机中?)[:：]\s*(.+)/)?.[1] || text(hud, ".job-blocked, .glance-note");
    const mini = hud?.matches(".job-mini") ? hud : find(hud, ".job-mini");
    const stateText = [phase, tab, title, label(mini)].join(" ");
    let state = "unknown";
    if (hud?.classList.contains("paused") || /已暂停/.test(stateText)) state = "paused";
    else if (/已停止|已停工|倒下|无法继续|用尽|不足/.test(stateText) || find(hud, ".job-mini-stuck, .job-blocked")) state = "blocked";
    else if (/待机/.test(stateText) || hud?.classList.contains("no-job")) state = "idle";
    else if (/前往|返回|路程|取料|仓库存|传送|领取补给|救援车|运回/.test(stateText)) state = "travel";
    else if (title || phase) state = "working";

    const bagText = compact(text(hud, ".glance-bag-head .glance-num, .job-bag") || label(find(hud, ".glance-bag-head, .job-bag")));
    const bag = bagText.match(/(\d+)\s*\/\s*(\d+)/) ?? tabTitle?.slice(1);
    const skill = text(hud, ".glance-xp") || [text(hud, ".job-skill-name"), text(hud, ".job-skill-eta")].filter(Boolean).join(" · ");
    const skillMatch = skill.match(/^(.+?)\s*(\d+)\s*级/);
    const queue = list(hud, ".glance-next-item, .job-queue-row .job-name").map(row => clean(row.textContent)).filter(Boolean);
    return {
      connection: "ready",
      job: {
        ...jobTiming(hud, title, tab, state),
        state, phase, skill, queue, note,
        skillName: skillMatch?.[1].trim(),
        level: number(skillMatch?.[2]),
        queueCount: number(text(hud, ".glance-queue-count, .job-queue-toggle")) ?? (hud ? queue.length : null),
        bag: Number(bag?.[2]) > 0 ? { used: Number(bag[1]), total: Number(bag[2]) } : null,
        silver: readCurrency("silver")
      }
    };
  }

  function readCurrency(currency) {
    const wallet = visible(`:is(.glance-gold, .job-stat, .large-status-coin)[data-currency="${currency}"]`);
    return number(label(wallet) || wallet?.textContent);
  }

  function readSelection() {
    const detail = visible(".craft-detail:not(.craft-detail-empty)");
    if (!detail) return null;
    const stat = key => {
      const value = find(detail, `.kv-row[data-stat="${key}"] dd`);
      return clean(Array.from(value?.childNodes ?? []).filter(child => !child.matches?.("[data-plan], .kv-now"))
        .map(child => child.textContent).join(" "));
    };
    const craft = !detail.classList.contains("work-detail");
    const name = text(detail, ".craft-product-name") || label(detail);
    if (!name) return null;
    const board = detail.closest(".board, [role=dialog]") ?? document;
    const countInput = find(board, '.limit-field[aria-label="次"]:not([aria-invalid="true"])');
    const count = number(countInput?.value) ?? (craft && !find(detail, '.kv-row[data-stat="time"] .kv-now') ? 1 : null);
    const seconds = duration(compact(stat(craft ? "time" : "each")).split("/")[0]);
    const product = number(stat("out"));
    const experience = craft ? number(stat("xp")) : hourly(stat("xp"));
    const cyclesPerHour = count && seconds ? 3600 / seconds / count : null;
    const plans = list(detail, '.kv-row[data-stat="xp"] [data-plan]').map(row => {
      const description = clean(row.textContent);
      const turns = number(compact(description).match(/([\d.]+[KMBT万亿]?)\s*次/i)?.[1]);
      return { description, seconds: turns && seconds ? turns * seconds : null };
    });
    const level = stat("level").match(/^(.+?)\s*\d+\s*级/);
    const skill = craft ? text(detail, '.craft-need[data-stat="need"] .item-chip-name')
      : level?.[1]?.trim() || text(detail, ".craft-head .tip-kind-tag");
    const badge = find(detail, ".craft-product-tags .tip-rarity");
    const selection = {
      ...itemIdentity(name, rarityOf(badge) || rarityOf(find(detail, ".craft-product-item")) || "rarity-0"),
      count, seconds, plans, skill,
      products: list(detail, '.kv-row[data-stat="items"] .item-chip').map(chip =>
        itemIdentity(text(chip, ".item-chip-name"), rarityOf(chip) || "rarity-0")),
      kind: craft ? "制作" : detail.classList.contains("fight-detail") ? "战斗" : "采集",
      rate: craft ? (cyclesPerHour && product ? product * cyclesPerHour : null) : hourly(stat("items") || stat("kills")),
      xpRate: craft ? (cyclesPerHour && experience ? experience * cyclesPerHour : null) : experience,
      vendorRate: hourly(stat("gold")),
      location: stat("place"),
      output: product,
      experience
    };
    if (craft) {
      if (list(detail, ".craft-mat-src").some(node => node.textContent.includes("种择一"))) {
        selection.alternatives = true;
        return selection;
      }
      const materials = list(detail, ".craft-mats .craft-mat").map(row => {
        const chip = find(row, ".item-chip-name");
        const badge = find(chip, '.craft-mat-src [class*="rarity-"]');
        const name = Array.from(chip?.childNodes ?? []).filter(child => child.nodeType === Node.TEXT_NODE)
          .map(child => child.textContent).join("");
        return {
          ...itemIdentity(name, rarityOf(badge) || rarityOf(find(row, ".item-chip")) || "rarity-0"),
          grade: clean(badge?.textContent),
          have: number(text(row, '.craft-mat-num [data-chip="have"]')),
          need: number(text(row, '.craft-mat-num [data-chip="need"]'))
        };
      });
      const feeRow = find(detail, '.craft-need[data-stat="fee"]');
      selection.batch = {
        name: selection.name, rarity: selection.rarity, enhance: selection.enhance, skill,
        materials, output: product, maximum: number(stat("max")),
        seconds: seconds && count ? seconds * count : null, experience,
        fee: feeRow ? number(text(feeRow, '[data-chip="need"]')) : 0
      };
    }
    return selection;
  }

  function priceOf(cell) {
    const price = number(label(find(cell, ".market-price")) || cell?.textContent);
    return price && Number.isSafeInteger(price) ? price : null;
  }

  function readMarketList() {
    const container = visible(".market-rowlist");
    if (!container || container.closest('[aria-busy="true"]')) return [];
    const rows = [];
    for (const row of list(container, "button.market-row")) {
      if (!shown(row) || row.closest('[aria-busy="true"]')) continue;
      const name = text(row, ".col-item .name") || label(row);
      const ask = find(row, ".col-ask");
      const bid = find(row, ".col-bid");
      if (!name || !ask || !bid || !clean(ask.textContent) || !clean(bid.textContent)) continue;
      const sell = priceOf(ask);
      const buy = priceOf(bid);
      rows.push({
        ...itemIdentity(name, rarityOf(row)), source: "list",
        ask: sell ? { price: sell, quantity: null, volume: number(text(row, ".col-stock")) } : null,
        bid: buy ? { price: buy, quantity: null, volume: number(text(row, ".col-demand")) } : null
      });
    }
    return rows;
  }

  function bestQuote(book, side) {
    const rows = list(book, `.ob-col[data-side="${side}"] .ob-line`);
    let quote = null;
    for (const row of rows) {
      const action = find(row, ".ob-act[data-side]");
      if (!action) continue;
      const price = number(label(action)) ?? priceOf(find(row, ".price"));
      if (price && Number.isSafeInteger(price) && (!quote || (side === "sell" ? price < quote.price : price > quote.price))) {
        quote = { price, quantity: number(text(row, ".qty")) };
      }
    }
    return quote;
  }

  function readMarket(rows) {
    const item = visible(".market-item");
    const ticket = visible(".market-ticket[data-side]");
    const heading = find(item, ".market-summary-text .item-name");
    const ticketHeading = find(ticket, ".ticket-item-name span");
    const name = clean(heading?.textContent);
    const ticketName = clean(ticketHeading?.textContent);
    if (!name && !ticketName) return null;
    const selected = find(item, '.rarity-pick [aria-checked="true"]');
    const rarity = rarityOf(heading) || rarityOf(selected) || rarityOf(ticketHeading) || "rarity-0";
    const identity = itemIdentity(name || ticketName, rarity, find(item, ".market-summary .slot"));
    const inputs = list(ticket, ".ticket-stepper input");
    const book = find(item, ".market-ob");
    const loaded = book && !book.closest('[aria-busy="true"]') && shown(book)
      && (!selected || !rarityOf(selected) || rarityOf(selected) === rarity)
      && Boolean(find(book, ".ob-line, .ob-empty"));
    const result = {
      ...identity, source: "detail", loaded: Boolean(loaded),
      merchant: number(text(item, '.market-guide [data-guide="merchant"]')),
      recent: number(text(item, '.market-guide [data-guide="recent"]')),
      ask: loaded ? bestQuote(book, "sell") : null,
      bid: loaded ? bestQuote(book, "buy") : null,
      ticket: ticketName && inputs.length >= 2 ? {
        ...itemIdentity(ticketName, rarityOf(ticketHeading) || rarity, find(ticket, ".slot")),
        price: number(inputs[0].value), quantity: number(inputs[1].value)
      } : null
    };
    if (loaded) {
      const { ticket: ignored, ...record } = result;
      rows.push(record);
    }
    for (const row of list(item, ".market-levels .ob-line")) {
      if (!shown(row) || row.closest('[aria-busy="true"]')) continue;
      const [left, right] = list(row, ".lv-quote");
      if (!left || !right) continue;
      const ask = priceOf(find(left, ".price"));
      const bid = priceOf(find(right, ".price"));
      const enhance = number(text(row, ".slot-enhance")) ?? 0;
      rows.push({
        ...identity, enhance, source: "level",
        ask: ask ? { price: ask, quantity: null } : null,
        bid: bid ? { price: bid, quantity: null } : null
      });
      result.levels = true;
    }
    return result;
  }

  function readSlots(container, selector, equipped = false) {
    const items = [];
    let skipped = 0;
    for (const slot of list(container, selector)) {
      if (!shown(slot)) continue;
      const description = label(slot);
      const part = !equipped && description.match(/^(.+?)\s+([\d,，]+)$/);
      const amount = equipped ? 1 : number(part?.[2] ?? text(slot, ".count")) ?? 1;
      const item = itemIdentity(part?.[1] || description, rarityOf(slot), slot);
      if (!item.name || item.name === "未知物品" || !Number.isSafeInteger(amount) || amount <= 0) {
        skipped++;
        continue;
      }
      items.push({ ...item, quantity: amount });
    }
    return { items, skipped };
  }

  function readInventory(status, game) {
    const sources = game?.sources ?? {};
    const needsScreen = key => !sources[key] || (!sources[key].items.length && sources[key].skipped);
    const slots = ".bag-grid > button.slot[aria-label]:not(.ghost, .bag-empty-slot)";
    const bag = needsScreen("bag") && visible(".bag-page .bag-left, .bank-page:not(.fwk-page) .bank-bag");
    if (bag && find(bag, ".bag-grid") && !bag.closest('[aria-busy="true"]')) sources.bag = readSlots(bag, slots);
    const bank = needsScreen("bank") ? visible(".bank-page:not(.fwk-page) .bank-store") : null;
    const selected = text(bank?.closest(".bank-body"), '.work-filter[aria-selected="true"]');
    const search = find(bank, ".board-search input")?.value.trim();
    const filtered = Boolean(bank && (search || (selected && selected !== "全部") || find(bank, ".no-match")));
    if (bank && !filtered && !bank.closest('[aria-busy="true"]') && find(bank, ".bag-grid, .window-empty")) {
      sources.bank = readSlots(bank, slots);
    }
    const gear = needsScreen("gear") && visible(".gear-sheet .ov-gear");
    if (gear && find(gear, ".doll-column:not([data-look])")) {
      sources.gear = readSlots(gear, ".doll-column:not([data-look]) > button.slot[aria-label]:not(.ghost)", true);
    }
    const tools = needsScreen("tools") && visible(".gear-sheet .ov-tools");
    if (tools && find(tools, ".tool-cell[data-tool-skill]")) {
      sources.tools = readSlots(tools, ".tool-cell[data-tool-skill] > button.slot[aria-label]:not(.ghost)", true);
    }
    return {
      sources, filtered, silver: game?.silver ?? status.job?.silver ?? readCurrency("silver"), caps: readCurrency("caps"),
      owner: clean(visible(".gear-sheet .ov-head .name-card .name-text")?.textContent)
    };
  }

  const cooldown = new Map();
  let alerts = {};
  let session;
  let previous;
  let pendingStop;
  let generation;
  const page = Date.now();

  function notify(kind, message) {
    const now = Date.now();
    if (!alerts[kind] || now - (cooldown.get(kind) ?? 0) < 30000) return;
    cooldown.set(kind, now);
    sendAlert(kind, message);
  }

  function observe(job) {
    if (!job) {
      session = previous = pendingStop = null;
      return;
    }
    session ??= { started: Date.now(), opening: job.silver };
    session.opening ??= job.silver;
    const stopped = ["blocked", "idle"].includes(job.state);
    if (!stopped) pendingStop = null;
    else if (["working", "travel"].includes(previous?.state)) {
      pendingStop = { name: previous.name, since: Date.now() };
    } else if (pendingStop && Date.now() - pendingStop.since >= 2000) {
      notify("stop", [pendingStop.name, job.note || job.phase || "已回到待机"].filter(Boolean).join(" · "));
      pendingStop = null;
    }
    if (job.bag && previous?.bag && job.bag.used >= job.bag.total && previous.bag.used < previous.bag.total) {
      notify("full", `已用 ${job.bag.used} / ${job.bag.total} 格，请查看背包。`);
    }
    if (job.skillName && job.skillName === previous?.skillName && previous.level != null && job.level > previous.level) {
      notify("level", `${job.skillName} 已升至 ${job.level} 级`);
    }
    previous = job;
  }

  function snapshot(reset = false, requestMarket = false) {
    if (reset) session = null;
    const status = readStatus();
    const game = gameData?.read(status.connection, requestMarket);
    if (game) {
      if (generation !== game.generation) {
        observe(null);
        generation = game.generation;
      }
      if (status.job && game.silver != null) status.job.silver = game.silver;
      status.sync = game.sync;
      status.catalog = game.catalog;
      status.library = game.library;
      status.gear = game.gear;
      status.work = game.work;
      status.adventure = game.adventure;
    }
    status.site = location.hostname;
    status.page = game ? `${page}:${generation}` : page;
    observe(status.job);
    if (status.job) status.session = session;
    if (status.connection === "ready" || status.connection === "loading") {
      status.selection = readSelection();
      status.quotes = game?.sync.mode === "page" && game.catalog?.origin === "page" ? [] : readMarketList();
      status.market = readMarket(status.quotes);
      status.inventory = readInventory(status, game);
      const active = visible('.skill-cell[data-active="true"]');
      if (active) status.activeSkill = { name: text(active, ".skill-name"), xp: number(text(active, ".skill-sub")) };
    }
    return status;
  }

  return {
    snapshot,
    cell(slot) {
      const craft = slot.closest(".craft-cell[data-cell]");
      const caption = find(craft, ".craft-cell-name[title]")?.title;
      const listing = find(slot, ".col-item .name") ?? find(slot.closest(".market-summary"), ".market-summary-text .item-name");
      const value = caption || clean(listing?.textContent) || label(slot).replace(/\s+[\d,，]+$/, "");
      const item = itemIdentity(value, rarityOf(slot) || rarityOf(listing) || rarityOf(craft), slot);
      item.rarity ||= "rarity-0";
      return item.name && item.name !== "未知物品" ? item : null;
    },
    tooltip(head) {
      const title = find(head, ".tip-name");
      const grade = find(head, ".tip-rarity");
      const index = grades.indexOf(clean(grade?.textContent));
      const rarity = rarityOf(title) || rarityOf(grade) || (index >= 0 ? "rarity-" + index : "");
      const item = itemIdentity(title?.textContent, rarity, head);
      const seal = item.name.match(/^(\d+)重.+印$/);
      if (seal) item.enhance = Number(seal[1]);
      return item.name && item.name !== "未知物品" && item.rarity ? item : null;
    },
    tick: () => observe(readStatus().job),
    setAlerts: value => { alerts = value ?? {}; }
  };
}

function createWorkLibrary(content, labels, resolve) {
  const definitions = content.items;
  const recipes = Object.values(content.recipes ?? {});
  const items = [];
  const byId = new Map();
  const byName = new Map();
  const special = [];
  const itemIds = new Map();
  const tiers = new Map();
  const firstRecipe = new Map();
  const discounted = new Set();
  const bossDrops = new Set();
  const mentors = { mining: "stone", herbalism: "mushroom", smithing: "dwarf", cooking: "vole", tailoring: "suman", hunting: "fox", woodworking: "treant" };
  const table = [];
  let previous;
  let formulaKey;
  let progressKey;

  for (const [id, definition] of Object.entries(definitions)) {
    if (!definition) continue;
    if (definition.base && definition.tier) tiers.set(definition.base + "#" + definition.tier, id);
    const item = resolve(id, 0);
    if (!item) continue;
    const entry = { ...item, id, art: definition.shopOf ?? definition.base ?? id, tradable: !(definition.noTrade || definition.bound || definition.shopOf) };
    items.push(entry);
    byId.set(id, entry);
    if (!byName.has(item.name)) byName.set(item.name, entry);
    itemIds.set(item.name, itemIds.has(item.name) ? null : id);
  }
  for (const enemy of Object.values(content.enemies ?? {})) {
    if (!enemy?.boss) continue;
    for (const drop of enemy.drops ?? []) if (drop.chance === 1) bossDrops.add(drop.item);
  }

  function mainInput(recipe) {
    if (recipe.main) return recipe.main;
    const product = definitions[recipe.output];
    const earlier = product?.tier === 2 ? product.base : tiers.get(product?.base + "#" + (product?.tier - 1));
    let main;
    for (const [id, need] of Object.entries(recipe.inputs)) {
      if (id !== earlier && need > (recipe.inputs[main] ?? 0)) main = id;
    }
    return main;
  }

  function merchantResolver(modern, useQuantities) {
    const base = id => {
      const item = definitions[id];
      if (!item || !Number.isFinite(item.price)) return null;
      if (!modern) return item.price;
      return item.price * (discounted.has(item.shopOf ?? id) ? 0.125 / 1.45 : 0.125);
    };
    const blocked = item => item.bankOnly || item.bound || item.deco || item.noNpcSell;
    function bonus(id, grade, path) {
      const item = definitions[id];
      if (!grade || !item || blocked(item) || "slot" in item || path.has(id)) return 0;
      if (item.rarityRolled) return base(id) * [0, 0.5, 2, 7, 19][grade];
      const recipe = firstRecipe.get(id);
      if (!recipe || !item.rarityFromMain || item.boost || item.boost2 || item.supply) return 0;
      const main = mainInput(recipe);
      if (!main) return 0;
      path.add(id);
      return bonus(main, grade, path) * recipe.inputs[main] / (useQuantities ? recipe.outputQty ?? 1 : 1);
    }
    const prices = new Map();
    return item => {
      const id = itemIds.get(item.name.trim());
      const grade = Number((item.rarity || "rarity-0").split("-")[1]);
      if (!id || !(grade >= 0 && grade <= 4)) return null;
      if (blocked(definitions[id])) return 0;
      const key = id + "#" + grade;
      if (!prices.has(key)) {
        const basic = base(id);
        const value = basic == null ? null : basic + bonus(id, grade, new Set());
        prices.set(key, Number.isFinite(value) && value >= 0 ? value : null);
      }
      return prices.get(key);
    };
  }

  for (const recipe of recipes) {
    if (!recipe?.inputs || !recipe.output || !definitions[recipe.output]) continue;
    if (!firstRecipe.has(recipe.output)) firstRecipe.set(recipe.output, recipe);
    const inputs = Object.entries(recipe.inputs);
    const unusual = recipe.talisman || recipe.upgrade;
    const yieldEligible = !unusual && !("slot" in definitions[recipe.output]) && !inputs.some(([id]) => bossDrops.has(id));
    if (yieldEligible) discounted.add(recipe.output);
    const product = resolve(recipe.output, 0);
    const materials = inputs.map(([id, need]) => {
      const item = resolve(id, recipe.inputRarity?.[id] ?? 0);
      return item && Number.isSafeInteger(need) && need > 0 ? { ...item, need } : null;
    });
    if (!product || !recipe.id || !materials.length || materials.includes(null)) continue;
    const { skill, level, labor = 1, goldFee } = recipe;
    if (unusual) {
      special.push({
        ...product, code: "craft:" + recipe.id, skill: labels.get("skill." + skill) || skill,
        kind: "制作", level, materials, output: recipe.outputQty ?? 1, line: recipe.line,
        special: recipe.talisman ? "护符" : "升品"
      });
      continue;
    }
    const base = Math.round(8 * (1 + (level - 1) * 19 / 444) * 10) / 10;
    const tier = goldFee && Math.max(1, Math.min(feeRates.length, Math.trunc(goldFee.tier)));
    const fee = goldFee ? Math.ceil(feeRates[tier - 1] * 3600 * goldFee.hours) : 0;
    if (!(base > 0 && labor > 0 && Number.isSafeInteger(fee) && fee >= 0)) continue;
    table.push({
      ...product, code: "craft:" + recipe.id, skillId: skill, kind: "制作", level, materials, fee,
      line: recipe.line, output: recipe.outputQty ?? 1, yieldEligible, baseSeconds: base * labor,
      baseXP: Math.round(base * 3 * (1 + (level - 1) * 1.25 / 74)) * labor
    });
  }
  for (const node of Object.values(content.nodes ?? {})) {
    if (!node?.id || node.far || !(node.baseMs > 0 && node.xp > 0)) continue;
    const drops = node.table?.length ? node.table : [{ item: node.item, weight: 1 }];
    const products = drops.map(drop => {
      const product = resolve(drop.item, 0);
      return product && drop.weight > 0 ? { ...product, weight: drop.weight } : null;
    });
    if (products.includes(null)) continue;
    table.push({
      ...products[0], code: "gather:" + node.id, skillId: node.skill, kind: "采集", level: node.level,
      products, place: labels.get("site." + node.id), materials: [], output: 1, yieldEligible: true, fee: 0,
      baseSeconds: node.baseMs / 1000, baseXP: node.xp,
      adjustment: node.stock > 0 && node.stepM > 0 ? node.stepM / 2.6 / node.stock : 0
    });
  }
  table.sort((first, second) => first.level - second.level);
  const professions = new Map(table.map(row => [row.skillId, row.kind]));

  return function readWork(state, rules, stacked) {
    const perks = state.perks ?? {};
    const effects = new Map();
    for (const slot of state.boostSlots ?? []) {
      for (const effect of slot?.effects ?? []) {
        if (effect.amount > (effects.get(effect.kind) ?? 0)) effects.set(effect.kind, effect.amount);
      }
    }
    const unlocked = name => (state.bonds?.[name]?.line ?? 0) >= 2;
    const skills = new Map();
    const factors = new Map();
    for (const [id, kind] of professions) {
      const skill = labels.get("skill." + id) || id;
      const { level, xp } = state.skills?.[id] ?? {};
      const known = Number.isInteger(level) && level > 0;
      const craft = kind === "制作";
      const group = craft ? "craft" : "gather";
      const speed = craft ? (perks.craftPct ?? 0) + (perks.clanCraft ?? 0) : perks.gatherPct ?? 0;
      const other = speed / 100 + (effects.get(group + "-speed") ?? 0) + (mentors[id] && unlocked(mentors[id]) ? 0.02 : 0);
      const meta = state.toolMeta?.[id] ?? {};
      const rarityPct = (rules.gearRarityPct ?? [0, 5, 10, 20, 30])[meta.rarity ?? 0] ?? 0;
      const tool = (definitions[state.toolBelt?.[id]]?.tool?.bonus ?? 0) * (1 + rarityPct / 100) *
        (1 + (meta.enhance ?? 0) * (rules.gearEnhanceStep ?? 0.02));
      const experience = 1 + Math.max(effects.get(group + "-xp") ?? 0, effects.get("xp") ?? 0) +
        (perks.xpPct ?? 0) / 100 + (perks.clanXp ?? 0) / 1000;
      skills.set(skill, { name: skill, kind, level: known ? level : null, xp: known && Number.isFinite(xp) ? xp : null });
      factors.set(id, { skill, level: known ? level : null, tool, other, experience });
    }
    const quantities = rules.recipeOutputQty !== false;
    // 未提供经济阶段的区服直接给出商人基价，不能再打一次折。
    const modern = rules.econStep >= 2;
    const cap = rules.levelBonusCapLevel ?? 100;
    const additive = rules.speedFormula === "additive";
    const key = JSON.stringify([[...factors.values()], quantities, modern, cap, additive, stacked,
      Object.keys(state.bonds ?? {}).filter(unlocked)]);
    const progress = JSON.stringify([...skills.values()].map(skill => skill.xp));
    if (previous && key === formulaKey && progress === progressKey) return previous;
    let options = previous?.options;
    let merchant = previous?.merchant;
    if (!previous || key !== formulaKey) {
      merchant = merchantResolver(modern, quantities);
      options = [];
      for (const row of table) {
        if (row.kind === "采集" && stacked?.includes(row.code.slice(7))) continue;
        const { skill, level, tool, other, experience } = factors.get(row.skillId);
        const bonus = Math.max(0, Math.min(level ?? 0, cap) - row.level) * 0.005;
        const speedBase = 1 + bonus + other;
        const seconds = toolSeconds({ ...row, speedBase, additive }, tool);
        const locked = !level ? "未读取技能" : level < row.level ? "等级不足" : row.line && !unlocked(row.line) ? "羁绊未解锁" : "";
        const output = quantities ? row.output : 1;
        if (!(seconds > 0 && Number.isSafeInteger(output) && output > 0)) continue;
        options.push({ ...row, skill, locked, output, seconds, speedBase, additive, experience: row.baseXP * experience });
      }
    }
    formulaKey = key;
    progressKey = progress;
    previous = { items, byId, byName, skills, options, special, merchant };
    return previous;
  };
}

function createCombatReader(content, labels, resolve, enemies, areas) {
  const items = content.items;
  const slots = [
    ["hpMeal", "料理", "hp", "over-time"], ["hpPotion", "疗伤药", "hp", "burst"],
    ["mpScroll", "魔力卷轴", "mp", "over-time"], ["mpElixir", "魔力药", "mp", "burst"]
  ];
  const supplies = Object.entries(items).filter(([, item]) => item?.supply && !item.hidden && !item.shopOf);
  const baseId = id => items[id]?.base ?? id;
  const supplyId = id => items[id]?.shopOf ?? id;
  const itemName = id => resolve(id, 0)?.name ?? id;
  const sessions = new Map();
  let previous;

  function inventory(state) {
    if (!Array.isArray(state.bag) || !state.bank) return null;
    const counts = new Map();
    function add(id, rarity, quantity, source) {
      if (!id || !(quantity > 0) || (!items[supplyId(id)]?.supply && !id.startsWith("offering-"))) return;
      const key = id + "#" + rarity;
      if (!counts.has(key)) counts.set(key, { id, rarity, bag: 0, bank: 0 });
      counts.get(key)[source] += quantity;
    }
    for (const slot of state.bag) {
      if (slot && !slot.enhance) add(slot.item, slot.rarity ?? 0, slot.qty, "bag");
    }
    for (const [key, quantity] of Object.entries(state.bank)) {
      const match = key.match(/^(.+)#([0-4])$/);
      if (match) add(match[1], Number(match[2]), quantity, "bank");
    }
    return counts;
  }

  function supplyReport(state, counts, rules) {
    const amounts = new Map();
    for (const row of counts?.values() ?? []) {
      const id = supplyId(row.id);
      const total = amounts.get(id) ?? { bag: 0, bank: 0, normal: 0 };
      total.bag += row.bag;
      total.bank += row.bank;
      if (!row.rarity) total.normal += row.bag + row.bank;
      amounts.set(id, total);
    }
    return slots.map(([key, title, stat, mode]) => {
      const matches = spec => spec?.stat === stat && (spec.mode ?? "burst") === mode;
      const rulesForStat = (state.supplyRules ?? []).filter(rule => rule?.stat === stat);
      const legacy = rulesForStat.length === 1 && rulesForStat[0].item === (stat === "hp" ? "bread" : "mana-potion")
        && rulesForStat[0].belowPct === 50 && rulesForStat[0].carry === 20;
      const auto = state.supplyAuto?.[key] ?? state.supplyAuto?.[stat] ?? legacy;
      const rule = rulesForStat.find(row => matches(items[supplyId(row.item)]?.supply));
      let id = rule && supplyId(rule.item);
      if (auto) {
        let best = -1;
        let tier = -1;
        for (const [candidate, item] of supplies) {
          if (!matches(item.supply) || !amounts.get(candidate)?.normal) continue;
          const amount = item.supply.v2Amount ?? item.supply.amount;
          if (amount > best || amount === best && item.tier > tier) {
            id = candidate;
            best = amount;
            tier = item.tier ?? 0;
          }
        }
      }
      const total = amounts.get(id);
      const bag = counts ? total?.bag ?? 0 : null;
      const bank = counts ? total?.bank ?? 0 : null;
      const ends = mode === "burst" ? state.potionCdUntil?.[stat] : stat === "hp" ? state.mealUntilMs : state.scrollUntilMs;
      const remaining = Math.max(0, Math.ceil(((ends ?? 0) - state.nowMs) / 1000)) || 0;
      return {
        key, title, stat, auto, mode, name: id && itemName(id), bag, bank,
        carry: !auto || rule && supplyId(rule.item) === id ? rule?.carry : null,
        below: !auto || rule && supplyId(rule.item) === id ? rule?.belowPct : null,
        out: state.supplyOut?.[key] ?? state.supplyOut?.[stat] ??
          (rules.supplyOverTime === false ? "stop" : key === "hpMeal" && state.job?.spec?.target?.k === "world-boss" ? "other" : "refill"), remaining,
        low: Boolean(counts && (id || auto) && bag + bank <= (rules.supplyReserve ?? 2))
      };
    });
  }

  function outfit(state, rules) {
    const gear = state.equipment ?? {};
    const main = items[gear.main];
    const off = items[gear.off];
    const weapon = main?.weapon;
    const style = weapon?.skill ?? "melee";
    const skill = state.skills?.[style];
    const mismatches = [];
    const issues = [];
    const shields = [baseId(gear.main), baseId(gear.off)];
    const hasShield = shields.some(id => id === "small-shield" || id === "great-shield");
    let hit = skill?.level;
    let multiplier = 1;
    for (const [slot, id] of Object.entries(gear)) {
      const item = items[id];
      if (!item) continue;
      const meta = state.equipMeta?.[slot] ?? {};
      const grade = (rules.gearRarityPct ?? [0, 5, 10, 20, 30])[meta.rarity ?? 0] ?? 0;
      const adjust = (1 + grade / 100) * (1 + (meta.enhance ?? 0) * (rules.gearEnhanceStep ?? 0.02));
      hit += ((item.hit ?? 0) + (slot === "main" ? weapon?.hit ?? 0 : 0)) * adjust;
      if (["off", "head", "body", "feet", "ring"].includes(slot)) multiplier += item.traits?.[style + "-hit"] ?? 0;
      if (rules.armorStylePenalty !== false && gearStyles[baseId(id)] && gearStyles[baseId(id)] !== style) {
        mismatches.push(itemName(id));
      }
    }
    if (!weapon) issues.push("主手未装武器，按空手近战估算。");
    if (off?.offhand ? off.offhand.skill !== weapon?.skill : off && main?.hands === 2) {
      issues.push(itemName(gear.off) + " 与主手不匹配，请核对副手。");
    }
    if (mismatches.length) issues.push(mismatches.join("、") + " 混穿，伤害约降 " + mismatches.length * 8 + "%。");
    const boosts = new Map();
    const duplicates = new Set();
    for (const slot of state.boostSlots ?? []) {
      for (const effect of slot?.effects ?? []) {
        if (boosts.has(effect.kind)) duplicates.add(effect.kind);
        boosts.set(effect.kind, Math.max(boosts.get(effect.kind) ?? 0, effect.amount));
      }
    }
    if (duplicates.size) issues.push("有 " + duplicates.size + " 类重复增益，同类只取最高值。");
    hit = hit * Math.max(0, multiplier) + (boosts.get("hit") ?? 0);
    let ratio = 0;
    for (const buff of state.fight?.buffs ?? []) {
      if (buff.buff !== "hit") continue;
      if (buff.ratio) ratio += buff.amount;
      else hit += buff.amount;
    }
    hit *= 1 + ratio;
    function suited(need) {
      if (!need || need === "any") return true;
      if (["melee", "ranged", "magic"].includes(need)) return weapon?.skill === need;
      if (need === "shield") return hasShield;
      if (need === "small-shield" || need === "great-shield") return shields.includes(need);
      return baseId(gear.main) === need;
    }
    const moves = (state.loadout?.[style] ?? []).slice(0, 4).map(entry => {
      if (!entry?.move) return null;
      const move = content.moves?.[entry.move];
      const name = labels.get("move." + entry.move) ?? entry.move;
      const need = move?.needs;
      const required = { melee: "近战武器", magic: "法术武器", ranged: "远程武器", shield: "盾", "small-shield": "小盾", "great-shield": "大盾" };
      const problem = !move ? "条件未知" : !suited(need) ? "需要" + (required[need] ?? itemName(need))
        : state.moves && !state.moves[entry.move]?.level ? "未学会" : "";
      return { name, problem, level: state.moves?.[entry.move]?.level, conditional: Boolean(entry.when) };
    });
    const usesMana = Boolean(weapon?.manaPerSwing || (state.loadout?.[style] ?? []).some(entry => {
      const move = content.moves?.[entry?.move];
      return move && (move.manaPct || move.mana || move.mp);
    }));
    return {
      style, skill: labels.get("skill." + style) ?? style, level: skill?.level, hit: Number.isFinite(hit) ? hit : null,
      type: weapon?.type ?? (style === "ranged" ? "pierce" : !weapon ? "blunt" : null),
      main: main ? itemName(gear.main) : "空手", off: off ? itemName(gear.off) : null,
      usesMana, issues, moves, xpV2: rules.xpV2 !== false
    };
  }

  function sample(state, counts, kit, setup, ready, now) {
    const job = state.job;
    const target = job?.spec?.target;
    if (!ready || target?.k !== "fight" || state.paused || job.id == null || !Number.isFinite(job.elapsedMs) ||
        !areas.has(target.area) || !counts) {
      previous = null;
      return;
    }
    const area = areas.get(target.area);
    const grade = target.offering ?? 0;
    const profile = JSON.stringify([target.area, grade, setup]);
    const skill = state.skills?.[kit.style];
    const kills = area.enemies.map(row => state.collection?.kills?.[row.enemy] ?? 0);
    const prior = previous;
    previous = { id: job.id, profile, kills, counts, done: job.done, elapsed: job.elapsedMs, level: skill?.level, xp: skill?.xp, now };
    if (!prior || prior.id !== job.id || prior.profile !== profile || job.done < prior.done || now - prior.now > 30000) return;
    const elapsed = job.elapsedMs - prior.elapsed;
    if (elapsed <= 0 || elapsed > 60000) return;
    const increments = kills.map((count, index) => count - prior.kills[index]);
    if (increments.some(value => value < 0)) return;
    if (area.enemies.length === 1 && !increments[0] && job.done > prior.done) increments[0] = job.done - prior.done;
    const costs = [];
    for (const key of new Set([...counts.keys(), ...prior.counts.keys()])) {
      const before = prior.counts.get(key);
      const after = counts.get(key);
      const used = (before ? before.bag + before.bank : 0) - (after ? after.bag + after.bank : 0);
      if (!used || (before ?? after).id.startsWith("offering-")) continue;
      if (used < 0 || used > 12) return;
      const item = resolve(before.id, before.rarity);
      if (!item) return;
      costs.push({ ...item, key, used });
    }
    let record = sessions.get(profile);
    if (!record) {
      record = { setup, area: area.id, grade, duration: 0, kills: {}, spent: {}, xp: 0, xpMs: 0 };
      sessions.set(profile, record);
      if (sessions.size > 40) sessions.delete(sessions.keys().next().value);
    }
    record.duration += elapsed;
    record.updated = now;
    for (const row of costs) {
      const entry = record.spent[row.key] ??= { ...row, used: 0 };
      entry.used += row.used;
    }
    for (const [index, count] of increments.entries()) {
      const id = area.enemies[index].enemy;
      record.kills[id] = (record.kills[id] ?? 0) + count;
    }
    if (prior.level === skill?.level && skill?.xp >= prior.xp) {
      record.xp += skill.xp - prior.xp;
      record.xpMs += elapsed;
    }
  }

  return (state, rules, ready, now) => {
    const kit = outfit(state, rules);
    const counts = inventory(state);
    const target = state.job?.spec?.target;
    const active = target?.k === "fight" ? target : null;
    const lineup = (state.fight?.enemies ?? []).filter(row => row?.hp > 0 && enemies.has(row.enemy))
      .map(row => ({ id: row.enemy, weak: row.weak, grade: row.boss?.rarity, minion: row.minion }));
    const setup = JSON.stringify([kit.style, state.equipment, state.equipMeta, state.loadout?.[kit.style],
      state.supplyRules, state.supplyAuto, state.perks?.dropPct]);
    sample(state, counts, kit, setup, ready, now);
    const samples = [...sessions.values()].filter(row => row.setup === setup).sort((first, second) => second.updated - first.updated);
    const offering = active && areas.get(active.area)?.enemies.find(row => enemies.get(row.enemy)?.offering);
    const grade = lineup.find(row => row.grade != null)?.grade ?? active?.offering ?? 0;
    const tribute = offering && enemies.get(offering.enemy).offering;
    const pile = tribute && counts?.get(tribute.id + "#" + grade);
    return {
      ...kit, area: active?.area, grade, lineup, samples, supplies: supplyReport(state, counts, rules),
      offering: tribute && { ...tribute, rarity: "rarity-" + grade, quantity: counts ? (pile?.bag ?? 0) + (pile?.bank ?? 0) : null },
      bagFull: Array.isArray(state.bag) && state.bag.length > 0 && state.bag.slice(0, state.bagLimit ?? state.bag.length).every(Boolean),
      reserve: rules.supplyReserve ?? 2, dropPct: state.perks?.dropPct ?? 0
    };
  };
}

function createAdventureReader(content, labels, resolve) {
  const aliases = new Map();
  const forbidden = new Set();
  const byName = new Map();
  const enemies = new Map();
  const areas = new Map();
  const loot = new Map();
  const recipes = content.recipes ?? {};
  const itemName = id => resolve(id, 0)?.name ?? id;
  const enemyName = id => labels.get("enemy." + id) ?? id;
  const siteName = id => labels.get("site." + id) ?? labels.get("area." + id) ?? id;
  for (const [id, definition] of Object.entries(content.items)) {
    if (!definition) continue;
    const item = resolve(id, 0);
    if (!item) continue;
    byName.set(item.name, definition);
    if (definition.bound || definition.shopOf) forbidden.add(item.name);
    if (definition.book) aliases.set(item.name, definition.book);
  }
  const people = residentGuide.map(person => {
    const npc = content.npcs?.[person.id];
    const likes = {};
    const names = Array.isArray(npc?.likes) ? npc.likes.map(itemName) : Object.keys(person.likes);
    for (const name of names) {
      const price = byName.get(name)?.price;
      likes[name] = Number.isFinite(price) ? 2 + [30, 150, 500].filter(limit => price >= limit).length : person.likes[name] ?? 2;
    }
    const avoid = Array.isArray(npc?.dislikes) ? npc.dislikes.map(itemName) : person.avoid;
    return { ...person, name: labels.get("npc." + person.id) ?? person.name, likes, avoid, present: !content.npcs || Boolean(npc),
      romance: npc?.romanceable === false ? null : person.romance };
  });
  for (const [id, definition] of Object.entries(content.enemies ?? {})) {
    if (!definition) continue;
    const offering = resolve("offering-" + id, 0);
    const enemy = {
      id, name: enemyName(id), level: definition.level, band: definition.band, dodge: definition.dodge,
      weak: definition.weak ?? [], resist: definition.resist ?? [], boss: Boolean(definition.boss),
      offering: offering && { ...offering, id: "offering-" + id }, drops: [], areas: []
    };
    enemies.set(id, enemy);
    for (const row of [...definition.drops ?? [], ...definition.extraDrops ?? []]) {
      const item = resolve(row.item, 0);
      if (!item || !(row.chance > 0 && row.chance <= 1)) continue;
      const spec = content.items[row.item];
      const quantity = Array.isArray(row.qty) ? (row.qty[0] + row.qty[1]) / 2 : row.qty ?? 1;
      const drop = { ...item, id: row.item, chance: row.chance, rare: Boolean(row.rareDrop),
        quantity, book: spec.book, bound: spec.bound };
      enemy.drops.push(drop);
      if (!loot.has(item.name)) loot.set(item.name, []);
      loot.get(item.name).push({ enemy, drop });
    }
  }
  for (const [id, area] of Object.entries(content.areas ?? {})) {
    const rows = (area?.enemies ?? []).filter(row => row?.enemy && row.weight > 0)
      .map(row => ({ enemy: row.enemy, weight: row.weight }));
    if (!rows.length) continue;
    const entry = { id, name: siteName(id), enemies: rows };
    areas.set(id, entry);
    for (const row of rows) enemies.get(row.enemy)?.areas.push(entry);
  }
  const combat = createCombatReader(content, labels, resolve, enemies, areas);
  function goal(kind, target) {
    const item = kind === "craft" ? recipes[target]?.output : target;
    const name = kind === "talk" ? "对话" : kind === "kill" ? enemyName(target) : itemName(item);
    return { kind, target, name: name ?? "未识别目标" };
  }
  const quests = Object.entries(content.quests ?? {}).flatMap(([id, quest]) => {
    const spec = quest?.goal;
    if (!spec || !quest.npc) return [];
    return [{ id: quest.id ?? id, npc: quest.npc, branch: quest.kind, step: quest.step, min: quest.min,
      need: spec.qty ?? 1, ...goal(spec.k, spec.item ?? spec.recipe ?? spec.enemy) }];
  });
  function order(row, board, active) {
    const source = row.board ?? board;
    return {
      id: row.id ?? source + "#" + row.slot, board: source, owner: labels.get("board." + source) ?? source ?? "公告栏",
      ...goal(row.kind, row.target), active, done: row.done ?? 0, need: row.need, gold: row.gold,
      site: row.site && siteName(row.site), cross: row.cross
    };
  }

  function work(spec, index, state, library) {
    const target = spec?.target;
    if (!target || !["craft", "gather", "fight"].includes(target.k)) return [];
    const id = target.recipe ?? target.site ?? target.area;
    const code = target.k + ":" + id;
    const option = library?.options.find(entry => entry.code === code);
    const limit = spec.limit;
    const count = limit?.t === "count" ? Math.max(0, limit.n - (index ? 0 : state.job.done ?? 0)) : null;
    const seconds = limit?.t === "time" ? Math.max(0, limit.ms - (index ? 0 : state.job.elapsedMs ?? 0)) / 1000 : null;
    const name = option?.place ?? option?.name ?? (target.k === "craft" ? itemName(recipes[id]?.output) : siteName(id));
    const site = target.k === "gather" && content.nodes?.[id];
    const table = site && (site.table ?? [{ item: site.item, weight: 1 }]);
    const gathered = table ? table.map(row => ({ id: row.item, name: itemName(row.item), weight: row.weight })) : null;
    return [{ code, id, name, index, count, seconds, limit: limit?.t, grade: target.offering ?? 0, gathered }];
  }

  return (state, rules, library, ready, now) => {
    const day = Number.isFinite(state.nowMs) ? Math.floor((state.nowMs + (state.wallOffsetMs ?? 0) + 28800000) / 86400000) : null;
    const partner = state.relations?.partner;
    const bonds = {};
    for (const person of people) {
      const bond = state.bonds?.[person.id];
      const interval = partner === person.id && person.lunch ? 1 : 7;
      bonds[person.id] = { points: bond?.points ?? 0, line: bond?.line ?? 0, romance: bond?.romance ?? 0,
        parted: bond?.parted, talked: day == null ? null : bond?.talkDay === day, gifted: day == null ? null : bond?.giftDay === day,
        treatIn: day == null ? null : Math.max(0, interval - (day - (bond?.treatDay ?? -interval))) };
    }
    const accepted = (state.relations?.quests ?? []).map(row => ({ id: row.id, done: row.done }));
    const known = Boolean(ready && state.bonds && Array.isArray(state.relations?.quests));
    const commissions = state.commissions;
    const boards = ready && commissions && !(commissions.frozen ?? (rules.commissions === false));
    const orders = boards ? (commissions.active ?? []).filter(Boolean).map(row => order(row, row.board, true)) : [];
    const offers = boards ? Object.entries(commissions.boards ?? {}).flatMap(([board, group]) =>
      (group?.offers ?? []).filter(Boolean).map(row => order(row, board, false))) : [];
    const jobs = ready ? [state.job?.spec, ...state.queue ?? []].flatMap((spec, index) => work(spec, index, state, library)) : [];
    const moves = new Map();
    for (const [name, id] of aliases) {
      const move = state.moves?.[id];
      moves.set(name, { id, level: move?.level ?? (state.moves ? 0 : null), xp: move?.xp });
    }
    let battle;
    try {
      battle = combat(state, rules, ready, now);
    } catch {
      battle = null;
    }
    const paused = Boolean(state.paused);
    const socialKey = JSON.stringify([known, day, bonds, accepted, partner, orders, offers, Boolean(boards)]);
    const routeKey = JSON.stringify([jobs, paused, battle?.dropPct, battle?.grade, battle?.area]);
    return {
      people, quests, bonds, partner, accepted, known, forbidden, orders, offers, boards: Boolean(boards), jobs, paused,
      enemies, areas, loot, moves, battle, socialKey, routeKey
    };
  };
}

function gameChildren(node) {
  if (!node) return [];
  const element = node.wrappedJSObject ?? node;
  const key = Object.keys(element).find(name => name.startsWith("__reactProps$"));
  const children = key && element[key]?.children;
  return Array.isArray(children) ? children : [children];
}

function gameMarketNavigation(root) {
  try {
    const board = gameChildren(root).flatMap(child => child?.props?.children ?? [])
      .find(child => typeof child?.props?.onMarket === "function" && "marketFocus" in child.props)?.props;
    const items = board?.rt?.ctx?.content?.items;
    if (!items || !board.rt.market || navigator.onLine === false || board.rt.state()?.perks?.ironman) return;
    return {
      supports(id) {
        const item = id && id !== "silver" && Object.hasOwn(items, id) && items[id];
        return Boolean(item && !item.bound && !item.noTrade && !item.shopOf);
      },
      open: id => board.onMarket(id, 0)
    };
  } catch {
    return;
  }
}

function dictionaryAsset() {
  const base = location.origin + "/assets/";
  const allowed = url => url.startsWith(base) && /^zh-Hans-[\w-]+\.js$/.test(url.slice(base.length));
  for (const link of document.querySelectorAll('link[rel="modulepreload"][href*="zh-Hans-"]')) {
    if (allowed(link.href)) return link.href;
  }
  return performance.getEntriesByType("resource").find(entry => allowed(entry.name))?.name;
}

async function readDictionary(url) {
  const response = await fetch(url, {
    mode: "same-origin", credentials: "omit", cache: "force-cache", redirect: "error", referrerPolicy: "no-referrer"
  });
  if (!response.ok) return null;
  const source = await response.text();
  const labels = new Map();
  const pairs = /"((?:item|mount|talisman|rarity|skill|site|npc|enemy|board|area|move|style)\.[\w.@-]+)"\s*:\s*([\x60"])([^\x60"\\$\r\n{}]{1,100})\2/g;
  for (const [, key, , value] of source.matchAll(pairs)) labels.set(key, value);
  return labels.has("item.copper-ore") ? labels : null;
}

function itemResolver(items, labels) {
  const tiers = ["I", "II", "III", "IV", "V", "VI"];
  function nameOf(id, enhance, shop = false) {
    if (typeof id !== "string" || !Object.hasOwn(items, id) || /^crate-.*-\d{4}$/.test(id)) return null;
    const definition = items[id];
    if (!definition) return null;
    if (enhance && id.startsWith("seal-")) {
      const mount = labels.get("mount." + id.slice(5));
      return mount && `${enhance}重${mount}印`;
    }
    const talisman = id.match(/^talisman-(.+)-([1-6])$/);
    if (talisman) {
      const [, series, tier] = talisman;
      const base = labels.get("talisman." + series);
      if (!base) return null;
      if (series === "antler-god") {
        const rarity = labels.get("rarity." + (Number(tier) - 1));
        return rarity && `${base}（${rarity}）`;
      }
      return Object.hasOwn(items, `talisman-${series}-2`) ? base + " " + tiers[tier - 1] : base;
    }
    if (definition.text?.name?.["zh-Hans"]) return definition.text.name["zh-Hans"];
    if (definition.shopOf && !shop) {
      const name = nameOf(definition.shopOf, 0, true);
      return name && name + "（商店）";
    }
    return labels.get(definition.nameKey || "item." + id);
  }

  return (id, rarity, enhance = 0) => {
    if (!Number.isInteger(rarity) || rarity < 0 || rarity > 4 ||
        !Number.isInteger(enhance) || enhance < 0 || enhance > 20) return null;
    const name = nameOf(id, enhance);
    if (typeof name !== "string" || !name.trim() || name.length > 160 || name === "未知物品") return null;
    return { name: name.trim(), rarity: "rarity-" + rarity, enhance };
  };
}

function gameInventory(state, resolve) {
  const sources = {};
  const record = value => value && typeof value === "object" && !Array.isArray(value);
  function group(key, readSlots) {
    const items = [];
    let skipped = 0;
    readSlots((id, rarity, enhance, quantity) => {
      const identity = resolve(id, rarity, enhance);
      if (!identity || !Number.isSafeInteger(quantity) || quantity < 1) skipped++;
      else {
        const lock = id + "#" + rarity + (enhance ? "+" + enhance : "");
        items.push({ ...identity, quantity, ...(state.locks?.[lock] === true ? { locked: true } : {}) });
      }
    });
    sources[key] = { items, skipped, direct: true };
  }

  if (Array.isArray(state.bag)) group("bag", add => {
    for (const slot of state.bag) {
      if (slot != null) add(slot.item, slot.rarity, slot.enhance ?? 0, slot.qty);
    }
  });
  if (record(state.bank)) group("bank", add => {
    for (const [key, quantity] of Object.entries(state.bank)) {
      if (quantity === 0) continue;
      const match = key.match(/^(.+)#([0-4])(?:\+([1-9]\d?))?$/);
      add(match?.[1], Number(match?.[2]), Number(match?.[3] ?? 0), quantity);
    }
  });
  function equipment(key, slots, metadata) {
    if (!record(slots) || !record(metadata)) return;
    group(key, add => {
      for (const [slot, id] of Object.entries(slots)) {
        if (id == null) continue;
        const info = metadata[slot];
        add(id, info?.rarity ?? 0, info?.enhance ?? 0, 1);
      }
    });
  }
  equipment("gear", state.equipment, state.equipMeta);
  equipment("tools", state.toolBelt, state.toolMeta);
  return sources;
}

function gameCatalog(listings, resolve, updated, origin) {
  if (!Array.isArray(listings) || !listings.length) return null;
  function order(value) {
    if (value == null) return null;
    if (!Number.isSafeInteger(value.price) || value.price <= 0) return undefined;
    const volume = Number.isSafeInteger(value.qty) && value.qty > 0 ? value.qty : null;
    return { price: value.price, quantity: null, volume };
  }
  const rows = [];
  let priced = 0;
  for (const listing of listings) {
    if (!listing || typeof listing !== "object" || !("ask" in listing || "bid" in listing)) continue;
    const item = resolve(listing.item, listing.rarity, listing.enhance ?? 0);
    if (!item) continue;
    const ask = order(listing.ask);
    const bid = order(listing.bid);
    if (ask === undefined || bid === undefined) continue;
    if (ask || bid) priced++;
    rows.push({ ...item, source: "catalog", ask, bid });
  }
  if (!priced) return null;
  return { rows, updated, origin, priced, skipped: listings.length - rows.length };
}

// 与游戏“近期成交价”一致，按成交件数取中位价。
function recentTradePrice(trades) {
  if (!Array.isArray(trades)) return;
  const rows = trades.filter(t => Number.isSafeInteger(t?.qty) && t.qty > 0 && Number.isSafeInteger(t.price) && t.price > 0);
  let remaining = rows.reduce((sum, row) => sum + row.qty, 0) / 2;
  for (const row of rows.sort((a, b) => a.price - b.price)) {
    remaining -= row.qty;
    if (remaining <= 0) return row.price;
  }
}

function tradeWindow(history, days, now) {
  if (history?.range !== (days === 1 ? "1d" : "7d") || !Array.isArray(history.points)) return;
  let volume = 0;
  let turnover = 0;
  for (const point of history.points) {
    if (!Number.isFinite(point?.at)) return;
    if (point.at < now - days * 86400000 || point.at > now) continue;
    if (!Number.isSafeInteger(point.qty) || point.qty < 0 || (point.qty && !(point.avg > 0))) return;
    volume += point.qty;
    if (point.qty) turnover += point.qty * point.avg;
  }
  return { days, volume, average: volume ? turnover / volume : null };
}

function createGameData() {
  const recipeBooks = new Map();
  const histories = new Map();
  const autoKey = "marketAuto:" + location.hostname;
  const timeKey = "marketRead:" + location.hostname;
  const interval = 300000;
  const cooldown = 60000;
  let auto = GM_getValue(autoKey, true) === true;
  let labels;
  let dictionary = "waiting";
  let checkAfter = 0;
  let player;
  let libraryContent;
  let readWork;
  let readGear;
  let readAdventure;
  let generation = 0;
  let catalog;
  let seen;
  let pending;
  let failed = false;
  let lastRead = storedReadTime(Date.now());

  function storedReadTime(now) {
    const value = GM_getValue(timeKey, 0);
    return Number.isSafeInteger(value) && value > 0 && value <= now ? value : 0;
  }

  function updateAuto(enabled) {
    auto = enabled === true;
    if (!auto && pending?.automatic) pending = null;
  }

  if (typeof GM_addValueChangeListener === "function") {
    GM_addValueChangeListener(autoKey, (key, before, value, remote) => {
      if (remote) updateAuto(value);
    });
  }

  function select(runtime) {
    if (player === runtime) return;
    recipeBooks.clear();
    histories.clear();
    player = runtime;
    libraryContent = readWork = readGear = readAdventure = null;
    generation++;
    catalog = pending = null;
    seen = new WeakMap();
    failed = false;
  }

  function loadLabels(now) {
    if (dictionary !== "waiting" || now < checkAfter) return;
    checkAfter = now + 15000;
    const url = dictionaryAsset();
    if (!url) return;
    dictionary = "loading";
    readDictionary(url).then(result => {
      labels = result;
      dictionary = result ? "ready" : "failed";
    }, () => { dictionary = "failed"; });
  }

  async function requestCatalog(market, resolve, now, automatic) {
    const request = { automatic };
    pending = request;
    failed = false;
    lastRead = now;
    let timeout;
    try {
      GM_setValue(timeKey, now);
      const limit = new Promise(done => { timeout = setTimeout(done, 20000, null); });
      const listings = await Promise.race([market.listings(), limit]);
      if (pending !== request) return;
      const result = gameCatalog(listings, resolve, now, "query");
      if (result) catalog = result;
      else failed = true;
    } catch {
      if (pending === request) failed = true;
    } finally {
      clearTimeout(timeout);
      if (pending === request) pending = null;
    }
  }

  function readMarket(page, resolve, manual, now) {
    const board = page.querySelector(".market-page");
    if (board && !board.closest?.('[hidden], [aria-hidden="true"], [data-goo-ghost]')) {
      const body = board.querySelector(".market-body");
      for (const child of gameChildren(body)) {
        const props = child?.props;
        if (props?.rt !== player) continue;
        const rows = props.listings?.length ? props.listings : props.shown;
        if (!Array.isArray(rows) || !rows.length) continue;
        if (seen.has(rows)) {
          if (catalog && seen.get(rows) === catalog) return "page";
          continue;
        }
        const result = gameCatalog(rows, resolve, now, "page");
        seen.set(rows, result);
        if (result) {
          catalog = result;
          pending = null;
          failed = false;
          return "page";
        }
      }
      return "pageFallback";
    }
    const market = player.market;
    if (typeof market?.listings !== "function") return "unavailable";
    const recent = Math.max(lastRead, catalog?.updated ?? 0);
    if (!pending && (manual || (auto && !failed && now - recent >= interval))) {
      lastRead = Math.max(lastRead, storedReadTime(now));
      if (now - lastRead >= (manual ? cooldown : interval)) requestCatalog(market, resolve, now, !manual);
    }
    if (pending) return "loading";
    if (failed) return "failed";
    return "ready";
  }

  function read(connection, manual) {
    const now = Date.now();
    const result = {};
    let mode = "waiting";
    try {
      if (connection === "login") select(null);
      if (connection !== "ready" || navigator.onLine === false) pending = null;
      if (connection === "ready" || connection === "loading") {
        const page = typeof unsafeWindow === "undefined" ? document : unsafeWindow.document;
        const root = page.querySelector(".ui-root");
        const children = gameChildren(root);
        const runtime = children.find(child => child?.props?.rt)?.props.rt ?? children[0]?.props?.children?.props?.rt;
        if (runtime && typeof runtime.state === "function") {
          select(runtime);
          const state = runtime.state();
          const content = runtime.ctx?.content;
          const items = content?.items;
          if (Number.isSafeInteger(state?.gold) && state.gold >= 0) result.silver = state.gold;
          loadLabels(now);
          if (labels && items && state) {
            const resolve = itemResolver(items, labels);
            result.sources = gameInventory(state, resolve);
            if (!document.hidden && connection === "ready" && navigator.onLine !== false) mode = readMarket(page, resolve, manual, now);
            const rules = runtime.ctx.rules ?? content.rules ?? {};
            if (libraryContent !== content) {
              readWork = readGear = readAdventure = null;
              libraryContent = content;
            }
            try {
              readWork ??= createWorkLibrary(content, labels, resolve);
              result.library = readWork(state, rules, runtime.map?.stacked);
              const target = state.job?.spec?.target;
              const code = target?.k === "craft" ? "craft:" + target.recipe : target?.k === "gather" ? "gather:" + target.site : null;
              if (code) result.work = result.library.options.find(option => option.code === code);
            } catch {
              result.library = null;
            }
            try {
              readGear ??= createEquipmentReader(content, labels);
              result.gear = readGear(state, rules, result.library);
            } catch {
              result.gear = null;
            }
            try {
              readAdventure ??= createAdventureReader(content, labels, resolve);
              result.adventure = readAdventure(state, rules, result.library, connection === "ready", now);
            } catch {
              result.adventure = null;
            }
          } else mode = dictionary === "loading" ? "dictionary" : "fallback";
        } else {
          select(null);
          if (connection === "ready") mode = "fallback";
        }
      }
    } catch {
      pending = null;
      mode = "fallback";
    }
    result.generation = generation;
    result.catalog = ["ready", "page", "loading", "failed"].includes(mode) ? catalog : null;
    const wait = Math.max(0, Math.ceil((lastRead + cooldown - now) / 1000));
    result.sync = { auto, mode, wait };
    return result;
  }

  // 目录里的 qty 是总挂单量，材料的卖一和产物的买一共用同一份盘口。
  function recipeBook(id, rarity, enhance) {
    if (!auto || !id || document.hidden || !navigator.onLine || typeof player?.market?.book !== "function") return;
    const key = [id, rarity, enhance].join("#");
    const cached = recipeBooks.get(key);
    const now = Date.now();
    if (cached && now - cached.time < cooldown) return cached.result;
    const current = player;
    const result = Promise.resolve().then(() => current.market.book(id, rarity, enhance)).then(book => {
      if (current !== player || book?.item !== id || book.rarity !== rarity || (book.enhance ?? 0) !== enhance) return;
      function bestOrder(rows, side) {
        if (!Array.isArray(rows)) return;
        if (!rows.length) return null;
        let best;
        for (const row of rows) {
          if (!Number.isSafeInteger(row?.price) || row.price <= 0 || !Number.isSafeInteger(row.qty) || row.qty <= 0) continue;
          if (!best || (side === "ask" ? row.price < best.price : row.price > best.price)) {
            best = { price: row.price, quantity: row.qty };
          } else if (row.price === best.price) best.quantity += row.qty;
        }
        return best;
      }
      const asks = book.totals?.asks;
      const bids = book.totals?.bids;
      return {
        ask: bestOrder(book.asks, "ask"), bid: bestOrder(book.bids, "bid"), updated: now,
        asks: Number.isSafeInteger(asks) && asks >= 0 ? asks : null,
        bids: Number.isSafeInteger(bids) && bids >= 0 ? bids : null, recent: recentTradePrice(book.trades)
      };
    }).catch(() => undefined);
    recipeBooks.set(key, { time: now, result });
    return result;
  }

  function rankHistory(id, rarity, enhance) {
    if (!auto || !id || document.hidden || !navigator.onLine || typeof player?.market?.history !== "function") return;
    const key = [id, rarity, enhance].join("#");
    const cached = histories.get(key);
    const now = Date.now();
    if (cached && now - cached.time < interval) return cached.result;
    const current = player;
    const result = Promise.resolve().then(async () => {
      const day = tradeWindow(await current.market.history(id, rarity, "1d", enhance), 1, now);
      if (current !== player) return;
      if (day?.volume >= 10 || !auto || document.hidden || !navigator.onLine) return day;
      // 游戏只有日线和周线，周线只取最近 72 小时内的分桶，不能把今天再加一次。
      try {
        const three = tradeWindow(await current.market.history(id, rarity, "7d", enhance), 3, now);
        if (current === player) return three && three.volume >= (day?.volume ?? 0) ? three : day;
      } catch {
        if (current === player) return day;
      }
    }).catch(() => undefined);
    histories.set(key, { time: now, result });
    return result;
  }

  return {
    read, recipeBook, rankHistory,
    setAuto(enabled) {
      GM_setValue(autoKey, enabled);
      updateAuto(enabled);
    }
  };
}

function createNativePrices(gameData) {
  let current;
  return (status, book) => {
    if (!book) {
      current = null;
      return null;
    }
    const { page, library } = status;
    const auto = status.sync?.auto && status.connection === "ready";
    if (current?.book === book && current.page === page && current.auto === auto && current.catalog === library?.byName) return current;
    const details = new Map();
    const watched = new WeakMap();
    const prices = { lookup: item => rankPrices(book, details).lookup(item) };
    const session = { book, page, auto, catalog: library?.byName, prices, probe };
    current = session;
    function probe(node, items, redraw) {
      if (!auto || !library || document.hidden) return;
      const targets = items.filter(item => library.byName.get(item.name)?.tradable).slice(0, 6);
      const key = targets.map(orderKey).join("|");
      const previous = watched.get(node);
      if (previous?.key === key && Date.now() - previous.time < 60000) return;
      const token = { key, time: Date.now() };
      watched.set(node, token);
      if (!targets.length) return;
      function active() {
        if (session !== current || watched.get(node) !== token) return false;
        if (node.isConnected && !document.hidden && !node.closest('[hidden],[aria-hidden="true"],[inert],[data-goo-ghost]') &&
            node.getClientRects().length > 0) return true;
        watched.delete(node);
        return false;
      }
      setTimeout(async () => {
        let changed = false;
        for (const item of targets) {
          if (!active()) return;
          if (prices.lookup(item)?.source === "depth") continue;
          const entry = library.byName.get(item.name);
          const value = await gameData.recipeBook(entry.id, Number(item.rarity?.slice(-1) || 0), item.enhance ?? 0);
          if (!active()) return;
          if (value?.ask === undefined || value.bid === undefined) continue;
          details.set(orderKey(item), value);
          changed = true;
        }
        if (changed && active()) redraw();
      }, 320);
    }
    return session;
  };
}

function nativeQuoteLines(quote, tradable, comparison, notes) {
  const lines = [];
  const gold = "var(--ui-accent,#efc775)";
  const green = "var(--up,#b0e888)";
  const red = "var(--bad-on-wood,#ff9876)";
  const soft = "var(--ui-text-soft,#d3c2b1)";
  function orderText(order) {
    return !order ? "暂无" : fmt(order.price) + " 银" + (order.quantity == null ? " · 量待核" : " ×" + fmt(order.quantity));
  }
  if (!tradable) lines.push(["不可交易", soft]);
  else if (!quote || quote.source === "merchant") lines.push(["市场价 · 等待读取行情", gold]);
  else {
    lines.push(["最低卖价 " + orderText(quote.ask), gold], ["最高收购价 " + orderText(quote.bid), green]);
    if (quote.source === "list") lines.push(["列表参考", soft]);
  }
  const sale = saleAdvice(quote, 1, tradable);
  const merchant = quote?.merchantRaw ?? quote?.merchant;
  const vendor = sale.blocked ? "不收" : sale.vendor == null ? "未知" : (quote.merchantEstimated ? "约 " : "") + fmt(merchant) + " 银";
  lines.push(["商人 " + vendor, soft]);
  if (tradable && quote?.bid) {
    const net = sale.market ?? estimateSale({ price: quote.bid.price, quantity: 1 }).net;
    const better = sale.vendor == null ? "" : net === sale.vendor ? " · 与商人持平"
      : " · " + (net > sale.vendor ? "卖收购" : "卖商人") + (quote.merchantEstimated ? "约" : "") + "多 " + fmt(Math.abs(net - sale.vendor)) + " 银";
    lines.push(["按 1 件 · 收购税后 " + fmt(net) + " 银" + better, gold, true]);
  }
  if (comparison?.piece.def.weapon) {
    const { before, after, reason, percent, different, removed, prior } = comparison;
    const change = (name, unit = "") => fmt(before[name]) + " → " + fmt(after[name]) + unit;
    if (Number.isFinite(percent)) {
      lines.push(["换下" + (prior ? "「" + itemTitle(prior.item) + "」" : "空手") + " · 攻击 " + change("attack") + " · 间隔 " + change("interval", " 秒"), soft, true]);
      const penalty = before.penalty || after.penalty ? " · 混穿扣 " + before.penalty + "% → " + after.penalty + "%" : "";
      lines.push(["理论普攻 DPS " + change("dps") + "（" + signed(percent) + "%）" + penalty, percent < 0 ? red : green, true]);
    }
    const warnings = [reason, different && "跨流派", removed && "需卸副手"].filter(Boolean);
    if (warnings.length) lines.push([warnings.join(" · "), red, true]);
  }
  for (const note of notes) {
    lines.push([note, /^(忌送|交付|该物品)/.test(note) ? red : soft, true]);
  }
  return lines;
}

function nativeGiftInfo(person, status, adviser, book) {
  const { bond, next } = person;
  const points = bond?.points;
  const known = Number.isFinite(points);
  const target = !known ? next?.min ?? 20 : next?.min > points ? next.min : [20, 60, 120, 150, 180].find(mark => mark > points) ?? 180;
  const context = { state: { book }, live: status, adviser };
  const { best, choices, talk } = giftChoices(person, target, "cheap", context);
  const stocked = giftChoices(person, target, "stock", context).choices;
  const available = new Map();
  for (const { item, free } of stocked) available.set(item.name, (available.get(item.name) ?? 0) + free);
  const daily = bond?.gifted == null ? "今日送礼未知" : bond.gifted ? "今日已送" : "今日未送";
  const talkState = bond?.talked == null ? "聊天未知" : bond.talked ? "已聊" : "未聊";
  const summary = !known ? "好感未同步" : points >= 180 ? "好感已满" : points < -30 ? "先和解"
    : talk?.days === 1 && bond.talked === false ? "聊天即可达标"
    : best ? "省钱选 " + best.item.name + " +" + best.gain : choices.length ? "喜爱礼物" : "送礼详情";
  const lines = [];
  if (known) lines.push("好感 " + fmt(person.score) + " · " + talkState + " · 目标 " + bondScore(target));
  if (next) {
    const gap = next.min - points;
    const reason = !known ? "未同步" : next.reason || (!next.active && gap > 0 ? "还差 " + fmt(gap) + " 进度点" : next.status);
    lines.push("下一委托 · " + next.label + " " + next.name + " · " + reason);
  } else if (known) lines.push("暂无后续委托");
  if (known && best?.price && points < 180 && points >= -30 && best.schedule?.count) {
    const depth = book.lookup(best.item)?.ask?.quantity;
    lines.push("按每天先聊 · 普通 " + best.item.name + " ×" + best.schedule.count + " ≈ " + fmt(best.cost) + " 银" +
      (depth == null && best.schedule.count > 1 ? " · 量待核" : ""));
  }
  for (const row of choices) {
    const name = row.item.name;
    const free = available.get(name) ?? (row.free == null ? "未知" : 0);
    lines.push(name + " +" + row.gain + " · 可用 " + free + " · " + (row.price ? fmt(row.price) + " 银/件" : "缺价") +
      (row.short ? " · 量不足" : ""));
  }
  if (choices.length) lines.push("可用含各品级，已扣锁定和交付预留；买价按普通卖一。");
  return { summary: daily + " · " + summary, lines, items: choices.map(row => row.item) };
}

function createNativeInsights(readCell) {
  const marketCells = ".market-cell[aria-label], .market-row[aria-label]";
  const cells = ".craft-cell[data-cell] .slot, " + marketCells + ", .market-summary .slot, .bag-grid .slot[aria-label]";
  const resident = ".map-pane.map-spot .map-pick";
  const donation = ".clan-sheet .ib-narrow > .ib-give .ib-give-list ul.ib-mats";
  const panelMarks = "[data-wr-gifts],[data-wr-budget]";
  const marker = "[data-wr-grade-mark]," + panelMarks;
  const ignored = marker + ",.market-price,.col-ask,.col-bid,.col-stock,.col-demand";
  const marketFlags = value => (value ?? "").split(/\s+/).filter(name =>
    /^(?:market-cell|market-row|rarity-(?:frame-)?[0-4]|ghost|bag-empty-slot|name|slot-enhance|up|kept|bad-mark)$/.test(name)).join(" ");
  const badgeLabels = { up: ["↑", "换装有提升"], trade: ["⇄", "换装有取舍"], locked: ["锁", "等级不足"] };
  const pending = new Set();
  const waiting = new Set();
  let context, frame, refreshPanels;
  const nearby = typeof IntersectionObserver === "function" && new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!waiting.has(target)) continue;
      if (!target.isConnected) forgetCell(target);
      else if (isIntersecting) pending.add(target);
      else pending.delete(target);
    }
    schedule();
  }, { rootMargin: "96px 0px" });
  const style = document.createElement("style");
  style.textContent = `
    [data-wr-gear-anchor] {position:relative!important}
    [data-wr-grade-mark] {position:absolute;top:1px;z-index:2;display:grid;place-items:center;
      width:1.25em;height:1.25em;border-radius:4px;color:var(--up,#b0e888);background:var(--ui-input,#1c141b);
      box-shadow:0 0 0 1px currentColor;font:bold clamp(11px,calc(13px * var(--k,1)),14px)/1 sans-serif;
      pointer-events:none;user-select:none}
    [data-wr-grade-mark="trade"] {color:var(--ui-accent,#efc775)}
    [data-wr-grade-mark="locked"] {color:var(--bad-on-wood,#ff9876)}
    [data-wr-gifts],[data-wr-budget] {display:block;min-width:0;max-width:100%;white-space:normal;
      overflow-wrap:anywhere;color:var(--ui-text-soft,#d3c2b1);font-size:max(12px,var(--font-s,14px));line-height:1.45}
    [data-wr-gifts]>summary,li[data-wr-budget] {color:var(--ui-accent,#efc775)}
    [data-wr-gifts]>summary {display:list-item;cursor:pointer;min-height:32px;padding-block:5px;touch-action:manipulation}
    [data-wr-gifts]>div {padding:0 0 6px;display:grid;gap:3px}
    li[data-wr-budget] {grid-column:1/-1;border-bottom:1px solid var(--line,#84553a);padding-bottom:6px}
    [data-wr-budget] {pointer-events:none}
    @media(max-width:640px),(pointer:coarse){
      [data-wr-gifts]>summary{box-sizing:border-box;min-height:44px;padding-block:11px}
      [data-wr-gifts]>div{max-height:min(35vh,16rem);overflow-y:auto}
    }
  `;

  function queueCell(cell) {
    if (!context.status.gear || !cell.isConnected || pending.has(cell) || waiting.has(cell)) return;
    if (nearby && cell.matches(marketCells)) {
      waiting.add(cell);
      nearby.observe(cell);
    } else pending.add(cell);
  }

  function forgetCell(cell) {
    if (waiting.delete(cell)) nearby.unobserve(cell);
    pending.delete(cell);
  }

  function clearCells() {
    if (nearby) nearby.disconnect();
    waiting.clear();
    pending.clear();
    document.querySelectorAll("[data-wr-grade-mark]").forEach(node => node.remove());
    document.querySelectorAll("[data-wr-gear-anchor]").forEach(node => delete node.dataset.wrGearAnchor);
  }

  function prepareCell(cell) {
    if (!cell.isConnected) return;
    const anchor = cell.querySelector(".col-item") ?? cell;
    let badge = anchor.querySelector("[data-wr-grade-mark]");
    const gear = context.status.gear;
    const suitable = gear && cell.matches(cells) && !cell.matches(".ghost,.bag-empty-slot") && !cell.querySelector(".up,.bad-mark");
    const change = suitable && gear.compare(readCell(cell));
    if (!change?.badge) {
      if (!badge && anchor.dataset.wrGearAnchor === undefined) return;
      return () => {
        badge?.remove();
        delete anchor.dataset.wrGearAnchor;
      };
    }
    const [glyph, title] = badgeLabels[change.badge];
    const label = change.reason || title;
    const start = cell.querySelector(".kept") ? "1px" : "auto";
    if (badge?.dataset.wrGradeMark === change.badge && badge.getAttribute("aria-label") === label &&
        badge.style.insetInlineStart === start && badge.textContent === glyph) return;
    const relative = !badge && getComputedStyle(anchor).position === "static";
    return () => {
      if (!badge) {
        if (relative) anchor.dataset.wrGearAnchor = "";
        badge = element("span");
        badge.setAttribute("role", "img");
      }
      badge.style.insetInlineStart = start;
      badge.style.insetInlineEnd = start === "auto" ? "1px" : "auto";
      badge.dataset.wrGradeMark = change.badge;
      badge.setAttribute("aria-label", label);
      if (badge.textContent !== glyph) badge.textContent = glyph;
      if (!badge.parentElement) anchor.append(badge);
    };
  }

  function paintResident(panel) {
    const name = panel.querySelector(":scope > b")?.textContent.trim();
    const { status, adviser, market } = context;
    const person = adviser && [...adviser.residents.values()].find(row => row.name === name);
    let block = panel.querySelector("[data-wr-gifts]");
    if (!person) return block?.remove();
    const data = nativeGiftInfo(person, status, adviser, market.prices);
    market.probe(panel, data.items, () => paintResident(panel));
    const key = JSON.stringify([name, data.summary, data.lines]);
    if (block?.dataset.wrGifts === key) return;
    if (!block) {
      block = element("details");
      panel.append(block);
    }
    if (block.dataset.person !== person.id) block.open = false;
    block.dataset.person = person.id;
    block.dataset.wrGifts = key;
    const content = element("div");
    for (const line of data.lines) content.append(element("div", line));
    block.replaceChildren(element("summary", data.summary), content);
  }

  function paintBudget(list) {
    const { status, market } = context;
    const rows = gameChildren(list).map(child => child?.props?.row).filter(Boolean);
    const valid = new Set();
    const budget = clanBudget(rows, status.library, market.prices, status.job?.silver);
    function line(parent, value, summary = false) {
      let node = parent.querySelector(":scope > [data-wr-budget]");
      if (!node) {
        node = element(summary ? "li" : "small");
        node.dataset.wrBudget = "";
        if (summary) parent.prepend(node);
        else parent.querySelector(".ib-line").after(node);
      }
      valid.add(node);
      if (node.textContent !== value) node.textContent = value;
    }
    const parts = new Map(budget.materials.map(row => [row.id, row]));
    for (const node of list.querySelectorAll(".ib-mat[data-row]")) {
      const row = parts.get(node.dataset.row);
      const body = node.querySelector(".ib-line")?.parentElement;
      if (!row || !body || !row.owed) continue;
      const amount = row.id === "silver" ? "余额" : "持有";
      const buy = row.id === "silver" ? "" : row.amount == null ? " · 缺价"
        : " · 约 " + fmt(row.amount) + " 银" + (row.short ? " · 卖一不足" : row.pending ? " · 量待核" : "");
      line(body, "未付 " + fmt(row.owed) + " · " + amount + " " + fmt(row.have) +
        (row.gap ? " · 缺 " + fmt(row.gap) + buy : " · 已够"));
    }
    if (rows.length && budget.materials.length) {
      const estimate = budget.missing && !budget.total ? "预算待核" : (budget.missing ? "已知预算" : "补齐预算") + " ≈ " + fmt(budget.total) + " 银";
      const stats = [estimate, budget.cost && "买料 " + fmt(budget.cost), budget.silver && "另缴 " + fmt(budget.silver),
        budget.missing && budget.missing + " 项缺价", budget.short && budget.short + " 项卖一不足",
        budget.pending && budget.pending + " 项量待核", budget.deficit && "还差 " + fmt(budget.deficit) + " 银"];
      line(list, stats.filter(Boolean).join(" · "), true);
      const missing = budget.materials.filter(row => row.item && row.gap).map(row => row.item);
      market.probe(list, missing, () => paintBudget(list));
    }
    list.querySelectorAll("[data-wr-budget]").forEach(node => { if (!valid.has(node)) node.remove(); });
  }

  function paintPanels() {
    document.querySelectorAll(resident).forEach(paintResident);
    document.querySelectorAll(donation).forEach(paintBudget);
  }

  function schedule() {
    if (frame == null && (pending.size || refreshPanels)) frame = requestAnimationFrame(flush);
  }

  function flush() {
    frame = null;
    if (!context) return;
    const writes = [];
    const deadline = performance.now() + 4;
    let remaining = 24;
    for (const cell of pending) {
      forgetCell(cell);
      const write = prepareCell(cell);
      if (write) writes.push(write);
      if (--remaining === 0 || performance.now() >= deadline) break;
    }
    for (const write of writes) write();
    if (refreshPanels) paintPanels();
    refreshPanels = false;
    schedule();
  }

  function onlyDecorations(nodes) {
    for (const node of nodes) if (!node.matches?.(ignored)) return false;
    return true;
  }

  const changes = new MutationObserver(records => {
    if (!context) return;
    for (const record of records) {
      const target = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
      if (!target) continue;
      if (record.type === "attributes") {
        const { attributeName, oldValue } = record;
        if (attributeName === "title" && !target.matches(".craft-cell-name")) continue;
        if (!target.matches(".slot,.craft-cell-name,.market-cell,.market-row,.name,.item-name,.slot-enhance,.up,.kept,.bad-mark,.map-spot,.ib-mat") &&
            !(attributeName === "class" && marketFlags(oldValue))) continue;
        const value = target.getAttribute(attributeName);
        if (value === oldValue || (attributeName === "class" && target.closest(marketCells) && marketFlags(oldValue) === marketFlags(value))) continue;
      }
      if (record.type === "characterData" && !target.matches("b,.slot-enhance,.name,.item-name,.craft-cell-name,.ib-line,.ib-line *")) continue;
      if (record.type === "childList" && onlyDecorations(record.addedNodes) && onlyDecorations(record.removedNodes)) continue;
      if (target.closest(ignored)) continue;
      if (target.closest(".map-pick,.ib-mats")) refreshPanels = true;
      const cell = target.closest(cells) ?? target.closest(".craft-cell,.market-summary")?.querySelector(".slot") ??
        (target.matches(".slot,.market-cell,.market-row") && target.querySelector("[data-wr-grade-mark]") ? target : null);
      if (cell) queueCell(cell);
      if (record.type !== "childList") continue;
      for (const node of record.removedNodes) {
        if (!pending.size && !waiting.size) break;
        if (node.nodeType !== Node.ELEMENT_NODE || node.isConnected) continue;
        forgetCell(node);
        if (node.childElementCount) node.querySelectorAll(".slot,.market-cell,.market-row").forEach(forgetCell);
      }
      for (const node of record.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE || node.matches(marker)) continue;
        if (node.matches(cells)) {
          queueCell(node);
          continue;
        }
        if (node.childElementCount) node.querySelectorAll(cells).forEach(queueCell);
        if (node.matches(".map-pick,.ib-mats") || node.querySelector(".map-pick,.ib-mats")) refreshPanels = true;
      }
    }
    schedule();
  });

  return (next, changed) => {
    const prior = context;
    context = next;
    if (!next) {
      changes.disconnect();
      if (frame != null) cancelAnimationFrame(frame);
      frame = null;
      refreshPanels = false;
      clearCells();
      style.remove();
      document.querySelectorAll(panelMarks).forEach(node => node.remove());
      return;
    }
    if (!prior) {
      document.head.append(style);
      changes.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true,
        attributeOldValue: true, attributeFilter: ["aria-label", "title", "class", "data-rarity", "data-row"] });
    }
    if (next.status.gear !== prior?.status.gear) {
      if (next.status.gear) document.querySelectorAll(cells).forEach(queueCell);
      else clearCells();
      schedule();
    }
    if (changed || prior?.market !== next.market) paintPanels();
  };
}

const coverSide = 22;
const coverEditor = '.rst[data-testid="record-studio"][data-step="cover"] .cve-inside[data-testid="canvas-editor"]';

function coverPalette(editor) {
  const buttons = Array.from(editor.querySelectorAll('.cve-palette button.cve-swatch[role="radio"]'));
  const invalid = "无法识别封面的 31 色调色板，请重新打开封面。";
  if (buttons.length !== 32 || buttons.pop().dataset.clear !== "true") throw new Error(invalid);
  const palette = [[0, 0, 0, 0]];
  for (const button of buttons) {
    const rgb = /^rgb\(\s*(\d+),\s*(\d+),\s*(\d+)\s*\)$/.exec(button.style.backgroundColor);
    const index = button.getAttribute("aria-label")?.match(/(\d+)\s*$/);
    if (button.dataset.clear !== "false" || !rgb || (index && Number(index[1]) !== palette.length)) throw new Error(invalid);
    palette.push([...rgb.slice(1).map(Number), 255]);
  }
  return palette;
}

function coverDraft(editor) {
  const unavailable = "未识别到 22×22 唱片画板，请重新打开封面或检查油猴权限。";
  if (!editor?.isConnected || !editor.matches(coverEditor) ||
      editor.closest('[hidden],[inert],[aria-hidden="true"],[data-goo-ghost]')) throw new Error(unavailable);
  const canvas = editor.querySelector('canvas.cve-canvas[data-testid="px-canvas"]');
  if (canvas?.width !== coverSide || canvas.height !== coverSide) throw new Error(unavailable);
  const busy = "画板正在编辑或保存，请稍后再导入。";
  if (editor.closest('[aria-busy="true"]') || !editor.querySelector(".cve-templates button.cve-template:enabled")) throw new Error(busy);
  const page = typeof unsafeWindow === "undefined" ? null : unsafeWindow.document;
  const match = page && page !== editor.ownerDocument &&
    Array.from(page.querySelectorAll(coverEditor)).find(candidate => editor.isSameNode(candidate));
  const node = editor.wrappedJSObject ?? (match || editor);
  const key = Object.keys(node).find(name => name.startsWith("__reactFiber$"));
  if (!key || !node[key]) throw new Error(unavailable);
  const host = node[key];
  const props = node[key.replace("__reactFiber$", "__reactProps$")];
  const owner = (props && host.alternate?.memoizedProps === props ? host.alternate : host).return;
  const options = owner?.memoizedProps;
  if (options?.size?.w !== coverSide || options.size.h !== coverSide || options.draftKey !== null ||
      options.mask?.x !== 10.5 || options.mask.y !== 10.5 || options.mask.r !== 9.5 ||
      typeof options.onChange !== "function") throw new Error(unavailable);
  let hook = owner.memoizedState;
  for (let count = 0; hook && count < 40; count++, hook = hook.next) {
    const model = hook.memoizedState?.[0];
    if (model?.w !== coverSide || model.h !== coverSide || model.px?.length !== coverSide ** 2 ||
        typeof model.replace !== "function" || typeof model.committed !== "function" || typeof model.undo !== "function") continue;
    if (model.drawing !== false) throw new Error(busy);
    return { editor, model, onChange: options.onChange, original: Array.from(model.committed()), palette: coverPalette(editor) };
  }
  throw new Error(unavailable);
}

function applyCover(draft, pixels) {
  const current = coverDraft(draft.editor);
  if (current.model !== draft.model || current.original.some((value, index) => value !== draft.original[index]) ||
      current.palette.toString() !== draft.palette.toString()) throw new Error("封面或调色板已变化，请重新导入。");
  if (pixels?.length !== coverSide ** 2 || !pixels.every(value => Number.isInteger(value) && value >= 0 && value < 32) ||
      !pixels.some(Boolean)) throw new Error("没有有效的封面像素。");
  if (pixels.every((value, index) => value === current.original[index])) return;
  const { model, onChange } = current;
  const next = model.px.slice();
  for (let index = 0; index < pixels.length; index++) next[index] = pixels[index];
  model.replace(next);
  const committed = model.committed();
  if (pixels.some((value, index) => value !== committed[index])) throw new Error("画板未接受这张图片，请重新打开封面。");
  try {
    onChange(committed.slice());
  } catch {
    model.undo();
    throw new Error("草稿同步失败，已撤销这次填入。请重新打开封面。");
  }
}

function fitCover(width, height) {
  const ratio = coverSide / Math.max(width, height);
  const drawWidth = Math.max(1, Math.round(width * ratio));
  const drawHeight = Math.max(1, Math.round(height * ratio));
  return [Math.floor((coverSide - drawWidth) / 2), Math.floor((coverSide - drawHeight) / 2), drawWidth, drawHeight];
}

function colorCover(data, palette) {
  const pixels = new Uint8Array(coverSide ** 2);
  const colors = new Set();
  for (let index = 0; index < pixels.length; index++) {
    const offset = index * 4;
    if (data[offset + 3] >= 128) {
      let best = Infinity;
      for (let code = 1; code < palette.length; code++) {
        const [red, green, blue] = palette[code];
        const distance = 2 * (red - data[offset]) ** 2 + 4 * (green - data[offset + 1]) ** 2 + 3 * (blue - data[offset + 2]) ** 2;
        if (distance < best) {
          best = distance;
          pixels[index] = code;
        }
      }
      colors.add(pixels[index]);
    }
    data.set(palette[pixels[index]], offset);
  }
  if (!colors.size) throw new Error("缩放后全是透明像素，请换一张图。");
  return { pixels, colors: colors.size };
}

async function readCoverImage(file, palette) {
  if (!(file.type ? /^image\/(?:png|jpeg|webp)$/.test(file.type) : /\.(png|jpe?g|webp)$/i.test(file.name))) {
    throw new Error("请选择 PNG、JPG 或 WebP 图片。");
  }
  if (file.size > 10 * 1024 * 1024) throw new Error("图片超过 10 MB，请缩小后再试。");
  const canvas = element("canvas");
  canvas.width = canvas.height = coverSide;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前浏览器无法读取像素。");
  let bitmap;
  let width;
  let height;
  let url;
  try {
    if (typeof createImageBitmap === "function") {
      bitmap = await createImageBitmap(file);
    } else {
      bitmap = new Image();
      url = URL.createObjectURL(file);
      bitmap.src = url;
      await bitmap.decode();
    }
    ({ width, height } = bitmap);
    context.imageSmoothingEnabled = false;
    context.drawImage(bitmap, ...fitCover(width, height));
  } catch {
    throw new Error("无法解码图片，请换一张 PNG、JPG 或 WebP。");
  } finally {
    bitmap?.close?.();
    if (url) URL.revokeObjectURL(url);
  }
  const image = context.getImageData(0, 0, coverSide, coverSide);
  const result = colorCover(image.data, palette);
  return { ...result, image, width, height };
}

function createCoverImporter({ host, row }, shadow) {
  host.dataset.location = "cover";
  const open = element("button", "导入");
  open.append(element("span", "像素图"));
  open.type = "button";
  open.title = "导入 22×22 像素图";
  open.setAttribute("aria-label", open.title);
  open.setAttribute("aria-haspopup", "dialog");
  row.append(open);

  const dialog = element("dialog");
  dialog.id = "wr-cover";
  dialog.setAttribute("aria-label", "导入唱片封面");
  const input = element("input");
  input.type = "file";
  input.accept = "image/png,image/jpeg,image/webp";
  input.hidden = true;
  const heading = element("div", null, "heading");
  heading.append(element("h2", "唱片封面预览"), element("strong", "22 × 22", "gold"));
  const frame = element("div", null, "cover-frame");
  const canvas = element("canvas");
  canvas.width = canvas.height = coverSide;
  canvas.setAttribute("aria-label", "匹配游戏色板后的封面，圆框外已压暗");
  frame.append(canvas);
  const message = element("p");
  message.setAttribute("role", "status");
  const hint = element("p", "圆框外的像素也会保留。填入后可撤销，需手动保存。", "hint");
  const controls = element("div", null, "actions");
  const cancel = action("取消", () => dialog.close(), "link");
  const choose = action("换图", () => input.click(), "");
  const apply = element("button", "填入封面", "primary");
  controls.append(cancel, choose, apply);
  dialog.append(input, heading, frame, message, hint, controls);
  shadow.append(dialog);

  let toolbar;
  let draft;
  let selection;
  function reset() {
    draft = selection = null;
    input.value = "";
    canvas.width = coverSide;
    if (dialog.open) dialog.close();
  }
  function status(text, retry) {
    frame.hidden = hint.hidden = apply.disabled = true;
    choose.hidden = apply.hidden = !retry;
    cancel.textContent = retry ? "取消" : "关闭";
    message.textContent = text;
    if (!dialog.open) dialog.showModal();
  }

  dialog.addEventListener("close", () => {
    if (!dialog.open) reset();
  });
  input.addEventListener("cancel", () => {
    if (!dialog.open) draft = null;
  });
  window.addEventListener("keydown", event => {
    if (!dialog.open) return;
    event.stopImmediatePropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      dialog.close();
    }
  }, true);
  open.addEventListener("click", () => {
    try {
      draft = coverDraft(toolbar?.closest(".cve-inside"));
      input.click();
    } catch (error) {
      status(error.message, false);
    }
  });
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.value = "";
    if (!file || !draft) return;
    const request = selection = { draft };
    status("正在匹配游戏色板…", true);
    try {
      const result = await readCoverImage(file, draft.palette);
      if (selection !== request || !dialog.open) return;
      canvas.getContext("2d").putImageData(result.image, 0, 0);
      request.pixels = result.pixels;
      frame.hidden = hint.hidden = false;
      const size = result.width === coverSide && result.height === coverSide ? "原尺寸" : result.width + "×" + result.height + " 等比居中";
      apply.disabled = result.pixels.every((value, index) => value === draft.original[index]);
      message.textContent = apply.disabled ? "与当前封面相同，无需替换。" :
        size + " · 使用 " + result.colors + " 色" + (result.pixels.includes(0) ? " · 含透明" : "");
    } catch (error) {
      if (selection === request && dialog.open) status(error.message, true);
    }
  });
  apply.addEventListener("click", () => {
    if (!dialog.open || !selection?.pixels || apply.disabled) return;
    apply.disabled = true;
    try {
      applyCover(selection.draft, selection.pixels);
      reset();
    } catch (error) {
      status(error.message, false);
    }
  });

  return () => {
    const current = Array.from(document.querySelectorAll(coverEditor + " .cve-templates")).find(visibleGameEntry);
    if (current !== toolbar) {
      reset();
      host.remove();
      toolbar = current;
    }
    if (!toolbar) return;
    open.disabled = Boolean(toolbar.closest('[aria-busy="true"]') || !toolbar.querySelector("button.cve-template:enabled"));
    if (host.parentElement !== toolbar) toolbar.prepend(host);
  };
}

function createQuoteTips(readItem) {
  const selector = ".tip-head.item-head";
  const marker = "[data-wr-quotes]";
  let context;

  function paint(head) {
    const meta = head.querySelector(".item-head-text .item-head-meta");
    const item = meta && context && readItem(head);
    let strip = head.querySelector(marker);
    if (!item) {
      strip?.remove();
      return;
    }
    const { status, adviser, market } = context;
    const quote = market.prices.lookup(item);
    const tradable = status.library?.byName.get(item.name)?.tradable !== false;
    const comparison = status.gear?.compare(item);
    const lines = nativeQuoteLines(quote, tradable, comparison, adviser?.hints(item) ?? []);
    const signature = JSON.stringify([item, lines]);
    market.probe(head, [item], () => paint(head));
    if (strip?.dataset.wrQuotes === signature && strip.parentElement === meta.parentElement) return;
    if (!strip) {
      strip = document.createElement("div");
      strip.style.cssText = "display:flex;flex-wrap:wrap;gap:2px .8em;margin-top:4px;line-height:1.4;font-size:var(--font-s,14px);" +
        "pointer-events:none;flex-basis:100%;min-width:0;max-width:100%;white-space:normal;overflow-wrap:anywhere";
    }
    strip.dataset.wrQuotes = signature;
    strip.replaceChildren();
    for (const [caption, color, full] of lines) {
      const span = element("span", caption);
      span.style.color = color;
      if (full) span.style.flexBasis = "100%";
      strip.append(span);
    }
    if (strip.parentElement !== meta.parentElement) meta.after(strip);
  }

  const changes = new MutationObserver(records => {
    if (!context) return;
    const heads = new Set();
    for (const record of records) {
      const parent = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
      if (!parent) continue;
      if (record.type === "attributes" && !parent.matches(".tip-name,.tip-rarity,.item-head-meta,.tip-head")) continue;
      if (record.type === "characterData" && !parent.closest(".item-head-text")) continue;
      const head = parent.closest(selector);
      if (head && !parent.closest(marker)) heads.add(head);
      if (record.type !== "childList" || head) continue;
      for (const node of record.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        if (node.matches(selector)) heads.add(node);
        else if (node.childElementCount) node.querySelectorAll(selector).forEach(entry => heads.add(entry));
      }
    }
    for (const head of heads) if (head.isConnected) paint(head);
  });
  return next => {
    if (!context && next) changes.observe(document.body, {
      childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class"]
    });
    if (!next) changes.disconnect();
    context = next;
    document.querySelectorAll(selector).forEach(paint);
  };
}

function visibleGameEntry(node) {
  if (node.closest('[hidden], [aria-hidden="true"], [inert], [data-goo-ghost]')) return false;
  if (!node.matches(".job-mini") && node.closest('button, [role="button"]')) return false;
  const rect = node.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 &&
    rect.top < window.innerHeight && rect.left < window.innerWidth && getComputedStyle(node).visibility === "visible";
}

async function jumpToMarket(item, id) {
  const visible = selector => Array.from(document.querySelectorAll(selector)).find(visibleGameEntry);
  const market = () => visible(".board .market-page");
  const waitFor = async read => {
    for (let i = 0; i < 40; i++) {
      const node = read();
      if (node) return node;
      await new Promise(done => setTimeout(done, 50));
    }
  };
  if (!market()) {
    const entry = Array.from(document.querySelectorAll('button[data-tutorial-target="rail-market"]'))
      .find(button => button.getClientRects().length && !button.closest('[hidden], [inert], [data-goo-ghost]'));
    if (!entry || entry.disabled) return false;
    entry.click();
  }
  const page = await waitFor(market);
  if (!page) return false;
  const board = page.closest(".board");
  const grade = Number(item.rarity?.slice(-1) || 0);
  const level = item.enhance ?? 0;
  const current = gameChildren(page.querySelector(".market-body")).find(child => child?.props?.item)?.props;
  if (id && current?.item === id && current.rarity === grade && (current.enhance ?? 0) === level) return true;
  if (!page.querySelector(".market-list")) {
    const back = board.querySelector('.market-tabs [data-tab="catalog"], .board-head-phone .board-back');
    if (!back || page.querySelector(".market-ticket")) return false;
    back.click();
  }
  const list = await waitFor(() => market()?.querySelector(".market-list"));
  if (!list) return false;
  const choices = gameChildren(list.closest(".market-body")).find(child => typeof child?.props?.onPick === "function")?.props;
  const cell = Array.from(list.querySelectorAll("button.market-cell")).find(button => button.getAttribute("aria-label") === item.name);
  if (id && choices && (cell || choices.listings?.some(row => row.item === id))) {
    choices.onPick(id, grade, level);
  } else if (cell && !level) {
    cell.click();
    if (grade) (await waitFor(() => market()?.querySelector(`.rarity-pick [data-rarity="${grade}"]`)))?.click();
  } else {
    return false;
  }
  return Boolean(await waitFor(() => market()?.querySelector(".market-summary .item-name")?.textContent.trim() === item.name));
}

function createUserscriptPanel(html, styles, icon, inlineStyles) {
  const host = document.createElement("div");
  host.id = "wildreach-journal";
  host.lang = "zh-CN";
  host.dataset.variant = "native";
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = styles;
  const launcher = document.createElement("button");
  launcher.id = "wr-launcher";
  launcher.title = "打开荒野手札 · 拖动可贴边";
  launcher.setAttribute("aria-controls", "wr-panel");
  const badge = document.createElement("img");
  badge.src = icon;
  badge.alt = "";
  launcher.append(badge, "手札");
  const sheet = document.createElement("aside");
  sheet.id = "wr-panel";
  sheet.setAttribute("aria-label", "荒野手札");
  sheet.innerHTML = html;
  shadow.append(style, launcher, sheet);
  document.body.append(host);

  const collapse = shadow.getElementById("collapse");
  collapse.hidden = false;
  let refreshPanel = () => {};
  let navigate = () => {};
  let frame;
  const viewport = window.visualViewport;
  const embedded = createNativeIntegration({ launcher, sheet, openPanel, scheduleFit, containEvents, syncEntry }, inlineStyles);
  const fitLayout = createPanelLayout(sheet, scheduleFit, () => setOpen(false));
  let inlineState;
  let workBar;
  const workChanges = new MutationObserver(() => syncEntry());
  function syncEntry(changed = false) {
    const bar = Array.from(document.querySelectorAll(".ui-root .glance, .ui-root .job-card, .ui-root .job-mini")).find(visibleGameEntry);
    if (bar !== workBar) {
      workChanges.disconnect();
      workBar = bar;
      if (bar) {
        workChanges.observe(bar, { attributes: true, attributeFilter: ["class"], childList: true });
        workChanges.observe(bar.parentElement, { childList: true });
      }
    }
    const folded = bar?.matches(".folded, .job-mini") || Array.from(bar?.querySelectorAll(".job-mini") ?? []).some(visibleGameEntry);
    embedded.render(inlineState, changed, folded ? null : bar);
    launcher.hidden = !sheet.hidden || folded || embedded.mounted();
  }
  host.dataset.side = GM_getValue("dock", "right");
  let anchor = GM_getValue("anchor", null);
  function fitPanel() {
    const height = viewport?.height ?? window.innerHeight;
    const offset = viewport?.offsetTop ?? 0;
    host.style.setProperty("--wr-vh", height + "px");
    host.style.setProperty("--wr-y", offset + "px");
    if (anchor != null) launcher.style.setProperty("--anchor", offset + height * anchor + "px");
    if (sheet.hidden) return;
    fitLayout(offset, height);
    const bounds = sheet.getBoundingClientRect();
    sheet.toggleAttribute("data-wr-short", bounds.height < 420);
    sheet.toggleAttribute("data-wr-tiny", bounds.height < 260);
    sheet.toggleAttribute("data-wr-narrow", bounds.width < 440);
    sheet.style.setProperty("--toast-x", bounds.left + bounds.width / 2 + "px");
    sheet.style.setProperty("--toast-y", bounds.bottom - 18 + "px");
    const field = shadow.activeElement;
    if (!field?.matches("input, select")) return;
    const fieldRect = field.getBoundingClientRect();
    const top = Math.max(bounds.top, sheet.querySelector("header").getBoundingClientRect().bottom) + 10;
    if (fieldRect.bottom > bounds.bottom - 14) sheet.scrollTop += fieldRect.bottom - bounds.bottom + 14;
    else if (fieldRect.top < top) sheet.scrollTop -= top - fieldRect.top;
  }
  function scheduleFit() {
    frame ??= requestAnimationFrame(() => {
      frame = null;
      fitPanel();
    });
  }
  window.addEventListener("resize", scheduleFit);
  viewport?.addEventListener("resize", scheduleFit);
  viewport?.addEventListener("scroll", scheduleFit);
  sheet.addEventListener("focusin", scheduleFit);
  scheduleFit();
  function setOpen(open, focus = true) {
    if (!open) shadow.querySelector("dialog[open]")?.close();
    sheet.hidden = !open;
    syncEntry();
    launcher.setAttribute("aria-expanded", String(open));
    if (open) fitPanel();
    if (focus) {
      const target = open ? shadow.querySelector('[aria-selected="true"]') : embedded.trigger() ?? launcher;
      if (!target.hidden) target.focus({ preventScroll: true });
    }
  }
  function openPanel(tool) {
    setOpen(true, !tool);
    if (tool) navigate(tool);
    refreshPanel();
  }
  setOpen(false, false);
  let drag;
  let dragged = false;
  launcher.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    dragged = false;
    drag = { startX: event.clientX, startY: event.clientY };
    if (event.isTrusted) launcher.setPointerCapture(event.pointerId);
  });
  launcher.addEventListener("pointermove", event => {
    if (!drag || !event.isPrimary) return;
    if (!dragged && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 7) return;
    dragged = true;
    host.dataset.side = event.clientX < window.innerWidth / 2 ? "left" : "right";
    const ratio = (event.clientY - (viewport?.offsetTop ?? 0)) / (viewport?.height || window.innerHeight);
    anchor = Math.max(0, Math.min(1, ratio));
    scheduleFit();
  });
  launcher.addEventListener("lostpointercapture", () => {
    drag = null;
    if (!dragged) return;
    GM_setValue("dock", host.dataset.side);
    GM_setValue("anchor", anchor);
  });
  launcher.addEventListener("click", event => {
    if (!dragged || !event.detail) openPanel();
  });
  collapse.addEventListener("click", () => setOpen(false));
  // 捕获阶段收起，不拦截本次点击，也不将焦点抢回手札入口。
  function dismissOutside(event) {
    if (!sheet.hidden && !event.composedPath().includes(host)) setOpen(false, false);
  }
  window.addEventListener("pointerdown", dismissOutside, true);
  window.addEventListener("click", dismissOutside, true);
  if (typeof GM_registerMenuCommand === "function") {
    GM_registerMenuCommand("展开 / 收起荒野手札", () => sheet.hidden ? openPanel() : setOpen(false));
  }
  function containEvents(root) {
    for (const type of ["keydown", "keypress", "keyup", "click", "dblclick", "mousedown", "mouseup", "pointerdown", "pointerup", "pointermove", "touchstart", "touchmove", "touchend", "wheel"]) {
      root.addEventListener(type, event => event.stopPropagation(), { passive: true });
    }
  }
  containEvents(shadow);
  sheet.addEventListener("keydown", event => {
    if (event.key === "Escape" && !shadow.querySelector("dialog[open]")) setOpen(false);
  });

  const titles = { stop: "工作已停下", full: "背包已满", level: "技能升级", test: "提醒测试" };
  function sendAlert(kind, message) {
    try {
      GM_notification({ title: "荒野手札 · " + titles[kind], text: message, timeout: 6000, silent: true });
      return true;
    } catch {
      return false;
    }
  }
  const gameData = createGameData();
  const reader = createWildreachReader(sendAlert, gameData);
  const renderTips = createQuoteTips(reader.tooltip);
  const nativePrices = createNativePrices(gameData);
  const renderInsights = createNativeInsights(reader.cell);
  let tipBook;
  let tipMarket;
  let library;
  function pointedItem() {
    const local = shadow.querySelector("[data-wr-item]:hover") ?? shadow.querySelector("[data-wr-item]:focus-visible");
    if (local) return { name: local.dataset.wrItem, rarity: local.dataset.wrGrade, enhance: Number(local.dataset.wrEnhance) };
    if (!tipBook || sheet.matches(":hover")) return null;
    const chip = document.querySelector(".item-chip[data-item]:hover");
    const item = library?.byId?.get(chip?.dataset.item);
    if (item) {
      const grade = chip.className.match(/\brarity-[0-4]\b/)?.[0];
      return { ...item, rarity: grade ?? item.rarity };
    }
    const heads = document.querySelectorAll(".tooltip .tip-head.item-head,.item-card .tip-head.item-head,.tip-head.item-head:hover,.bag-detail:hover .item-head");
    for (const head of Array.from(heads).reverse()) {
      if (!head.getClientRects().length || head.closest('[hidden],[aria-hidden="true"]') || getComputedStyle(head).visibility !== "visible") continue;
      const item = reader.tooltip(head);
      if (item) return item;
    }
    return null;
  }
  window.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (!/^[ru]$/i.test(event.key) || shadow.querySelector("dialog[open]")) return;
    if (event.composedPath().some(node => node.isContentEditable || node.matches?.("input,textarea,select,[role=textbox],[role=searchbox],[contenteditable=true]"))) return;
    const item = pointedItem();
    if (!item) return;
    event.preventDefault();
    event.stopPropagation();
    openPanel({ item, mode: event.key.toLowerCase() === "u" ? "uses" : "source" });
  }, true);
  reader.setAlerts(GM_getValue("alerts", {}));
  setInterval(() => {
    if (document.hidden) reader.tick();
  }, 2000);
  return {
    root: shadow,
    site: location.hostname,
    available: true,
    renderInline(status, book, stock, changed, pricesChanged = changed, adviser) {
      const next = ["ready", "loading"].includes(status.connection) ? book : null;
      library = status.library;
      const market = nativePrices(status, next);
      if (market !== tipMarket || changed || pricesChanged) {
        const context = market && { status, adviser, market };
        renderTips(context);
        renderInsights(context, changed || pricesChanged);
      }
      tipMarket = market;
      tipBook = next;
      inlineState = { status, book, stock };
      syncEntry(changed);
    },
    preview(active) {
      if (active) {
        tipBook = null;
        tipMarket = nativePrices(null, null);
        renderTips(null);
        renderInsights(null);
        inlineState = undefined;
        syncEntry();
      }
    },
    scrollTop: () => { sheet.scrollTop = 0; },
    async load(keys) {
      return Object.fromEntries(keys.map(key => [key, GM_getValue(key)]));
    },
    async save(values) {
      for (const [key, value] of Object.entries(values)) {
        GM_setValue(key, value);
        if (key === "alerts") reader.setAlerts(value);
      }
    },
    read: reader.snapshot,
    recipeBook(item) {
      if (sheet.hidden) return;
      return gameData.recipeBook(library?.byName.get(item.name)?.id, Number(item.rarity?.slice(-1) || 0), item.enhance ?? 0);
    },
    rankHistory(item) {
      if (sheet.hidden) return;
      return gameData.rankHistory(library?.byName.get(item.name)?.id, Number(item.rarity?.slice(-1) || 0), item.enhance ?? 0);
    },
    async openMarket(item) {
      let found = false;
      try {
        found = await jumpToMarket(item, library?.byName.get(item.name)?.id);
      } catch {
        // 游戏改版后仍保留手札内的试算和返回入口。
      }
      if (found) setOpen(false, false);
      else toast("未定位到该商品，请在游戏市场中搜索「" + item.name + "」");
    },
    setMarketAuto: gameData.setAuto,
    listen(onAlerts, refresh, openTool) {
      refreshPanel = refresh;
      navigate = openTool;
      if (typeof GM_addValueChangeListener !== "function") return;
      GM_addValueChangeListener("alerts", (key, oldValue, value, remote) => {
        if (!remote) return;
        reader.setAlerts(value);
        onAlerts(value);
      });
    },
    async allowAlerts() {
      if (typeof GM_notification !== "function") throw new Error("油猴未授予通知权限");
    },
    testAlert: () => sendAlert("test", "提醒已就绪，请保持游戏标签页打开。")
  };
}

function createClanMarketLinks() {
  const selector = ".clan-sheet .ib-narrow > .ib-give";
  const marker = "[data-wr-clan-market]";
  let panel;

  function navigation() {
    if (!panel?.isConnected || panel.querySelector("fieldset[disabled]")) return;
    return gameMarketNavigation(panel.closest(".ui-root"));
  }

  function open(event) {
    event.stopPropagation();
    const button = event.currentTarget;
    const row = button.parentElement;
    const id = button.dataset.wrClanMarket;
    if (!row || !panel?.contains(row) || row.dataset.row !== id || !visibleGameEntry(row)) return;
    const market = navigation();
    if (!market?.supports(id)) return;
    const hasAmount = Array.from(panel.querySelectorAll('.ib-pick input[type="number"]')).some(input => Number(input.value) > 0);
    if (hasAmount && !window.confirm("前往市场可能会清空已填写的捐献数量。仍要前往吗？")) return;
    market.open(id);
  }

  return body => {
    const current = body && Array.from(body.querySelectorAll(selector)).find(visibleGameEntry);
    if (current !== panel) {
      panel?.querySelectorAll(marker).forEach(button => button.remove());
      panel = current;
    }
    if (!panel) return;
    const market = navigation();
    for (const row of panel.querySelectorAll(".ib-give-list .ib-mat")) {
      const id = row.dataset.row;
      const previous = row.querySelector(marker);
      const icon = market?.supports(id) && row.querySelector(":scope > .icon");
      if (icon && previous?.dataset.wrClanMarket === id) continue;
      previous?.remove();
      if (!icon) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.wrClanMarket = id;
      button.title = "前往市场：" + (row.querySelector(".ib-line > span")?.firstChild?.textContent.trim() || id);
      button.setAttribute("aria-label", button.title);
      button.style.cssText = "position:absolute;top:calc(4px * var(--k,1));left:calc(4px * var(--k,1));" +
        "width:calc(40px * var(--k,1));height:calc(42px * var(--k,1));display:flex;align-items:end;justify-content:center;" +
        "padding:0;border:0;background:transparent;cursor:pointer;touch-action:manipulation";
      const badge = document.createElement("span");
      badge.textContent = "市场";
      badge.style.cssText = "font-size:max(10px,calc(11px * var(--k,1)));line-height:1.15;white-space:nowrap;padding:0 3px;" +
        "color:var(--ui-accent,#ddb96d);background:var(--ui-input,#1c141b);border:1px solid var(--line,#84553a);border-radius:3px";
      button.append(badge);
      button.addEventListener("click", open);
      icon.after(button);
    }
  };
}

function createNativeIntegration({ launcher, sheet, openPanel, scheduleFit, containEvents, syncEntry }, styles) {
  function createStrip(id) {
    const host = document.createElement("div");
    host.id = id;
    host.lang = "zh-CN";
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = styles;
    const row = document.createElement("div");
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", "荒野手札");
    shadow.append(style, row);
    containEvents(shadow);
    return { host, row };
  }

  const { host: strip, row } = createStrip("wildreach-inline");
  const { host: entry, row: entryRow } = createStrip("wildreach-inventory-entry");
  const renderClanMarket = createClanMarketLinks();
  const renderCover = createCoverImporter(createStrip("wildreach-cover-entry"), sheet.getRootNode());
  entry.dataset.location = "tabs";

  function control(className) {
    const button = document.createElement("button");
    button.className = className;
    button.type = "button";
    button.addEventListener("click", () => {
      lastTrigger = button;
      openPanel(button.dataset.tool);
    });
    row.append(button);
    return button;
  }

  const home = control("home");
  home.append(launcher.querySelector("img").cloneNode(), "手札");
  home.title = "打开荒野手札 · 非官方助手";
  home.dataset.tool = "watch";
  const primary = control("metric");
  const secondary = control("metric");
  const more = control("more");
  let lastTrigger = home;
  let lastContent;
  let worth;
  let validPrices;
  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(scheduleFit) : null;
  // 手机端共用标题栏，切换标签时在下一帧绘制前同步入口和底栏。
  const tabChanges = new MutationObserver(() => syncEntry());
  let watchedHead;
  let watchedTarget;

  function mount(status, bar) {
    let body;
    let target;
    if (status && ["ready", "loading"].includes(status.connection)) {
      body = Array.from(document.querySelectorAll(".board > .board-body")).reverse().find(visibleGameEntry);
      target = body?.parentElement ?? bar;
    }
    const head = body && target.querySelector(":scope > .board-head-phone");
    if (head !== watchedHead) {
      tabChanges.disconnect();
      watchedHead = head;
      if (head) {
        tabChanges.observe(head, { childList: true, subtree: true, attributeFilter: ["aria-selected"] });
        tabChanges.observe(target, { childList: true });
      }
    }
    if (target !== watchedTarget) {
      observer?.disconnect();
      if (target) observer?.observe(target);
      watchedTarget = target;
      scheduleFit();
    }
    const lastTab = head?.querySelector('[data-tutorial-target="head-bank"], [data-tutorial-target="head-enhance"]');
    const title = lastTab?.closest(".board-head-title");
    const showBank = title && lastTab.matches('[data-tutorial-target="head-bank"][aria-selected="true"]');
    if (title) {
      if (entry.parentElement !== title) title.append(entry);
      if (home.parentElement !== entryRow) entryRow.append(home);
    } else {
      entry.remove();
      if (home.parentElement !== row) row.prepend(home);
    }
    if (!target || (title && !showBank)) {
      strip.remove();
      return;
    }
    const location = showBank ? "bank" : body ? "board" : "hud";
    if (strip.dataset.location !== location) {
      strip.dataset.location = location;
    }
    // 只要求在正文的正确一侧。其他工具也可能插入相邻节点，争抢紧邻位置会让观察器互相触发。
    const after = location === "bank";
    const wrongSide = body && Boolean(body.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING) !== after;
    if (strip.parentElement !== target || wrongSide) {
      if (after) body.after(strip);
      else target.insertBefore(strip, body ?? null);
    }
    return { body, location };
  }

  function metric(button, data) {
    button.hidden = !data;
    if (!data) return;
    const [tool, label, value, color = "", description] = data;
    button.dataset.tool = tool;
    button.dataset.tone = color;
    button.disabled = !tool;
    const caption = document.createElement("span");
    caption.textContent = label;
    const amount = document.createElement("strong");
    amount.textContent = value;
    button.replaceChildren(caption, amount);
    button.title = description || label + " " + value;
    button.setAttribute("aria-label", button.title);
  }

  function present(first, second, action) {
    const content = JSON.stringify([first, second, action]);
    if (content === lastContent) return;
    lastContent = content;
    metric(primary, first);
    metric(secondary, second);
    more.hidden = !action;
    if (action) {
      more.dataset.tool = action[0];
      more.textContent = action[1];
    }
  }

  function quoteMetric(market, side, label) {
    const quote = market[side];
    if (!quote) return ["", label, "暂无"];
    const quantity = quote.quantity == null ? "" : " × " + fmt(quote.quantity);
    const value = fmt(quote.price) + quantity;
    return [side, label, value, side === "ask" ? "gold" : "good",
      `${itemTitle(market)} · ${label} ${fmt(quote.price)} 银${quantity}，带入试算`];
  }

  function render({ status, book, stock } = {}, changed, bar) {
    if (changed) worth = validPrices = undefined;
    const mounted = mount(status, bar);
    renderClanMarket(mounted?.body);
    renderCover();
    if (!mounted) return;
    const { body, location } = mounted;
    const { job, market, selection } = status;
    if (body?.querySelector(".market-page, .market-rowlist, .market-item, .market-ticket")) {
      if (market?.loaded && !market.levels) {
        present(quoteMetric(market, "ask", "左一"), quoteMetric(market, "bid", "右一"), ["book", "行情簿"]);
      } else {
        validPrices ??= book.all().filter(quote => !expired(quote) && (quote.ask || quote.bid)).length;
        const catalog = !market && status.sync?.mode === "page" && status.catalog?.origin === "page" && status.catalog;
        const count = catalog?.priced ?? status.quotes?.filter(quote => quote.source === (market?.levels ? "level" : "list")).length;
        present(["book", "有效行情", fmt(validPrices) + " 条"], ["book", market?.levels ? "分级" : catalog ? "目录" : "本页",
          market && !market.levels ? "等盘口" : fmt(count) + " 行"], ["calculator", "试算"]);
      }
      return;
    }
    if (location === "bank" || body?.querySelector(".bag-page, .bank-page:not(.fwk-page), .gear-sheet")) {
      worth ??= evaluateWorth(stock, book, "bid");
      present(["worth", "右一身家", fmt(worth.total) + " 银", "gold"],
        stock.filtered ? ["worth", "仓库", "筛选中", "warn"] : ["worth", "缺价", worth.missing + " 种", worth.missing ? "warn" : ""],
        ["worth", "明细"]);
      return;
    }
    if (body?.querySelector(".craft-detail")) {
      const option = workOption(selection);
      const isCraft = selection?.kind === "制作";
      if (!option) {
        present([isCraft ? "batch" : "plan", selection?.kind || "工作", selection?.alternatives ? "请选择实际用料" : "查看规划"], null, ["rank", "对比"]);
        return;
      }
      const result = evaluateOption(option, book, "bid");
      const summary = isCraft ? ["batch", "整批成本", fmt(result.cost), "gold"] : ["plan", "时产", fmt(option.output), "gold"];
      const income = result.missing.length
        ? ["rank", "待补", result.missing.length + " 项", "warn", "缺少：" + result.missing.join("、")]
        : ["rank", "估算时薪", signed(result.hourly), tone(result.hourly),
          ["材料左一、产物右一，预估税后 " + signed(result.hourly) + " 银/时", ...result.notes].join(" · ")];
      present(summary, income, ["rank", "对比"]);
      return;
    }
    const bag = job?.bag;
    const speed = job?.state === "working" && job.seconds ? Math.floor(3600 / job.seconds) : null;
    const progress = speed != null ? ["watch", "次数/时", fmt(speed), "good"]
      : ["watch", "挂机", { idle: "待机", paused: "暂停", blocked: "停工", travel: "途中", working: "工作中" }[job?.state] || "查看"];
    if (!body && status.sync) validPrices ??= book.all().filter(quote => !expired(quote) && (quote.ask || quote.bid)).length;
    const quickMarket = !body && status.sync ? ["book", "行情", validPrices ? fmt(validPrices) + " 条" : "查看"] : null;
    present(progress, body && bag ? ["worth", "背包", bag.used + "/" + bag.total] : quickMarket, body ? ["plan", "规划"] : null);
  }

  return {
    mounted: () => home.isConnected,
    trigger: () => home.isConnected ? (!lastTrigger.isConnected || lastTrigger.hidden || lastTrigger.disabled ? home : lastTrigger) : null,
    render
  };
}

function createPanelLayout(sheet, scheduleFit, close) {
  const bar = sheet.querySelector(".bar");
  const back = document.createElement("button");
  back.id = "wr-back";
  back.className = "link";
  back.textContent = "‹ 返回";
  back.addEventListener("click", close);
  bar.prepend(back);
  const reset = document.createElement("button");
  reset.className = "link";
  reset.id = "wr-reset";
  reset.textContent = "复位";
  reset.title = "恢复默认大小和位置";
  bar.querySelector("#helpOpen").before(reset);
  const grip = document.createElement("div");
  grip.id = "wr-resize";
  grip.title = "拖动调整大小";
  sheet.append(grip);

  let saved = GM_getValue("desktopBounds", null);
  let drag;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  function fit(offset, height) {
    const rail = Array.from(document.querySelectorAll(".rail-phone")).find(visibleGameEntry);
    const head = Array.from(document.querySelectorAll(".board-head-phone")).find(visibleGameEntry);
    const phone = Boolean(head || rail);
    sheet.toggleAttribute("data-wr-phone", phone);
    const width = window.innerWidth;
    let box;
    if (phone) {
      const board = head?.closest(".board")?.getBoundingClientRect();
      const bottom = Math.min(offset + height, board?.bottom ?? Infinity, rail?.getBoundingClientRect().top ?? Infinity);
      const top = Math.max(offset, board?.top ?? 0);
      box = { top, left: 0, width, height: Math.max(0, bottom - top) };
    } else {
      const w = clamp(saved?.width ?? 780, 380, width - 16);
      const h = clamp(saved?.height ?? 800, 310, height - 16);
      box = {
        width: w, height: h,
        left: clamp(saved?.left ?? (width - w) / 2, 8, width - w - 8),
        top: clamp(saved?.top ?? offset + (height - h) / 2, offset + 8, offset + height - h - 8)
      };
    }
    reset.hidden = phone || !saved;
    for (const [key, value] of Object.entries(box)) sheet.style.setProperty("--board-" + key, value + "px");
  }

  for (const handle of [bar, grip]) {
    handle.addEventListener("pointerdown", event => {
      if (sheet.hasAttribute("data-wr-phone") || !event.isPrimary || event.button !== 0 || event.target.closest("button")) return;
      const { left, top, width, height } = sheet.getBoundingClientRect();
      drag = { left, top, width, height, x: event.clientX, y: event.clientY };
      handle.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    handle.addEventListener("pointermove", event => {
      if (!drag || !handle.hasPointerCapture(event.pointerId)) return;
      const { left, top, width, height, x, y } = drag;
      const dx = event.clientX - x;
      const dy = event.clientY - y;
      saved = handle === bar ? { left: left + dx, top: top + dy, width, height } :
        { left, top, width: Math.min(width + dx, innerWidth - left - 8), height: Math.min(height + dy, innerHeight - top - 8) };
      scheduleFit();
    });
    handle.addEventListener("lostpointercapture", event => {
      if (!drag || event.target !== handle) return;
      drag = null;
      if (!saved) return;
      fit(0, innerHeight);
      const { left, top, width, height } = sheet.getBoundingClientRect();
      saved = { left, top, width, height };
      GM_setValue("desktopBounds", saved);
    });
  }
  reset.addEventListener("click", () => {
    saved = null;
    GM_setValue("desktopBounds", null);
    scheduleFit();
  });
  return fit;
}

const platform = createUserscriptPanel("<svg class=\"symbols\" aria-hidden=\"true\" xmlns=\"http://www.w3.org/2000/svg\">\n    <symbol id=\"fire\" viewBox=\"0 0 24 24\"><path d=\"M12 2c1 6-6 7-4 12-2-1-3-3-3-4-5 12 14 17 15 5 .4-5-3-10-8-13Z\"/><path d=\"M10 21c-2-4 2-5 3-8 3 3 3 6 1 8\"/></symbol>\n    <symbol id=\"route\" viewBox=\"0 0 24 24\"><path d=\"m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2ZM9 3v16m6-14v16\"/></symbol>\n    <symbol id=\"hammer\" viewBox=\"0 0 24 24\"><path d=\"m14 11-9 10-3-3 10-9m-3-3 4-4 5 2 4 4-4 4-4-4-2 1Z\"/></symbol>\n    <symbol id=\"coins\" viewBox=\"0 0 24 24\"><ellipse cx=\"9\" cy=\"6\" rx=\"7\" ry=\"3\"/><path d=\"M2 6v4c0 2 3 3 6 3m8-7v3M2 10v4c0 2 2 3 5 3\"/><circle cx=\"16\" cy=\"15.5\" r=\"6\"/><path d=\"M16 14v3\"/></symbol>\n    <symbol id=\"bell\" viewBox=\"0 0 24 24\"><path d=\"M5 9a7 7 0 1 1 14 0v4l2 4H3l2-4zm5 11q2 3 4 0\"/></symbol>\n    <symbol id=\"bag\" viewBox=\"0 0 24 24\"><path d=\"M9 5V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1m-5 0h4a6 6 0 0 1 6 6v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-9a6 6 0 0 1 6-6ZM8 21v-7h8v7m-6-11h4\"/></symbol>\n    <symbol id=\"help\" viewBox=\"0 0 24 24\"><circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M9 9a3 3 0 1 1 5 2.2c-1 .7-2 1-2 2.3M12 17h.01\"/></symbol>\n    <symbol id=\"arrow\" viewBox=\"0 0 24 24\"><path d=\"M4 12h16m-6-6 6 6-6 6\"/></symbol>\n    <symbol id=\"out\" viewBox=\"0 0 24 24\"><path d=\"M5 19 19 5M8 5h11v11\"/></symbol>\n    <symbol id=\"close\" viewBox=\"0 0 24 24\"><path d=\"m6 6 12 12M18 6 6 18\"/></symbol>\n    <symbol id=\"watch\" viewBox=\"0 0 24 24\"><circle cx=\"12\" cy=\"14\" r=\"8\"/><path d=\"M12 10v4l3 1M10 2h4m-2 0v4m7 2 2-2\"/></symbol>\n    <symbol id=\"plus\" viewBox=\"0 0 24 24\"><path d=\"M4 12h16M12 4v16\"/></symbol>\n    <symbol id=\"rank\" viewBox=\"0 0 24 24\"><path d=\"M3 20h18M5 16v-5h3v5m3 0V5h3v11m3 0V8h3v8\"/></symbol>\n    <symbol id=\"compass\" viewBox=\"0 0 24 24\"><circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"m16 8-2.5 5.5L8 16l2.5-5.5ZM12 1v3m0 16v3M1 12h3m16 0h3\"/></symbol>\n  </svg>\n  <header>\n    <div class=\"bar\">\n      <img src=\"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAABqklEQVR42mNkwAHUJJT+MwwicOvFPUZs4kwMQxwMeQ+w4Eo2odrmg8qhqxkY/mNLTqNJaKABIzHJxkGMA84+8OoH1R3RUosoYGqaCRd+q6+eHC2FBmcphAvQOtkwaNkixJcjKbp2mGDSGk1CQ6IUolpSQQZIyYYogJSc1CNOjCahwVkKIVdY1AM/R2NgtCLDBVxmZWIV35M2HcGeyY5Qn044OX1edAjO5jVhxGrOaBIa0kkIOdlkHroAZ0+3M8CqBldyMjfGnlROnkWUhOYMP0ZLoaGVhMyNf2CNSlzJBkVv2Uw428gH0aaajiM5oZRaSEmrWgApTO9yIdQYf0OI7x9NQkOgFEJONsjJAxdATjbIAKWkwlHxVeNIfiju2XJytBQa/D0yp7kVWBWdwxF9xABcSQLZTGQ1xNj1Yf3+0SQ0OJOQQKAj2Qa9uXAPzhYxUCLbnLQiSzh7Vt/x0SQ0PJrTuJIHsjglyQk52ZCanEaT0KAqhf4oytPN4qpF0WTr7bJtG01CgycJMeCYZqVncsKVtNriliKKy/sPGUanWQd9Ehpd7DGahEgHANtakCKSj5PQAAAAAElFTkSuQmCC\" alt=\"\" width=\"32\" height=\"32\">\n      <h1>荒野手札</h1>\n      <span id=\"connection\" class=\"status\" role=\"status\">连接中</span>\n      <button class=\"link\" id=\"exitDemo\" hidden>退出示例</button>\n      <button id=\"helpOpen\" class=\"icon-button\" aria-label=\"使用说明\" title=\"使用说明\"><svg><use href=\"#help\"/></svg></button>\n      <button id=\"collapse\" class=\"icon-button\" aria-label=\"收起手札\" title=\"收起手札（Esc）\" hidden><svg><use href=\"#close\"/></svg></button>\n    </div>\n    <nav role=\"tablist\" aria-label=\"助手工具\">\n      <button role=\"tab\" id=\"tab-watch\" aria-controls=\"watchPane\" aria-selected=\"true\"><svg><use href=\"#fire\"/></svg>挂机</button>\n      <button role=\"tab\" id=\"tab-plan\" aria-controls=\"planPane\" aria-selected=\"false\" tabindex=\"-1\"><svg><use href=\"#route\"/></svg>规划</button>\n      <button role=\"tab\" id=\"tab-batch\" aria-controls=\"batchPane\" aria-selected=\"false\" tabindex=\"-1\"><svg><use href=\"#hammer\"/></svg>合成表</button>\n      <button role=\"tab\" id=\"tab-sale\" aria-controls=\"salePane\" aria-selected=\"false\" tabindex=\"-1\"><svg><use href=\"#coins\"/></svg>市场</button>\n      <button role=\"tab\" id=\"tab-worth\" aria-controls=\"worthPane\" aria-selected=\"false\" tabindex=\"-1\"><svg><use href=\"#bag\"/></svg>身家</button>\n      <button role=\"tab\" id=\"tab-rank\" aria-controls=\"rankPane\" aria-selected=\"false\" tabindex=\"-1\"><svg><use href=\"#rank\"/></svg>对比</button>\n      <button role=\"tab\" id=\"tab-adventure\" aria-controls=\"adventurePane\" aria-selected=\"false\" tabindex=\"-1\"><svg><use href=\"#compass\"/></svg>冒险</button>\n    </nav>\n  </header>\n  <main>\n    <section role=\"tabpanel\" id=\"watchPane\" aria-labelledby=\"tab-watch\">\n      <article id=\"welcome\" class=\"card\">\n        <div class=\"scenery\">\n          <span class=\"overline\">WILDREACH IDLE</span>\n          <h2 id=\"welcomeTitle\">正在寻找游戏</h2>\n        </div>\n        <div class=\"pad stack\">\n          <p id=\"welcomeHint\">切换到游戏标签页，助手就会自动连接。</p>\n          <div class=\"actions\">\n            <a href=\"https://cn.wildreachidle.com/\" target=\"_blank\" rel=\"noreferrer\" class=\"button primary\" id=\"openGame\">打开游戏<svg><use href=\"#out\"/></svg></a>\n            <button id=\"enterDemo\">体验示例</button>\n          </div>\n        </div>\n      </article>\n      <article id=\"overview\" class=\"card\" hidden>\n        <div class=\"scenery\">\n          <span class=\"status\" id=\"jobState\"></span>\n          <h2 id=\"jobName\"></h2>\n          <p id=\"skill\"></p>\n        </div>\n        <div class=\"pad stack\">\n          <p id=\"jobNote\" class=\"hint\" hidden></p>\n          <div class=\"stack small-gap\" id=\"step\">\n            <div class=\"line\"><span>单次进度</span><strong id=\"stepTime\"></strong></div>\n            <progress id=\"stepBar\" aria-label=\"单次工作进度\" max=\"1\"></progress>\n          </div>\n          <div class=\"metrics\">\n            <div><span>理论次数 / 时</span><strong id=\"speed\"></strong></div>\n            <div><span id=\"leftLabel\">剩余次数</span><strong id=\"left\"></strong></div>\n            <div><span>预计完成</span><strong id=\"finish\" class=\"gold\"></strong></div>\n          </div>\n          <div class=\"line divided\"><span>工作队列</span><strong id=\"queue\"></strong></div>\n          <p id=\"queueItems\" class=\"hint\" hidden></p>\n          <p id=\"timingHint\" class=\"hint\"></p>\n        </div>\n      </article>\n      <button id=\"routeAlert\" class=\"card route-alert\" hidden></button>\n      <article id=\"record\" class=\"card pad stack\" hidden>\n        <div class=\"heading\">\n          <h2><svg><use href=\"#watch\"/></svg>本次记录</h2>\n          <span class=\"clock\" id=\"sessionTime\"></span>\n          <button class=\"link\" id=\"resetSession\" title=\"从当前余额重新计算\">重新计时</button>\n        </div>\n        <div class=\"metrics\">\n          <div><span>银币余额</span><strong id=\"silver\"></strong></div>\n          <div><span>银币增减</span><strong id=\"delta\"></strong></div>\n          <div><span>折合 / 时</span><strong id=\"hourly\"></strong></div>\n        </div>\n        <p class=\"hint\" id=\"sessionHint\"></p>\n        <div class=\"stack small-gap divided\">\n          <div class=\"line\"><span class=\"inline\"><svg><use href=\"#bag\"/></svg>背包</span><strong id=\"bagCount\"></strong></div>\n          <progress id=\"bagBar\" aria-label=\"背包使用率\" max=\"1\"></progress>\n        </div>\n      </article>\n      <article id=\"shortcuts\" class=\"card pad\">\n        <h2>随手算</h2>\n        <p class=\"hint\">点「体验示例」试用合成表、行情和技能排行。</p>\n        <button class=\"shortcut\" data-goto=\"plan\"><svg><use href=\"#route\"/></svg>采集与升级时间<svg><use href=\"#arrow\"/></svg></button>\n        <button class=\"shortcut\" data-goto=\"batch\"><svg><use href=\"#hammer\"/></svg>制作缺料与成本<svg><use href=\"#arrow\"/></svg></button>\n        <button class=\"shortcut\" data-goto=\"sale\"><svg><use href=\"#coins\"/></svg>市场税后利润<svg><use href=\"#arrow\"/></svg></button>\n        <button class=\"shortcut\" data-goto=\"worth\"><svg><use href=\"#bag\"/></svg>身家与库存明细<svg><use href=\"#arrow\"/></svg></button>\n        <button class=\"shortcut\" data-goto=\"rank\"><svg><use href=\"#rank\"/></svg>赚钱、升级与换装<svg><use href=\"#arrow\"/></svg></button>\n      </article>\n      <article class=\"card pad\" id=\"notifications\">\n        <div class=\"heading\">\n          <h2><svg><use href=\"#bell\"/></svg>挂机提醒</h2>\n          <button class=\"link\" id=\"testAlert\">发送测试</button>\n        </div>\n        <label class=\"switch\">停工或回到待机<input type=\"checkbox\" role=\"switch\" data-alert=\"stop\"></label>\n        <label class=\"switch\">背包装满<input type=\"checkbox\" role=\"switch\" data-alert=\"full\"></label>\n        <label class=\"switch\">当前技能升级<input type=\"checkbox\" role=\"switch\" data-alert=\"level\"></label>\n        <p class=\"hint\" id=\"alertHint\">可以收起侧栏，请保持游戏标签页打开。浏览器休眠时提醒可能延迟。</p>\n      </article>\n    </section>\n\n    <section role=\"tabpanel\" id=\"planPane\" aria-labelledby=\"tab-plan\" hidden>\n      <article class=\"card pad source stack\">\n        <div class=\"heading\">\n          <div><p class=\"eyebrow\">规划项目</p><h2 id=\"planTitle\">采集或制作</h2></div>\n          <button class=\"primary compact\" id=\"pickPlan\">选择项目</button>\n        </div>\n        <p class=\"hint\" id=\"planFacts\"></p>\n        <button class=\"route-alert\" id=\"planRoute\" hidden></button>\n        <button class=\"compact\" id=\"planNext\" hidden></button>\n        <div id=\"planFromGame\" class=\"stack small-gap divided\" hidden>\n          <div class=\"heading\">\n            <div><p class=\"eyebrow\" id=\"planSource\"></p><h2 id=\"selectionName\"></h2></div>\n            <button class=\"compact\" id=\"usePlan\" disabled>用这个</button>\n          </div>\n          <p class=\"hint\" id=\"selectionInfo\"></p>\n          <div id=\"levelPlans\" class=\"stack small-gap\" hidden></div>\n        </div>\n      </article>\n      <article class=\"card pad stack\">\n        <div class=\"heading\"><h2>想攒到多少？</h2><button class=\"link\" data-reset=\"plan\">重置</button></div>\n        <div class=\"fields\">\n          <label><span id=\"planTargetLabel\">目标总数（含已有）</span><input data-bind=\"plan.target\" inputmode=\"numeric\" data-type=\"count\" placeholder=\"例如 100\"></label>\n          <label><span id=\"planOwnedLabel\">现在已有</span><input data-bind=\"plan.owned\" inputmode=\"numeric\" data-type=\"count\"></label>\n        </div>\n        <p class=\"hint\" id=\"planExample\">例如已有 20 件，想攒到 100 件，就再做 80 件。</p>\n        <details id=\"planAdvanced\">\n          <summary>手动调整速度和经验</summary>\n          <div class=\"stack\">\n            <label>项目名称<input data-bind=\"plan.name\" maxlength=\"50\" placeholder=\"例如开采铜矿\"></label>\n            <div class=\"segmented\" aria-label=\"计算方式\" role=\"group\">\n              <button data-mode=\"rate\" aria-pressed=\"true\">按时产</button>\n              <button data-mode=\"turn\" aria-pressed=\"false\">按单次</button>\n            </div>\n            <label id=\"rateInputs\">每小时产量<input data-bind=\"plan.rate\" inputmode=\"decimal\" data-type=\"decimal\" data-positive placeholder=\"如 720\"></label>\n            <div class=\"fields\" id=\"turnInputs\" hidden>\n              <label>单次耗时（秒）<input data-bind=\"plan.seconds\" inputmode=\"decimal\" data-type=\"decimal\" data-positive placeholder=\"如 5\"></label>\n              <label>单次产出<input data-bind=\"plan.perTurn\" inputmode=\"numeric\" data-type=\"count\" data-positive></label>\n            </div>\n            <div class=\"fields\">\n              <label>每小时可得经验<input data-bind=\"plan.xpRate\" inputmode=\"decimal\" data-type=\"decimal\" data-positive placeholder=\"例如 6000\"></label>\n              <label>升级还差经验<input data-bind=\"plan.xpNeed\" inputmode=\"decimal\" data-type=\"decimal\" placeholder=\"只影响升级时间\"></label>\n            </div>\n            <button id=\"useSkill\" hidden></button>\n          </div>\n        </details>\n      </article>\n      <article class=\"card pad results stack\">\n        <div class=\"line\"><h2>预计用时</h2><strong id=\"planTime\" class=\"big\"></strong></div>\n        <div class=\"line\"><span>目标还差</span><strong id=\"planGap\"></strong></div>\n        <div class=\"line\"><span>现在开始，约完成于</span><strong id=\"planEnd\"></strong></div>\n        <div class=\"line\"><span>期间可得经验</span><strong id=\"planXP\"></strong></div>\n        <div class=\"line\"><span>升到下一级用时</span><strong id=\"planLevel\"></strong></div>\n        <p class=\"hint\" id=\"planHint\"></p>\n      </article>\n    </section>\n\n    <section role=\"tabpanel\" id=\"batchPane\" aria-labelledby=\"tab-batch\" hidden>\n      <article class=\"card pad stack\" id=\"recipeCard\">\n        <div class=\"heading\">\n          <h2><svg><use href=\"#hammer\"/></svg>合成图鉴</h2>\n          <button class=\"link\" id=\"openPicks\">查看自选</button>\n        </div>\n        <div id=\"atlasLayout\" class=\"stack\">\n          <div id=\"atlasIndex\" class=\"stack small-gap\">\n            <input type=\"search\" id=\"recipeSearch\" placeholder=\"搜物品、材料、技能或怪物\" aria-label=\"搜索合成图鉴\" maxlength=\"60\" enterkeyhint=\"search\">\n            <div class=\"segmented\" role=\"group\" aria-label=\"图鉴目录\">\n              <button data-shelf=\"craft\" aria-pressed=\"true\">配方</button>\n              <button data-shelf=\"all\" aria-pressed=\"false\">物品</button>\n              <button data-shelf=\"stars\" aria-pressed=\"false\">收藏</button>\n              <button data-shelf=\"recent\" aria-pressed=\"false\">最近</button>\n            </div>\n            <div id=\"atlasFilters\" class=\"fields\">\n              <select aria-label=\"制作技能\" id=\"recipeSkill\"></select>\n              <select aria-label=\"制作条件\" id=\"recipeScope\"><option value=\"all\">全部等级</option><option value=\"eligible\">等级可做</option><option value=\"ready\">现料够做</option><option value=\"next\">即将解锁</option></select>\n            </div>\n            <div class=\"heading\">\n              <small id=\"recipeHint\" role=\"status\"></small>\n              <select id=\"recipeLevel\" aria-label=\"等级段\"></select>\n            </div>\n            <div class=\"atlas-pager\" id=\"atlasPager\">\n              <button class=\"compact\" id=\"atlasPrev\" aria-label=\"上一页\">‹</button>\n              <select id=\"atlasPage\" aria-label=\"跳到第几页\"></select>\n              <button class=\"compact\" id=\"atlasNext\" aria-label=\"下一页\">›</button>\n            </div>\n            <div id=\"recipeRows\" class=\"atlas-grid\"></div>\n            <p id=\"atlasHelp\" class=\"hint\">点物品查来源和用途。电脑悬停按 <kbd>R</kbd> 查配方，按 <kbd>U</kbd> 查用途。</p>\n          </div>\n          <div id=\"atlasDetail\" class=\"stack\" hidden>\n            <div id=\"atlasTop\" class=\"stack\"></div>\n            <div id=\"atlasUsesFilter\" class=\"fields\" hidden>\n              <input type=\"search\" id=\"atlasFind\" placeholder=\"搜成品或技能\" aria-label=\"在用途中搜索成品或技能\" maxlength=\"60\" enterkeyhint=\"search\">\n              <select id=\"atlasScope\" aria-label=\"用途条件\">\n                <option value=\"all\">全部用途</option><option value=\"eligible\">等级可做</option><option value=\"ready\">现料够做</option><option value=\"next\">即将解锁</option>\n              </select>\n            </div>\n            <div id=\"atlasResults\" class=\"stack\"></div>\n          </div>\n        </div>\n        <button class=\"compact\" id=\"resumeBatch\" hidden>继续上次试算</button>\n      </article>\n      <article id=\"batchSelection\" class=\"card pad source stack\" hidden>\n        <div class=\"heading\">\n          <div><p class=\"eyebrow\" id=\"batchLabel\"></p><h2 id=\"batchTitle\"></h2></div>\n          <button class=\"compact\" id=\"backRecipes\">换配方</button>\n        </div>\n        <div class=\"fields\" id=\"batchScale\">\n          <label>制作几次<input id=\"batchTurns\" value=\"1\" inputmode=\"numeric\" data-type=\"count\" data-positive></label>\n          <button id=\"useStock\" class=\"compact\"></button>\n        </div>\n        <p class=\"hint\" id=\"batchFacts\"></p>\n        <button class=\"route-alert\" id=\"batchRoute\" hidden></button>\n        <div id=\"ingredientList\"></div>\n      </article>\n      <article id=\"batchResults\" class=\"card pad results stack\" hidden>\n        <div class=\"line\"><h2>整批成本</h2><strong class=\"big\" id=\"batchTotal\"></strong></div>\n        <div class=\"line\"><span>平均每件成本</span><strong id=\"batchUnit\"></strong></div>\n        <div class=\"line\"><span>只买缺少的材料</span><strong id=\"batchPurchase\"></strong></div>\n        <p class=\"hint\" id=\"batchHint\"></p>\n        <div class=\"stack small-gap divided\" id=\"batchOffers\"></div>\n        <button class=\"primary\" id=\"toSale\" disabled>试算其他售价<svg><use href=\"#arrow\"/></svg></button>\n        <div class=\"actions\"><button class=\"compact\" id=\"planBatch\">按这批规划</button><button class=\"compact\" id=\"compareBatch\">加入对比</button></div>\n      </article>\n      <details class=\"card pad\" id=\"batchEditor\">\n        <summary>手动填写或修改配方</summary>\n        <div class=\"stack\">\n          <div id=\"batchFromGame\" class=\"stack small-gap\">\n            <div class=\"heading\">\n              <div><p class=\"eyebrow\">游戏中正在查看</p><h2 id=\"batchSource\"></h2></div>\n              <button class=\"compact\" id=\"useBatch\" disabled>用这个</button>\n            </div>\n            <p class=\"hint\" id=\"batchInfo\"></p>\n          </div>\n          <div class=\"heading\"><h2>整批用料</h2><button class=\"link\" data-reset=\"batch\">重置</button></div>\n          <div class=\"product-fields\">\n            <label>产物名称<input data-bind=\"batch.name\" maxlength=\"50\" placeholder=\"如铜锭\"></label>\n            <label>品级<select data-bind=\"batch.rarity\" data-grade-select></select></label>\n          </div>\n          <div class=\"fields\">\n            <label>这批做出几件<input data-bind=\"batch.output\" inputmode=\"numeric\" data-type=\"count\" data-positive></label>\n            <label>整批制作费（银）<input data-bind=\"batch.fee\" inputmode=\"decimal\" data-type=\"money\"></label>\n          </div>\n          <p class=\"hint\">已有材料也计入成本。免费填 0，留空表示待报价。</p>\n          <button class=\"compact\" id=\"priceMaterials\" disabled>按左一补齐材料价</button>\n          <div id=\"materials\"></div>\n          <button id=\"addMaterial\" class=\"dashed\"><svg><use href=\"#plus\"/></svg>添加材料</button>\n          <div class=\"heading divided\" id=\"optionEditor\"><h2><svg><use href=\"#rank\"/></svg>手动对比参数</h2></div>\n          <div class=\"fields\">\n            <label>技能<input data-bind=\"batch.skill\" maxlength=\"24\" placeholder=\"如锻造\"></label>\n            <label>整批耗时（秒）<input data-bind=\"batch.seconds\" data-type=\"decimal\" data-positive inputmode=\"decimal\" placeholder=\"对比时需要\"></label>\n            <label>整批经验<input data-bind=\"batch.experience\" data-type=\"decimal\" inputmode=\"decimal\" placeholder=\"升级对比用\"></label>\n            <label>缺价时的售价<input data-bind=\"batch.salePrice\" data-type=\"count\" data-positive inputmode=\"numeric\" placeholder=\"选填，整数银币\"></label>\n          </div>\n          <p class=\"hint\">比较时优先套用行情，缺价时使用手填价。无材料的采集可移除材料行，费用填 0。</p>\n          <button class=\"compact\" id=\"saveOption\">保存手填方案并对比</button>\n        </div>\n      </details>\n    </section>\n\n    <section role=\"tabpanel\" id=\"salePane\" aria-labelledby=\"tab-sale\" hidden>\n      <article class=\"card pad source stack\">\n        <div class=\"heading\">\n          <h2 id=\"marketName\">市场行情</h2>\n          <button class=\"primary compact\" id=\"pickSale\">选物品试算</button>\n        </div>\n        <p class=\"hint\" id=\"marketInfo\"></p>\n        <div id=\"marketSync\" hidden>\n          <div class=\"heading\">\n            <label class=\"switch\">后台读行情<input type=\"checkbox\" role=\"switch\" id=\"marketAuto\" aria-describedby=\"syncHint\"></label>\n            <button class=\"compact\" id=\"marketOnce\" aria-describedby=\"syncState\">读取一次</button>\n          </div>\n          <p class=\"hint\" id=\"syncState\" role=\"status\"></p>\n          <p class=\"hint\" id=\"syncHint\">开启后，游戏在前台时每 5 分钟查询一次市场目录。无需开市场，不会下单。</p>\n        </div>\n        <div id=\"quoteButtons\" class=\"fields\" hidden>\n          <button data-quote=\"ask\"><span>左一 · 最低卖价</span><strong id=\"askPrice\"></strong><small id=\"askQty\"></small></button>\n          <button data-quote=\"bid\"><span>右一 · 最高收购</span><strong id=\"bidPrice\"></strong><small id=\"bidQty\"></small></button>\n        </div>\n        <button id=\"useTicket\" hidden></button>\n      </article>\n      <div class=\"segmented\" role=\"group\" aria-label=\"市场工具\">\n        <button data-market-page=\"book\" aria-pressed=\"true\" id=\"bookTab\">行情簿</button>\n        <button data-market-page=\"calculator\" aria-pressed=\"false\">售价试算</button>\n      </div>\n      <article id=\"bookCard\" class=\"card pad stack\">\n        <div class=\"heading\">\n          <h2>本机行情</h2>\n          <button class=\"link\" id=\"importPrices\">导入</button>\n          <input type=\"file\" id=\"priceFile\" accept=\".json,application/json\" aria-label=\"导入本站行情文件\" hidden>\n          <button class=\"link\" id=\"exportPrices\">导出</button>\n          <button class=\"link\" id=\"clearPrices\">清空</button>\n        </div>\n        <input id=\"bookSearch\" type=\"search\" aria-label=\"搜索行情\" placeholder=\"搜索商品、品级或强化等级\" maxlength=\"60\">\n        <p class=\"hint\" id=\"bookTip\"></p>\n        <div class=\"price-grid column-labels\"><span>商品 / 记录时间</span><span>左一 · 卖</span><span>右一 · 收</span></div>\n        <div id=\"bookRows\"></div>\n        <button class=\"dashed\" id=\"bookMore\" hidden>显示更多</button>\n        <p class=\"hint\">点击价格试算。「总」是挂单总量，不是一档量；「×」是详情中的一档量。未分级列表价仅作普通未强化参考，行情满 24 小时不再套用。</p>\n      </article>\n      <article class=\"card pad stack\" data-calculator hidden>\n        <div class=\"heading\"><h2 id=\"saleTitle\">出售试算</h2><button class=\"link\" data-reset=\"sale\">重置</button></div>\n        <p id=\"saleChoice\" class=\"hint\">点「选物品试算」或在行情簿中点价格。</p>\n        <button id=\"saleReference\" class=\"route-alert\" hidden></button>\n        <div class=\"fields\" id=\"salePrices\" hidden>\n          <button class=\"compact\" data-sale-side=\"ask\"></button>\n          <button class=\"compact\" data-sale-side=\"bid\"></button>\n        </div>\n        <div class=\"fields\">\n          <label>每件卖多少银<input data-bind=\"sale.price\" inputmode=\"numeric\" data-type=\"count\" data-positive placeholder=\"可改价试算\"></label>\n          <label>出售数量<input data-bind=\"sale.quantity\" inputmode=\"numeric\" data-type=\"count\" data-positive></label>\n          <label>成本怎么算<select id=\"saleBasis\"></select></label>\n          <label>这批总成本（银）<input data-bind=\"sale.cost\" inputmode=\"decimal\" data-type=\"money\" placeholder=\"可直接改总价\"></label>\n        </div>\n        <p class=\"hint\" id=\"saleDepth\"></p>\n        <details id=\"saleAdvanced\">\n          <summary>修改商品、品级或回收价</summary>\n          <div class=\"stack\">\n            <div class=\"product-fields\">\n              <label>商品名称<input data-bind=\"sale.name\" maxlength=\"50\" placeholder=\"如铜锭\"></label>\n              <label>品级<select data-bind=\"sale.rarity\" data-grade-select></select></label>\n            </div>\n            <label>商人回收单价（银）<input data-bind=\"sale.merchant\" inputmode=\"decimal\" data-type=\"money\" placeholder=\"未知时可补填\"></label>\n          </div>\n        </details>\n      </article>\n      <article class=\"card pad results stack\" data-calculator hidden>\n        <div class=\"line\"><h2>税后净利润</h2><strong class=\"big\" id=\"profit\"></strong></div>\n        <div class=\"metrics\">\n          <div><span>保本单价</span><strong id=\"breakEven\"></strong></div>\n          <div><span>单件净利</span><strong id=\"unitProfit\"></strong></div>\n          <div><span>成本回报率</span><strong id=\"roi\"></strong></div>\n        </div>\n        <div class=\"line divided\"><span>成交总额</span><strong id=\"gross\"></strong></div>\n        <div class=\"line\"><span>卖方税（3%）</span><strong id=\"tax\"></strong></div>\n        <div class=\"line\"><span>税后实收</span><strong id=\"net\"></strong></div>\n        <div class=\"line divided\"><span id=\"merchantLabel\">商人每件回收</span><strong id=\"merchantUnit\"></strong></div>\n        <div class=\"line\"><span>整批卖给商人</span><strong id=\"merchantTotal\"></strong></div>\n        <div class=\"line\"><span>走市场多赚</span><strong id=\"vsMerchant\"></strong></div>\n        <p class=\"hint\" id=\"saleHint\"></p>\n      </article>\n    </section>\n    <section role=\"tabpanel\" id=\"worthPane\" aria-labelledby=\"tab-worth\" hidden>\n      <article class=\"card\">\n        <div class=\"scenery balance\">\n          <span class=\"eyebrow\">已知身家 · 银币</span>\n          <h2 id=\"worthTotal\">—</h2>\n          <p id=\"worthSummary\">等待读取当前角色的库存</p>\n        </div>\n        <div class=\"pad stack\">\n          <div class=\"segmented\" role=\"group\" aria-label=\"库存估值方式\">\n            <button data-worth-side=\"bid\" aria-pressed=\"true\">右一估值</button>\n            <button data-worth-side=\"ask\" aria-pressed=\"false\">左一挂售</button>\n            <button data-worth-side=\"merchant\" aria-pressed=\"false\">商人回收</button>\n          </div>\n          <div class=\"metrics\">\n            <div><span>银币余额</span><strong id=\"worthSilver\"></strong></div>\n            <div><span>物品估值</span><strong id=\"worthGoods\"></strong></div>\n            <div><span>缺价种类</span><strong id=\"worthMissing\"></strong></div>\n          </div>\n          <div class=\"line divided\"><span>右一已知深度内可卖</span><strong id=\"worthLiquid\"></strong></div>\n          <p class=\"hint\" id=\"worthHint\"></p>\n        </div>\n      </article>\n      <article class=\"card pad stack\">\n        <div class=\"heading\"><h2>本次库存快照</h2><button class=\"link\" id=\"clearInventory\">清空快照</button></div>\n        <div class=\"stock-sources\" id=\"stockSources\"></div>\n        <p class=\"hint\" id=\"stockHint\"></p>\n      </article>\n      <article class=\"card pad stack\">\n        <div class=\"heading\"><h2>库存分析</h2><button class=\"link\" data-goto=\"sale\" id=\"toBook\">查看行情</button></div>\n        <div class=\"segmented\" role=\"group\" aria-label=\"库存分析方式\">\n          <button data-stock-mode=\"detail\" aria-pressed=\"true\">物品明细</button>\n          <button data-stock-mode=\"bank\" aria-pressed=\"false\">仓库出售</button>\n        </div>\n        <input id=\"stockSearch\" type=\"search\" aria-label=\"搜索库存\" placeholder=\"搜索物品、品级或存放处\" maxlength=\"60\">\n        <div id=\"bankSummary\" class=\"stack small-gap\" hidden>\n          <div class=\"heading\"><strong class=\"gold\" id=\"bankNet\"></strong><button class=\"link\" id=\"bankVerify\" hidden>核对一档量</button></div>\n          <p class=\"hint\" id=\"bankHint\"></p>\n        </div>\n        <div id=\"stockRows\"></div>\n        <button class=\"dashed\" id=\"stockMore\" hidden>显示更多</button>\n      </article>\n    </section>\n    <section role=\"tabpanel\" id=\"rankPane\" aria-labelledby=\"tab-rank\" hidden>\n      <article class=\"card pad source stack\">\n        <div class=\"heading\"><h2 id=\"rankTitle\">收益对比</h2><small id=\"rankCount\"></small></div>\n        <div class=\"segmented\" role=\"group\" aria-label=\"比较指标\">\n          <button data-rank-mode=\"profit\" aria-pressed=\"true\">最赚钱</button>\n          <button data-rank-mode=\"upgrade\" aria-pressed=\"false\">经验多</button>\n          <button data-rank-mode=\"gear\" aria-pressed=\"false\">换装</button>\n        </div>\n        <div id=\"gearFilters\" class=\"stack small-gap\" hidden>\n          <div class=\"fields\">\n            <label>部位或工具<select id=\"gearSlot\"></select></label>\n            <label>目标强化<select id=\"gearTarget\"></select></label>\n            <label>看哪项提升<select id=\"gearMetric\"></select></label>\n            <label>排序方式<select id=\"gearOrder\"></select></label>\n            <label>筛选范围<select id=\"gearScope\"><option value=\"better\">可穿且提升</option><option value=\"all\">全部对照</option></select></label>\n            <label>预算（银）<input id=\"gearBudget\" type=\"text\" inputmode=\"numeric\" data-type=\"count\" maxlength=\"20\" placeholder=\"不限\"></label>\n            <label id=\"gearWorkField\" hidden>用来做什么<select id=\"gearWork\"></select></label>\n            <label id=\"gearSaleField\" hidden>产物卖给谁<select id=\"gearSale\"><option value=\"merchant\">商人回收</option><option value=\"bid\">右一即卖</option><option value=\"ask\">左一挂售</option></select></label>\n          </div>\n          <div class=\"gear-search\">\n            <input type=\"search\" id=\"gearSearch\" aria-label=\"筛选装备或品级\" placeholder=\"搜索装备、品级\" maxlength=\"50\">\n            <button class=\"link\" id=\"gearWallet\">按余额</button>\n          </div>\n          <p id=\"gearCurrent\" class=\"hint\"></p>\n          <div class=\"heading\"><small id=\"gearStatus\"></small><button id=\"gearVerify\" class=\"link\" hidden>核对一档量</button></div>\n          <details class=\"gear-guide\">\n            <summary>怎么看换装、强化和回本？</summary>\n            <p class=\"hint\">↑ 为已计属性提升，⇄ 有取舍或换流派，锁为等级不足。默认只排同系可用项目；「全部对照」可查看其他流派和未解锁装备。性价比按所选属性每千银的提升计算。</p>\n            <p class=\"hint\">现有规格取普通、库存、在穿下一强及市场卖单。按左一买成品或买料，已有底装不折价，普料自制只估普通品，不计工时、随机品级或旧装残值。左一不足不进推荐，待核仅供参考。</p>\n            <p class=\"hint\">强化按无保护、失败归零估算平均花费，含普通料和银币，不是保底。理论普攻 DPS 计攻速、副手和混穿，不计命中率、敌防、弹药、技能、护符和特殊触发。</p>\n            <p class=\"hint\">选工具后再选日常工作和卖法。回本时间 = 换装花费 ÷ 每小时多赚的银币。按完整批次计算，适用时计每次额外获得 1 件的概率，假定行情和增益不变。</p>\n          </details>\n        </div>\n        <div class=\"stack small-gap\" id=\"workFilters\">\n          <div class=\"segmented\" id=\"experienceModes\" role=\"group\" aria-label=\"经验排名方式\" hidden>\n            <button data-xp-mode=\"balanced\" aria-pressed=\"true\">综合成本</button>\n            <button data-xp-mode=\"speed\" aria-pressed=\"false\">只看经验</button>\n          </div>\n          <div class=\"fields\">\n            <label>对比范围<select id=\"rankScope\"><option value=\"eligible\">等级可做</option><option value=\"ready\">现料够做</option><option value=\"picks\">我的自选</option></select></label>\n            <label>技能<select id=\"rankSkill\"></select></label>\n            <label>产物卖给谁<select id=\"sellSide\"><option value=\"bid\">右一 · 即卖</option><option value=\"ask\">左一 · 挂售</option><option value=\"merchant\">商人回收</option></select></label>\n            <label>排名成本<select id=\"rankBasis\"><option value=\"direct\">左一直购</option><option value=\"scratch\">从零制作</option></select></label>\n            <label id=\"levelGoal\" hidden>升到几级<input id=\"targetLevel\" data-type=\"count\" data-positive inputmode=\"numeric\" placeholder=\"默认下一级\"></label>\n            <label id=\"xpGoal\" hidden>还需经验<input id=\"targetXP\" data-type=\"decimal\" data-positive inputmode=\"decimal\" placeholder=\"如 1000\"></label>\n            <label id=\"incomeField\" hidden>赚银速度（银/分）<input id=\"rankIncome\" data-type=\"money\" data-positive inputmode=\"decimal\"></label>\n          </div>\n          <p id=\"rankProgress\" class=\"hint\" hidden></p>\n          <p class=\"hint\" id=\"rankHint\"></p>\n          <div class=\"actions\" id=\"rankLinks\">\n            <button class=\"link\" id=\"rankRecipes\">去合成表选配方</button>\n            <button class=\"link\" id=\"rankVerify\" hidden>核对当前报价</button>\n            <button class=\"link\" id=\"rankMarket\">去市场读行情</button>\n          </div>\n          <div id=\"rankFallback\" class=\"stack small-gap divided\" hidden>\n            <button class=\"compact\" id=\"captureOption\"></button>\n            <button class=\"link\" id=\"rankFillXP\" hidden></button>\n          </div>\n        </div>\n      </article>\n      <details id=\"skillLeaders\" class=\"card pad\" hidden open>\n        <summary>各技能最高时薪 · 点选查看</summary>\n        <div id=\"rankSummary\"></div>\n      </details>\n      <div class=\"stack\" id=\"rankRows\"></div>\n      <button class=\"dashed\" id=\"rankMore\" hidden>显示更多</button>\n      <p class=\"hint\" id=\"workNote\">直购按左一买材料。从零制作按左一买基础原料，逐级制作半成品，经验只计目标技能，含同技能的前置制作。即卖量和商人总价按所选排名方案的产量计算。卖方税按同种产物成交总额的 3% 向下取整，商人免税。先看近 1 天，成交不足 10 件时扩至近 3 天。在售量达到同期成交量的一半提示偏多，达到全部提示饱和。</p>\n    </section>\n    <section role=\"tabpanel\" id=\"adventurePane\" aria-labelledby=\"tab-adventure\" hidden>\n      <div class=\"segmented\" id=\"adventureNav\" role=\"group\" aria-label=\"冒险工具\">\n        <button data-adventure=\"route\" aria-pressed=\"true\">顺路</button>\n        <button data-adventure=\"gift\" aria-pressed=\"false\">送礼</button>\n        <button data-adventure=\"quest\" aria-pressed=\"false\">委托</button>\n        <button data-adventure=\"fight\" aria-pressed=\"false\">出战</button>\n        <button data-adventure=\"book\" aria-pressed=\"false\">刷书</button>\n      </div>\n      <article id=\"adventureTools\" class=\"card pad stack small-gap\">\n        <div class=\"heading\"><h2 id=\"adventureTitle\"></h2><small class=\"gold\" id=\"adventureCount\"></small></div>\n        <div class=\"fields\" id=\"adventureFilter\">\n          <input type=\"search\" id=\"adventureSearch\" aria-label=\"筛选冒险目标\" maxlength=\"50\">\n          <select id=\"adventureChoice\" aria-label=\"选择冒险目标\"></select>\n        </div>\n        <div class=\"fields\" id=\"giftFilters\" hidden>\n          <select aria-label=\"送礼策略\" id=\"giftMode\"><option value=\"budget\">买礼最省</option><option value=\"fast\">尽快达标</option><option value=\"stock\">库存优先</option></select>\n          <select aria-label=\"好感目标\" id=\"giftTarget\"><option value=\"\">下一门槛</option><option value=\"20\">相识 · 15</option><option value=\"60\">友好 · 40</option><option value=\"120\">亲近 · 60</option><option value=\"150\">缘分 · 75</option><option value=\"180\">满好感 · 90</option></select>\n        </div>\n        <div class=\"segmented\" id=\"questFilters\" role=\"group\" aria-label=\"按奖励找委托\" hidden>\n          <button data-reward=\"all\" aria-pressed=\"true\">全部</button><button data-reward=\"speed\">永久加速</button><button data-reward=\"recipe\">配方</button><button data-reward=\"item\">物品</button>\n        </div>\n        <label class=\"switch\" id=\"wageFilter\" hidden>计入这段时间本可赚的银币<input id=\"bookWage\" type=\"checkbox\" role=\"switch\" checked></label>\n        <p class=\"hint\" id=\"adventureHint\"></p>\n      </article>\n      <div id=\"adventureBody\" class=\"stack\"></div>\n    </section>\n  </main>\n  <template id=\"materialRow\">\n    <div class=\"material stack small-gap\">\n      <div class=\"heading\">\n        <input data-field=\"name\" placeholder=\"材料名称\" aria-label=\"材料名称\" maxlength=\"50\">\n        <select data-grade-select aria-label=\"材料品级\"></select>\n        <strong data-short></strong>\n        <button class=\"icon-button\" data-remove aria-label=\"移除材料\" title=\"移除材料\"><svg><use href=\"#close\"/></svg></button>\n      </div>\n      <div class=\"fields three\">\n        <label>已有<input data-field=\"have\" inputmode=\"numeric\" data-type=\"count\"></label>\n        <label>整批所需<input data-field=\"need\" inputmode=\"numeric\" data-type=\"count\" data-positive placeholder=\"数量\"></label>\n        <label>单价<input data-field=\"price\" inputmode=\"decimal\" data-type=\"money\" placeholder=\"待填\"></label>\n      </div>\n      <button class=\"link\" data-material-price hidden></button>\n    </div>\n  </template>\n  <dialog id=\"picker\" aria-labelledby=\"pickerTitle\">\n    <div class=\"heading\"><h2 id=\"pickerTitle\"></h2><button id=\"pickerClose\" class=\"icon-button\" aria-label=\"关闭选择\"><svg><use href=\"#close\"/></svg></button></div>\n    <input type=\"search\" id=\"pickerSearch\" placeholder=\"输入名称或技能\" aria-label=\"搜索项目或物品\" maxlength=\"60\" autofocus>\n    <div id=\"pickerList\">\n      <div id=\"pickerRows\"></div>\n      <button class=\"dashed\" id=\"pickerMore\" hidden>显示更多</button>\n    </div>\n  </dialog>\n  <dialog id=\"guide\" aria-labelledby=\"guideTitle\">\n    <div class=\"heading\"><h2 id=\"guideTitle\">使用手札</h2><button id=\"helpClose\" class=\"icon-button\" aria-label=\"关闭说明\" autofocus><svg><use href=\"#close\"/></svg></button></div>\n    <div class=\"stack\">\n      <p>安装后刷新荒野放置，进入角色并使用简体中文。</p>\n      <p><b>挂机</b>　提醒默认关闭。停工或待机持续约 2 秒才提醒，手动暂停不提醒。开启后可发送测试。</p>\n      <p><b>规划</b>　点「选择项目」，选采集或制作，再改目标数量。也可以直接按升到下一级规划。</p>\n      <p><b>市场</b>　油猴版默认后台读取行情，可在市场页关闭。左一是最低卖价，右一是最高收购价，打开商品详情可补充一档量。</p>\n      <p><b>合成表</b>　搜物品并点图标，查看配方与用途。电脑悬停物品按 R 看来源，按 U 看用途。点材料继续追溯，点星标收藏。筛等级段或直接跳页，选好配方就能试算、规划或对比。</p>\n      <p><b>冒险</b>　「顺路」匹配当前工作和队列；「委托」按奖励反查居民；「送礼」比较左一成本或库存机会成本。已接交付优先预留，仓库里的物品要取出才算达标。</p>\n      <p><b>出战与刷书</b>　出战页自动检查装备、命中和四槽补给。战斗中按本页击杀与库存变化估算刷书成本；掉率是概率，不是保底。</p>\n      <p><b>售价试算</b>　点「选物品试算」，切换左一或右一，也可以改售价。总成本可以按配方、买入价或手填计算。</p>\n      <p><b>身家</b>　「角色直读」自动统计库存。「画面识别」需打开背包、未筛选的仓库和角色装备页，转移物品后请重新查看。</p>\n      <p><b>对比</b>　「最赚钱」按每小时净收益排序。「经验多」可按每分钟实得经验排序，也可把补赚净亏损的时间计入总耗时。净收益为正表示盈利，为负表示亏损。</p>\n      <p><b>换装</b>　在「对比 → 换装」选部位或工具，点卡片展开买、做、强化的开销；选工具还能按工作算回本。身家页的「仓库出售」会先扣锁定和委托预留，再比较商人和右一到手。</p>\n      <p><b>唱片封面</b>　在自己的封面编辑页点模板栏「导入」，选图后预览 22×22 配色。点「填入封面」后可撤销，保存和刻录由你确认。</p>\n      <button id=\"guideDemo\">体验示例</button>\n      <a href=\"https://cn.wildreachidle.com/legal/zh-Hans/rules.html\" target=\"_blank\" rel=\"noreferrer\">查看官方游戏规则<svg><use href=\"#out\"/></svg></a>\n    </div>\n  </dialog>\n  <dialog id=\"clearDialog\" aria-labelledby=\"clearTitle\">\n    <div class=\"stack\">\n      <h2 id=\"clearTitle\">确认清空？</h2>\n      <p id=\"clearMessage\"></p>\n      <div class=\"actions\"><button id=\"cancelClear\" autofocus>取消</button><button id=\"confirmClear\" class=\"primary\">确认清空</button></div>\n    </div>\n  </dialog>\n  <div id=\"toast\" role=\"status\" hidden></div>",
":host {\n  all: initial;\n  color-scheme: dark;\n  --bg: #1d1721;\n  --card: #2b222e;\n  --field: #211b26;\n  --line: #4e3e4b;\n  --gold: #ffce82;\n  --ink: #fff1dd;\n  --muted: #c3afbb;\n  --mint: #91e2ba;\n  --red: #ffa294;\n  --pad: clamp(12px, 4vw, 18px);\n  font: 14px/1.55 \"Segoe UI\", \"Microsoft YaHei UI\", \"PingFang SC\", system-ui, sans-serif;\n  font-variant-numeric: tabular-nums;\n  background: var(--bg);\n  color: var(--ink);\n  overflow-wrap: anywhere;\n  scrollbar-width: thin;\n  scrollbar-color: #5c4a5a var(--bg);\n}\n* { box-sizing: border-box; }\n[hidden], .symbols { display: none !important; }\nbody, h1, h2, p { margin: 0; }\nbody { max-width: 540px; margin: auto; }\nsvg {\n  width: 18px;\n  height: 18px;\n  flex: none;\n  fill: none;\n  stroke: currentColor;\n  stroke-width: 1.8;\n  stroke-linecap: round;\n  stroke-linejoin: round;\n  pointer-events: none;\n}\nh1 { font-size: 18px; letter-spacing: .08em; white-space: nowrap; margin-right: auto; }\nh2 { font-size: 15px; letter-spacing: .025em; }\nstrong, b { font-weight: 650; }\nbutton, input, select, .button { color: inherit; font: inherit; }\nbutton, a, .switch { cursor: pointer; -webkit-tap-highlight-color: transparent; }\nbutton, a, h2, .inline, .heading, .bar, .status, .line, .switch, .actions, nav {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n}\nbutton, .button {\n  justify-content: center;\n  min-height: 42px;\n  padding: 7px 12px;\n  border: 1px solid #67515a;\n  border-radius: 8px;\n  background: #3b303e;\n  line-height: 1.4;\n  font-weight: 600;\n  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;\n}\nbutton:disabled { opacity: .52; cursor: default; }\nbutton:hover:not(:disabled), .button:hover { background-color: #4e3b47; border-color: #987562; }\nbutton:active:not(:disabled), .button:active { filter: brightness(.9); }\na { color: var(--gold); text-decoration: none; }\na:not(.button):hover { text-decoration: underline; }\n:focus-visible { outline: 2px solid var(--gold); outline-offset: 2px; }\n.primary {\n  background: var(--gold);\n  border-color: var(--gold);\n  box-shadow: inset 0 -2px #e59c50;\n  color: #332232;\n}\n.primary:hover:not(:disabled) { background-color: #ffe0a0; border-color: #ffe0a0; }\n.link, .icon-button, nav button, .shortcut, .segmented button {\n  background: none;\n  border: 0;\n  padding: 0;\n}\n.icon-button { width: 38px; min-height: 38px; flex: none; color: var(--muted); margin-right: -7px; }\n.icon-button svg { width: 20px; height: 20px; }\n.link {\n  min-height: 36px;\n  padding: 4px 7px;\n  margin: -5px -7px -5px 0;\n  font-size: 13px;\n  color: var(--gold);\n  flex: none;\n}\nheader {\n  position: sticky;\n  top: 0;\n  z-index: 2;\n  background: var(--bg);\n  border-bottom: 1px solid var(--line);\n}\n.bar { padding: 10px var(--pad) 7px; }\n.bar img { image-rendering: pixelated; }\n.status {\n  gap: 6px;\n  font-weight: 600;\n  font-size: 12px;\n  line-height: 1.5;\n  color: var(--muted);\n  white-space: nowrap;\n}\n.status::before {\n  content: \"\";\n  width: 7px;\n  height: 7px;\n  border-radius: 50%;\n  background: currentColor;\n  box-shadow: 0 0 0 3px color-mix(in srgb, currentColor 10%, transparent);\n}\nnav { padding: 0 6px; gap: 2px; }\nnav button { min-height: 54px; flex: 1; flex-direction: column; gap: 4px; color: var(--muted); border-radius: 6px 6px 0 0; font-size: 13px; white-space: nowrap; }\nnav button[aria-selected=\"true\"] {\n  background: linear-gradient(transparent, #ffbb7013);\n  color: var(--gold);\n  box-shadow: inset 0 -2px var(--gold);\n}\nmain { padding: 14px clamp(10px, 3.4vw, 16px) 18px; }\nsection, .stack { display: grid; gap: 12px; grid-template-columns: minmax(0, 1fr); }\n.small-gap { gap: 7px; }\n.card, dialog {\n  border: 1px solid var(--line);\n  border-radius: 13px;\n  background-color: var(--card);\n  box-shadow: 0 3px 6px #110d151f;\n  overflow: clip;\n}\n.pad { padding: var(--pad); }\n.heading, .line, .switch { justify-content: space-between; }\n.heading > :first-child, .line > * { min-width: 0; }\n.heading > :first-child { margin-right: auto; }\nh2 svg, .shortcut svg:first-child { color: var(--gold); }\n.hint, .line > span, .metrics span, .clock, label, small { color: var(--muted); }\n.hint { font-size: 12px; line-height: 1.65; }\n.gold, .big, #guide b { color: var(--gold); }\n[data-tone=\"good\"] { color: var(--mint); }\n[data-tone=\"warn\"] { color: var(--red); }\n[data-tone=\"gold\"] { color: var(--gold); }\n.actions > * { flex: 1; }\n.divided { border-top: 1px solid var(--line); padding-top: 12px; }\n.line { font-size: 13px; }\n.line > strong { text-align: right; font-size: 14px; }\n.line > .big { font-size: 21px; line-height: 1.3; max-width: 70%; }\n.metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }\n.metrics > div + div { padding-left: 10px; border-left: 1px solid var(--line); }\n.metrics span, .metrics strong { display: block; }\n.metrics span { font-size: 12px; }\n.metrics strong { font-size: clamp(15px, 4.5vw, 18px); margin-top: 4px; line-height: 1.35; }\n.scenery {\n  padding: 17px 33% 15px var(--pad);\n  min-height: 110px;\n  display: flex;\n  flex-direction: column;\n  justify-content: center;\n  align-items: start;\n  gap: 5px;\n  background: linear-gradient(90deg, #2b2130 2%, #2b2130d9 39%, #2b213000 82%),\n    url(\"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxNjAgNTIiIHNoYXBlLXJlbmRlcmluZz0iY3Jpc3BFZGdlcyI+CiAgPGRlZnM+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9InNreSIgeDI9IjAiIHkyPSIxIj4KICAgICAgPHN0b3Agc3RvcC1jb2xvcj0iIzUwMzQ1NCIvPgogICAgICA8c3RvcCBvZmZzZXQ9Ii41MSIgc3RvcC1jb2xvcj0iI2M0NjM2NyIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiNmZmJhNjQiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgICA8ZyBpZD0iZmlyIj4KICAgICAgPHBhdGggZD0iTTAgMGgxdjNoMXYyaDF2MUgydjJoMnYySDJ2MWgxdjJoMnYySDF2M0gwdi0zaC00di0yaDJ2LTJoMXYtMWgtMlY4aDJWNmgtMVY1aDFWM2gxWiIvPgogICAgPC9nPgogICAgPHBhdGggaWQ9InN0YXIiIGQ9Ik0wIDBoMXYxaDF2MUgxdjFIMFYyaC0xVjFoMVoiLz4KICA8L2RlZnM+CiAgPHBhdGggZmlsbD0idXJsKCNza3kpIiBkPSJNMCAwaDE2MHY1MkgweiIvPgogIDxnIGZpbGw9IiNmZmRkYTAiPgogICAgPHVzZSBocmVmPSIjc3RhciIgeD0iODkiIHk9IjkiLz48dXNlIGhyZWY9IiNzdGFyIiB4PSIxNDgiIHk9IjYiLz4KICAgIDxwYXRoIGQ9Ik03MCAxMmgxdjFoLTF6bTUtOGgxdjFoLTF6bTI0IDNoMXYxaC0xem05IDVoMXYxaC0xem0xNC05aDF2MWgtMXptMTggN2gxdjFoLTF6bTE0IDVoMXYxaC0xeiIvPgogIDwvZz4KICA8cGF0aCBmaWxsPSIjZjk5NzY0IiBkPSJNMTIxIDExaDEwdjFoMnYyaDJ2MmgxdjEwaC0xdjJoLTJ2MmgtMnYxaC0xMHYtMWgtMnYtMmgtMnYtMmgtMVYxNmgxdi0yaDJ2LTJoMnoiLz4KICA8cGF0aCBmaWxsPSIjZmZlMjk0IiBkPSJNMTIyIDEzaDh2MWgydjJoMXYyaDF2NmgtMXYyaC0xdjJoLTJ2MWgtOHYtMWgtMnYtMmgtMXYtMmgtMXYtNmgxdi0yaDF2LTJoMnoiLz4KICA8cGF0aCBmaWxsPSIjZTU5MDgwIiBkPSJNOTIgMTZoNXYtMWg3djFoNXYxSDkyem0zOSA0aDl2LTFoOXYxaDV2MWgtMjN6bS02MCAzaDEwdi0xaDh2MWg5djFINzF6Ii8+CiAgPHBhdGggZmlsbD0iI2ZmZDk5MCIgZD0iTTEwNiAyMmgxMXYxaC0xMXptMzItN2g4djFoLTh6bS0yIDEwaDEwdjFoLTEweiIvPgogIDxwYXRoIGZpbGw9IiM4MTUwNjYiIGQ9Ik00MCAzMmgxOHYtNGg4di0zaDZ2LTJoNHYtMmg0di0yaDZ2M2g0djNoNnYzaDV2LTNoNHYtMmg0di0zaDN2LTJoM3YtMmgzdjNoM3YzaDJ2MmgzdjJoM3YyaDR2Mmg3di00aDV2LTRoM3YtMmg1djNoN3YyOUg0MHoiLz4KICA8cGF0aCBmaWxsPSIjZWRhYzgyIiBkPSJNMTA0IDI0aDJ2LTJoM3YtMmgzdi0yaDN2LTJoM3YzaDN2M2gydjJoLTN2LTFoLTN2LTJoLTJ2MmgtNHYyaC0zdi0xeiIvPgogIDxwYXRoIGZpbGw9IiM1MTQxNWQiIGQ9Ik0zMiAzOWgyNnYtNGgxMnYtNGg5di0zaDR2LTNoNHYtM2g0djNoNHYyaDR2Mmg0djJoN3YyaDZ2Mmg3di0yaDV2LTNoNHYtMmg0di0yaDJ2LTNoM3YtMmgydi0zaDN2LTJoM3YyaDN2M2gzdjNoM3YyaDJ2MjZIMzJ6Ii8+CiAgPHBhdGggZmlsbD0iI2MzODE4NSIgZD0iTTEzNiAyNmgydi0zaDN2LTJoMnYtM2gzdi0yaDN2MmgzdjNoM3YzaC00di0yaC0ydi0xaC0ydjJoLTN2LTFoLTJ2M2gtMnYxeiIvPgogIDxwYXRoIGZpbGw9IiMzODQ1NTYiIGQ9Ik0wIDQ0aDU2di03aDMxdi0yaDd2LTJoOXYxaDV2Mmg2djJoMTB2LTJoNXYtMWg2di0yaDExdi0yaDE0djIxSDB6Ii8+CiAgPGcgZmlsbD0iIzM0NDU1NSI+CiAgICA8dXNlIGhyZWY9IiNmaXIiIHRyYW5zZm9ybT0idHJhbnNsYXRlKDkxIDI0KSBzY2FsZSguOCkiLz4KICAgIDx1c2UgaHJlZj0iI2ZpciIgdHJhbnNmb3JtPSJ0cmFuc2xhdGUoOTggMjIpIHNjYWxlKC44KSIvPgogICAgPHVzZSBocmVmPSIjZmlyIiB0cmFuc2Zvcm09InRyYW5zbGF0ZSgxMDQgMjYpIHNjYWxlKC43KSIvPgogICAgPHVzZSBocmVmPSIjZmlyIiB0cmFuc2Zvcm09InRyYW5zbGF0ZSgxMTAgMjkpIHNjYWxlKC41KSIvPgogICAgPHVzZSBocmVmPSIjZmlyIiB0cmFuc2Zvcm09InRyYW5zbGF0ZSgxMzggMjYpIHNjYWxlKC42KSIvPgogICAgPHVzZSBocmVmPSIjZmlyIiB0cmFuc2Zvcm09InRyYW5zbGF0ZSgxNDQgMjMpIHNjYWxlKC44KSIvPgogICAgPHVzZSBocmVmPSIjZmlyIiB0cmFuc2Zvcm09InRyYW5zbGF0ZSgxNTIgMjIpIHNjYWxlKC45KSIvPgogIDwvZz4KICA8cGF0aCBmaWxsPSIjNWM2ZDc5IiBkPSJNOTUgMzhoNTR2MTBIOTV6Ii8+CiAgPHBhdGggZmlsbD0iI2M1ODU3MiIgZD0iTTExMCAzOGgyM3YxaC0yM3ptNiAyaDEzdjFoLTEzem0tMiAyaDEwdjFoLTEwem0xMSAxaDR2MWgtNHptLTYgMmg0djFoLTR6Ii8+CiAgPGcgZmlsbD0iIzIzMzQzZSI+CiAgICA8cGF0aCBkPSJNMCAzN2g3MHYtMmg5djFoNnYyaDh2MWg1djJoNnYxaDZ2Mmg0djJoMTF2LTFoNXYtMmg0di0zaDh2LTJoN3YtM2gxMXYxN0gweiIvPgogICAgPHVzZSBocmVmPSIjZmlyIiB4PSI3OSIgeT0iMjAiLz48dXNlIGhyZWY9IiNmaXIiIHg9Ijg5IiB5PSIyMyIvPjx1c2UgaHJlZj0iI2ZpciIgeD0iMTAyIiB5PSIzMCIvPgogICAgPHVzZSBocmVmPSIjZmlyIiB4PSIxNDUiIHk9IjI0Ii8+PHVzZSBocmVmPSIjZmlyIiB0cmFuc2Zvcm09InRyYW5zbGF0ZSgxNTQgMTMpIHNjYWxlKDEuNikiLz4KICAgIDx1c2UgaHJlZj0iI2ZpciIgeD0iMTU5IiB5PSIxOCIvPgogIDwvZz4KICA8cGF0aCBmaWxsPSIjMjcyNDMzIiBkPSJNMCA0M2g3OHYyaDd2LTFoOHYxaDZ2MmgxMXYtMWgxMnYxaDh2LTJoMTV2LTJoMTV2OUgweiIvPgogIDxwYXRoIGZpbGw9IiM3ZTQ4NDciIGQ9Ik0xMjQgNDVoMTh2MWg0djFoLTI0di0xaDJ6Ii8+CiAgPHBhdGggZmlsbD0iI2ZmYmQ2OSIgZD0iTTEyOSA0NXYtMmgxdi0yaDF2LTJoMXYtMmgxdi0yaDJ2MmgxdjJoMXYyaDF2MmgxdjJ6Ii8+CiAgPHBhdGggZmlsbD0iI2JiNTg1MiIgZD0iTTEzNSAzNWg1djJoMXYyaDF2MmgxdjJoMXYyaC01di0yaC0xdi0yaC0xdi0yaC0xdi0yaC0xeiIvPgogIDxwYXRoIGZpbGw9IiM2MTM1NDciIGQ9Ik0xMzIgNDV2LTJoMXYtMmgxdi0yaDF2MmgxdjJoMXYyeiIvPgogIDxwYXRoIGZpbGw9IiNlMDZiNGYiIGQ9Ik0xMTggNDNoMXYtMmgxdi0yaDF2M2gxdjFoMXYyaC01eiIvPgogIDxwYXRoIGZpbGw9IiNmZmRlN2IiIGQ9Ik0xMTkgNDNoMXYtMWgxdjFoMXYyaC0zem0yLTZoMXYxaC0xem0tMy0yaDF2MWgtMXoiLz4KICA8cGF0aCBmaWxsPSIjZTc5MDU0IiBkPSJNMTE3IDQ1aDd2MWgtN3ptLTIgMmg2djFoLTZ6bTcgMWg0djFoLTR6Ii8+CiAgPGcgZmlsbD0iIzIwMWUyYiI+CiAgICA8dXNlIGhyZWY9IiNmaXIiIHRyYW5zZm9ybT0idHJhbnNsYXRlKDk2IDI5KSBzY2FsZSgxLjI1KSIvPgogICAgPHVzZSBocmVmPSIjZmlyIiB0cmFuc2Zvcm09InRyYW5zbGF0ZSgxNTAgMjQpIHNjYWxlKDEuOCkiLz4KICAgIDx1c2UgaHJlZj0iI2ZpciIgdHJhbnNmb3JtPSJ0cmFuc2xhdGUoMTU4IDI5KSBzY2FsZSgxLjMpIi8+CiAgPC9nPgo8L3N2Zz4K\") right bottom / cover no-repeat;\n  border-bottom: 1px solid var(--line);\n  text-shadow: 0 1px 3px #201423;\n}\n.scenery h2 { font-size: 21px; line-height: 1.35; }\n.scenery .status { font-size: 13px; }\n.scenery p { color: #f5dcca; font-size: 12px; }\n.overline, .eyebrow { color: var(--gold); font-weight: 650; font-size: 12px; letter-spacing: .06em; }\n.overline { font: 600 11px/1.6 Consolas, monospace; letter-spacing: .12em; }\n#welcome .pad > p { font-size: 13px; color: #e5d2cc; }\n#shortcuts { padding-bottom: 6px; }\n#shortcuts p { margin: 4px 0 10px; }\n.shortcut { width: 100%; min-height: 46px; border-top: 1px solid var(--line); border-radius: 0; }\n.shortcut svg:last-child { margin-left: auto; width: 16px; color: var(--muted); }\n.shortcut:hover { color: var(--gold); }\nprogress { display: block; width: 100%; height: 6px; border: 0; appearance: none; border-radius: 5px; overflow: hidden; }\nprogress::-webkit-progress-bar { background: #18131c; }\nprogress::-webkit-progress-value { background: var(--mint); border-radius: 5px; }\n#bagBar::-webkit-progress-value { background: var(--gold); }\n#bagBar[data-tone=\"warn\"]::-webkit-progress-value { background: var(--red); }\n.clock { font-family: Consolas, monospace; font-size: 13px; }\n#record .metrics + .hint, #queueItems { margin-top: -5px; }\n#notifications .heading { margin-bottom: 5px; }\n#notifications p { margin-top: 7px; }\n.switch { min-height: 43px; font-size: 14px; color: var(--ink); }\n.switch + .switch { border-top: 1px solid #463744; }\n.switch:has(:disabled) { opacity: .66; cursor: default; }\n.switch input {\n  appearance: none;\n  border: 1px solid #806b7c;\n  background: #493b4a;\n  border-radius: 12px;\n  width: 37px;\n  height: 22px;\n  margin: 0;\n  padding: 3px;\n  cursor: inherit;\n}\n.switch input::before {\n  content: \"\";\n  display: block;\n  border-radius: 50%;\n  width: 14px;\n  height: 14px;\n  background: #efe2dd;\n  transition: transform 140ms ease;\n}\n.switch input:checked { background: var(--mint); border-color: var(--mint); }\n.switch input:checked::before { background: #1e3930; transform: translateX(15px); }\n.source {\n  background: linear-gradient(112deg, #403039 0%, var(--card) 85%);\n  border-color: #715044;\n  gap: 7px;\n}\n.source h2 { margin-top: 3px; font-size: 16px; }\n#marketSync { border-top: 1px solid var(--line); padding-top: 8px; }\n#marketSync .heading { gap: 6px 14px; flex-wrap: wrap; }\n#marketSync .switch { flex: 1 1 auto; min-height: 44px; }\n#marketSync button { min-height: 44px; }\n#syncState { margin: 6px 0 2px; }\n.compact { font-size: 13px; flex: none; min-height: 40px; padding: 6px 10px; border-color: #976a50; color: var(--gold); }\n.primary.compact { background: var(--gold); color: #332232; border-color: var(--gold); }\nsummary { color: var(--gold); cursor: pointer; line-height: 1.55; font-size: 13px; font-weight: 600; padding-block: 9px; }\ndetails.pad { padding-block: 6px; }\ndetails[open] > .stack { margin-block: 6px 10px; }\nsummary:focus-visible { outline-offset: -2px; }\n.choice-row, .ingredient { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 5px 10px; align-items: center; }\n.choice-row, #pickerRows > button, .ingredient, .leader { border-top: 1px solid var(--line); }\n.choice, .leader {\n  display: grid;\n  justify-content: stretch;\n  text-align: left;\n  padding: 10px 4px;\n  width: 100%;\n  gap: 3px;\n  border: 0;\n  border-radius: 0;\n  background: none;\n}\n.choice strong { color: var(--ink); font-size: 15px; }\n.choice small, .ingredient small { font-size: 12px; font-weight: 400; }\n.pick-button { font-size: 12px; padding-inline: 8px; min-width: 60px; }\n.pick-button[aria-pressed=\"true\"], #salePrices [aria-pressed=\"true\"] { border-color: var(--mint); color: var(--mint); background: #a3de9a0f; }\n#batchScale { align-items: end; }\n.ingredient { padding-block: 9px; font-size: 13px; grid-template-columns: repeat(2, minmax(0, 1fr)); }\n.ingredient span { text-align: right; }\n.ingredient small { grid-column: 1 / -1; }\n#batchOffers .offer { border-radius: 6px; padding: 6px 9px; background: var(--field); min-height: 40px; font-weight: 400; }\n#batchOffers button.offer { border: 1px solid var(--line); }\n#batchOffers button.offer:hover { border-color: var(--gold); }\n#batchResults .actions > button { flex: 1; }\n#salePrices > button { padding-inline: 4px; }\n#levelPlans { border-top: 1px solid var(--line); padding-top: 7px; font-size: 13px; white-space: pre-line; }\nlabel:not(.switch) { display: grid; gap: 5px; font-size: 13px; }\n.fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }\n.three { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 7px; }\ninput:not([type=\"checkbox\"]), select {\n  display: block;\n  padding: 9px 10px;\n  min-height: 40px;\n  font-size: 14px;\n  background: var(--field);\n  border: 1px solid #5c495b;\n  color: var(--ink);\n  border-radius: 7px;\n  width: 100%;\n  min-width: 0;\n  line-height: 1.4;\n  scroll-margin-top: 125px;\n}\ninput::placeholder { color: #aa97a7; }\ninput:not([type=\"checkbox\"])[aria-invalid=\"true\"] { border-color: var(--red); }\n.segmented { display: flex; gap: 4px; padding: 3px; background: var(--field); border-radius: 9px; }\n.segmented button { flex: 1; min-height: 36px; font-size: 13px; color: var(--muted); }\n.segmented [aria-pressed=\"true\"] { color: var(--gold); background: #4c3943; }\n.results { gap: 9px; border-color: #695143; }\n.results .metrics { margin-block: 4px; }\n.material { padding: 12px 0; border-top: 1px solid var(--line); }\n.material:last-child { padding-bottom: 0; }\n.material strong { flex: none; font-size: 13px; }\n.product-fields { display: grid; grid-template-columns: minmax(0, 1fr) 92px; gap: 10px; }\nselect { cursor: pointer; padding-right: 4px; }\n.material select { flex: none; width: 69px; font-size: 13px; padding-left: 6px; }\n.material .heading { gap: 5px; }\n.material [data-material-price] { margin: 0; border: 1px solid var(--line); }\n.dashed { border-style: dashed; background: transparent; color: var(--gold); }\n#quoteButtons button { display: grid; gap: 3px; font-size: 13px; padding: 8px 5px; }\n#quoteButtons strong { color: var(--gold); font-size: 17px; }\n#quoteButtons [data-quote=\"bid\"] strong { color: var(--mint); }\n#quoteButtons small { font-size: 12px; font-weight: 400; }\n.price-grid { display: grid; grid-template-columns: minmax(0,1.32fr) repeat(2,minmax(0,1fr)); gap: 4px; align-items: center; }\n.column-labels { font-size: 12px; color: var(--muted); margin-top: 2px; }\n.column-labels span:not(:first-child) { text-align: center; }\n.price-row, .stock-row { padding: 10px 0; border-bottom: 1px solid var(--line); font-size: 13px; }\n.price-row:first-child, .stock-row:first-child { border-top: 1px solid var(--line); }\n.price-row button {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr);\n  gap: 1px;\n  color: var(--gold);\n  padding: 5px 3px;\n  min-height: 45px;\n  font-size: 14px;\n  border: 1px solid var(--line);\n  background: var(--field);\n}\n.price-row button:last-child { color: var(--mint); }\n.price-row button:disabled { background: none; border-color: transparent; color: var(--muted); }\n.price-row .link, .stock-row .link {\n  display: block;\n  min-height: 30px;\n  width: 100%;\n  text-align: left;\n  font-size: 13px;\n  color: var(--ink);\n  background: transparent;\n  border: 0;\n  padding: 0;\n  margin: 0;\n}\n.price-row small, .stock-row small, .stock-sources small { font-size: 11px; display: block; font-weight: 400; }\n.price-row > div { padding-right: 2px; }\n.price-row strong, .stock-row b { font-weight: 600; }\n.price-row .muted { color: var(--muted); }\n.balance h2 { color: var(--gold); font-size: 26px; letter-spacing: 0; }\n.balance { min-height: 122px; }\n.stock-sources { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; }\n.stock-sources > div { padding: 8px 10px; background: var(--field); border-radius: 8px; font-size: 13px; }\n.stock-sources .status { color: var(--ink); justify-content: space-between; }\n.stock-sources .status::before { display: none; }\n.stock-row .line { align-items: start; }\n.stock-row .line > div:last-child { text-align: right; flex-shrink: 0; max-width: 46%; }\n.stock-row > small { margin-top: 4px; }\n.rank-card { gap: 8px; }\n.rank-card.winner { border-color: #ac8153; background: linear-gradient(112deg, #423139, var(--card) 78%); }\n.rank-card h2 { display: block; }\n.rank-label { font-size: 13px; }\n.rank-label small { color: var(--muted); }\n.rank-price { background: var(--field); border-left: 3px solid var(--line); }\n.rank-price.selected { border-left-color: var(--gold); }\n.rank-price .rank-amount {\n  width: 100%; display: grid; text-align: left; justify-content: stretch; gap: 2px;\n  background: transparent; border: 0; padding: 8px 10px; font-size: 14px;\n}\n.rank-amount .line { flex-wrap: wrap; }\n.rank-amount .line strong { font-size: 16px; }\n.rank-rates { display: flex; gap: 3px 14px; flex-wrap: wrap; font-size: 13px; color: var(--muted); }\n.rank-price.selected .rank-rates > :last-child { color: var(--gold); }\n.rank-card .rank-score { font-size: 17px; color: var(--gold); }\n.rank-label { flex-wrap: wrap; }\n.rank-amount strong::after { content: \" ▾\"; color: var(--muted); font-size: 13px; }\n.rank-amount[aria-expanded=true] strong::after { content: \" ▴\"; }\n.rank-amount small, .rank-formula, .rank-market { font-size: 13px; font-weight: 400; }\n.rank-amount small:not(.gold), .rank-market p { color: var(--muted); }\n.rank-formula { padding: 8px 10px; border-top: 1px solid var(--line); line-height: 1.7; }\n.rank-market { display: grid; gap: 2px; }\n.rank-market strong { font-size: 14px; }\n.rank-market p[data-tone=warn] { color: var(--red); }\n.rank-card .actions { gap: 12px; justify-content: flex-end; flex-wrap: wrap; }\n.rank-card .actions button { flex: none; }\n.rank-card .actions .remove-option { color: var(--muted); }\n.rank-card .actions > :first-child { margin-right: auto; }\n#rankLinks { justify-content: space-between; flex-wrap: wrap; }\n#rankLinks > button { flex: none; margin: 0; padding: 0; }\n#gearFilters .fields { gap: 8px; }\n#gearFilters label, .gear-card, .gear-route, .bank-row, .gear-details, .gear-guide { min-width: 0; overflow-wrap: anywhere; }\n.gear-search { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }\n.gear-search .link, #gearVerify, #bankVerify { margin: 0; }\n#gearFilters :is(input, select, button), #bankVerify, .segmented [data-stock-mode], .segmented [data-rank-mode],\n.gear-details summary, .gear-guide summary, #stockRows .bank-row .link { min-height: 44px; }\n.gear-guide, .gear-details { border-top: 1px solid var(--line); }\n.gear-details summary, .gear-guide summary { padding: 11px 0 8px; touch-action: manipulation; }\n.gear-guide p + p { margin-top: 6px; }\n#gearCurrent { color: var(--ink); }\n#gearStatus, .gear-card small, #stockRows .bank-row small { font-size: 12px; line-height: 1.6; }\n#gearFilters .heading, .gear-card .heading, .gear-card .line, #bankSummary .heading, .bank-row .heading { gap: 4px 10px; flex-wrap: wrap; }\n.gear-card .heading small { font-variant-numeric: tabular-nums; }\n.gear-card .line > strong, .bank-row .heading > strong:last-child { margin-left: auto; }\n.gear-card .line > span { color: var(--ink); }\n.gear-card .line, .bank-row .heading, .gear-return { font-variant-numeric: tabular-nums; }\n.gear-return, .gear-route { padding: 9px 10px; background: var(--field); display: grid; gap: 4px; }\n.gear-return { border-top: 1px solid var(--line); font-size: 13px; }\n.gear-route small.warn { color: var(--red); }\n.gear-route.selected { border-left-color: var(--mint); }\n.gear-details:not([open]) { margin-bottom: -8px; }\n.bank-plan { margin-block: 5px 2px; line-height: 1.6; }\n#stockRows .bank-row .link { margin: 0; padding: 0; white-space: normal; flex: 0 1 auto; }\n@container pages (max-width: 390px) {\n  #gearFilters .fields { gap: 6px 8px; }\n  #gearFilters :is(input, select) { padding-inline: 6px; text-overflow: ellipsis; }\n  #gearFilters :is(label, .hint), .gear-card .hint { font-size: 12px; }\n  .gear-card .rank-score { font-size: 16px; }\n}\n@container pages (max-width: 285px) {\n  #gearFilters .fields, .gear-search { grid-template-columns: minmax(0, 1fr); }\n}\n@media (pointer: coarse) {\n  #gearFilters :is(input, select), #stockSearch { font-size: 16px; }\n}\n.leader { grid-template-columns: minmax(3em, auto) minmax(0, 1fr) auto; gap: 10px; font-size: 13px; }\n.leader b { color: var(--muted); }\n.leader strong { text-align: right; }\n.empty-note { padding: 20px 10px; text-align: center; color: var(--muted); font-size: 13px; background: var(--field); border-radius: 8px; }\n#recipeCard { container: atlas / inline-size; }\n#atlasLayout { align-items: start; }\n#atlasLayout[data-detail] #atlasIndex { display: none; }\n#atlasIndex { container: shelf / inline-size; }\n#atlasIndex .fields, #giftFilters, #adventureFilter { gap: 6px; }\n#atlasUsesFilter { grid-template-columns: minmax(0, 1fr) auto; gap: 6px; }\n#atlasScope { width: auto; }\n#recipeLevel { width: auto; max-width: 48%; }\n#recipeHint { font-size: 12px; }\n#atlasHelp { text-align: center; }\nkbd { padding: 1px 5px; font-family: inherit; font-size: 12px; font-weight: 600; line-height: 1.2; color: var(--gold); border: 1px solid var(--line); border-bottom-width: 2px; border-radius: 4px; }\n.atlas-grid, .flow-inputs { display: grid; gap: 6px; grid-template-columns: repeat(4, minmax(0, 1fr)); }\n.atlas-grid > :not(.item-tile) { grid-column: 1 / -1; }\n.item-tile {\n  position: relative;\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n  min-width: 0;\n  padding: 8px 3px 6px;\n  font-size: 13px;\n  font-weight: 600;\n  line-height: 1.27;\n  background: linear-gradient(155deg, #ffffff08, transparent 70%), var(--field);\n  border-color: var(--line);\n  box-shadow: inset 0 1px #ffffff09, inset 0 -2px #0002;\n}\n.item-tile[aria-current], .item-tile:hover:not(:disabled) { border-color: var(--gold); box-shadow: inset 0 0 0 1px #efc77533; }\n.item-tile[aria-current] { background: color-mix(in srgb, var(--gold) 11%, var(--field)); }\n.item-emblem {\n  --tint: var(--gold);\n  position: relative;\n  display: grid;\n  place-items: center;\n  flex: none;\n  width: 36px;\n  height: 36px;\n  border: 1px solid color-mix(in srgb, var(--tint) 28%, var(--line));\n  border-radius: 9px;\n  background: radial-gradient(ellipse at 50% 75%, color-mix(in srgb, var(--tint) 18%, transparent), transparent 90%), #120f183b;\n  box-shadow: inset 0 2px 5px #10081152;\n  font-size: 17px;\n  color: var(--tint);\n}\n.item-emblem[data-hue=\"mint\"] { --tint: var(--mint); }\n.item-emblem[data-hue=\"sky\"] { --tint: #9fd5f9; }\n.item-emblem[data-hue=\"rose\"] { --tint: #ffa694; }\n.item-emblem[data-hue=\"lilac\"] { --tint: #d6b2ff; }\n.item-emblem svg { width: 25px; height: 25px; stroke-width: 1.55; color: inherit; filter: drop-shadow(0 2px 1px #1509148f); }\n.item-emblem img { width: 30px; height: 30px; object-fit: contain; image-rendering: pixelated; }\n.item-emblem b {\n  position: absolute;\n  bottom: -4px;\n  right: -8px;\n  min-width: 18px;\n  padding: 0 3px;\n  background: #160f1aeb;\n  color: #fff2d8;\n  border: 1px solid var(--line);\n  font-size: 12px;\n  line-height: 1.3;\n  border-radius: 5px;\n}\n.tile-star { position: absolute; right: 3px; top: 1px; color: var(--gold); font-size: 12px; text-shadow: 0 1px 3px #1d0f1a; }\n.tile-title { margin-top: 2px; max-width: 100%; }\n.item-tile small { margin-top: auto; font-weight: 400; font-size: 11.5px; }\n.item-tile[data-supply=\"missing\"] small { color: var(--red); }\n.item-tile[data-supply=\"ready\"] small { color: var(--mint); }\n.atlas-pager { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 6px; text-align: center; align-items: center; }\n.atlas-pager button { min-width: 44px; }\n#atlasPager button { font-size: 22px; line-height: 1; }\n.atlas-pager select { text-align: center; font-variant-numeric: tabular-nums; }\n.atlas-trail { gap: 5px; }\n.atlas-trail .link { margin-inline: 0; padding-inline: 2px; }\n.atlas-trail .link:first-child { flex-shrink: 1; text-align: left; justify-content: start; }\n.atlas-star[aria-pressed=\"true\"], #wr-panel .atlas-star[aria-pressed=\"true\"] { color: var(--gold); border-color: var(--gold); }\n.atlas-hero, .atlas-formula, .atlas-relations {\n  padding: 11px;\n  border: 1px solid var(--line);\n  border-radius: 10px;\n  background-color: color-mix(in srgb, var(--field) 46%, transparent);\n}\n.atlas-hero { background: linear-gradient(115deg, #e9a95f14, transparent 72%), var(--field); border-color: color-mix(in srgb, var(--gold) 23%, var(--line)); }\n.atlas-hero h2 { font-size: 17px; color: var(--gold); }\n.atlas-hero .heading { flex-wrap: wrap; }\n.atlas-actions { display: flex; align-items: center; gap: 4px; margin-left: auto; }\n.atlas-actions .link { margin: 0; padding-inline: 5px; }\n.atlas-actions .link + .link { border-left: 1px solid var(--line); padding-left: 10px; }\n.atlas-prices { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); padding-block: 4px; }\n.atlas-prices > div { display: grid; gap: 2px; text-align: center; }\n.atlas-prices > div + div { border-left: 1px solid var(--line); }\n.atlas-prices strong { font-size: 14px; }\n.atlas-prices > :first-child strong { color: var(--gold); }\n.atlas-prices > :nth-child(2) strong { color: var(--mint); }\n.atlas-formula .heading { font-size: 13px; flex-wrap: wrap; }\n.recipe-flow { display: grid; grid-template-columns: minmax(0, 1fr) 23px minmax(104px, 28%); align-items: stretch; gap: 5px; }\n.flow-inputs { grid-template-columns: repeat(auto-fit, minmax(min(110px, 100%), 1fr)); }\n.recipe-flow .item-tile { container: recipe-item / inline-size; min-height: 90px; }\n.recipe-flow small { display: flex; flex-wrap: wrap; justify-content: center; margin-top: 0; font-size: 12px; line-height: 1.5; }\n@container recipe-item (max-width: 175px) {\n  .recipe-flow small { flex-direction: column; align-items: center; }\n  .recipe-flow .separator { display: none; }\n}\n.flow-arrow { align-self: center; color: var(--gold); font-size: 22px; text-align: center; }\n.recipe-flow > .item-tile { background-color: color-mix(in srgb, var(--gold) 9%, var(--field)); border-color: color-mix(in srgb, var(--gold) 48%, var(--line)); }\n.atlas-formula .actions, .travel-card .actions { gap: 6px; flex-wrap: wrap; }\n.atlas-formula .actions > button, .travel-card .actions > button { flex: 1 0 auto; min-width: 0; padding-inline: 6px; }\n.atlas-tags { display: flex; flex-wrap: wrap; gap: 6px; }\n.journal-tag { padding: 4px 9px; font-size: 13px; color: var(--mint); background: var(--field); border-color: var(--line); }\n.atlas-related { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px; font-size: 13px; text-align: left; padding: 8px; background: var(--field); border-color: var(--line); }\n.choice-row .atlas-related { flex-wrap: nowrap; justify-content: flex-start; border: 0; background: transparent; padding-inline: 0; }\n.atlas-related small, .travel-line small { display: block; font-weight: 400; font-size: 12px; }\n.route-alert {\n  padding: 10px 12px;\n  text-align: left;\n  justify-content: flex-start;\n  white-space: pre-line;\n  border: 1px solid color-mix(in srgb, var(--mint) 32%, var(--line));\n  background: linear-gradient(100deg, #72c5a21a, transparent), var(--field);\n  color: var(--mint);\n  font-size: 13px;\n  line-height: 1.65;\n}\n#adventureNav { border: 1px solid var(--line); }\n#adventureNav button { min-height: 40px; }\n#adventureTools { container: travel / inline-size; background: linear-gradient(135deg, #ffce8209, transparent 55%), var(--card); }\n#adventureFilter { grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr); }\n@container travel (max-width: 350px) {\n  #adventureFilter { grid-template-columns: minmax(0, 1fr); }\n}\n#adventureBody { align-items: start; }\n.travel-card { min-width: 0; }\n.travel-card .heading { flex-wrap: wrap; }\n.travel-card .heading > small { font-size: 13px; }\n.travel-card > .link { margin: 0; padding: 2px 0; justify-self: start; text-align: left; }\n.travel-line { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 13px; padding-block: 3px; }\n.travel-line + .travel-line { border-top: 1px solid var(--line); padding-top: 8px; }\n.travel-line > * { min-width: 0; }\n.travel-line > :nth-child(2) { flex: none; max-width: 46%; text-align: right; }\n.travel-line small { margin-top: 2px; line-height: 1.6; }\n.travel-line .link, .ingredient .link { display: block; text-align: left; padding-inline: 0; margin-inline: 0; max-width: 100%; white-space: normal; }\n.travel-line > .link:nth-child(2) { text-align: right; max-width: 55%; }\n.travel-label { padding-inline: 4px; color: var(--gold); }\n@container atlas (min-width: 620px) {\n  #atlasLayout[data-detail] { grid-template-columns: minmax(264px, .91fr) minmax(0, 1.15fr); gap: 18px; }\n  #atlasLayout[data-detail] #atlasIndex { display: grid; }\n}\n@container shelf (max-width: 279px) {\n  .atlas-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }\n}\n@container shelf (min-width: 530px) {\n  .atlas-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; }\n  .item-tile { padding-block: 12px; }\n}\n@container atlas (max-width: 345px) {\n  .atlas-prices { grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: 8px; }\n  .atlas-prices > div:nth-child(3) { border-left: none; }\n}\n@container atlas (max-width: 300px) {\n  .atlas-hero, .atlas-formula, .atlas-relations { padding: 8px; }\n  .atlas-hero h2 { font-size: 15px; }\n  .recipe-flow { grid-template-columns: minmax(0, 1fr) 17px 40%; gap: 3px; }\n  .flow-inputs { gap: 4px; }\n  .item-tile { font-size: 12px; }\n  .flow-arrow { font-size: 17px; }\n}\n#guide .stack { gap: 10px; }\ndialog { padding: var(--pad); color: var(--ink); width: min(90vw, 430px); overflow: auto; font-size: 13px; }\ndialog .heading { margin-bottom: 12px; }\ndialog a { justify-content: center; min-height: 38px; }\ndialog::backdrop { background: #0e0914b0; }\n#picker[open] { display: grid; grid-template-rows: auto auto minmax(0, 1fr); max-height: min(85dvh, 660px); width: min(94vw, 460px); }\n#pickerList { min-height: 0; margin-top: 12px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; }\n#pickerMore { width: 100%; }\n#pickerList .choice:focus-visible { outline-offset: -2px; }\n#toast {\n  position: fixed;\n  z-index: 3;\n  bottom: 18px;\n  left: 50%;\n  transform: translateX(-50%);\n  width: max-content;\n  max-width: 90vw;\n  padding: 10px 16px;\n  border-radius: 10px;\n  box-shadow: 0 4px 20px #180f1fcc;\n  color: #2b2028;\n  background: #ffe5b6;\n  font-size: 13px;\n  font-weight: 600;\n  pointer-events: none;\n}\n@media (max-width: 340px) {\n  .bar, nav button { gap: 4px; }\n  h1 { font-size: 16px; }\n  .bar img { width: 26px; height: 26px; }\n  .metrics { gap: 5px; }\n  .metrics > div + div { padding-left: 6px; }\n  .metrics span { font-size: 11px; }\n  .scenery { padding-right: 27%; }\n  .scenery h2 { font-size: 19px; }\n  .price-row button { font-size: 13px; }\n  .material .heading { flex-wrap: wrap; }\n  .material .heading input { flex: 1; min-width: 74px; }\n  .material .heading select { width: 61px; }\n  .material strong { font-size: 12px; }\n  .stock-sources > div { padding: 7px; }\n}\n@media (max-width: 290px) {\n  nav button { flex-direction: column; gap: 2px; font-size: 12px; padding: 6px 0; }\n  .bar img { display: none; }\n  .metrics strong { font-size: 14px; }\n  .actions { flex-direction: column; align-items: stretch; }\n  .heading { flex-wrap: wrap; }\n}\n@media (prefers-reduced-motion: reduce) {\n  *, *::before { transition: none !important; }\n}\n:host {\n  position: fixed;\n  z-index: 2147483600;\n  inset: 0 0 auto auto;\n  width: 0;\n  height: 0;\n  isolation: isolate;\n  --wr-vh: 100vh;\n  --wr-y: 0px;\n  --edge: clamp(5px, 1.2vw, 14px);\n  --safe-top: max(var(--edge), env(safe-area-inset-top, 0px));\n  --safe-bottom: max(var(--edge), env(safe-area-inset-bottom, 0px));\n  --safe-left: max(var(--edge), env(safe-area-inset-left, 0px));\n  --safe-right: max(var(--edge), env(safe-area-inset-right, 0px));\n  --free-space: calc(var(--wr-vh) - var(--safe-top) - var(--safe-bottom));\n  --panel-width: min(402px, 100vw - var(--safe-left) - var(--safe-right));\n  --pad: clamp(12px, 4vw, 16px);\n  -webkit-text-size-adjust: 100%;\n  text-size-adjust: 100%;\n}\n@supports (height: 100dvh) { :host { --wr-vh: 100dvh; } }\n#wr-launcher, #wr-panel {\n  position: fixed;\n  right: var(--safe-right);\n  pointer-events: auto;\n  box-shadow: 0 12px 42px #0f081766, 0 3px 9px #120c1680;\n}\n:host([data-side=\"left\"]) :is(#wr-launcher, #wr-panel) { right: auto; left: var(--safe-left); }\n#wr-launcher {\n  top: clamp(var(--wr-y) + var(--safe-top) + 38px, var(--anchor, var(--wr-y) + var(--wr-vh) * .75), var(--wr-y) + var(--wr-vh) - var(--safe-bottom) - 38px);\n  transform: translateY(-50%);\n  touch-action: none;\n  -webkit-user-select: none;\n  user-select: none;\n  -webkit-touch-callout: none;\n  flex-direction: column;\n  padding: 9px 6px;\n  gap: 4px;\n  background: #302431;\n  border-color: #a57a50;\n  border-radius: 13px;\n  color: var(--gold);\n  font-size: 13px;\n  letter-spacing: 1px;\n  min-width: 46px;\n}\n#wr-launcher:hover { background: #50353d; border-color: var(--gold); }\n#wr-launcher img { width: 28px; height: 28px; image-rendering: pixelated; pointer-events: none; }\n#wr-panel {\n  top: calc(var(--wr-y) + var(--safe-top));\n  height: var(--free-space);\n  max-height: 870px;\n  width: var(--panel-width);\n  background: var(--bg);\n  overflow: hidden auto;\n  -webkit-user-select: text;\n  user-select: text;\n  overscroll-behavior: contain;\n  scrollbar-width: thin;\n  scrollbar-color: #6f5364 transparent;\n  scroll-padding-top: 115px;\n  border: 1px solid #79565a;\n  border-radius: 15px;\n}\n#wr-panel .bar { gap: 4px; }\n#wr-panel .icon-button { margin-right: -3px; }\n#wr-panel .bar img { margin-right: 4px; }\n#wr-panel main { padding-inline: 12px; }\n#wr-panel :is(input, select) { scroll-margin-top: 10px; }\n#wr-panel :is(button, .button, .switch) { touch-action: manipulation; }\n#wr-panel dialog {\n  max-height: var(--free-space);\n  top: var(--wr-y);\n  overscroll-behavior: contain;\n}\n#wr-panel #picker { max-height: min(var(--free-space), 660px); }\n#wr-panel #toast {\n  left: var(--toast-x, 50vw);\n  top: var(--toast-y, 75vh);\n  bottom: auto;\n  transform: translate(-50%, -100%);\n  max-width: calc(var(--panel-width) - 30px);\n}\n#wr-panel[data-wr-narrow] .bar { gap: 2px; padding-inline: 9px; }\n#wr-panel[data-wr-narrow] .bar img { display: none; }\n#wr-panel[data-wr-narrow] .bar h1 { font-size: 16px; letter-spacing: .03em; }\n#wr-panel[data-wr-narrow] .bar:has(#exitDemo:not([hidden])) #connection { display: none; }\n#wr-panel[data-wr-narrow] .material .heading { flex-wrap: wrap; }\n#wr-panel[data-wr-narrow] .material .heading input { flex: 1; min-width: 75px; }\n#wr-panel[data-wr-narrow] .material .heading strong { font-size: 12px; max-width: 40%; }\n#wr-panel[data-wr-narrow] .stock-sources > div { padding-inline: 7px; }\n#wr-panel[data-wr-narrow] nav button { font-size: 12px; }\n@media (pointer: coarse), (max-width: 700px), (max-height: 500px) {\n  #wr-panel :is(button, .button, .switch, summary) { min-height: 44px; }\n  #wr-panel .icon-button { width: 44px; margin-right: 0; }\n  #wr-panel .link { min-width: 44px; }\n  #wr-panel .bar { padding-block: 3px; }\n  #wr-panel :is(input:not([type=\"checkbox\"]), select) { font-size: 16px; min-height: 44px; padding-inline: 7px; }\n  #wr-panel .material select { width: 74px; padding-inline: 3px; }\n  #wr-panel .material .heading { gap: 4px; }\n  #wr-panel .switch input { flex-shrink: 0; }\n  #wr-panel nav button { min-height: 52px; }\n  #wr-panel .hint { font-size: 13px; }\n  #wr-panel .rank-card .actions { gap: 5px; }\n  #wr-panel .fields > label { min-width: 0; }\n}\n#wr-panel[data-wr-short] { scroll-padding-top: 92px; }\n#wr-panel[data-wr-short] .bar { padding-block: 0; }\n#wr-panel[data-wr-short] nav button { min-height: 44px; }\n#wr-panel[data-wr-short] nav svg { display: none; }\n#wr-panel[data-wr-tiny] { scroll-padding-top: 48px; }\n#wr-panel[data-wr-tiny] header { display: flex; align-items: center; }\n#wr-panel[data-wr-tiny] .bar { order: 1; padding: 0; }\n#wr-panel[data-wr-tiny] .bar > :not(#collapse) { display: none; }\n#wr-panel[data-wr-tiny] nav { flex: 1; padding: 0; gap: 0; }\n@media (max-width: 315px) {\n  #wr-panel .bar { flex-wrap: wrap; }\n  #wr-panel .status { white-space: normal; }\n}\n:host {\n  --bg: var(--ui-window, #291f28);\n  --card: var(--ui-block, #32252e);\n  --field: var(--ui-input, #1c141b);\n  --line: var(--ui-border, #59463f);\n  --ink: var(--ui-text, #f5e1c6);\n  --muted: var(--ui-text-soft, #c3ae98);\n  --gold: var(--ui-accent, #ddb96d);\n  --mint: var(--up, #b0e888);\n  --red: var(--bad-on-wood, #ff9876);\n  --wood: var(--ui-btn, #503c32);\n  --panel-width: min(522px, 100vw - var(--safe-left) - var(--safe-right));\n  font-family: Cubic11, \"Microsoft YaHei UI\", \"PingFang SC\", sans-serif;\n}\n:host([data-variant=\"native\"]) #wr-panel {\n  right: auto;\n  --panel-width: var(--board-width);\n  top: var(--board-top);\n  left: var(--board-left);\n  height: var(--board-height);\n  max-height: none;\n  border: 2px solid var(--line);\n  border-radius: 3px;\n  box-shadow: inset 0 0 0 1px #190f18, 0 5px 0 #170d14a8, 0 12px 50px #10091275;\n  scrollbar-color: var(--wood) var(--field);\n}\n:host([data-variant=\"native\"]) #wr-panel[data-wr-phone] {\n  border-radius: 0;\n  box-shadow: none;\n  padding-top: env(safe-area-inset-top, 0px);\n}\n#wr-panel[data-wr-phone] :is(.bar img, #wr-resize),\n#wr-panel:not([data-wr-phone]) #wr-back { display: none; }\n#wr-panel[data-wr-phone] #wr-back { margin: 0 6px 0 0; padding: 0; min-height: 44px; font-size: 15px; }\n#wr-panel:not([data-wr-phone]) .bar { cursor: move; user-select: none; touch-action: none; }\n#wr-panel .bar img { pointer-events: none; }\n#wr-panel #wr-reset { margin: 0; }\n#wr-resize {\n  position: fixed;\n  left: calc(var(--board-left) + var(--board-width) - 21px);\n  top: calc(var(--board-top) + var(--board-height) - 21px);\n  width: 19px;\n  height: 19px;\n  background: linear-gradient(135deg, transparent 55%, var(--gold) 56% 61%, transparent 62% 72%, var(--gold) 73% 78%, transparent 79%);\n  cursor: nwse-resize;\n  touch-action: none;\n}\n#wr-launcher { background: var(--card); border: 2px solid var(--wood); border-radius: 4px; }\n#wr-cover {\n  width: min(342px, 100vw - var(--safe-left) - var(--safe-right));\n  max-height: var(--free-space);\n  border: 2px solid var(--line);\n  overscroll-behavior: contain;\n  text-align: center;\n  font-size: 14px;\n}\n#wr-cover[open] { display: grid; gap: 10px; }\n#wr-cover .heading { margin: 0; }\n#wr-cover .hint { font-size: 13px; }\n#wr-cover .actions { gap: 6px; }\n#wr-cover button { min-height: 44px; padding-inline: 6px; touch-action: manipulation; }\n#wr-cover .primary { flex: 1.6; }\n#wr-cover .cover-frame {\n  position: relative;\n  width: min(100%, 242px, 44vh);\n  aspect-ratio: 1;\n  margin: auto;\n  overflow: hidden;\n  outline: 1px solid var(--line);\n  background: repeating-conic-gradient(#54404a 0 25%, #3d2d37 0 50%) 0 0 / calc(100% / 11) calc(100% / 11);\n}\n#wr-cover canvas { display: block; width: 100%; height: 100%; image-rendering: pixelated; }\n#wr-cover .cover-frame::after {\n  content: \"\";\n  position: absolute;\n  inset: calc(100% / 22) calc(200% / 22) calc(200% / 22) calc(100% / 22);\n  border-radius: 50%;\n  outline: 1px dashed var(--gold);\n  box-shadow: 0 0 0 140px #100a1599;\n}\n@media (max-height: 460px) and (min-width: 520px) {\n  #wr-cover:has(.cover-frame:not([hidden])) { width: min(548px, 94vw); grid-template-columns: min(38vw, 58vh, 220px) 1fr; align-items: center; }\n  #wr-cover .cover-frame { grid-column: 1; grid-row: 1 / span 4; width: 100%; }\n}\n#wr-panel main { max-width: 1040px; margin-inline: auto; container: pages / inline-size; }\n#wr-panel .bar { background: var(--card); padding-block: 4px; border-bottom: 1px solid var(--line); }\n#wr-panel h1 { color: var(--gold); font-size: 17px; }\n#wr-panel #collapse { color: var(--gold); }\n#wr-panel nav { background: var(--field); padding: 0; gap: 0; }\n#wr-panel nav button { min-height: 46px; flex-direction: row; gap: 6px; border-radius: 0; }\n#wr-panel nav button + button { border-left: 1px solid var(--line); }\n#wr-panel nav button[aria-selected=\"true\"] { background: var(--wood); color: var(--ink); }\n#wr-panel[data-wr-narrow] nav svg { display: none; }\n.card, .segmented, .stock-sources > div, .empty-note, dialog, #toast, button, .button,\ninput:not([type=\"checkbox\"]), select { border-radius: 2px; box-shadow: none; }\n.card, .switch + .switch, input:not([type=\"checkbox\"]), select { border-color: var(--line); }\n.stack, section { gap: 10px; }\n.stack.small-gap, .source { gap: 6px; }\n.source, .rank-card.winner, .results {\n  background: var(--card);\n  border-color: var(--wood);\n  box-shadow: inset 3px 0 var(--gold);\n}\nbutton:not(.rank-amount, .link, .icon-button, .shortcut, .primary, .choice, .leader, .offer, .item-tile, .atlas-related, .journal-tag, .route-alert, nav button, .segmented button, .price-row button) {\n  background: var(--wood);\n  color: var(--ink);\n  border-color: var(--line);\n  box-shadow: inset 0 1px #ffffff15, inset 0 -2px #170f1880;\n}\nbutton:not(.primary, :disabled):hover { background-color: var(--wood); filter: brightness(1.12); }\n.primary { color: #271822; background: var(--gold); border-color: var(--gold); }\n.segmented [aria-pressed=\"true\"] { background: var(--wood); color: var(--ink); }\n#wr-panel .pick-button[aria-pressed=\"true\"], #wr-panel #salePrices [aria-pressed=\"true\"] { color: var(--mint); border-color: currentColor; }\n.scenery { min-height: 96px; border-top: 2px solid var(--wood); }\n.scenery h2, .scenery .eyebrow { color: #ffe3b3; }\nprogress { border-radius: 1px; }\nprogress::-moz-progress-bar { background: var(--mint); }\n@container pages (min-width: 680px) {\n  section { grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; }\n  #watchPane > :is(#welcome, #overview), #planPane .source, #recipeCard, #batchEditor,\n  #salePane > :is(.source, .segmented, #bookCard), #worthPane > :last-child, #rankRows { grid-column: 1 / -1; }\n  #rankRows { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; }\n  #adventurePane > *, #routeAlert { grid-column: 1 / -1; }\n  #adventureBody { grid-template-columns: repeat(2, minmax(0, 1fr)); }\n  #adventureBody > :not(article), #adventureBody > :only-child { grid-column: 1 / -1; }\n  #rankPane > .hint, #rankMore, #rankRows .empty-note, #recipeRows .empty-note,\n  #rankPane:has(#skillLeaders[hidden]) > .source { grid-column: 1 / -1; }\n  #rankPane:has(#skillLeaders[hidden]) .fields { grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); }\n  .scenery { padding-block: 12px; }\n}",
"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAABqklEQVR42mNkwAHUJJT+MwwicOvFPUZs4kwMQxwMeQ+w4Eo2odrmg8qhqxkY/mNLTqNJaKABIzHJxkGMA84+8OoH1R3RUosoYGqaCRd+q6+eHC2FBmcphAvQOtkwaNkixJcjKbp2mGDSGk1CQ6IUolpSQQZIyYYogJSc1CNOjCahwVkKIVdY1AM/R2NgtCLDBVxmZWIV35M2HcGeyY5Qn044OX1edAjO5jVhxGrOaBIa0kkIOdlkHroAZ0+3M8CqBldyMjfGnlROnkWUhOYMP0ZLoaGVhMyNf2CNSlzJBkVv2Uw428gH0aaajiM5oZRaSEmrWgApTO9yIdQYf0OI7x9NQkOgFEJONsjJAxdATjbIAKWkwlHxVeNIfiju2XJytBQa/D0yp7kVWBWdwxF9xABcSQLZTGQ1xNj1Yf3+0SQ0OJOQQKAj2Qa9uXAPzhYxUCLbnLQiSzh7Vt/x0SQ0PJrTuJIHsjglyQk52ZCanEaT0KAqhf4oytPN4qpF0WTr7bJtG01CgycJMeCYZqVncsKVtNriliKKy/sPGUanWQd9Ehpd7DGahEgHANtakCKSj5PQAAAAAElFTkSuQmCC",
":host {\n  all: initial;\n  display: block;\n  box-sizing: border-box;\n  grid-column: 1 / -1;\n  flex: none;\n  align-self: stretch;\n  min-width: 0;\n  pointer-events: auto;\n  --wr-line: var(--ui-border, #59463f);\n  --wr-gold: var(--ui-accent, #ddb96d);\n  --wr-soft: var(--ui-text-soft, #c6af9d);\n  color: var(--ui-text, #f6dfc2);\n  font: 14px/1.35 Cubic11, \"Microsoft YaHei UI\", \"PingFang SC\", sans-serif;\n  font-variant-numeric: tabular-nums;\n  container: strip / inline-size;\n}\n[hidden] { display: none !important; }\ndiv {\n  display: flex;\n  align-items: stretch;\n  background: var(--ui-input, #1c141b);\n  border-bottom: 1px solid var(--wr-line);\n}\nbutton {\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  gap: 6px;\n  padding: 4px 10px;\n  min-width: 0;\n  min-height: 36px;\n  font: inherit;\n  color: inherit;\n  border: none;\n  background: transparent;\n  white-space: nowrap;\n  cursor: pointer;\n  -webkit-tap-highlight-color: transparent;\n  touch-action: manipulation;\n}\nbutton + button { border-left: 1px solid var(--wr-line); }\nbutton:disabled { opacity: .68; cursor: default; }\nbutton:focus-visible { outline: 2px solid var(--wr-gold); outline-offset: -2px; }\nbutton:not(:disabled):is(:hover, :focus-visible) { background: var(--ui-btn, #503c32); color: #fff3da; }\nbutton:active { filter: brightness(.85); }\n.home, .more { flex: none; color: var(--wr-gold); background: var(--ui-block, #32252e); }\n.home img { width: 21px; height: 21px; image-rendering: pixelated; pointer-events: none; }\n.more::after { content: \"\"; width: 5px; height: 5px; border: solid currentColor; border-width: 1px 1px 0 0; transform: rotate(45deg); }\n.metric { flex: 1 1 0; }\nspan { font-size: 13px; color: var(--wr-soft); }\nstrong { font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; }\n[data-tone=\"gold\"] strong { color: var(--wr-gold); }\n[data-tone=\"good\"] strong { color: var(--up, #b0e888); }\n[data-tone=\"warn\"] strong { color: var(--bad-on-wood, #ff9c79); }\n:host([data-location=\"hud\"]) div { border: 1px solid var(--wr-line); }\n:host([data-location=\"hud\"]) button { padding-inline: 6px; }\n:host([data-location=\"tabs\"]) {\n  flex: 1 1 0;\n  max-width: 76px;\n  min-width: 44px;\n  align-self: center;\n}\n:host([data-location=\"tabs\"]) div { background: transparent; border: none; }\n:host([data-location=\"tabs\"]) .home {\n  width: 100%;\n  min-height: 44px;\n  padding-inline: 0;\n  background: transparent;\n}\n:host([data-location=\"bank\"]) div { border-top: 1px solid var(--wr-line); border-bottom: none; }\n:host([data-location=\"bank\"]) .metric:first-child { flex-grow: 1.5; }\n@media (pointer: coarse) {\n  button { min-height: 44px; }\n}\n@container strip (max-width: 490px) {\n  button { min-height: 44px; padding-inline: 8px; gap: 4px; }\n  .metric { flex-direction: column; gap: 0; padding-inline: 3px; }\n  span { font-size: 12px; }\n  strong { font-size: 14px; max-width: 100%; }\n}\n@container strip (max-width: 359px) {\n  .home img { display: none; }\n  .home, .more { padding-inline: 7px; min-width: 44px; }\n  .more::after { display: none; }\n}\n@container strip (min-width: 64px) {\n  :host([data-location=\"tabs\"]) .home img { display: block; }\n}\n@container strip (max-width: 190px) {\n  :host([data-location=\"hud\"]) .home + .metric { display: none; }\n}\n@container strip (max-width: 126px) {\n  :host([data-location=\"hud\"]) .metric strong { display: none; }\n  :host([data-location=\"hud\"]) .metric span { color: inherit; font-size: 14px; }\n}\n@container strip (max-width: 91px) {\n  :host([data-location=\"hud\"]) .metric { display: none; }\n  :host([data-location=\"hud\"]) .home { flex: 1; }\n}\n:host([data-location=\"cover\"]) { width: 94px; align-self: center; }\n:host([data-location=\"cover\"]) div { border: 0; background: none; }\n:host([data-location=\"cover\"]) button {\n  width: 100%;\n  min-height: 44px;\n  padding: 4px;\n  gap: 0;\n  color: var(--wr-gold);\n  background: var(--ui-block, #352230);\n  border: 1px solid var(--wr-gold);\n  border-radius: 3px;\n  box-shadow: inset 0 -2px #140c1570;\n}\n:host([data-location=\"cover\"]) span { color: inherit; font: inherit; }\n@media (max-width: 680px), (max-height: 500px) {\n  :host([data-location=\"cover\"]) { width: 52px; }\n  :host([data-location=\"cover\"]) span { display: none; }\n}");

function parseValue(value, type = "decimal") {
  const raw = String(value ?? "").normalize("NFKC").trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw)) return null;
  const result = Number(raw.replaceAll(",", ""));
  if (!Number.isFinite(result) || result > Number.MAX_SAFE_INTEGER) return null;
  if (type === "count" && !Number.isSafeInteger(result)) return null;
  if (type === "money" && (/\.\d{3}/.test(raw) || !Number.isSafeInteger(Math.round(result * 100)))) return null;
  return result;
}

const count = value => parseValue(value, "count");
const cents = value => {
  const amount = parseValue(value, "money");
  return amount === null ? null : Math.round(amount * 100);
};
const silver = value => Number.isSafeInteger(value) ? value / 100 : null;

const levelCosts = [100];

function experienceTo(skill, goal) {
  if (!Number.isInteger(skill?.level) || skill.level < 1 || !Number.isFinite(skill.xp) || skill.xp < 0 ||
      !Number.isInteger(goal) || goal <= skill.level || goal > 200) return null;
  while (levelCosts.length < goal - 1) levelCosts.push(Math.round(levelCosts.at(-1) * 1.1));
  let required = -skill.xp;
  for (let level = skill.level; level < goal; level++) required += levelCosts[level - 1];
  return Math.max(0, required);
}

function merchantIncome(unit, quantity) {
  if (!(unit > 0 && Number.isSafeInteger(quantity) && quantity >= 0)) return null;
  const amount = unit * quantity;
  const payment = Math.floor(amount + 1e-9 + amount * 1e-15);
  return Number.isSafeInteger(payment) ? payment : null;
}

function estimatePlan(plan) {
  const target = count(plan.target);
  const owned = count(plan.owned);
  const missing = target !== null && owned !== null ? Math.max(0, target - owned) : null;
  const seconds = parseValue(plan.seconds);
  const perTurn = count(plan.perTurn);
  const byTurn = plan.mode === "turn";
  const rate = byTurn ? (seconds && perTurn ? 3600 * perTurn / seconds : null) : parseValue(plan.rate);
  const turns = byTurn && perTurn && missing != null ? Math.ceil(missing / perTurn) : null;
  let time = null;
  if (missing === 0) time = 0;
  else if (missing != null && rate > 0) time = byTurn ? turns * seconds : 3600 * missing / rate;
  const xpEach = byTurn && seconds ? parseValue(plan.xpEach) : null;
  const xpRate = xpEach ? xpEach * 3600 / seconds : parseValue(plan.xpRate);
  const xpNeed = parseValue(plan.xpNeed);
  const xp = xpEach && turns != null ? turns * xpEach : time != null && xpRate != null ? time * xpRate / 3600 : null;
  let upgrade = xpNeed === 0 ? 0 : null;
  if (xpNeed && xpRate) {
    upgrade = 3600 * xpNeed / xpRate;
    if (byTurn && seconds) {
      const cycles = upgrade / seconds;
      const nearest = Math.round(cycles);
      const aligned = nearest > 0 && Math.abs(cycles - nearest) <= Number.EPSILON * cycles * 2;
      upgrade = (aligned ? nearest : Math.ceil(cycles)) * seconds;
    }
  }
  return { missing, turns, rate, time, xp, upgrade };
}

function estimateBatch(batch) {
  const output = count(batch.output);
  const fee = cents(batch.fee);
  let total = fee;
  let purchase = 0;
  const rows = batch.materials.map(row => {
    const need = count(row.need);
    const have = count(row.have);
    const price = cents(row.price);
    const short = need && have != null ? Math.max(need - have, 0) : null;
    if (!need || price == null) total = null;
    else if (total != null) total += price * need;
    if (short == null || (short && price == null)) purchase = null;
    else if (purchase != null) purchase += price * short;
    return { short, price };
  });
  return {
    rows,
    total: silver(total),
    purchase: silver(purchase),
    unit: output && silver(total) != null ? silver(total) / output : null
  };
}

function estimateSale(sale) {
  const price = count(sale.price);
  const quantity = count(sale.quantity);
  const cost = cents(sale.cost);
  const merchant = sale.merchantRaw > 0 && Number.isFinite(sale.merchantRaw) ? sale.merchantRaw : parseValue(sale.merchant, "money");
  const minimum = Math.max(1, Math.ceil(merchant));
  let breakEven = null;
  if (quantity && cost != null) {
    const needed = Math.ceil(cost / 100);
    const minimumGross = Math.floor((needed - 1) * 100 / 97) + 1;
    breakEven = Math.max(minimum, Math.ceil(minimumGross / quantity));
  }
  const merchantNet = merchantIncome(merchant, quantity);
  const result = { minimum, breakEven, merchantNet, belowMinimum: price > 0 && price < minimum };
  if (!price || !quantity) return result;
  const gross = price * quantity;
  if (!Number.isSafeInteger(gross * 100)) return { ...result, overflow: true };
  const tax = Math.floor(gross * 3 / 100);
  const net = gross - tax;
  const profit = cost == null ? null : silver(net * 100 - cost);
  const versusMerchant = merchantNet == null ? null : net - merchantNet;
  return {
    ...result, gross, tax, net, profit, versusMerchant,
    unitProfit: profit != null ? profit / quantity : null,
    returnRate: cost && profit != null ? profit * 10000 / cost : null
  };
}


const gradeNames = ["普通", "优秀", "稀有", "史诗", "传说"];
const itemKey = item => JSON.stringify([item.name.trim(), item.rarity || "", Number(item.enhance || 0)]);
const toMoney = value => parseValue(value, "money");
const toCount = value => parseValue(value, "count");

function itemTitle(item) {
  const grade = gradeNames[item.rarity?.split("-")[1]];
  const level = item.enhance && !/^\d+重/.test(item.name) ? ` +${item.enhance}` : "";
  return item.name + level + (grade ? ` · ${grade}` : "");
}

function expired(quote, now = Date.now()) {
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

class PriceBook {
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

function evaluateWorth(snapshot, book, side) {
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

function workOption(selection) {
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

function optionKey(option) {
  if (option.code) return option.code;
  const key = item => itemKey({ ...item, rarity: item.rarity || "rarity-0" });
  return JSON.stringify([option.skill || "", option.activity || "", key(option), option.materials.map(key).sort()]);
}

function availableStock(stock) {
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

function stockTurns(option, owned) {
  if (!option.materials.length) return null;
  const counts = option.materials.map(row => {
    const quantity = owned(row);
    return quantity == null ? null : Math.floor(quantity / row.need);
  });
  return counts.includes(null) ? null : Math.min(...counts);
}

function makeBatch(option, turns, book, owned) {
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

function craftIndex(options) {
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

function evaluateOption(option, book, side, target, recipes) {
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
function gatheringIncome(options, book) {
  let best = 0;
  for (const option of options) {
    if (option.kind !== "采集" || option.locked) continue;
    const income = evaluateOption(option, book, "merchant").hourly;
    if (income > best) best = income;
  }
  return best > 0 ? Math.max(0.01, Math.round(best / 60 * 100) / 100) : null;
}

function rankExperience(result, income) {
  const { xpRate, experience, time, value } = result;
  const minutes = time / 60;
  const funding = value == null || !income ? null : Math.max(0, -value) / income;
  const adjusted = xpRate != null && funding != null ? experience / (minutes + funding) : null;
  return { ...result, experienceMode: true, income, funding, adjusted, score: income == null ? xpRate ?? null : adjusted };
}


const feeRates = [0.772, 1.588, 2.74, 5.47, 9.101, 17.323, 32.9137];
const gearStyles = {
  "copper-helm": "melee", "copper-mail": "melee", "copper-boots": "melee",
  "leather-cap": "ranged", "leather-armor": "ranged", "leather-boots": "ranged",
  "mage-hat": "magic", "mage-robe": "magic", "cloth-shoes": "magic"
};
const gearSlots = { main: "主手", off: "副手", head: "头部", body: "身体", feet: "足部", ring: "戒指", neck: "项链", mount: "坐骑" };
const gearLevels = [1, 15, 30, 45, 60, 75, 90, 100];
const gearJewels = {
  "copper-ring": ["ringAttack", [0.007, 0.01, 0.013, 0.017, 0.02, 0.023, 0.027]],
  "copper-necklace": ["pierce", [0.02, 0.03, 0.035, 0.045, 0.055, 0.065, 0.07]],
  "garnet-ring": ["move", [0.013, 0.019, 0.025, 0.031, 0.038, 0.044, 0.05]],
  "garnet-necklace": ["move", [0.008, 0.011, 0.015, 0.019, 0.023, 0.026, 0.03]]
};
const gearHours = [0.2, 0.3, 0.4, 0.5, 0.6, 2.5, 4.5, 7, 10, 14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52];
const gearStats = ["dps", "hit", "phys", "magicDef", "dodge", "pierce", "move", "ride"];
const gearTraitSlots = ["off", "head", "body", "feet", "ring"];
const gearDelta = (before, after, name) => Math.round((after[name] - before[name]) * 1e8) / 1e8;

function toolSeconds(option, bonus) {
  const speed = option.additive ? option.speedBase + bonus : option.speedBase * (1 + bonus);
  return Math.round((option.baseSeconds / speed - (option.adjustment ?? 0)) * 10) / 10;
}

function equipmentBoost(state, rules) {
  let boost = 0;
  for (const slot of state.boostSlots ?? []) {
    for (const effect of slot?.effects ?? []) if (effect.kind === "attack") boost = Math.max(boost, effect.amount ?? 0);
  }
  for (const buff of state.fight?.buffs ?? []) if (buff.buff === "attack") boost += buff.amount ?? 0;
  if (rules.mealTiers !== false && state.mealUntilMs >= state.nowMs) boost += state.mealAttack ?? 0;
  return boost;
}

function compatibleOff(main, off, rules) {
  if (!off) return true;
  if (off.def.offhand) return main?.def.weapon?.skill === off.def.offhand.skill;
  if (off.def.weapon) return rules.dualWield !== false && main?.dual && off.dual;
  return main?.def.hands !== 2;
}

function outfitStats(worn, levels, boost, rules) {
  const weapon = worn.main?.def.weapon ?? { skill: "melee", attack: 2, intervalMs: 2400 };
  const style = weapon.skill;
  const level = levels[style];
  const stats = { style, mixed: 0, phys: 0, magicDef: 0, hit: level, dodge: 0, pierce: 0, move: 0, ride: 0, ringAttack: 0 };
  const mainScale = worn.main?.scale ?? 1;
  let base = weapon.attack * mainScale;
  let damage = 1;
  let accuracy = 1;
  stats.hit += (weapon.hit ?? 0) * mainScale;
  for (const [slot, piece] of Object.entries(worn)) {
    if (!piece || !Object.hasOwn(gearSlots, slot)) continue;
    const { def, scale, type, tier } = piece;
    for (const stat of ["phys", "magicDef", "dodge", "hit"]) {
      const value = def[stat] ?? 0;
      stats[stat] += value < 0 ? value : value * scale;
    }
    if (rules.armorStylePenalty !== false && gearStyles[type] && gearStyles[type] !== style) stats.mixed++;
    if (gearTraitSlots.includes(slot)) {
      base += (def.flats?.[style + "-attack"] ?? 0) * scale;
      damage += (def.traits?.[style + "-damage"] ?? 0) + (def.traits?.["all-damage"] ?? 0);
      accuracy += def.traits?.[style + "-hit"] ?? 0;
    }
    if (rules.jewelryRoles !== false && gearJewels[type]) {
      const [stat, rates] = gearJewels[type];
      stats[stat] += (rates[tier - 1] ?? 0) * scale * 100;
    }
    if (slot === "mount") stats.ride = piece.ride;
  }
  const off = worn.off;
  const extra = !off || !compatibleOff(worn.main, off, rules) ? 0
    : off.def.weapon ? [0.09, 0.10, 0.11, 0.12, 0.13, 0.14, 0.15][off.tier - 1] ?? 0 : off.def.offhand?.bonus ?? 0;
  stats.hit *= accuracy;
  stats.penalty = stats.mixed * 8;
  stats.interval = weapon.intervalMs / 1000;
  const attack = rules.attackMultiplicative === false ? base + 1.5 * level : base * (1 + Math.min(level, 100) / 50);
  stats.attack = attack * (1 + boost + stats.ringAttack / 100) * (1 - stats.penalty / 100) * (1 + extra * (off?.scale ?? 1)) * damage;
  stats.dps = stats.attack / stats.interval;
  return stats;
}

function createEquipmentReader(content, labels) {
  let previous, previousKey, catalog;
  return function readGear(state, rules, library) {
    if (!library || !state.skills || (!state.equipment && !state.toolBelt)) return null;
    const levels = Object.fromEntries(Object.entries(state.skills).map(([skill, value]) => [skill, value?.level]));
    levels.combat = Math.max(...["melee", "ranged", "magic"].map(skill => levels[skill] ?? 0));
    const boost = equipmentBoost(state, rules);
    const flags = {
      gearRarityPct: rules.gearRarityPct ?? [0, 5, 10, 20, 30], gearEnhanceStep: rules.gearEnhanceStep ?? 0.02,
      dualWield: rules.dualWield, jewelryRoles: rules.jewelryRoles, armorStylePenalty: rules.armorStylePenalty,
      attackMultiplicative: rules.attackMultiplicative, enhanceCost: rules.enhanceCost, econStep: rules.econStep, enhanceOdds: rules.enhanceOdds
    };
    const key = JSON.stringify([levels, boost, flags, state.equipment, state.equipMeta, state.toolBelt, state.toolMeta, state.locks]);
    if (key === previousKey && catalog === library.byId) return previous;
    const entries = new Map();
    const slots = new Map();
    const current = {};
    function pieceOf(entry, item) {
      const rarity = Number(item.rarity?.split("-")[1] ?? 0);
      const enhance = item.enhance ?? 0;
      const scale = (1 + (flags.gearRarityPct[rarity] ?? 0) / 100) * (1 + enhance * flags.gearEnhanceStep);
      return { ...entry, item: { ...entry.item, rarity: "rarity-" + rarity, enhance }, scale };
    }
    for (const [id, item] of library.byId) {
      const def = content.items[id];
      if (!def || def.hidden || !Object.hasOwn(gearSlots, def.slot)) continue;
      const tool = def.tool?.skill;
      if (tool ? !state.toolBelt : !state.equipment) continue;
      const slot = tool ? "tool:" + tool : def.slot;
      const type = (def.base ?? def.shopOf ?? id).replace(/@shop$/, "");
      const skill = tool ?? def.weapon?.skill ?? def.offhand?.skill ?? def.style ?? "combat";
      const tier = def.tier ?? 1;
      const recipeId = def.shopOf ?? id;
      const recipe = content.recipes?.[recipeId];
      const required = def.rideId ? 1 : (tool && recipe?.level) || gearLevels[tier - 1] || 1;
      const level = levels[skill];
      const label = skill === "combat" ? "战斗" : labels.get("skill." + skill) ?? skill;
      const basis = recipe?.output === recipeId ? recipe.enhanceBasis : null;
      const modern = (rules.enhanceCost ?? "bulk-scroll") === "bulk-scroll" && (rules.econStep ?? 4) >= 4 && rules.enhanceOdds !== "legacy";
      const entry = {
        item, def, type, slot, skill, label, level, required, tier, dual: ["sword", "mace"].includes(type),
        ride: content.rides?.[def.rideId]?.speedPct ?? 0,
        basis: modern && basis?.hours > 0 && basis.bulk ? basis : null,
        scrollPrice: basis?.scroll && content.items[basis.scroll]?.price
      };
      entries.set(item.name, entry);
      slots.set(slot, tool ? label + "工具" : gearSlots[slot]);
      if ((tool ? state.toolBelt[tool] : state.equipment[slot]) === id) {
        const meta = (tool ? state.toolMeta?.[tool] : state.equipMeta?.[slot]) ?? {};
        const piece = pieceOf(entry, { rarity: "rarity-" + (meta.rarity ?? 0), enhance: meta.enhance ?? 0 });
        piece.locked = state.locks?.[id + "#" + (meta.rarity ?? 0) + (meta.enhance ? "+" + meta.enhance : "")] === true;
        current[slot] = piece;
      }
    }
    if (state.equipment?.off && !current.off) {
      const item = library.byId.get(state.equipment.off);
      const entry = entries.get(item?.name);
      if (entry?.dual) {
        const meta = state.equipMeta?.off ?? {};
        current.off = pieceOf(entry, { rarity: "rarity-" + (meta.rarity ?? 0), enhance: meta.enhance ?? 0 });
      }
    }
    const beforeFight = outfitStats(current, levels, boost, flags);
    const cache = new Map();
    function compare(item, targetSlot) {
      const entry = entries.get(item?.name);
      if (!entry) return null;
      const slot = targetSlot ?? entry.slot;
      if (slot !== entry.slot && !(slot === "off" && entry.dual && flags.dualWield !== false)) return null;
      const key = slot + itemKey(item);
      if (cache.has(key)) return cache.get(key);
      const piece = pieceOf(entry, item);
      const prior = current[slot];
      const locked = !entry.level ? "等级未知" : entry.level < entry.required ? entry.label + "需 " + entry.required + " 级" : "";
      const removed = slot === "main" && !compatibleOff(piece, current.off, flags);
      const conflict = slot === "off" && !compatibleOff(current.main, piece, flags);
      const toolStats = part => ({
        speed: (part?.def.tool?.bonus ?? 0) * (part?.scale ?? 1) * 100,
        yield: (part?.def.tool?.yieldBonus ?? 0) * (part?.scale ?? 1) * 100
      });
      const before = entry.def.tool ? toolStats(prior) : beforeFight;
      const after = entry.def.tool ? toolStats(piece) : outfitStats({ ...current, [slot]: piece, ...(removed && { off: null }) }, levels, boost, flags);
      const stats = entry.def.tool ? ["speed", "yield"] : gearStats;
      const changes = Object.fromEntries(stats.map(name => [name, gearDelta(before, after, name)]));
      const gains = Object.values(changes).some(value => value > 0);
      const losses = Object.values(changes).some(value => value < 0);
      const different = slot === "main" && !!prior && before.style !== after.style;
      const badge = locked ? (entry.level ? "locked" : "") : conflict || different || removed || (gains && losses) ? "trade" : gains ? "up" : "";
      const result = {
        slot, prior, piece, before, after, changes, badge, different, removed, locked,
        reason: locked || (conflict ? "与主手不兼容" : ""),
        percent: before.dps > 0 && Number.isFinite(after.dps) ? (after.dps / before.dps - 1) * 100 : null
      };
      cache.set(key, result);
      return result;
    }
    previousKey = key;
    catalog = library.byId;
    previous = { entries, slots, current, compare, dual: flags.dualWield !== false };
    return previous;
  };
}

function enhanceEstimate(piece, from, to, byId) {
  const { basis, tier, scrollPrice } = piece;
  if (!basis || !(from >= 0 && from < to && to <= gearHours.length) || !(tier > 0)) return null;
  const rates = new Map();
  let fees = 0, attempts = 0, priorFees = 0, priorAttempts = 0;
  function consume(id, need) {
    rates.set(id, (rates.get(id) ?? 0) + need);
  }
  const prior = new Map();
  for (let level = 1; level <= to; level++) {
    const hours = gearHours[level - 1];
    const chance = 0.95 * Math.exp(-0.05 * (level - 1));
    const amount = count => Math.max(1, Math.ceil(count * hours / 2 / basis.hours - 1e-9));
    let fee = Math.ceil(hours * (feeRates[Math.min(tier, 7) - 1] * 3600) / 2);
    for (const [id, count] of Object.entries(basis.bulk)) consume(id, amount(count));
    if (basis.boss) consume(basis.boss, 1);
    if (basis.scroll && basis.scrollBasis > 0) {
      if (!Number.isFinite(scrollPrice)) return null;
      fee += amount(basis.scrollBasis) * scrollPrice;
    }
    fees = (fees + fee) / chance;
    attempts = (attempts + 1) / chance;
    for (const [id, quantity] of rates) rates.set(id, quantity / chance);
    if (level === from) {
      priorFees = fees;
      priorAttempts = attempts;
      for (const [id, quantity] of rates) prior.set(id, quantity);
    }
  }
  const materials = [];
  for (const [id, quantity] of rates) {
    const item = byId.get(id);
    if (!item) return null;
    materials.push({ ...item, need: quantity - (prior.get(id) ?? 0) });
  }
  return { fees: fees - priorFees, attempts: attempts - priorAttempts, materials };
}

function priceRoute(name, items, fees, upgrade, book) {
  const lines = new Map();
  for (const item of [...items, ...(upgrade?.materials ?? [])]) {
    const key = itemKey(item);
    if (lines.has(key)) lines.get(key).need += item.need;
    else lines.set(key, { item, need: item.need });
  }
  let total = fees + (upgrade?.fees ?? 0);
  const missing = [], short = [], pending = [];
  for (const line of lines.values()) {
    const { item, need } = line;
    const ask = item.tradable !== false && book.lookup(item)?.ask;
    line.price = ask?.price ?? null;
    if (!line.price) missing.push(item.name);
    else {
      total += line.price * need;
      if ((ask.quantity ?? ask.volume ?? Infinity) < need - 1e-8) short.push(item.name);
      else if (ask.quantity == null && need > 1) pending.push(item.name);
    }
  }
  const cost = missing.length || !Number.isSafeInteger(Math.ceil(total)) ? null : total;
  return { name, lines: [...lines.values()], fees: fees + (upgrade?.fees ?? 0), attempts: upgrade?.attempts, missing, short, pending, cost };
}

function gearRoutes(change, starts, library, recipes, book) {
  const { piece } = change;
  const target = piece.item;
  const routes = [];
  const unavailable = new Set();
  const options = recipes.get(target.name) ?? [];
  for (const { item, source } of starts) {
    if (item.enhance > target.enhance || item.rarity !== target.rarity || item.name !== target.name) continue;
    const upgrading = item.enhance < target.enhance;
    const upgrade = upgrading && enhanceEstimate(piece, item.enhance, target.enhance, library.byId);
    if (upgrading && !upgrade) {
      unavailable.add("无适用强化规则");
      continue;
    }
    const suffix = upgrading ? " +" + item.enhance + " 再强化" : "";
    if (source) routes.push(priceRoute(source + suffix, [], 0, upgrade, book));
    if (item.tradable !== false) routes.push(priceRoute((upgrading ? "买底装" : "买成品") + suffix, [{ ...item, need: 1 }], 0, upgrade, book));
    if (item.enhance !== 0) continue;
    if (item.rarity !== "rarity-0" && options.length) unavailable.add("不按普通配方估高品级");
    else for (const option of options) {
      if (option.locked) unavailable.add(option.skill + " · " + option.locked);
      else if (option.output === 1) routes.push(priceRoute(upgrading ? "自制再强化" : "自制", option.materials, option.fee ?? 0, upgrade, book));
    }
  }
  routes.sort((first, second) => (first.cost ?? Infinity) - (second.cost ?? Infinity));
  const best = routes.find(route => route.cost != null && !route.short.length);
  return { best, routes, unavailable: [...unavailable] };
}

function gearCandidates({ gear, slot, library, stock, owned, book, prices, enhance }) {
  const recipes = new Map();
  for (const option of library.options) {
    if (option.kind !== "制作" || !gear.entries.has(option.name)) continue;
    if (!recipes.has(option.name)) recipes.set(option.name, []);
    recipes.get(option.name).push(option);
  }
  const groups = new Map();
  const prior = gear.current[slot];
  function add(item, source = "") {
    const entry = gear.entries.get(item?.name);
    if (!entry || (slot !== entry.slot && !(slot === "off" && entry.dual && gear.dual))) return;
    const rarity = item.rarity || "rarity-0";
    const base = { ...entry.item, rarity, enhance: 0 };
    const key = itemKey(base);
    if (!groups.has(key)) groups.set(key, new Map([[0, { item: base, source: "" }]]));
    const variants = groups.get(key);
    const level = item.enhance ?? 0;
    if (source || !variants.has(level)) variants.set(level, { item: { ...base, enhance: level }, source });
  }
  for (const entry of gear.entries.values()) if (entry.item.tradable !== false || recipes.has(entry.item.name)) add(entry.item);
  for (const quote of book.all()) if (!expired(quote) && quote.ask) add(quote);
  for (const source of ["bag", "bank"]) {
    for (const item of stock.sources[source]?.items ?? []) if (!item.locked && owned(item) > 0) add(item, "用库存");
  }
  if (prior) {
    add(prior.item, prior.locked ? "" : "用已穿");
    if (prior.basis && prior.item.enhance < 20) add({ ...prior.item, enhance: prior.item.enhance + 1 });
  }
  const result = [];
  for (const variants of groups.values()) {
    const levels = enhance == null ? [...variants.keys()] : [enhance];
    for (const level of levels) {
      const candidate = { ...variants.get(0).item, enhance: level };
      if (prior && itemKey(candidate) === itemKey(prior.item)) continue;
      const change = gear.compare(candidate, slot);
      if (!change) continue;
      const starts = [...variants.values()];
      if (!variants.has(level)) starts.push({ item: candidate });
      const routes = gearRoutes(change, starts, library, recipes, prices);
      result.push({ ...change, ...routes, item: candidate });
    }
  }
  return result;
}

function toolReturn(change, option, book, side, cost) {
  if (!option || option.locked || option.skillId !== change.piece.skill || !change.piece.def.tool || change.reason) return null;
  const seconds = toolSeconds(option, change.after.speed / 100);
  if (!(seconds > 0 && option.seconds > 0)) return null;
  const extra = stats => option.yieldEligible ? Math.min(1, Math.max(0, (stats.yield ?? 0) / 100)) : 0;
  const before = evaluateOption({ ...option, expectedExtra: extra(change.before) }, book, side);
  const after = evaluateOption({ ...option, seconds, expectedExtra: extra(change.after) }, book, side);
  const notes = new Set([...before.missing, ...after.missing]);
  const capped = side === "bid" && [before, after].some(row => row.sales?.some(sale => sale.atBid != null && sale.atBid < sale.quantity));
  if (capped) notes.add("右一不足一小时产量");
  if (change.after.yield || change.before.yield) notes.add(option.yieldEligible ? "含额外产量期望" : "该项目不享受额外产量");
  const priced = row => row.profit != null && row.missing.every(note => note.endsWith("左一量待核"));
  const income = priced(before) && priced(after) ? after.profit - before.profit : null;
  const hours = cost == null || income == null || income <= 0 || capped ? null : cost / income;
  return { seconds, before, after, income, hours, notes: [...notes] };
}

function rankGear(candidates, { metric, order, budget, all, search }) {
  const results = [];
  for (const row of candidates) {
    if (search && !itemTitle(row.item).toLowerCase().includes(search.toLowerCase())) continue;
    const gain = row.changes[metric];
    const eligible = gain > 0 && !row.reason && !row.different;
    const cost = row.best?.cost;
    if (!all && !eligible) continue;
    if (budget != null && (cost == null || cost > budget)) continue;
    const value = !eligible || cost == null ? null : cost === 0 ? Infinity : gain * 1000 / cost;
    const score = value == null ? null : order === "power" ? gain : order === "price" ? -cost :
      order === "return" ? (row.payback?.hours != null ? -row.payback.hours : null) : value;
    results.push({ ...row, gain, value, score });
  }
  return results.sort((first, second) => Number(first.score == null) - Number(second.score == null) ||
    second.score - first.score || Number(!!first.reason) - Number(!!second.reason) ||
    second.gain - first.gain || (first.best?.cost ?? Infinity) - (second.best?.cost ?? Infinity) ||
    first.item.name.localeCompare(second.item.name, "zh-CN"));
}


function saleAdvice(quote, quantity, tradable = true) {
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

function bankSuggestions(stock, adviser, library, book) {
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

function clanBudget(rows, library, book, balance) {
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


let toastTimer;

const root = platform.root;
const stepSize = 10;
const byId = id => root.getElementById(id);
const all = selector => Array.from(root.querySelectorAll(selector));
const formatter = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
const fmt = value => Number.isFinite(value) ? formatter.format(value) : "—";
const signed = value => (value > 0 ? "+" : "") + fmt(value);
const tone = value => value > 0 ? "good" : value < 0 ? "warn" : "";
const pad = value => String(value).padStart(2, "0");
const fieldNumber = value => Number.isFinite(value) ? String(Number(value.toFixed(4))) : "";
function put(id, value, color = "") {
  const node = byId(id);
  if (node.textContent !== value) node.textContent = value;
  if (node.dataset.tone !== color) node.dataset.tone = color;
}

function toast(message) {
  clearTimeout(toastTimer);
  put("toast", message);
  byId("toast").hidden = false;
  toastTimer = setTimeout(() => { byId("toast").hidden = true; }, 2400);
}

function duration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds === 0) return "0 秒";
  if (seconds > 86400 * 9999) return "超过 9999 天";
  const total = Math.ceil(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor(total / 3600) % 24;
  const minutes = Math.floor(total / 60) % 60;
  if (days) return `${days} 天 ${hours} 时 ${minutes} 分`;
  if (hours) return `${hours} 时 ${minutes} 分`;
  return (minutes ? `${minutes} 分 ` : "") + `${total % 60} 秒`;
}

function validate(input) {
  if (!input.dataset.type) return;
  const value = parseValue(input.value, input.dataset.type);
  const invalid = input.value !== "" && (value == null || (input.hasAttribute("data-positive") && !value));
  input.setAttribute("aria-invalid", String(invalid));
  const hint = { money: "金额最多两位小数", count: "数量须为整数", decimal: "请填写有效数字" };
  input.title = invalid ? hint[input.dataset.type] + (input.hasAttribute("data-positive") ? "，须大于 0" : "，不能为负") : "";
}

function element(tag, content, className = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content != null) node.textContent = content;
  return node;
}

function action(label, onClick, className = "link") {
  const button = element("button", label, className);
  button.addEventListener("click", onClick);
  return button;
}

function markItem(node, item) {
  if (!item?.name) return node;
  node.dataset.wrItem = item.name;
  node.dataset.wrGrade = item.rarity || "rarity-0";
  node.dataset.wrEnhance = String(item.enhance || 0);
  return node;
}

function setChoices(select, choices, selected) {
  if (select.options.length !== choices.length || choices.some(([value, label], index) =>
      select.options[index].value !== value || select.options[index].text !== label)) {
    select.replaceChildren(...choices.map(([value, label]) => new Option(label, value)));
  }
  const value = choices.some(([value]) => value === selected) ? selected : choices[0]?.[0] ?? "";
  if (select.value !== value) select.value = value;
  return value;
}

function paintRows(section, rows, limit, render, empty) {
  const nodes = rows.slice(0, limit).map(render);
  if (!nodes.length) nodes.push(element("p", empty, "empty-note"));
  byId(section + "Rows").replaceChildren(...nodes);
  const more = byId(section + "More");
  more.hidden = rows.length <= limit;
  if (!more.hidden) more.textContent = `显示更多 · 还有 ${rows.length - limit} 种`;
}

function pressGroup(attribute, current) {
  for (const button of all(`[data-${attribute}]`)) {
    button.setAttribute("aria-pressed", String(button.getAttribute("data-" + attribute) === current));
  }
}

const residentGuide = [
  {id: "guide",name: "莉雅",where: "曦望城",role: "",type: "item",reward: "5×面包",keepsake: "路牌的木片",treat: "鳟鱼",likes: {"面包":2,"药草补剂":2,"熏鲑鱼":2,"行脚兔肉干":3},avoid: ["枯木芯","铁大盾"],line: [["kill",30,"史莱姆"],["hand",30,"松木板"]],romance: [["hand",10,"烤鳟鱼"],["kill",90,"野猪"],["talk",1,"告白"]],lunch: "面包"},
  {id: "mushroom",name: "茉菈",where: "蕨荫村",role: "药店 / 采药",type: "speed",reward: "采药速度+2%",keepsake: "封好的药瓶",treat: "甘草",likes: {"甘草":2,"药草补剂":2,"钟兰":2,"环纹菇":2,"铁研杵":3},avoid: ["烬铁矿","铁斧"],line: [["gather",80,"甘草"],["hand",30,"药草补剂"]],romance: [["hand",10,"药草补剂"],["gather",240,"甘草"],["talk",1,"告白"]],lunch: "药草补剂"},
  {id: "raven",name: "夜翎",where: "风车驿",role: "",type: "recipe",reward: "风语药水",keepsake: "商路通行印",treat: "铜矿",likes: {"铜锭":2,"巨鸟翎":2,"风暴羽":3,"银戒指":4},avoid: ["凝胶","稻草人"],line: [["hand",10,"干肉"],["kill",90,"针口"]],romance: [["hand",10,"巨鸟翎"],["craft",120,"药草补剂"],["talk",1,"告白"]],lunch: "干肉"},
  {id: "bear",name: "赫娜",where: "霜炉堡",role: "铁匠铺",type: "recipe",reward: "炉心热饮",keepsake: "炉心的余烬",treat: "松木板",likes: {"铁锭":2,"银锭":3,"星铁锭":3,"铁锻锤":3,"烬铁锭":4},avoid: ["恒冰块","蕨纹法袍"],line: [["hand",10,"银锭"],["craft",120,"星铁锭"]],romance: [["hand",10,"银矿"],["kill",90,"雪剑齿虎"],["talk",1,"告白"]],lunch: "炖兔肉"},
  {id: "crystal",name: "希尔瓦",where: "星湖台",role: "附魔",type: "item",reward: "3×星苔",keepsake: "手记的一页",treat: "星苔",likes: {"星尘":3,"星龟之核":4,"月长石坠链":5,"星龟遗物":5},avoid: ["烬铁锭","铁灯柱"],line: [["hand",10,"星尘"],["kill",90,"星灵"]],romance: [["hand",10,"晶木板"],["kill",90,"厚头龙"],["talk",1,"告白"]],lunch: "魔力药水"},
  {id: "stone",name: "格伦",where: "骨巷",role: "采矿",type: "speed",reward: "采矿速度+2%",keepsake: "三号坑的矿灯",treat: "铁矿",likes: {"铁矿":2,"银矿":2,"骨蝎尾针":2,"铁镐":3},avoid: ["布匹","丝绸","蕨纹布鞋"],line: [["gather",80,"银矿"],["kill",90,"骨蝎"]],romance: [["hand",10,"干肉"],["gather",240,"星铁矿"],["talk",1,"告白"]],lunch: "烤鳟鱼"},
  {id: "moth",name: "绮丝",where: "冠岳城",role: "裁缝",type: "recipe",reward: "花蜜露",keepsake: "试缝的第一个袖口",treat: "巨蛛丝",likes: {"钟兰":2,"丝绸":2,"树丝":3,"银针":4},avoid: ["龙影余烬","铁甲"],line: [["hand",10,"巨蛛丝"],["craft",120,"丝绸"]],romance: [["hand",10,"炖沼鳗"],["gather",240,"钟兰"],["talk",1,"告白"]],lunch: "药草补剂"},
  {id: "scholar",name: "瑟兰",where: "晶塔城",role: "魔法",type: "recipe",reward: "夜读茶",keepsake: "写满批注的讲义",treat: "皮纸",likes: {"皮纸":2,"星尘":3,"橡木法杖":4},avoid: ["磁虫甲","铁锤"],line: [["kill",30,"星灵"],["craft",120,"星铁印灵息卷轴"]],romance: [["hand",10,"冰鳕浓汤"],["kill",90,"磁虫"],["talk",1,"告白"]],lunch: "炖兔肉"},
  {id: "lynx",name: "岚歌",where: "鸦隘村",role: "远程",type: "recipe",reward: "隘口烤肉串",keepsake: "靶心上的第一支箭",treat: "硬骨刺",likes: {"硬骨刺":2,"巨鸟翎":2,"熏鲑鱼":2,"橡木弓":4},avoid: ["药草补剂","橡木弩"],line: [["kill",30,"巨鸟幼雏"],["kill",90,"石像鬼"]],romance: [["hand",10,"鹿皮"],["gather",240,"橡木"],["talk",1,"告白"]],lunch: "熏鲑鱼"},
  {id: "fox",name: "秋狩",where: "落叶屯",role: "狩猎",type: "speed",reward: "狩猎速度+2%",keepsake: "断掉的旧獠牙项链",treat: "生鹿肉",likes: {"生鹿肉":2,"兔肉":2,"野猪獠牙":2,"铁猎刀":3},avoid: ["干肉","铁靴"],line: [["gather",80,"鹿皮"],["gather",240,"霜狐生皮"]],romance: [["hand",10,"野猪獠牙"],["kill",90,"枯萎兽"],["talk",1,"告白"]],lunch: "烤鳟鱼"},
  {id: "hedgehog",name: "栗娜",where: "蕈环",role: "",type: "recipe",reward: "蕈环炖菇",keepsake: "数到一半的菇圈记事本",treat: "环纹菇",likes: {"蕨根":2,"环纹菇":2,"鹿肉派":3,"铁药镰":3},avoid: ["枯木芯","铁靴"],line: [["gather",80,"环纹菇"],["kill",90,"枯木精"]],romance: [["hand",10,"熏鲑鱼"],["kill",90,"巨蜘蛛"],["talk",1,"告白"]],lunch: "熏鲑鱼"},
  {id: "axolotl",name: "漪萝",where: "浮叶塘",role: "药剂摊",type: "item",reward: "5×钟兰疗伤药",keepsake: "池边插的第一块告示牌",treat: "钟兰",likes: {"钟兰":2,"蕨根魔药":3,"炙岩羊腿":3},avoid: ["龙影余烬","烈焰兔肉串"],line: [["gather",80,"钟兰"],["craft",120,"钟兰疗伤药"]],romance: [["hand",10,"炖沼鳗"],["gather",240,"柳木"],["talk",1,"告白"]],lunch: "炖沼鳗"},
  {id: "innkeeper",name: "灯璃",where: "曦望城",role: "酒馆",type: "item",reward: "10×炖兔肉",keepsake: "酒馆后门的铜钥匙",treat: "面包",likes: {"兔肉":2,"生鹿肉":2,"岩羊肉":2,"炖兔肉":2,"长椅":5},avoid: ["旧布","铁长枪"],line: [["hand",10,"兔肉"],["kill",90,"骷髅"]],romance: [["hand",10,"烤鳟鱼"],["gather",240,"松木"],["talk",1,"告白"]],lunch: "干肉"},
  {id: "cat",name: "白榛",where: "晶塔城",role: "",type: "recipe",reward: "灯下鱼粥",keepsake: "写着你名字的借阅卡",treat: "皮纸",likes: {"皮纸":2,"熏鲑鱼":2,"冰鳕":2,"铁印灵息卷轴":3},avoid: ["凝胶","营火"],line: [["gather",80,"星苔"],["craft",120,"晶木板"]],romance: [["hand",10,"冰鳕"],["kill",90,"霜灵"],["talk",1,"告白"]],lunch: "熏鲑鱼"},
  {id: "captain",name: "铎恩",where: "冠岳城",role: "",type: "recipe",reward: "卫队口粮",keepsake: "磨得发亮的卫队徽章",treat: "铁矿",likes: {"铁锭":2,"银锭":3,"星铁锭":3,"铁大盾":4},avoid: ["沼鬼残魂","帐篷"],line: [["kill",30,"冻甲蟹"],["kill",90,"霜魂猎手"]],romance: [["hand",10,"炖沼鳗"],["kill",90,"巨跳蚤"],["talk",1,"告白"]],lunch: "干肉"},
  {id: "gem",name: "红琉",where: "曜岩村",role: "宝石店",type: "recipe",reward: "火晶药露",keepsake: "一小颗打磨过的红宝石",treat: "烬铁矿",likes: {"石榴石":3,"骨冠晶石":3,"烬铁矿":3,"紫水晶坠链":4,"红宝石":4},avoid: ["霜灵精华","铁戒指"],line: [["gather",80,"烬铁矿"],["kill",90,"熔岩虫"]],romance: [["hand",10,"熔岩鱼"],["gather",240,"火莲"],["talk",1,"告白"]],lunch: "炖沼鳗"},
  {id: "frog",name: "娜娃",where: "钟鸣栈桥",role: "渡口杂货",type: "recipe",reward: "渡口鱼汤",keepsake: "渡口的船票",treat: "鳟鱼",likes: {"鳟鱼":2,"鲑鱼":2,"烤鳟鱼":2,"铁钓竿":3},avoid: ["干肉","铁甲"],line: [["hand",10,"鳟鱼"],["kill",90,"钟灵"]]},
  {id: "lizard",name: "奥希婆婆",where: "烬口",role: "炼金",type: "recipe",reward: "灰烬浓药",keepsake: "蜕下的旧鳞",treat: "甘草",likes: {"魔力药水":2,"龙影余烬":2,"烈焰兔肉串":3,"火莲":3},avoid: ["恒冰块","霜灵精华"],line: [["hand",10,"魔力药水"],["kill",90,"灰烬骑士"]]},
  {id: "veteran",name: "塞恩",where: "曦望城",role: "近战",type: "recipe",reward: "老兵口粮",keepsake: "褪色的军牌",treat: "干肉",likes: {"干肉":2,"硬皮":2,"铁锭":2,"铁小盾":4},avoid: ["凝胶","蕨纹法师帽"],line: [["kill",30,"灰狼"],["kill",90,"野猪"]]},
  {id: "frog-elder",name: "咕隆长老",where: "钟鸣栈桥",role: "",type: "item",reward: "10×鳟鱼",keepsake: "清水的钟片",treat: "鳟鱼",likes: {"鳟鱼":2,"钟灵碎片":2,"晨露鳟鱼粥":3},avoid: ["烬铁矿","营火"],line: [["hand",10,"钟灵碎片"],["kill",90,"沼鬼"]]},
  {id: "bear-merchant",name: "巴尔托",where: "曦望城",role: "综合商行",type: "recipe",reward: "行商干粮",keepsake: "货单的副本",treat: "面包",likes: {"面包":2,"丝绸":2,"银锭":3,"银项链":4},avoid: ["旧布","小广告牌"],line: [["hand",10,"铜锭"],["hand",30,"布匹"]]},
  {id: "dwarf",name: "朵拉",where: "骨巷",role: "锻造",type: "speed",reward: "锻造速度+2%",keepsake: "磨亮的锤柄",treat: "铜矿",likes: {"铜矿":2,"铁矿":2,"银矿":2,"星铁矿":2,"铁战锤":4},avoid: ["布匹","丝绸","旧布","蕨纹法袍"],line: [["craft",40,"铜锭"],["craft",120,"铁锭"]]},
  {id: "goblin",name: "锡克",where: "曦望城",role: "",type: "item",reward: "10×铜矿",keepsake: "第一枚会动的齿轮",treat: "铁矿",likes: {"铜矿":2,"铁锭":2,"磁虫甲":3,"铁锯":3},avoid: ["面包","营火"],line: [["hand",10,"铜矿"],["hand",30,"铁锭"]]},
  {id: "vole",name: "麦婶",where: "麦乡",role: "烹饪",type: "speed",reward: "烹饪速度+2%",keepsake: "常用的汤碗",treat: "烤鳟鱼",likes: {"面包":2,"烤鳟鱼":2,"炖兔肉":2,"铁锅铲":3},avoid: ["凝胶","铁巨剑"],line: [["craft",40,"烤鳟鱼"],["craft",120,"炖兔肉"]]},
  {id: "sprite",name: "小伞",where: "蕨荫村",role: "",type: "item",reward: "10×甘草",keepsake: "夹进书页的甘草叶",treat: "甘草",likes: {"甘草":2,"旧布":2,"钟兰":2,"花圃":5},avoid: ["枯木芯","铁剑"],line: [["hand",10,"旧布"],["hand",30,"甘草"]]},
  {id: "suman",name: "苏蔓",where: "曦望城",role: "",type: "speed",reward: "裁缝速度+2%",keepsake: "剪羊毛的旧剪刀",treat: "布匹",likes: {"甘草":2,"布匹":2,"铁针":3},avoid: ["狼皮","铁猎刀"],line: [["hand",10,"甘草"],["craft",120,"皮纸"]]},
  {id: "otter",name: "荻娘",where: "芦鸣滩",role: "钓鱼",type: "item",reward: "10×沼鳗",keepsake: "补好的第一张渔网",treat: "鳟鱼",likes: {"鳟鱼":2,"鲑鱼":2,"沼鳗":2,"冰鳕":2,"铁钓竿":3},avoid: ["沼鬼残魂","铁盔"],line: [["gather",80,"沼鳗"],["kill",90,"沼鬼"]]},
  {id: "treant",name: "苔苔",where: "苔屋",role: "木工",type: "speed",reward: "木工速度+2%",keepsake: "一起刨的第一块柳木板",treat: "柳木",likes: {"柳木":2,"星苔":2,"长椅":5},avoid: ["焦木","焦木板","铁斧"],line: [["gather",80,"柳木"],["craft",120,"柳木板"]]},
  {id: "deer",name: "岳衡",where: "雪杉屯",role: "伐木",type: "item",reward: "10×晶木",keepsake: "一起种下的第一棵雪杉苗",treat: "橡木",likes: {"晶木":2,"冰鳕浓汤":3,"铁斧":3},avoid: ["雪虎毛皮","橡木弓"],line: [["gather",80,"晶木"],["kill",90,"冰巨人"]]},
  {id: "beaver",name: "柯坦",where: "曦瀑",role: "",type: "item",reward: "10×松木板",keepsake: "水车换下的旧叶板",treat: "面包",likes: {"面包":2,"松木":2,"橡木":2,"铁锯":3},avoid: ["凝胶","营火"],line: [["hand",10,"松木"],["kill",90,"野猪"]]},
  {id: "armadillo",name: "老坎",where: "砾湾",role: "",type: "item",reward: "10×银矿",keepsake: "磨圆了的木挖棒头",treat: "干肉",likes: {"干肉":2,"赤刃甲壳":2,"银戒指":4},avoid: ["石像鬼碎片","丝绸法袍"],line: [["hand",10,"赤刃甲壳"],["kill",90,"赤刃螳螂"]]},
  {id: "jackal",name: "蕴莎",where: "肋拱",role: "",type: "recipe",reward: "峡谷浓茶",keepsake: "编号 001 的骨片标签",treat: "皮纸",likes: {"皮纸":2,"骨蝎尾针":2,"铁刻刀":3},avoid: ["毒烟筒汁液","铁战锤"],line: [["gather",80,"银矿"],["kill",90,"骨龙之影"]]},
  {id: "mermaid",name: "汐音",where: "镜湖渡",role: "渡口摊位",type: "item",reward: "10×烤鳟鱼",keepsake: "吹得响的贝壳哨子",treat: "鳟鱼",likes: {"鳟鱼":2,"药草补剂":2,"银项链":4},avoid: ["凝胶","铁甲"],line: [["gather",80,"鳟鱼"],["craft",120,"松木板"]]},
  {id: "swallow",name: "羽棠",where: "羽棚",role: "",type: "item",reward: "5×鹿肉派",keepsake: "一根雪白的羽毛",treat: "巨鸟翎",likes: {"面包":2,"巨鸟翎":2,"风暴羽":3,"蕨纹布鞋":3},avoid: ["石像鬼碎片","铁靴"],line: [["gather",80,"橡木"],["craft",120,"熏鲑鱼"]]},
  {id: "elf",name: "森哲",where: "守根村",role: "",type: "item",reward: "10×蕨根疗伤药",keepsake: "刻着根纹的木坠",treat: "星苔",likes: {"星苔":2,"断根汁":3,"断根纤维":3,"柳木法杖":5},avoid: ["枯萎獠牙","铁斧"],line: [["gather",80,"断根汁"],["kill",90,"枯萎兽"]]},
  {id: "camel",name: "沙岩",where: "盐骨村",role: "盐路商行",type: "recipe",reward: "驼队凉茶",keepsake: "响了七天盐路的驼铃",treat: "甘草",likes: {"甘草":2,"盐":2,"骨蝎尾针":2,"硬皮靴":3},avoid: ["沼鳗","花圃"],line: [["kill",30,"骨蝎"],["hand",30,"荒原蜥皮"]]}
];


const bondMarks = [[0, 0], [15, 20], [40, 60], [60, 120], [90, 180]];

function bondPoints(score) {
  const index = Math.max(1, bondMarks.findIndex(([display]) => display >= score));
  const [lower, raw] = bondMarks[index - 1];
  const [upper, end] = bondMarks[index];
  return score >= 90 ? 180 : raw + Math.ceil((Math.max(score, 0) - lower) * (end - raw) / (upper - lower));
}

function bondScore(points) {
  const raw = Math.min(180, Math.max(0, points));
  const index = Math.max(1, bondMarks.findIndex(([, value]) => value >= raw));
  const [lower, start] = bondMarks[index - 1];
  const [upper, end] = bondMarks[index];
  return lower + Math.floor((raw - start) * (upper - lower) / (end - start));
}

function afterGift(points, gain) {
  const display = bondScore(points);
  const carry = Math.max(0, points) - bondPoints(display);
  const next = Math.min(90, display + gain);
  return next === 90 ? 180 : Math.min(bondPoints(next) + carry, bondPoints(next + 1) - 1);
}

const goalVerbs = { hand: "交付", craft: "制作", kill: "击败", gather: "采集", talk: "对话" };

function guideSteps(person) {
  return ["line", "romance"].flatMap(branch => (person[branch] ?? []).map(([kind, need, name], index) => ({
    id: person.id + ":" + branch + ":" + index, npc: person.id, branch, step: index + 1, kind, need, name,
    min: (branch === "line" ? [20, 120] : [120, 150, 180])[index], guide: true
  })));
}

function missionStatus(row, person, bond, adventure) {
  const accepted = adventure?.accepted ?? [];
  const assignment = accepted.find(task => task.id === row.id);
  const romance = row.branch === "romance";
  const amends = row.branch === "amends";
  const completed = bond?.[row.branch] ?? 0;
  const hostile = bond?.points < -30;
  const blocked = romance && adventure?.partner && adventure.partner !== row.npc;
  const min = romance && row.step === 3 && bond?.parted ? Math.min(row.min, 120) : row.min;
  let status = "未同步";
  let reason = "";
  let done = null;
  if (bond && !row.guide) {
    if (assignment) {
      done = row.kind === "talk" || amends && !hostile ? row.need : assignment.done ?? 0;
      status = done >= row.need && !blocked ? "待交" : "已接";
      if (blocked) reason = "已有其他伴侣";
    } else if (!amends && completed >= row.step) status = "完成";
    else {
      if (amends) reason = hostile ? "" : "仅敌视时";
      else if (hostile) reason = "先和解";
      else if (blocked) reason = "已有其他伴侣";
      else if (romance && !person.romance) reason = "不可结缘";
      else if (romance && bond.line < 2) reason = "先完成主线二";
      else if (completed !== row.step - 1) reason = "先完成前一环";
      else if (bond.points < min) reason = "还差 " + (min - bond.points) + " 进度点";
      status = reason ? "锁定" : accepted.length >= 3 ? "名额满" : "可接";
    }
  }
  const label = amends ? "和解" : (romance ? "缘分" : "主线") + "一二三"[row.step - 1];
  return { ...row, min, label, owner: person.name, active: Boolean(bond && assignment), done, status, reason };
}

function collectSupplies(stock) {
  const piles = new Map();
  const locations = stock.sources;
  const complete = name => locations[name] && !locations[name].skipped;
  for (const source of ["bag", "bank"]) {
    for (const item of locations[source]?.items ?? []) {
      if (item.enhance || item.locked) continue;
      const pile = piles.get(item.name) ?? { bag: [], bank: [] };
      pile[source].push({ ...item, left: item.quantity });
      piles.set(item.name, pile);
    }
  }
  const reserved = new Map();
  const bankReserved = new Map();
  const demands = new Map();
  function unreserved(name) {
    if (!complete("bag") || !complete("bank")) return null;
    const pile = piles.get(name);
    return [...pile?.bag ?? [], ...pile?.bank ?? []].reduce((total, row) => total + row.left, 0);
  }
  function allocate(row) {
    const pile = piles.get(row.name);
    let remaining = row.need;
    demands.set(row.name, (demands.get(row.name) ?? 0) + row.need);
    for (const source of ["bag", "bank"]) {
      const entries = pile?.[source] ?? [];
      entries.sort((first, second) => first.rarity.localeCompare(second.rarity));
      const before = remaining;
      for (const entry of entries) {
        const used = Math.min(remaining, entry.left);
        if (!used) continue;
        remaining -= used;
        entry.left -= used;
        const key = itemKey(entry);
        reserved.set(key, (reserved.get(key) ?? 0) + used);
        if (source === "bank") bankReserved.set(key, (bankReserved.get(key) ?? 0) + used);
      }
      row[source] = complete(source) || !remaining ? before - remaining : null;
    }
    row.done = row.bag;
    row.short = complete("bag") && complete("bank") ? remaining : null;
    if (row.bag === row.need && !row.reason) row.status = "待交";
  }
  const held = (item, source) => !item?.name ? 0 :
    (source === "bank" ? bankReserved : reserved).get(itemKey({ ...item, rarity: item.rarity || "rarity-0" })) ?? 0;
  return { allocate, unreserved, held, demands };
}

function buildAdviser(adventure, stock, owned) {
  const people = adventure?.people ?? residentGuide;
  const residents = new Map();
  const { allocate, unreserved, held, demands } = collectSupplies(stock);
  const available = item => {
    const count = owned(item);
    return count == null ? null : Math.max(0, count - held(item));
  };
  const goals = [];
  const references = new Map();
  function entry(name) {
    if (!references.has(name)) references.set(name, { likes: [], avoid: [], tasks: [], rewards: [] });
    return references.get(name);
  }
  for (const person of people) {
    const bond = adventure?.known && person.present !== false ? adventure.bonds[person.id] : null;
    const actual = adventure?.quests.filter(row => row.npc === person.id);
    const tasks = (actual?.length ? actual : guideSteps(person)).map(row => missionStatus(row, person, bond, adventure));
    tasks.sort((first, second) => first.step - second.step);
    const next = tasks.filter(row => row.branch !== "amends" && row.status !== "完成")
      .sort((first, second) => Number(first.branch === "romance") - Number(second.branch === "romance"))[0];
    const personData = { ...person, tasks, next, bond, score: bond ? bondScore(bond.points) : null };
    residents.set(person.id, personData);
    goals.push(...tasks);
    for (const [name, gain] of Object.entries(person.likes)) entry(name).likes.push({ person: personData, gain });
    for (const name of person.avoid) entry(name).avoid.push(personData);
    entry(person.reward.replace(/^\d+×/, "")).rewards.push(personData);
    for (const task of tasks) {
      if (!["kill", "talk"].includes(task.kind)) entry(task.name).tasks.push(task);
    }
  }
  const accepted = (adventure?.accepted ?? []).map(row => goals.find(task => task.id === row.id && task.active)).filter(Boolean);
  const deficits = new Map();
  for (const task of accepted) {
    if (task.kind !== "hand" || task.done >= task.need) continue;
    task.before = deficits.get(task.name) ?? 0;
    allocate(task);
    deficits.set(task.name, task.before + (task.short ?? 0));
  }
  for (const task of goals) {
    if (task.active || task.kind !== "hand" || task.status === "完成") continue;
    const free = unreserved(task.name);
    task.short = free == null ? null : Math.max(0, task.need - free);
    task.before = deficits.get(task.name) ?? 0;
  }
  const priority = new Map();
  const orders = [...adventure?.orders ?? [], ...adventure?.offers ?? []].map(order => {
    const key = order.kind + ":" + order.target;
    const before = priority.get(key) ?? 0;
    if (order.active) priority.set(key, before + Math.max(0, order.need - order.done));
    const task = { ...order, before, label: "公告", status: order.active ? "已接" : "候选" };
    if (task.kind !== "kill") entry(order.name).tasks.unshift(task);
    return task;
  });
  const active = [...accepted, ...orders.filter(row => row.active)];
  const potential = [...goals.filter(row => ["可接", "名额满"].includes(row.status)), ...orders.filter(row => !row.active)];
  function hints(item) {
    const reference = references.get(item.name);
    const result = [];
    if (reference?.likes.length) {
      const likes = reference.likes.map(({ person, gain }) => person.name + " +" + gain);
      result.push("喜爱 · " + likes.join("、"));
    }
    if (reference?.avoid.length) result.push("忌送 · " + reference.avoid.map(person => person.name).join("、"));
    const tasks = reference?.tasks.filter(row => row.status !== "完成" && (row.branch !== "amends" || row.active || row.status === "可接")) ?? [];
    if (tasks.length) {
      const names = [...tasks].sort((first, second) => Number(second.active) - Number(first.active)).slice(0, 3)
        .map(row => row.owner + " " + goalVerbs[row.kind] + row.need + (row.active ? " · " + row.status : ""));
      result.push("委托 · " + names.join("；") + (tasks.length > 3 ? " 等" + tasks.length + "项" : ""));
    }
    if (demands.has(item.name)) {
      const free = available(item);
      result.push("交付共需 " + demands.get(item.name) + " · 本档预留 " + held(item) + " · 可用 " + (free ?? "未知"));
    }
    if (item.enhance || adventure?.forbidden.has(item.name)) result.push("该物品不能送礼");
    return result;
  }
  return { residents, goals, orders, active, potential, held, demands, available, references, hints };
}

function giftSchedule(bond, target, gain) {
  if (!bond || bond.gifted == null || bond.talked == null || bond.points < -30) return null;
  let points = bond.points;
  let days = 0;
  let count = 0;
  while (points < target && days < 220) {
    if (days || !bond.talked) points++;
    if (points < target && gain && (days || !bond.gifted)) {
      points = afterGift(points, gain);
      count++;
    }
    days++;
  }
  return { days, count, points };
}

function giftChoices(person, target, mode, context, allocated = new Map()) {
  const { state, live, adviser } = context;
  const stock = mode === "stock";
  const bond = person.bond;
  const talk = giftSchedule(bond, target, 0);
  const choices = Object.entries(person.likes).flatMap(([name, gain]) => {
    if (live.adventure?.forbidden.has(name)) return [];
    const grades = stock ? [0, 1, 2, 3, 4] : [0];
    const schedule = giftSchedule(bond, target, gain);
    return grades.flatMap(grade => {
      const item = { name, rarity: "rarity-" + grade };
      const quantity = adviser.available(item);
      const free = quantity == null ? null : Math.max(0, quantity - (allocated.get(itemKey(item)) ?? 0));
      if (stock && !free) return [];
      const quote = state.book.lookup(item);
      const price = stock ? quote?.bid?.price : quote?.ask?.price;
      const count = schedule?.count;
      const cost = !schedule ? null : !count ? 0 : !price ? null : stock
        ? estimateSale({ price, quantity: count }).net ?? null : price * count;
      const unit = price == null ? null : (stock ? estimateSale({ price, quantity: 1 }).net : price) / gain;
      const enough = !stock || count == null || free >= count;
      const depth = quote?.ask?.quantity ?? quote?.ask?.volume;
      return [{ item, free, gain, price, cost, unit, enough, schedule, depth, short: !stock && depth != null && count > depth }];
    });
  });
  const value = row => row.cost ?? row.unit ?? Infinity;
  const missing = row => Number(!row.enough || row.short || value(row) === Infinity);
  choices.sort((first, second) => missing(first) - missing(second) ||
    (mode === "fast" ? (first.schedule?.days - second.schedule?.days || second.gain - first.gain) : 0) ||
    value(first) - value(second) || second.gain - first.gain);
  return { choices, talk, best: choices.find(row => !missing(row)) };
}

function dropChance(drop, enemy, battle, grade) {
  const offering = enemy.offering && drop.rare ? [1, 1.25, 1.6, 2, 2.5][grade ?? 0] ?? 1 : 1;
  const bonus = drop.rare || drop.chance <= 0.01 ? 1 + (battle?.dropPct ?? 0) / 100 : 1;
  return Math.min(1, Math.max(0, drop.chance * offering * bonus));
}

function likelyWithin(rate, count) {
  return rate >= 1 && count > 0 ? 1 : count > 0 && rate > 0 ? -Math.expm1(count * Math.log1p(-rate)) : 0;
}

function actionFor(code, context, details = {}) {
  const { live } = context;
  const adventure = live.adventure;
  const [kind, id] = code.split(":");
  const option = details.option ?? live.library?.options.find(row => row.code === code);
  const area = kind === "fight" && adventure?.areas.get(id);
  const products = details.gathered ?? option?.products ?? [];
  const total = rows => rows.reduce((sum, row) => sum + row.weight, 0);
  const weight = total(products);
  const population = area && total(area.enemies);
  const grade = details.grade ?? (adventure?.battle?.area === id ? adventure.battle.grade : 0);
  function rate(task) {
    const hand = task.kind === "hand";
    if (kind === "craft") {
      if (hand) return option?.name === task.name ? option.output : 0;
      if (task.kind !== "craft") return 0;
      return Number(task.target ? task.target === id : option?.name === task.name);
    }
    if (kind === "gather" && (hand || task.kind === "gather") && weight) {
      return products.reduce((sum, row) => sum + ((row.id && task.target ? row.id === task.target : row.name === task.name) ? row.weight : 0), 0) / weight;
    }
    if (!area || !(hand || task.kind === "kill")) return 0;
    let chance = 0;
    for (const row of area.enemies) {
      const enemy = adventure.enemies.get(row.enemy);
      if (!enemy) continue;
      if (hand) {
        for (const drop of enemy.drops) if (drop.name === task.name) {
          chance += row.weight * dropChance(drop, enemy, adventure.battle, grade) * drop.quantity;
        }
      } else if (row.enemy === task.target) chance += row.weight;
    }
    return chance / population;
  }
  const turns = details.count ?? (details.seconds != null && option?.seconds ? Math.floor(details.seconds / option.seconds) : null);
  const name = details.name ?? option?.place ?? option?.name ?? area?.name ?? code;
  return { ...details, kind, id, code, rate, name, option, turns, grade };
}

function remainingFor(task) {
  if (task.status === "待交" || task.status === "完成") return 0;
  if (task.kind === "hand") return task.short ? task.short + (task.before ?? 0) : task.short;
  return Math.max(0, task.need - (task.done ?? 0)) + (task.before ?? 0);
}

function routeEstimate(task, action, adventure) {
  const rate = action.rate(task);
  const need = remainingFor(task);
  if (!rate || !need) return null;
  const turns = Math.ceil(need / rate - 1e-9);
  const option = action.option;
  let seconds = option ? turns * option.seconds : null;
  let experience = option ? option.experience * turns : null;
  let sample;
  if (action.kind === "fight" && task.kind === "kill") {
    sample = adventure?.battle?.samples.find(row => row.area === action.id && row.grade === action.grade && row.kills[task.target] > 0);
    if (sample) {
      seconds = need * sample.duration / (1000 * sample.kills[task.target]);
      if (sample.xpMs >= 1000) experience = seconds * 1000 * sample.xp / sample.xpMs;
    }
  }
  return { task, need, rate, turns, seconds, experience, sample,
    uncertain: action.kind === "fight" || rate < 1, covers: action.turns == null ? null : action.turns >= turns };
}

function routePlan(context, includeAlternatives = true) {
  const { live, adviser } = context;
  const adventure = live.adventure;
  const tasks = [...adviser.active, ...adviser.potential].filter(task => remainingFor(task) > 0 && task.kind !== "talk");
  const routes = [];
  const scheduled = new Map();
  const work = (adventure?.jobs ?? []).map(job => actionFor(job.code, context, job));
  for (const job of work) {
    const matches = [];
    for (const task of tasks) {
      const estimate = routeEstimate(task, job, adventure);
      if (!estimate) continue;
      const prior = scheduled.get(task) ?? 0;
      if (prior >= estimate.need) continue;
      const amount = job.turns == null ? null : job.turns * estimate.rate;
      if (amount != null) scheduled.set(task, prior + amount);
      const residual = routeEstimate({ ...task, before: 0, need: estimate.need - prior, done: 0, short: estimate.need - prior }, job, adventure);
      matches.push({ ...residual, task, prior });
    }
    routes.push({ ...job, matches });
  }
  const alternatives = [];
  function consider(job) {
    const matches = tasks.map(task => routeEstimate(task, job, adventure)).filter(Boolean);
    if (!matches.length) return;
    const active = matches.filter(row => row.task.active).length;
    const turns = Math.max(...matches.map(row => row.turns));
    alternatives.push({ ...job, matches, active, turns });
  }
  if (includeAlternatives && tasks.length) {
    for (const option of live.library?.options ?? []) {
      if (!option.locked) consider(actionFor(option.code, context, { option }));
    }
    for (const area of adventure?.areas.values() ?? []) consider(actionFor("fight:" + area.id, context));
  }
  alternatives.sort((first, second) => second.active - first.active || second.matches.length - first.matches.length || first.turns - second.turns);
  return { routes, alternatives, tasks };
}

function checkEnemy(enemy, battle) {
  const type = battle.type;
  const actual = battle.lineup.find(row => row.id === enemy.id);
  const weak = Array.isArray(actual?.weak) ? actual.weak : enemy.weak;
  const effect = type && weak.includes(type) ? 1.25 : type && enemy.resist.includes(type) ? 0.8 : 1;
  const gap = battle.hit == null || enemy.dodge == null ? null : enemy.dodge + 15 - battle.hit;
  const aim = gap == null ? null : Math.max(50, Math.min(100, 100 - gap));
  const level = battle.level;
  const foe = enemy.band ?? enemy.level;
  const exempt = battle.xpV2 && level >= 100 && foe >= 93;
  const penalty = level == null || foe == null ? null : exempt ? 1 : battle.xpV2
    ? Math.max(0.3, 1 - Math.max(0, level - foe - 5) * 0.06)
    : Math.max(0.2, 1 - Math.max(0, level - foe - 3) * 0.07);
  return { aim, gap: gap == null ? null : Math.max(0, Math.ceil(gap)), weak, effect, penalty, actual };
}

function bestWage(context) {
  let best;
  for (const option of context.live.library?.options ?? []) {
    if (option.locked) continue;
    const hourly = evaluateOption(option, context.state.book, "bid").hourly;
    if (hourly != null && (!best || hourly > best.hourly)) best = { name: option.place ?? option.name, hourly: Math.max(0, hourly) };
  }
  return best;
}

function bookEstimate(source, context, wage) {
  const { enemy, drop } = source;
  const { adventure } = context.live;
  const { battle, enemies } = adventure;
  const book = context.state.book;
  const current = enemy.areas.some(area => area.id === battle?.area);
  const grade = enemy.offering && current ? battle.grade : 0;
  const chance = dropChance(drop, enemy, battle, grade);
  const average = chance ? 1 / chance : null;
  const high = chance === 1 ? 1 : chance ? Math.ceil(Math.log(0.1) / Math.log1p(-chance)) : null;
  const price = book.lookup(drop)?.ask?.price;
  const sample = battle?.samples.find(row => row.grade === grade && row.kills[enemy.id] > 0 && enemy.areas.some(area => area.id === row.area));
  const result = { grade, chance, average, high, price, sample, missing: [], unknownDrops: [] };
  if (!sample || !average) return result;
  const kills = sample.kills[enemy.id];
  const perHour = 3600000 * kills / sample.duration;
  const hours = average / perHour;
  let costs = 0;
  let sales = 0;
  function spend(item, quantity) {
    const ask = book.lookup(item)?.ask?.price;
    if (ask) costs += ask * quantity;
    else result.missing.push(item.name);
  }
  for (const item of Object.values(sample.spent)) spend(item, item.used);
  for (const [id, count] of Object.entries(sample.kills)) {
    const foe = enemies.get(id);
    if (!count || !foe) continue;
    if (foe.offering) spend({ ...foe.offering, rarity: "rarity-" + grade }, count);
    for (const row of foe.drops) {
      if (row.name === drop.name || row.bound) continue;
      const bid = book.lookup(row)?.bid?.price;
      if (!bid) result.unknownDrops.push(row.name);
      else sales += count * dropChance(row, foe, battle, grade) * row.quantity * bid * 0.97;
    }
  }
  const supplies = result.missing.length ? null : costs * average / kills;
  const returns = sales * average / kills;
  const time = wage == null ? null : wage * hours;
  const cost = supplies == null || time == null ? null : supplies - returns + time;
  return { ...result, kills, perHour, hours, supplies, returns, time, cost };
}


const travelTabs = {
  route: ["顺路完成", ""],
  gift: ["今天送什么", "居民、地点或礼物"],
  quest: ["委托与解锁", "奖励、技能或目标"],
  fight: ["出战检查", "怪物或地图"],
  book: ["自己刷还是买", "技能书、怪物或地图"]
};

function travelCard(title, right) {
  const card = element("article", null, "card pad stack small-gap travel-card");
  const heading = element("div", null, "heading");
  heading.append(element("h2", title));
  if (right) heading.append(typeof right === "string" ? element("small", right, "gold") : right);
  card.append(heading);
  return card;
}

function travelNote(label, status = "") {
  const note = element("p", label, "hint");
  note.dataset.tone = status;
  return note;
}

function travelLine(title, detail, extra = "", status = "") {
  const row = element("div", null, "travel-line");
  const body = element("div");
  body.append(typeof title === "string" ? element("b", title) : title);
  if (detail) body.append(element("small", detail));
  row.append(body);
  if (extra) {
    const aside = typeof extra === "string" ? element("strong", extra) : extra;
    if (status) aside.dataset.tone = status;
    row.append(aside);
  }
  return row;
}

function moneyText(value) {
  return value == null ? "缺价" : fmt(value) + " 银";
}

function taskLabel(task) {
  return (goalVerbs[task.kind] ?? "") + task.name + (task.kind === "talk" ? "" : " ×" + fmt(task.need));
}

function progressText(task) {
  if (task.status === "完成" || task.status === "待交") return task.status;
  if (!task.active) return task.status === "可接" ? "需先接" : task.status;
  if (task.kind === "hand") return task.short == null ? "库存未知" : task.short ? "缺 " + fmt(task.short) : "去仓库取";
  return fmt(task.done) + " / " + fmt(task.need);
}

function jobText(match, job) {
  const parts = [];
  if (match.prior) parts.push("前序约 " + fmt(match.prior));
  const turns = (match.uncertain ? "约 " : "需 ") + fmt(match.turns) + (job.kind === "fight" ? " 击杀" : " 次");
  parts.push(turns);
  if (match.seconds != null) parts.push(duration(match.seconds));
  if (match.experience != null) parts.push("经验 " + fmt(match.experience));
  if (match.covers != null) parts.push(match.covers ? (match.uncertain ? "期望够" : "次数够") : "次数不足");
  return parts.join(" · ");
}

function giftGoal(person, setting) {
  const current = person.bond?.points ?? 0;
  return Number(setting) || [20, 60, 120, 150, 180].find(points => points > current) || 180;
}

function createAdventure({ data, showPane, inspect, choosePlan, chooseBatch }) {
  let page = "route";
  let reward = "all";
  let target;
  let wage;
  let plan;
  let preview;
  let battleKey;
  let dailyLimit = 5;
  let routeLimit = 4;

  function reset() {
    target = plan = preview = battleKey = null;
    wage = undefined;
    reward = "all";
    dailyLimit = 5;
    routeLimit = 4;
    byId("adventureSearch").value = "";
    byId("giftTarget").value = "";
  }

  function open(next, id, forecast) {
    page = next;
    target = id;
    preview = forecast;
    reward = "all";
    byId("adventureSearch").value = "";
    showPane("adventure", true);
  }

  function itemLink(item, label = item.name) {
    return markItem(action(label, () => inspect(item)), item);
  }

  function visit(task) {
    if (task.npc) open("quest", task.npc);
    else if (task.kind === "kill") open("fight", task.target);
    else inspect(task);
  }

  function jumpTask(task, label) {
    const button = action(label, () => visit(task));
    return ["kill", "talk"].includes(task.kind) ? button : markItem(button, task);
  }

  function getRoutes() {
    return plan ??= routePlan(data());
  }

  function jobButtons(card, job, turns) {
    if (!job.option || job.option.locked || !Number.isFinite(turns) || turns < 1) return;
    const buttons = element("div", null, "actions");
    buttons.append(action("规划 " + fmt(turns) + " 次", () => choosePlan(job.option, turns), "compact"));
    if (job.kind === "craft") buttons.append(action("试算用料", () => chooseBatch(job.option, turns), "compact"));
    card.append(buttons);
  }

  function routeCard(job, label, recommend = false) {
    const turns = job.turns == null ? (job.seconds != null ? duration(job.seconds) : "") : fmt(job.turns) + (job.kind === "fight" ? " 击杀" : " 次");
    const card = travelCard(label + " · " + job.name, turns);
    for (const match of job.matches) {
      const task = match.task;
      const name = task.owner + " · " + goalVerbs[task.kind] + task.name;
      const text = [task.before ? "同类在先 " + task.before : "", jobText(match, job),
        task.gold != null ? "奖励 " + moneyText(task.gold) : ""].filter(Boolean).join(" · ");
      card.append(travelLine(jumpTask(task, name), text, progressText(task), task.active ? "good" : ""));
    }
    if (!job.matches.length) card.append(travelNote("这项工作没有匹配的委托。"));
    if (recommend) jobButtons(card, job, job.turns);
    if (job.kind === "fight") {
      const enemy = job.matches.find(row => row.task.kind === "kill")?.task.target;
      if (enemy) card.append(action("查看怪物与配装 ›", () => open("fight", enemy)));
    }
    return card;
  }

  function forecastFor(option, count) {
    const context = data();
    const job = actionFor(option.code, context, { option, count });
    job.matches = [...context.adviser.active, ...context.adviser.potential]
      .map(task => routeEstimate(task, job, context.live.adventure)).filter(Boolean);
    return job;
  }

  function linkPlan(id, option, count) {
    const button = byId(id);
    const job = option && count > 0 ? forecastFor(option, count) : null;
    button.hidden = !job?.matches.length;
    button.onclick = null;
    if (button.hidden) return;
    const first = job.matches[0];
    button.textContent = "顺路 " + job.matches.length + " 项 · " + first.task.owner + " · " +
      (first.task.active ? jobText(first, job) : progressText(first.task)) + "  ›";
    button.onclick = () => open("route", null, { code: option.code, count });
  }

  function drawRoute(body, context) {
    const { adviser, live } = context;
    const { routes, alternatives } = getRoutes();
    const ready = adviser.active.filter(task => task.status === "待交");
    put("adventureCount", "已接 " + adviser.active.length + " · 待交 " + ready.length);
    const notes = [];
    if (!live.adventure?.known) notes.push("未同步居民进度，先在「委托」查奖励。");
    if (!live.adventure?.boards) notes.push("公告栏数据未加载。");
    if (live.adventure?.paused) notes.push("当前已暂停。");
    notes.push("候选需先接。采集和掉落按平均值估算，不计路程。");
    put("adventureHint", notes.join(""));
    const option = preview && live.library?.options.find(row => row.code === preview.code);
    if (option) {
      const card = routeCard(forecastFor(option, preview.count), "试算");
      card.append(action("收起试算", () => { preview = null; show(); }));
      body.append(card);
    }
    const current = routes.filter(job => job.matches.length);
    for (const job of current) body.append(routeCard(job, job.index ? "队列 " + job.index : "当前"));
    if (!current.length) {
      const card = travelCard(routes.length ? "当前工作与队列" : "还没有匹配的工作");
      card.append(travelNote(routes.length ? routes.map(job => job.name).join(" → ") + " · 暂无顺路任务。"
        : "开始采集、制作或战斗后，这里会自动对照已接和可接委托。"));
      card.append(action("按奖励找居民 ›", () => open("quest")));
      body.append(card);
    }
    if (adviser.active.length) {
      const card = travelCard("已接清单", "交付优先预留");
      for (const task of [...ready, ...adviser.active.filter(task => task.status !== "待交")]) {
        const label = task.owner + " · " + task.label;
        const info = [taskLabel(task), task.bank ? "仓库取 " + task.bank : "", task.gold != null ? moneyText(task.gold) : "",
          task.reason, task.before ? "先做同类 " + task.before : ""].filter(Boolean).join(" · ");
        card.append(travelLine(jumpTask(task, label), info, progressText(task), task.status === "待交" ? "good" : ""));
      }
      body.append(card);
    }
    const choices = alternatives.filter(job => !current.some(row => row.code === job.code && row.matches.every(match => match.covers)));
    if (choices.length) {
      body.append(element("h2", "接下来做什么", "travel-label"));
      for (const job of choices.slice(0, routeLimit)) body.append(routeCard(job, "可推进 " + job.matches.length + " 项", true));
      if (choices.length > routeLimit) body.append(action("再看 4 条路线", () => { routeLimit += 4; show(); }, "compact"));
    }
    const offers = adviser.orders.filter(task => !task.active);
    if (offers.length) {
      const card = travelCard("已加载的公告", "候选 " + offers.length + " 项");
      for (const task of offers) {
        card.append(travelLine(jumpTask(task, taskLabel(task)), [task.owner, task.site].filter(Boolean).join(" · "), moneyText(task.gold)));
      }
      body.append(card);
    }
  }

  function dailyGifts(context, mode) {
    const allocated = new Map();
    const rows = [];
    const setting = byId("giftTarget").value;
    let total = 0;
    for (const person of context.adviser.residents.values()) {
      const bond = person.bond;
      const goal = giftGoal(person, setting);
      if (!bond || bond.gifted !== false || bond.points < -30 || bond.points + Number(!bond.talked) >= goal) continue;
      const { choices } = giftChoices(person, goal, mode, context, allocated);
      const choice = choices.find(row => row.price != null && row.schedule?.count &&
        (mode === "stock" || row.depth == null || (allocated.get(itemKey(row.item)) ?? 0) < row.depth));
      if (!choice) continue;
      const key = itemKey(choice.item);
      const used = allocated.get(key) ?? 0;
      allocated.set(key, used + 1);
      total += mode === "stock" ? choice.unit * choice.gain : choice.price;
      rows.push(travelLine(action(person.name, () => open("gift", person.id)), person.where,
        itemLink(choice.item, itemTitle(choice.item) + " +" + choice.gain)));
    }
    const card = travelCard("今日可送 " + rows.length + " 人", rows.length ? (mode === "stock" ? "少卖约 " : "合计 ") + moneyText(total) : "");
    card.append(...rows.slice(0, dailyLimit));
    if (!rows.length) card.append(travelNote("暂无能确认价格和今日次数的礼物。"));
    if (rows.length > dailyLimit) card.append(action("再看 5 人", () => { dailyLimit += 5; show(); }, "compact"));
    return card;
  }

  function drawGifts(body, person, context) {
    const bond = person.bond;
    const mode = byId("giftMode").value;
    const stock = mode === "stock";
    const goal = giftGoal(person, byId("giftTarget").value);
    const { choices, best, talk } = giftChoices(person, goal, mode, context);
    put("adventureHint", stock ? "已扣交付预留。成本按放弃的右一税后实收估算。"
      : "按普通品级左一现价，每天先聊天再送同一种礼物。天数含今天。");
    const card = travelCard(person.name + " · " + person.where, action("看委托 ›", () => open("quest", person.id)));
    if (bond) {
      const today = [bond.talked == null ? "" : bond.talked ? "已聊" : "可聊", bond.gifted == null ? "" : bond.gifted ? "已送" : "未送"];
      card.append(travelLine("好感 " + person.score + " → " + bondScore(goal), "进度点 " + bond.points + " / " + goal, today.filter(Boolean).join(" · ")));
      if (bond.points < -30) card.append(travelNote("处于敌视，先完成和解委托。", "warn"));
      else if (bond.points >= goal) card.append(travelNote("已达到目标，暂时不用送礼。", "good"));
      else if (talk) {
        if (best?.schedule.count) {
          card.append(travelLine(itemLink(best.item, best.item.name + " ×" + best.schedule.count),
            "约 " + best.schedule.days + " 天 · 比只聊天快 " + (talk.days - best.schedule.days) + " 天", moneyText(best.cost), "good"));
        } else if (talk.days > 1) card.append(travelNote("暂无可全程覆盖的报价或库存。"));
        card.append(travelNote("只聊天约 " + talk.days + " 天 · 不花银币"));
      }
    } else card.append(travelNote("暂未读到这位居民的好感，先按每点好感的价格比较。"));
    body.append(card);
    const list = travelCard("喜爱礼物", stock ? "可用量 · 少卖实收" : "左一 · 买齐费用");
    for (const row of choices) {
      const info = [stock ? "可用 " + fmt(row.free) : "左一 " + moneyText(row.price),
        row.unit != null ? fmt(row.unit) + " 银/点" : "", row.schedule?.count ? row.schedule.days + " 天 · " + row.schedule.count + " 份" : "",
        !row.enough ? "库存不够" : row.short ? "挂单量不足" : ""].filter(Boolean);
      const label = (stock ? itemTitle(row.item) : row.item.name) + " +" + row.gain;
      list.append(travelLine(itemLink(row.item, label), info.join(" · "), row.schedule ? moneyText(row.cost) : "", row === best ? "good" : ""));
    }
    if (!choices.length) list.append(travelNote(stock ? "可用库存没有合适的礼物，切换「买礼最省」看左一。" : "没有可送的喜爱物品。"));
    list.append(travelNote("别送 · " + person.avoid.join("、"), "warn"));
    const gifts = ["信物 " + person.keepsake, "回礼 " + person.treat, person.lunch ? "便当 " + person.lunch : ""];
    if (bond?.treatIn != null) {
      const lunch = context.live.adventure?.partner === person.id && person.lunch;
      const reward = lunch ? "便当" : "回礼";
      if (!lunch && bond.points < 60) gifts.push("回礼需好感 " + bondScore(60));
      else gifts.push(reward + (bond.treatIn ? "还需等 " + bond.treatIn + " 天" : "可领取"));
    }
    list.append(travelNote(gifts.filter(Boolean).join(" · ")));
    body.append(list);
    if (bond) body.append(dailyGifts(context, mode));
  }

  function drawQuests(body, person, context) {
    const { live, state } = context;
    const bond = person.bond;
    put("adventureHint", "好感是游戏显示值，进度点用于解锁。只有交付能用库存，制作、采集和击败要接取后累计。");
    const info = travelCard(person.name + " · " + person.where, action("去比价 ›", () => open("gift", person.id)));
    const rewardText = { item: "物品", speed: "永久加速", recipe: "配方" }[person.type];
    const earned = bond ? bond.line >= 2 ? "已解锁" : "主线二" : "未同步";
    const title = person.type === "speed" ? person.reward : itemLink({ name: person.reward.replace(/^\d+×/, "") }, person.reward);
    info.append(travelLine(title, [rewardText, person.role, person.romance ? "可结缘" : ""].filter(Boolean).join(" · "), earned));
    if (bond) info.append(travelNote("好感 " + person.score + " · " + bond.points + " 进度点 · 主线 " + bond.line + " / 2"));
    body.append(info);
    const alternatives = getRoutes().alternatives;
    for (const task of [...person.tasks].sort((first, second) => Number(second.active) - Number(first.active) || first.branch.localeCompare(second.branch))) {
      if (task.branch === "amends" && !task.active && !(bond?.points < -30)) continue;
      const card = travelCard(task.label + (task.min > 0 ? " · 好感 " + bondScore(task.min) : ""), progressText(task));
      const targetName = taskLabel(task);
      if (task.kind === "kill" && live.adventure?.enemies.has(task.target)) card.append(action(targetName + " ›", () => open("fight", task.target)));
      else if (["talk", "kill"].includes(task.kind)) card.append(element("b", targetName));
      else card.append(itemLink(task, targetName + " ›"));
      if (task.reason) card.append(travelNote(task.reason));
      if (task.kind === "hand" && task.short !== undefined) {
        const amount = task.short;
        const price = state.book.lookup(task)?.ask?.price;
        const lines = task.active ? ["背包预留 " + fmt(task.bag), "仓库取 " + fmt(task.bank), "缺 " + fmt(amount)] :
          [amount == null ? "库存未知" : "全品级缺 " + fmt(amount), "未接不预留"];
        if (price && amount !== 0) lines.push(amount != null ? "补齐约 " + moneyText(amount * price) : "左一 " + moneyText(price));
        card.append(travelNote(lines.join(" · ")));
      }
      const work = alternatives.find(job => job.matches.some(row => row.task === task));
      if (work) {
        const match = work.matches.find(row => row.task === task);
        card.append(travelNote(work.name + " · " + jobText(match, work)));
        jobButtons(card, work, match.turns);
        const others = work.matches.filter(row => row.task !== task).map(row => row.task.owner + (row.task.active ? "" : "（需先接）"));
        if (others.length) card.append(action("还能顺路帮 " + [...new Set(others)].join("、") + " ›", () => open("route")));
      }
      const books = live.adventure?.enemies.get(task.target)?.drops.filter(row => row.book);
      if (task.kind === "kill") for (const book of books ?? []) {
        card.append(action("顺便刷 " + book.name + " ›", () => open("book", book.name)));
      }
      body.append(card);
    }
  }

  function drawFight(body, enemy, context) {
    const { battle } = context.live.adventure;
    const names = { slash: "斩", pierce: "刺", blunt: "钝", fire: "火", ice: "冰", lightning: "雷", poison: "毒", holy: "圣", magic: "魔法", physical: "物理" };
    const types = list => list.map(type => names[type] ?? type).join("、") || "无";
    const check = battle && checkEnemy(enemy, battle);
    put("adventureHint", "按普通攻击估算，不含技能必中和特殊机制。战斗经验随有效伤害变化，不按只数固定发放。");
    const foe = travelCard(enemy.name, [enemy.boss ? "首领" : "", enemy.level && enemy.level + " 级"].filter(Boolean).join(" · "));
    foe.append(travelNote(enemy.areas.map(area => area.name).join(" / ") || "特殊战斗"));
    foe.append(travelLine("弱 " + types(check?.weak ?? enemy.weak), "抗 " + types(enemy.resist), "闪避 " + fmt(enemy.dodge)));
    if (check) {
      const hit = check.aim == null ? "未读到完整命中数据" : "理论命中 " + fmt(check.aim) + "%";
      const detail = [battle.type && "普攻 " + types([battle.type]) + " ×" + check.effect,
        check.penalty != null && "等级经验系数 " + fmt(check.penalty * 100) + "%"].filter(Boolean);
      foe.append(travelLine(hit, detail.join(" · "), check.gap == null ? "" : check.gap ? "满命中差 " + check.gap : "已满", check.gap ? "warn" : "good"));
    }
    if (enemy.offering) {
      const offering = enemy.areas.some(area => area.id === battle?.area) && battle.offering?.id === enemy.offering.id ? battle.offering : null;
      const title = offering ? itemTitle(offering) : enemy.offering.name;
      foe.append(travelLine(itemLink(offering || enemy.offering, title), "单人首领祭品", offering ? "持有 " + fmt(offering.quantity) : "检查品级", offering?.quantity === 0 ? "warn" : ""));
    }
    for (const drop of enemy.drops.filter(row => row.book)) {
      foe.append(action(drop.name + " · 比较刷买 ›", () => open("book", drop.name)));
    }
    body.append(foe);
    if (!battle) {
      body.append(travelNote("进入角色后检查装备、技能和补给。"));
      return;
    }
    const kit = travelCard(battle.skill + " " + fmt(battle.level) + " 级", "命中 " + fmt(battle.hit));
    kit.append(travelLine(battle.main, "副手 · " + (battle.off || "未装备"), check.actual ? "正在交战" : "试算目标"));
    const issues = [...battle.issues];
    if (battle.bagFull) issues.push("背包已满，注意补给和掉落空间。");
    if (battle.usesMana && !battle.supplies.some(row => row.stat === "mp" && (row.name || row.auto))) issues.push("已装备耗魔技能，但没有启用魔力补给。");
    if (!issues.length) kit.append(travelNote("未发现已知的配装冲突。", "good"));
    for (const text of issues) kit.append(travelNote(text, "warn"));
    body.append(kit);
    const skills = travelCard("施放顺序", "从上到下");
    for (let slot = 0; slot < 4; slot++) {
      const move = battle.moves[slot];
      const title = (slot + 1) + " · " + (move ? move.name + (move.level ? " " + move.level + " 级" : "") : "空槽");
      skills.append(travelLine(title, move?.problem, move ? move.conditional ? "有条件" : "常规" : ""));
    }
    const supply = travelCard("战斗补给", "保留 " + battle.reserve + " 件");
    for (const row of battle.supplies) {
      const enabled = row.name || row.auto;
      const where = row.bag == null ? "数量未同步" : "随身 " + fmt(row.bag) + " · 仓库 " + fmt(row.bank);
      const out = row.out === "other" ? row.key === "hpMeal" ? "换料理" : "继续战斗" : { fight: "继续战斗", stop: "停止工作", refill: "返回补给" }[row.out];
      const facts = [where, row.carry != null && "带 " + row.carry, row.below != null && "低于 " + row.below + "%",
        out && "用完" + out, row.remaining && "剩 " + duration(row.remaining)];
      const title = row.title + (row.auto ? " · 自动" : "") + (row.name ? " · " + row.name : "");
      const status = !enabled ? "未启用" : row.low ? "库存不足" : row.bag != null && row.bag <= battle.reserve ? "可能折返" : "";
      supply.append(travelLine(row.name ? itemLink({ name: row.name }, title) : title, enabled ? facts.filter(Boolean).join(" · ") : "", status, enabled ? "warn" : ""));
    }
    body.append(supply, skills);
  }

  function drawBook(body, book, context) {
    const adventure = context.live.adventure;
    const { state, adviser } = context;
    const withTime = byId("bookWage").checked;
    if (withTime && wage === undefined) wage = bestWage(context) ?? null;
    const hourly = withTime ? wage?.hourly ?? null : 0;
    put("adventureHint", withTime ? wage ? "按可做项目「" + wage.name + "」的净时薪 " + moneyText(hourly) + " 计入时间成本。"
      : "暂无报价齐全的可做项目，无法估计时间成本。" : "不计时间成本，只比较消耗和副产物。");
    const move = adventure.moves.get(book.name);
    const grade = move?.level == null ? "进度未知" : move.level ? "已学 " + move.level + " 级" : "未学";
    const item = { name: book.name, rarity: "rarity-0" };
    const price = state.book.lookup(item)?.ask?.price;
    const card = travelCard(book.name, grade);
    card.append(travelLine(itemLink(item, "左一直接买 ›"), "可用 " + fmt(adviser.available(item)) + " 本",
      price ? moneyText(price) : "无卖单"));
    if (move?.level) card.append(travelNote("重复阅读可加技能经验 1,000 · 当前经验 " + fmt(move.xp)));
    body.append(card);
    const estimates = book.sources.map(source => ({ ...source, result: bookEstimate(source, context, hourly) }));
    estimates.sort((first, second) => (first.result.cost ?? Infinity) - (second.result.cost ?? Infinity) || second.result.chance - first.result.chance);
    if (!estimates.length) body.append(travelNote("掉落表中没有找到这本书。"));
    for (const { enemy, result } of estimates) {
      const source = travelCard(enemy.name, action("出战检查 ›", () => open("fight", enemy.id)));
      const place = enemy.areas.map(area => area.name).join(" / ");
      const grade = enemy.offering ? " · 祭品 " + itemTitle({ name: "", rarity: "rarity-" + result.grade }).replace(/^ · /, "") : "";
      source.append(travelNote((place || "特殊战斗") + grade));
      source.append(travelLine("单只 " + fmt(result.chance * 100) + "%", "约 " + fmt(result.high) + " 只达到 90% 概率", "平均 " + fmt(result.average) + " 只"));
      for (const task of [...adviser.active, ...adviser.potential]) {
        if (task.kind !== "kill" || task.target !== enemy.id || !remainingFor(task)) continue;
        const count = remainingFor(task);
        source.append(travelLine(jumpTask(task, task.owner + " · " + progressText(task)), "顺路击败 " + fmt(count) + " 只时至少 1 本", fmt(likelyWithin(result.chance, count) * 100) + "%"));
      }
      if (result.kills) {
        const sample = result.sample;
        source.append(travelLine("预计 " + duration(result.hours * 3600), "样本 " + duration(sample.duration / 1000) + " · 目标 " + result.kills + " 只", fmt(result.perHour) + " 只/时"));
        const parts = ["消耗 " + moneyText(result.supplies), "副产物抵 " + moneyText(result.returns)];
        if (withTime) parts.push("时间 " + moneyText(result.time));
        if (result.cost != null) {
          const gap = price != null ? price - result.cost : null;
          const verdict = gap == null ? "" : gap === 0 ? "持平" : (gap > 0 ? "刷省 " : "买省 ") + moneyText(Math.abs(gap));
          source.append(travelLine("刷一本约 " + moneyText(result.cost), parts.join(" · "), verdict, gap > 0 ? "good" : ""));
        } else source.append(travelNote(parts.join(" · ")));
        if (result.missing.length) source.append(travelNote("缺消耗报价：" + [...new Set(result.missing)].join("、"), "warn"));
        if (result.unknownDrops.length) source.append(travelNote("未抵扣缺价掉落：" + [...new Set(result.unknownDrops)].join("、")));
        if (result.kills < 10) source.append(travelNote("目标样本少于 10 只，估算可能波动很大。"));
      } else source.append(travelNote("待采样 · 在此地图战斗时自动记录击杀和消耗；暂不估刷取费用。"));
      body.append(source);
    }
    body.append(travelNote("按独立掉落估算，不是保底。样本仅来自本页运行期间，换装、整理物品或队友可能影响结果。"));
  }

  function choicesFor(context) {
    const { adviser, live } = context;
    const adventure = live.adventure;
    if (page === "quest" || page === "gift") {
      const list = [...adviser.residents.values()].filter(person => page === "gift" || reward === "all" || person.type === reward);
      const current = getRoutes().routes.flatMap(job => job.matches.map(row => row.task.npc)).filter(Boolean);
      const priority = person => current.includes(person.id) ? 0 : person.tasks.some(task => task.active) ? 1 :
        person.next?.status === "可接" ? 2 : 3;
      return list.sort((first, second) => priority(first) - priority(second)).map(person => ({
        id: person.id, value: person, label: person.name + " · " + (page === "quest" ? person.reward : person.where),
        search: [person.name, person.where, person.role, person.reward, ...Object.keys(person.likes), ...person.tasks.map(task => task.name)]
      }));
    }
    const fighting = enemy => adventure.battle?.lineup.some(row => row.id === enemy.id) ? 0 :
      enemy.areas.some(area => area.id === adventure.battle?.area) ? 1 :
        adviser.active.some(task => task.kind === "kill" && task.target === enemy.id) ? 2 : 3;
    const enemies = [...adventure?.enemies.values() ?? []];
    const places = enemy => [enemy.name, ...enemy.areas.map(area => area.name)];
    if (page === "fight") return enemies.sort((first, second) => fighting(first) - fighting(second) || first.level - second.level)
      .map(enemy => ({ id: enemy.id, value: enemy, label: enemy.name + (enemy.level ? " · " + enemy.level + " 级" : ""), search: places(enemy) }));
    return [...adventure?.moves.keys() ?? []].map(name => {
      const sources = adventure.loot.get(name) ?? [];
      const priority = Math.min(...sources.map(row => fighting(row.enemy)));
      return { id: name, value: { name, sources }, label: name.replace(/^技能书[：:]/, ""), priority, search: [name, ...sources.flatMap(row => places(row.enemy))] };
    }).sort((first, second) => first.priority - second.priority);
  }

  function show() {
    if (byId("adventurePane").hidden) return;
    const context = data();
    const [title, placeholder] = travelTabs[page];
    const area = byId("adventureBody");
    const body = document.createDocumentFragment();
    pressGroup("adventure", page);
    pressGroup("reward", reward);
    put("adventureTitle", title);
    byId("adventureFilter").hidden = page === "route";
    byId("giftFilters").hidden = page !== "gift";
    byId("questFilters").hidden = page !== "quest";
    byId("wageFilter").hidden = page !== "book";
    if (page === "route") drawRoute(body, context);
    else {
      const input = byId("adventureSearch");
      input.placeholder = placeholder;
      const query = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const rows = choicesFor(context).filter(row => {
        const text = row.search.join(" ").toLowerCase();
        return query.every(word => text.includes(word));
      });
      const select = byId("adventureChoice");
      const id = setChoices(select, rows.map(row => [row.id, row.label]), target);
      const row = rows.find(choice => choice.id === id);
      select.disabled = !row;
      put("adventureCount", rows.length + (page === "book" ? " 本" : page === "fight" ? " 种" : " 人"));
      if (row) ({ gift: drawGifts, quest: drawQuests, fight: drawFight, book: drawBook })[page](body, row.value, context);
      else put("adventureHint", query.length ? "没找到匹配项，换个词试试。" : "进入游戏角色后自动读取战斗资料。");
    }
    area.replaceChildren(body);
  }

  function observe({ pricesChanged, stockChanged, formulas, socialChanged, routeChanged }) {
    const { live, adviser } = data();
    const battle = live.adventure?.battle;
    const key = battle && JSON.stringify([battle.hit, battle.skill, battle.main, battle.off, battle.level, battle.lineup, battle.moves,
      battle.supplies, battle.issues, battle.offering, battle.bagFull, battle.samples[0]?.updated, [...live.adventure.moves.values()]]);
    const equipment = battleKey !== key;
    battleKey = key;
    if (pricesChanged || formulas) wage = undefined;
    if (stockChanged || formulas || socialChanged || routeChanged || equipment) plan = null;
    if (stockChanged || formulas || socialChanged || routeChanged) {
      const alert = byId("routeAlert");
      const ready = adviser.active.filter(row => row.status === "待交");
      const jobs = routePlan(data(), false).routes.filter(row => row.matches.length);
      const parts = [];
      if (ready.length) parts.push("待交 " + ready.length + " 项");
      for (const job of jobs.slice(0, 2)) {
        const first = job.matches[0].task;
        const location = job.index ? "队列 " + job.index : "当前";
        parts.push(location + "顺路 · " + first.owner + (job.matches.length > 1 ? " 等 " + job.matches.length + " 项" : " · " + progressText(first)));
      }
      alert.hidden = !parts.length;
      if (parts.length) alert.textContent = parts.join("\n") + "  ›";
    }
    if (pricesChanged || stockChanged || formulas || socialChanged || routeChanged || equipment && ["fight", "book", "route"].includes(page)) show();
  }

  function start() {
    for (const button of all("[data-adventure]")) button.addEventListener("click", () => open(button.dataset.adventure));
    for (const button of all("[data-reward]")) button.addEventListener("click", () => {
      reward = button.dataset.reward;
      target = null;
      show();
    });
    byId("adventureSearch").addEventListener("input", () => { target = null; show(); });
    byId("adventureChoice").addEventListener("change", event => { target = event.target.value; show(); });
    byId("routeAlert").addEventListener("click", () => open("route"));
    for (const id of ["giftTarget", "giftMode", "bookWage"]) byId(id).addEventListener("change", show);
  }

  return { start, show, reset, open, observe, linkPlan };
}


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

function emblem(item, library) {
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

function createRecipeAtlas({ data, saveStars, openRecipes, chooseBatch, chooseSale, choosePlan, pickButton, openAdventure }) {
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


const orderKey = item => itemKey({ ...item, rarity: item.rarity || "rarity-0" });

function rankPrices(book, details, now = Date.now()) {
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
function checkItems(results, book, limit) {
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

async function checkPrices(items, details, active) {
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

function createDepthProbe(details, visible, redraw) {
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

function earnings(amount) {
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

function priceBreakdown(result, scratch, selected, expanded) {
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

function marketSummary(row, observe) {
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

function createLoadout({ data, details, refresh }) {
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


function workTitle(option) {
  return option.place || (option.products?.length > 1 ? option.products.map(item => item.name).join("、") : option.name);
}

function workItems(option) {
  return option.products ? option.products.map(item => item.name).join("、")
    : option.materials.map(row => `${row.name} × ${fmt(row.need)}`).join("、");
}

function matchesWork(option, search) {
  return !search || [option.skill, option.name, option.place, workItems(option)].join(" ").toLowerCase().includes(search);
}

function setSkills(id, options, includeAll, library) {
  const select = byId(id);
  const names = [...new Set(options.map(option => option.skill).filter(Boolean))];
  const values = includeAll ? ["", ...names] : names;
  const labels = values.map(name => {
    const level = library?.skills.get(name)?.level;
    return level ? `${name} · ${level} 级` : name || "全部技能";
  });
  if (select.options.length !== values.length || values.some((name, index) =>
      select.options[index].value !== name || select.options[index].text !== labels[index])) {
    const previous = select.value;
    select.replaceChildren(...values.map((name, index) => new Option(labels[index], name)));
    select.value = values.includes(previous) ? previous : names.includes("锻造") ? "锻造"
      : names.find(name => library?.skills.get(name)?.kind === "制作") || values[0] || "";
  }
  if (select.selectedIndex < 0 && values.length) select.selectedIndex = 0;
  return select.value;
}

function optionButton(title, lines, onClick) {
  const button = action(null, onClick, "choice");
  button.append(element("strong", title));
  for (const line of lines) if (line) button.append(element("small", line));
  return button;
}

function createWorkshop({ data, saveOptions, saveStars, showPane, openRecipes, openAdventure, chooseBatch, chooseSale, choosePlan, transferOption }) {
  let rankMode = "profit";
  let xpMode = "balanced";
  let rankLimit = stepSize;
  const atlas = createRecipeAtlas({ data, saveStars, openRecipes, chooseBatch, chooseSale, choosePlan, pickButton, openAdventure });
  let pickerLimit = stepSize;
  let pickerKind;
  let pickerItems = [];
  let backup;
  let goalSkill;

  function isPicked(option) {
    return data().state.options.some(entry => entry.code === option.code);
  }

  function viewPicks() {
    byId("rankScope").value = "picks";
    byId("rankSkill").value = "";
    rankMode = "profit";
    rankLimit = stepSize;
    showPane("rank", true);
  }

  function togglePick(option) {
    const { state } = data();
    const key = optionKey(option);
    const index = state.options.findIndex(entry => optionKey(entry) === key);
    if (index < 0) {
      const { code, skill, name } = option;
      state.options.push({ code, skill, name });
    } else state.options.splice(index, 1);
    saveOptions();
    show();
    toast(index < 0 ? `已加入自选 · ${state.options.length} 项` : "已移出自选");
  }

  function pickButton(option) {
    const selected = isPicked(option);
    const button = action(selected ? "已选" : "＋对比", () => togglePick(option), "compact pick-button");
    button.setAttribute("aria-pressed", String(selected));
    button.setAttribute("aria-label", (selected ? "移出对比：" : "加入对比：") + workTitle(option));
    return button;
  }

  function add(source) {
    if (!source?.name?.trim()) return toast("请先填写产物名称");
    if (!parseValue(source.output, "count") || !parseValue(source.seconds)) return toast("请填写整批产出和整批耗时");
    if (parseValue(source.fee, "money") == null) return toast("请填写制作费，无费用填 0");
    if (source.salePrice && !parseValue(source.salePrice, "count")) return toast("请核对缺价时的售价");
    if (source.experience && parseValue(source.experience) == null) return toast("请核对整批经验");
    const materials = source.materials.map(row => ({
      name: row.name.trim(), rarity: row.rarity || "rarity-0", enhance: row.enhance || 0, need: row.need,
      price: row.autoPrice ? "" : row.price ?? ""
    }));
    if (materials.some(row => !row.name || !parseValue(row.need, "count"))) return toast("请补齐材料名称和用量，或移除空行");
    if (materials.some(row => row.price !== "" && parseValue(row.price, "money") == null)) return toast("请核对材料单价");
    const option = {
      name: source.name.trim(), activity: source.activity || "", skill: source.skill?.trim() || "",
      rarity: source.rarity || "rarity-0", enhance: source.enhance || 0, perHour: Boolean(source.perHour),
      output: source.output, seconds: source.seconds, experience: source.experience ?? "", materials,
      fee: source.fee, salePrice: source.salePrice ?? ""
    };
    const { state } = data();
    const index = state.options.findIndex(entry => optionKey(entry) === optionKey(option));
    if (index < 0) state.options.push(option);
    else state.options[index] = option;
    saveOptions();
    viewPicks();
    toast(index < 0 ? "已加入自选，更新行情后会自动重算" : "已更新同一方案的用量与耗时");
  }

  function passes(option, scope) {
    if (scope === "all") return true;
    if (option.locked) return false;
    return scope !== "ready" || !option.materials.length || stockTurns(option, data().owned) > 0;
  }

  function getItems() {
    const { stock, state, live } = data();
    const items = new Map();
    const remember = item => {
      const entry = { name: item.name, rarity: item.rarity || "rarity-0", enhance: item.enhance || 0 };
      items.set(itemKey(entry), entry);
    };
    for (const source of Object.values(stock.sources)) source.items.forEach(remember);
    state.book.all().filter(quote => !expired(quote)).forEach(remember);
    live.library?.items.forEach(remember);
    return [...items.values()];
  }

  function pickerRow(item) {
    const { state, owned } = data();
    const pick = () => {
      byId("picker").close();
      if (pickerKind === "sale") chooseSale(item);
      else choosePlan(item);
    };
    if (pickerKind === "sale") {
      const quote = state.book.lookup(item);
      const count = owned(item);
      const prices = `左一 ${fmt(quote?.ask?.price)} · 右一 ${fmt(quote?.bid?.price)} · 商人${quote?.merchantEstimated ? "约 " : " "}${quote?.merchantBlocked ? "不收" : fmt(quote?.merchant)}`;
      return optionButton(itemTitle(item), [prices, count ? `可用 ${fmt(count)} 件` : ""], pick);
    }
    const summary = `${item.skill} ${item.level} 级 · ${fmt(item.seconds)} 秒/次 · ${fmt(item.experience)} 经验/次`;
    return optionButton(workTitle(item), [summary, workItems(item)], pick);
  }

  function displayPicker() {
    const search = byId("pickerSearch").value.trim().toLowerCase();
    const sale = pickerKind === "sale";
    const rows = pickerItems.filter(item => sale ? itemTitle(item).toLowerCase().includes(search) : matchesWork(item, search));
    const empty = search ? "没有匹配项，请换个关键词。" : sale ? "暂无物品。请先进入角色或读取行情。" : "暂未读取可做项目。油猴版进入角色后自动加载。";
    paintRows("picker", rows, pickerLimit, pickerRow, empty);
  }

  function openPicker(kind) {
    pickerKind = kind;
    pickerLimit = stepSize;
    const sale = kind === "sale";
    put("pickerTitle", sale ? "选择出售物品" : "选择可做项目");
    byId("pickerSearch").placeholder = sale ? "搜物品、品级或强化等级" : "搜采集点、技能、产物或材料";
    byId("pickerSearch").value = "";
    pickerItems = sale ? getItems() : (data().live.library?.options ?? []).filter(option => !option.locked);
    displayPicker();
    byId("pickerList").scrollTop = 0;
    byId("picker").showModal();
  }

  const historyLoads = new WeakMap();
  const visibleMarkets = typeof IntersectionObserver === "function" && new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting || !entry.target.isConnected) continue;
      visibleMarkets.unobserve(entry.target);
      historyLoads.get(entry.target)?.();
    }
  }, { rootMargin: "180px" });
  function onVisible(box, read) {
    if (!visibleMarkets) return read();
    historyLoads.set(box, read);
    visibleMarkets.observe(box);
  }

  function rankRow(result, index) {
    const { option, score, price, cost, runs, missing, notes } = result;
    const upgrade = rankMode === "upgrade";
    const winner = index === 0 && score != null;
    const card = element("article", null, "card pad stack rank-card" + (winner ? " winner" : ""));
    const header = element("div", null, "heading");
    const name = option.code ? workTitle(option) : option.activity ? `${option.activity} · ${itemTitle(option)}` : itemTitle(option);
    header.append(element("h2", name), element("span", score == null ? "未排名" : "第 " + (index + 1) + " 名", "eyebrow"));
    card.append(option.products?.length > 1 ? header : markItem(header, option));
    const unit = option.code ? "每次" : option.perHour ? "每小时" : "每批";
    const description = [option.skill, option.output ? `${unit} ${fmt(parseValue(option.output, "count"))} 件` : "",
      option.seconds ? `${fmt(parseValue(option.seconds))} 秒` : "",
      option.experience ? `${fmt(parseValue(option.experience))} 经验` : ""].filter(Boolean).join(" · ");
    if (upgrade && score != null) {
      card.append(element("strong", (xpMode === "balanced" ? "综合 " : "实得 ") + fmt(score) + " 经验/分", "rank-score"));
    }
    if (description) card.append(element("p", description, "hint"));
    if (result.sales || result.alternate?.sales) {
      const selected = byId("rankBasis").value;
      const direct = selected === "direct" ? result : result.alternate;
      const scratch = selected === "direct" ? result.alternate : result;
      const sale = { bid: "右一即卖", ask: "左一挂售假设成交", merchant: "商人回收" }[byId("sellSide").value];
      const heading = element("div", null, "line rank-label");
      heading.append(element("b", (result.target ? "升级净收益" : "每小时净收益") + " · " + sale), element("small", "点价格看公式"));
      card.append(heading, priceBreakdown(direct, false, selected === "direct", expanded));
      if (option.materials.length) card.append(priceBreakdown(scratch, true, selected === "scratch", expanded));
      const rows = result.sales ?? result.alternate.sales;
      for (const row of rows) {
        if (rows.length > 1) card.append(element("b", row.item.name));
        card.append(marketSummary(row, !backup && onVisible));
      }
      if (notes?.length) card.append(element("p", notes.join(" · "), "hint gold"));
    } else card.append(element("p", missing.join("、"), "hint gold"));
    const actions = element("div", null, "actions");
    if (byId("rankScope").value === "picks") {
      actions.append(action("移除", () => togglePick(option), "link remove-option"));
    } else if (option.code) actions.append(pickButton(option));
    if (platform.openMarket && !backup) {
      const items = option.products ?? [option];
      for (const item of items) {
        const jump = action(items.length === 1 ? "跳转市场" : item.name + "市场", async () => {
          jump.disabled = true;
          try { await platform.openMarket(item); } finally { jump.disabled = false; }
        }, "link rank-jump");
        actions.append(jump);
      }
    }
    if (option.code) {
      const turns = result.target && Number.isSafeInteger(runs) && runs > 0 ? runs : undefined;
      if (option.kind === "制作") actions.append(action("看配方", () => chooseBatch(option, turns)));
      if (!option.locked) actions.append(action("规划", () => choosePlan(option, turns)));
    } else {
      actions.append(action("带入试算", () => transferOption(option, cost, byId("sellSide").value === "merchant" ? null : price)));
    }
    card.append(actions);
    return card;
  }

  function rankTarget(skill, upgrade, library) {
    const current = library?.skills.get(skill);
    const level = current?.level;
    const automatic = Boolean(level && current.xp != null);
    const input = byId("targetLevel");
    if (upgrade && goalSkill !== skill) {
      goalSkill = skill;
      input.value = "";
      validate(input);
      byId("targetXP").value = "";
      validate(byId("targetXP"));
    }
    byId("levelGoal").hidden = !upgrade || !skill || !automatic;
    byId("xpGoal").hidden = !upgrade || !skill || automatic;
    byId("rankProgress").hidden = !upgrade || !skill;
    if (!upgrade || !skill) return null;
    if (!automatic) {
      put("rankProgress", "未读取到本级经验，默认按一小时计算，可填写还需经验。");
      return parseValue(byId("targetXP").value);
    }
    input.placeholder = level < 200 ? `下一级 · ${level + 1}` : "已满级";
    const goal = input.value.trim() ? parseValue(input.value, "count") : level + 1;
    const target = experienceTo(current, goal);
    put("rankProgress", level >= 200 ? "当前技能已满级。" : !target ? `目标应为 ${level + 1} 至 200 级。`
      : `${skill} ${level} → ${goal} 级 · 还需 ${fmt(target)} 经验`, target ? "gold" : "warn");
    return target;
  }

  function displayLeaders(results, visible) {
    const leaders = new Map();
    if (visible) for (const { option, value } of results) {
      if (value != null && option.skill && !leaders.has(option.skill)) leaders.set(option.skill, { option, value });
    }
    byId("skillLeaders").hidden = !leaders.size;
    const rows = [...leaders.values()].map(({ option, value }) => {
      const button = action(null, () => {
        byId("rankSkill").value = option.skill;
        rankLimit = stepSize;
        showPane("rank", true);
      }, "leader");
      const amount = element("strong", earnings(value));
      amount.dataset.tone = tone(value);
      button.append(element("b", option.skill), element("span", workTitle(option)), amount);
      return button;
    });
    byId("rankSummary").replaceChildren(...rows);
  }

  function displayFallback(live) {
    const option = !live.library && workOption(live.selection);
    const canFill = !live.library && rankMode === "upgrade" && live.activeSkill?.xp > 0;
    byId("rankFallback").hidden = !option && !canFill;
    byId("captureOption").hidden = !option;
    if (option) put("captureOption", "加入自选：" + option.name);
    byId("rankFillXP").hidden = !canFill;
    if (canFill) put("rankFillXP", `填入${live.activeSkill.name}升级所需 · ${fmt(live.activeSkill.xp)} 经验`);
  }

  const expanded = new Set();
  const details = new Map();
  const loadout = createLoadout({ data, details, refresh(automatic, reset) {
    if (reset) rankLimit = stepSize;
    displayRanks(automatic);
  } });
  let checking;
  let delay;

  async function verifyRows(rows, depth) {
    if (checking || backup || byId("rankPane").hidden || !platform.recipeBook) return;
    clearTimeout(delay);
    const request = {};
    checking = request;
    const active = () => checking === request && !backup && !byId("rankPane").hidden;
    const button = byId("rankVerify");
    button.disabled = true;
    button.textContent = "核价中…";
    try {
      const items = checkItems(rows, depth, stepSize);
      await checkPrices(items, details, active);
    } finally {
      if (checking === request) {
        checking = null;
        if (!byId("rankPane").hidden) displayRanks(false);
      }
    }
  }

  function resetRanks() {
    loadout.reset();
    checking = null;
    clearTimeout(delay);
    expanded.clear();
    details.clear();
  }

  function displayRanks(automatic = true) {
    const gearMode = rankMode === "gear";
    pressGroup("rank-mode", rankMode);
    put("rankTitle", gearMode ? "换装与回本" : "收益对比");
    byId("workFilters").hidden = byId("workNote").hidden = gearMode;
    byId("gearFilters").hidden = !gearMode;
    if (gearMode) {
      if (visibleMarkets) visibleMarkets.disconnect();
      byId("skillLeaders").hidden = true;
      return loadout.display(rankLimit, automatic);
    }
    loadout.stop();
    const { live, state } = data();
    displayFallback(live);
    const { library } = live;
    const upgrade = rankMode === "upgrade";
    const scope = byId("rankScope").value;
    const picks = scope === "picks";
    const options = library?.options ?? [];
    const byCode = new Map(options.map(option => [option.code, option]));
    const pool = picks ? state.options.map(option => option.code ? byCode.get(option.code) ?? option : option)
      : options.filter(option => passes(option, scope));
    const skill = setSkills("rankSkill", pool, !upgrade, library);
    const target = rankTarget(skill, upgrade, library);
    const candidates = pool.filter(option => !skill || option.skill === skill);
    const side = byId("sellSide").value;
    const balanced = upgrade && xpMode === "balanced";
    byId("experienceModes").hidden = !upgrade;
    byId("incomeField").hidden = !balanced;
    pressGroup("xp-mode", xpMode);
    const field = byId("rankIncome");
    const benchmark = balanced ? gatheringIncome(options, state.book) : null;
    field.placeholder = benchmark ? "采集 " + fmt(benchmark) : "默认 100";
    const income = balanced ? (field.value.trim() ? parseValue(field.value, "money") : benchmark ?? 100) : null;
    const byHour = !byId("xpGoal").hidden && !byId("targetXP").value.trim();
    const ready = !upgrade || (skill && (target || byHour) && (!balanced || income));
    const depth = rankPrices(state.book, details);
    const recipes = craftIndex(options);
    const scratch = byId("rankBasis").value === "scratch";
    function evaluate(option, index) {
      const result = evaluateOption(option, depth, side, target, index);
      return upgrade ? rankExperience(result, income) : { ...result, score: result.value };
    }
    const results = ready ? candidates.map(option => {
      if (option.code && !byCode.has(option.code)) return {
        option: { ...option, locked: "项目未加载" }, score: null, value: null, missing: ["未读到此项目，请检查角色或配方版本"]
      };
      const direct = evaluate(option);
      const full = option.materials.length ? evaluate(option, recipes) : direct;
      return scratch ? { ...full, alternate: direct } : { ...direct, alternate: full };
    }) : [];
    // 只给可执行的方案排名。待核对项目优先展示已有买卖报价的配方。
    function pendingOrder(entry) {
      if (!entry.sales || entry.option.locked) return 4;
      if (side === "bid" && !entry.sales.every(row => row.quote?.bid)) return 3;
      if (entry.inputs.some(input => input.price == null)) return 2;
      if (entry.inputs.some(input => input.available != null && input.available < input.need)) return 1;
      return 0;
    }
    results.sort((first, second) => {
      if (first.score == null && second.score == null) return pendingOrder(first) - pendingOrder(second) ||
        (upgrade ? (second.xpRate ?? 0) - (first.xpRate ?? 0) : 0);
      if (first.score == null || second.score == null) return Number(first.score == null) - Number(second.score == null);
      return second.score - first.score || first.time - second.time;
    });
    const valid = results.filter(result => result.score != null).length;
    put("rankCount", `${valid} 已排名 / ${candidates.length} 项`);
    const hint = [!upgrade ? "按每小时净收益从高到低排。" : balanced ?
      "综合经验/分 = 实得经验 ÷（工作分钟 + 补赚亏损的分钟）。" : "按实得经验/分从高到低排，价格和销量不影响名次。"];
    if (balanced && !field.value.trim()) hint.push(benchmark ? "赚银速度取可做采集卖商人的最高值，可改填。" : "无采集数据，暂按 100 银/分，可改填。");
    if (balanced && !income) hint.push("请填写大于 0 的赚银速度。");
    if (side === "bid") hint.push("仅算右一能收的数量，余货不计收入。");
    if (side === "ask") hint.push("假设全部挂售成交，不能保证即卖。");
    if (scope === "ready") hint.push("现料至少够做一次。");
    if (ready && candidates.length > valid && (!upgrade || balanced)) hint.push("缺价、数量待核、材料不足或未解锁不排名。");
    put("rankHint", hint.join(""));
    const verify = byId("rankVerify");
    const needsCheck = results.filter(entry => entry.value == null && pendingOrder(entry) === 0 &&
      (entry.inputs.some(input => input.available == null && !input.manual) ||
        side === "bid" && entry.sales.some(row => row.atBid == null)));
    verify.hidden = !platform.recipeBook || backup || !results.length || live.sync?.auto === false;
    verify.textContent = checking ? "核价中…" : needsCheck.length ? "核对下组报价" : "核对当前报价";
    verify.disabled = Boolean(checking);
    verify.onclick = () => verifyRows(needsCheck.length ? needsCheck : results, depth);
    if (!verify.hidden && automatic && !checking) {
      clearTimeout(delay);
      delay = setTimeout(() => verifyRows(results, depth), 400);
    }
    displayLeaders(results, !upgrade && !skill);
    let empty = picks ? "还没有自选。去合成表点「＋对比」，或从最赚钱排行添加。" : !options.length
      ? "尚未加载角色项目。油猴版进入角色后会自动列出，也可查看自选。" : "没有符合条件的项目，请换个范围或技能。";
    if (upgrade && pool.length && !skill) empty = "请选择有技能名称的方案。";
    else if (balanced && !income) empty = "请输入有效的赚银速度，或留空使用默认值。";
    else if (upgrade && candidates.length && !target && !byHour) empty = "请核对升级目标。";
    if (visibleMarkets) visibleMarkets.disconnect();
    paintRows("rank", results, rankLimit, rankRow, empty);
  }

  function show() {
    atlas.show();
    if (byId("rankPane").hidden) { checking = null; clearTimeout(delay); loadout.stop(); }
    if (!byId("rankPane").hidden) displayRanks();
  }

  function observe(prices, inventory, formulas, progress, gearChanged) {
    const { live } = data();
    if (formulas || inventory || prices) atlas.show();
    const ready = byId("rankScope").value === "ready";
    if (!byId("rankPane").hidden) {
      if (rankMode === "gear") {
        if (prices || formulas || inventory || gearChanged) displayRanks(prices || formulas || gearChanged);
      } else if (prices || formulas || (inventory && ready) || (progress && rankMode === "upgrade")) displayRanks();
      else displayFallback(live);
    }
    if (byId("picker").open && (formulas || prices || inventory)) {
      pickerItems = pickerKind === "sale" ? getItems() : (live.library?.options ?? []).filter(option => !option.locked);
      displayPicker();
    }
  }

  function preview(active) {
    resetRanks();
    atlas.preview(active);
    const fields = ["rankScope", "rankSkill", "targetLevel", "targetXP", "rankIncome", "rankBasis", "sellSide", "recipeSearch", "recipeScope", "recipeSkill"];
    if (active) {
      const skills = ["rankSkill", "recipeSkill"].map(id => [id, Array.from(byId(id).options)]);
      backup = { rankMode, xpMode, goalSkill, skills, values: Object.fromEntries(fields.map(id => [id, byId(id).value])) };
      rankMode = "profit";
      xpMode = "balanced";
      goalSkill = undefined;
      byId("rankScope").value = byId("recipeScope").value = "eligible";
      byId("rankBasis").value = "direct";
      byId("sellSide").value = "bid";
      for (const id of ["rankSkill", "targetLevel", "targetXP", "rankIncome", "recipeSearch", "recipeSkill"]) byId(id).value = "";
    } else {
      ({ rankMode, xpMode, goalSkill } = backup);
      for (const [id, options] of backup.skills) byId(id).replaceChildren(...options);
      for (const id of fields) byId(id).value = backup.values[id];
      backup = null;
    }
    validate(byId("rankIncome"));
    validate(byId("targetLevel"));
    validate(byId("targetXP"));
    rankLimit = stepSize;
  }

  function start() {
    loadout.start();
    for (const button of all("[data-rank-mode]")) button.addEventListener("click", () => {
      checking = null;
      clearTimeout(delay);
      rankMode = button.dataset.rankMode;
      rankLimit = stepSize;
      if (rankMode === "profit") byId("rankSkill").value = "";
      displayRanks();
    });
    for (const button of all("[data-xp-mode]")) button.addEventListener("click", () => {
      xpMode = button.dataset.xpMode;
      rankLimit = stepSize;
      displayRanks();
    });
    atlas.start();
    for (const id of ["rankSkill", "rankBasis", "sellSide", "rankScope", "targetLevel", "targetXP", "rankIncome"]) {
      byId(id).addEventListener(id.startsWith("target") || id === "rankIncome" ? "input" : "change", event => {
        checking = null;
        clearTimeout(delay);
        validate(event.target);
        if (id === "rankScope" && rankMode === "profit") byId("rankSkill").value = "";
        rankLimit = stepSize;
        displayRanks();
      });
    }
    byId("rankMore").addEventListener("click", () => { rankLimit += stepSize; displayRanks(); });
    byId("rankRecipes").addEventListener("click", openRecipes);
    byId("rankMarket").addEventListener("click", () => showPane("sale", true));
    byId("openPicks").addEventListener("click", viewPicks);
    byId("pickPlan").addEventListener("click", () => openPicker("plan"));
    byId("pickSale").addEventListener("click", () => openPicker("sale"));
    byId("pickerClose").addEventListener("click", () => byId("picker").close());
    byId("pickerMore").addEventListener("click", () => { pickerLimit += stepSize; displayPicker(); });
    byId("pickerSearch").addEventListener("input", () => {
      pickerLimit = stepSize;
      byId("pickerList").scrollTop = 0;
      displayPicker();
    });
    byId("captureOption").addEventListener("click", () => add(workOption(data().live.selection)));
    byId("rankFillXP").addEventListener("click", () => {
      const skill = data().live.activeSkill;
      if (!skill) return;
      if (!data().state.options.some(entry => entry.skill === skill.name)) return toast("请先添加该技能的自选方案");
      byId("rankScope").value = "picks";
      displayRanks();
      byId("rankSkill").value = skill.name;
      goalSkill = skill.name;
      byId("targetXP").value = String(skill.xp);
      validate(byId("targetXP"));
      displayRanks();
    });
  }

  return { start, show, observe, add, isPicked, togglePick, viewPicks, preview, inspect: atlas.inspect, reset() { resetRanks(); atlas.reset(); } };
}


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

function createJournal({ showPane, applyQuote, transferOption, updatePrices, chooseSale, choosePlan, chooseBatch, openRecipes }) {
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
})();
