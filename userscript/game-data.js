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
