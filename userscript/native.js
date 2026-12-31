function createNativeIntegration({ launcher, sheet, openPanel, scheduleFit, containEvents }, styles) {
  const strip = document.createElement("div");
  strip.id = "wildreach-inline";
  strip.lang = "zh-CN";
  const shadow = strip.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = styles;
  const row = document.createElement("div");
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", "荒野手札");
  shadow.append(style, row);
  containEvents(shadow);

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

  function mount(status, bar) {
    let body;
    let target;
    if (status && ["ready", "loading"].includes(status.connection)) {
      body = Array.from(document.querySelectorAll(".board > .board-body")).reverse().find(visibleGameEntry);
      target = body?.parentElement ?? bar;
    }
    if (strip.parentElement !== (target ?? null) || (body && strip.nextElementSibling !== body)) {
      observer?.disconnect();
      if (target) {
        strip.dataset.location = body ? "board" : "hud";
        target.insertBefore(strip, body ?? null);
        observer?.observe(target);
      } else {
        strip.remove();
      }
      scheduleFit();
    }
    return { body, target };
  }

  function fit(offset, height) {
    const bounds = strip.closest(".board")?.getBoundingClientRect();
    const aligned = bounds && bounds.width >= 300 && bounds.height >= 300 && bounds.left >= 0 &&
      bounds.right <= window.innerWidth + 1 && bounds.top >= offset - 1 && bounds.bottom <= offset + height + 1;
    sheet.toggleAttribute("data-wr-aligned", Boolean(aligned));
    if (!aligned) return;
    for (const key of ["top", "left", "width", "height"]) {
      sheet.style.setProperty("--board-" + key, bounds[key] + "px");
    }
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
    const { body, target } = mount(status, bar);
    if (!target) return;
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
    if (body?.querySelector(".bag-page, .bank-page:not(.fwk-page), .gear-sheet")) {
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
    mounted: () => strip.isConnected,
    trigger: () => strip.isConnected ? (lastTrigger.hidden || lastTrigger.disabled ? home : lastTrigger) : null,
    fit, render
  };
}
