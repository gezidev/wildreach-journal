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
