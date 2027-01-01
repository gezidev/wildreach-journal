function createQuoteTips(readItem) {
  const selector = ".tip-head.item-head";
  const marker = "[data-wr-quotes]";
  const formatter = new Intl.NumberFormat("zh-CN");
  let book;
  let hasPrices;
  let hints;

  function paint(head) {
    const meta = head.querySelector(".item-head-text .item-head-meta");
    const item = meta && book && readItem(head);
    let strip = head.querySelector(marker);
    if (!item) {
      strip?.remove();
      return;
    }
    const quote = book.lookup(item);
    const ask = quote?.ask?.price;
    const bid = quote?.bid?.price;
    const notes = hints?.(item) ?? [];
    const signature = JSON.stringify([item, ask, bid, hasPrices, quote?.source, notes]);
    if (strip?.dataset.wrQuotes === signature && meta.nextElementSibling === strip) return;
    if (!strip) {
      strip = document.createElement("div");
      strip.style.cssText = "display:flex;flex-wrap:wrap;gap:2px .85em;margin-top:4px;line-height:1.35;font-size:var(--font-s,14px);pointer-events:none;flex-basis:100%";
    }
    strip.dataset.wrQuotes = signature;
    strip.replaceChildren();
    function label(caption, color) {
      const span = document.createElement("span");
      span.textContent = caption;
      span.style.color = color;
      strip.append(span);
      return span;
    }
    const gold = "var(--ui-accent,#efc775)";
    if (!hasPrices && !ask && !bid) label("市场价 · 在手札「市场」读取行情", gold);
    else {
      label("最低卖价 " + (ask ? formatter.format(ask) + " 银" : "暂无"), gold);
      label("最高收购价 " + (bid ? formatter.format(bid) + " 银" : "暂无"), "var(--up,#b0e888)");
      if (quote?.source === "list") label("列表参考", gold);
    }
    for (const note of notes) {
      const warning = note.startsWith("忌送") || note.startsWith("交付") || note.startsWith("该物品");
      const line = label(note, warning ? "var(--bad-on-wood,#ff9876)" : "var(--ui-text-soft,#d3c2b1)");
      line.style.cssText += ";flex-basis:100%;white-space:normal;overflow-wrap:anywhere;font-size:.9em";
    }
    if (meta.nextElementSibling !== strip) meta.after(strip);
  }

  const changes = new MutationObserver(records => {
    if (!book) return;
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
  return (next, readHints, pricesChanged) => {
    if (!book && next) changes.observe(document.body, {
      childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class"]
    });
    if (!next) changes.disconnect();
    hints = readHints;
    if (pricesChanged || book !== next) hasPrices = next?.all().some(entry => !expired(entry) && (entry.ask || entry.bid));
    book = next;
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
  let tipBook;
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
    renderInline(status, book, stock, changed, pricesChanged = changed, readHints) {
      const next = ["ready", "loading"].includes(status.connection) ? book : null;
      library = status.library;
      if (next !== tipBook || changed) renderTips(next, readHints, pricesChanged);
      tipBook = next;
      inlineState = { status, book, stock };
      syncEntry(changed);
    },
    preview(active) {
      if (active) {
        tipBook = null;
        renderTips(null);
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
