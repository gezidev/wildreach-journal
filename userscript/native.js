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
