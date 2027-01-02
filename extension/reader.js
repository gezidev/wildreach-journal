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
