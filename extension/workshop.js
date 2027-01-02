import { platform } from "./platform.js";
import { earnings, rankPrices, checkItems, checkPrices, priceBreakdown, marketSummary } from "./ranking.js";
import { byId, all, fmt, tone, put, toast, validate, element, action, markItem, paintRows, pressGroup, stepSize } from "./view.js";
import { createRecipeAtlas } from "./recipes.js";
import { createLoadout } from "./loadout.js";
import { parseValue, experienceTo } from "./calculations.js";
import { itemKey, itemTitle, expired, evaluateOption, craftIndex, gatheringIncome, rankExperience, workOption, optionKey, stockTurns } from "./economy.js";

export function workTitle(option) {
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

export function createWorkshop({ data, saveOptions, saveStars, showPane, openRecipes, openAdventure, chooseBatch, chooseSale, choosePlan, transferOption }) {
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
