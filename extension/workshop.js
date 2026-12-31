import { byId, all, fmt, signed, tone, put, toast, duration, validate, element, action, markItem, paintRows, pressGroup, stepSize } from "./view.js";
import { createRecipeAtlas } from "./recipes.js";
import { parseValue, experienceTo } from "./calculations.js";
import { itemKey, itemTitle, expired, evaluateOption, workOption, optionKey, stockTurns } from "./economy.js";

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

  function rankRow(result, index) {
    const { option, value, price, cost, runs, time, missing, notes } = result;
    const upgrade = rankMode === "upgrade";
    const winner = index === 0 && value != null;
    const card = element("article", null, "card pad stack rank-card" + (winner ? " winner" : ""));
    const header = element("div", null, "heading");
    const name = option.code ? workTitle(option) : option.activity ? `${option.activity} · ${itemTitle(option)}` : itemTitle(option);
    header.append(element("h2", name), element("span", value == null ? "未排名" : "第 " + (index + 1) + " 名", "eyebrow"));
    card.append(option.products?.length > 1 ? header : markItem(header, option));
    const unit = option.code ? "每次" : option.perHour ? "每小时" : "每批";
    const description = [option.skill, option.output ? `${unit} ${fmt(parseValue(option.output, "count"))} 件` : "",
      option.seconds ? `${fmt(parseValue(option.seconds))} 秒` : "",
      option.experience ? `${fmt(parseValue(option.experience))} 经验` : ""].filter(Boolean).join(" · ");
    if (description) card.append(element("p", description, "hint"));
    if (value == null) {
      const warning = element("p", missing.join("、"), "hint");
      warning.dataset.tone = "warn";
      card.append(warning);
    } else {
      const line = element("div", null, "line");
      const label = upgrade ? "升级净花费" : "每小时净利";
      const amount = element("strong", (upgrade ? fmt(value) : signed(value)) + " 银", "big");
      amount.dataset.tone = tone(upgrade ? -value : value);
      line.append(element("span", label), amount);
      card.append(line);
      if (option.code) {
        const period = upgrade ? `${fmt(runs)} 次 · ${duration(time)}` : `${fmt(runs)} 次/时`;
        card.append(element("p", `${period} · 成本 ${fmt(result.expenses)} · 实收 ${fmt(result.receipts)}`, "hint"));
        const products = result.sales.map(row => `${row.item.name} × ${fmt(row.quantity)}，单价 ${fmt(row.price)}`);
        card.append(element("p", products.join("；"), "hint"));
      } else {
        const explanation = [`${unit}成本 ${fmt(cost)}`, `售价 ${fmt(price)}`, `保本 ${fmt(result.breakEven)}`];
        if (upgrade) explanation.push(option.perHour ? duration(time) : `${fmt(runs)} 批 / ${duration(time)}`);
        card.append(element("p", explanation.join(" · "), "hint"));
      }
      if (notes.length) card.append(element("p", notes.join(" · "), "hint gold"));
    }
    const actions = element("div", null, "actions");
    if (byId("rankScope").value === "picks") {
      actions.append(action("移除", () => togglePick(option), "link remove-option"));
    } else if (option.code) actions.append(pickButton(option));
    if (option.code) {
      const turns = upgrade && Number.isSafeInteger(runs) && runs > 0 ? runs : undefined;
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
      put("rankProgress", "没有读取到本级经验，请填还差多少经验。");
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
      const amount = element("strong", signed(value) + " 银");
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

  function displayRanks() {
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
    pressGroup("rank-mode", rankMode);
    const skill = setSkills("rankSkill", pool, !upgrade, library);
    const target = rankTarget(skill, upgrade, library);
    const candidates = pool.filter(option => !skill || option.skill === skill);
    const side = byId("sellSide").value;
    const ready = !upgrade || (skill && target);
    const results = ready ? candidates.map(option => option.code && !byCode.has(option.code)
      ? { option: { ...option, locked: "项目未加载" }, value: null, missing: ["未读到此项目，请检查角色或配方版本"] }
      : evaluateOption(option, state.book, side, target)) : [];
    results.sort((first, second) => {
      if (first.value == null || second.value == null) return Number(first.value == null) - Number(second.value == null);
      return upgrade ? first.value - second.value || first.time - second.time : second.value - first.value;
    });
    const valid = results.filter(result => result.value != null).length;
    put("rankCount", `${valid} 可比 / ${candidates.length} 项`);
    const hint = [upgrade ? "固定做同一项目，按成本减实收从低到高排，负数表示赚钱。" : "按每小时净利从高到低排。"];
    if (scope === "ready") hint.push("现料够做至少一次，后续缺料按左一补。");
    if (ready && candidates.length > valid) hint.push(`${candidates.length - valid} 项资料不足或未解锁，不排名。`);
    if (!upgrade && valid && results[0].value <= 0) hint.push("当前可比项目均没有正收益。");
    put("rankHint", hint.join(""));
    displayLeaders(results, !upgrade && !skill);
    let empty = picks ? "还没有自选。去合成表点「＋对比」，或从最赚钱排行添加。" : !options.length
      ? "尚未加载角色项目。油猴版进入角色后会自动列出，也可查看自选。" : "没有符合条件的项目，请换个范围或技能。";
    if (upgrade && pool.length && !skill) empty = "请选择有技能名称的方案。";
    else if (upgrade && candidates.length && !target) empty = "请核对升级目标。";
    paintRows("rank", results, rankLimit, rankRow, empty);
  }

  function show() {
    atlas.show();
    if (!byId("rankPane").hidden) displayRanks();
  }

  function observe(prices, inventory, formulas, progress) {
    const { live } = data();
    if (formulas || inventory || prices) atlas.show();
    const ready = byId("rankScope").value === "ready";
    if (!byId("rankPane").hidden) {
      if (prices || formulas || (inventory && ready) || (progress && rankMode === "upgrade")) displayRanks();
      else displayFallback(live);
    }
    if (byId("picker").open && (formulas || prices || inventory)) {
      pickerItems = pickerKind === "sale" ? getItems() : (live.library?.options ?? []).filter(option => !option.locked);
      displayPicker();
    }
  }

  function preview(active) {
    atlas.preview(active);
    const fields = ["rankScope", "rankSkill", "targetLevel", "targetXP", "sellSide", "recipeSearch", "recipeScope", "recipeSkill"];
    if (active) {
      const skills = ["rankSkill", "recipeSkill"].map(id => [id, Array.from(byId(id).options)]);
      backup = { rankMode, goalSkill, skills, values: Object.fromEntries(fields.map(id => [id, byId(id).value])) };
      rankMode = "profit";
      goalSkill = undefined;
      byId("rankScope").value = byId("recipeScope").value = "eligible";
      byId("sellSide").value = "bid";
      for (const id of ["rankSkill", "targetLevel", "targetXP", "recipeSearch", "recipeSkill"]) byId(id).value = "";
    } else {
      ({ rankMode, goalSkill } = backup);
      for (const [id, options] of backup.skills) byId(id).replaceChildren(...options);
      for (const id of fields) byId(id).value = backup.values[id];
      backup = null;
    }
    validate(byId("targetLevel"));
    validate(byId("targetXP"));
    rankLimit = stepSize;
  }

  function start() {
    for (const button of all("[data-rank-mode]")) button.addEventListener("click", () => {
      rankMode = button.dataset.rankMode;
      rankLimit = stepSize;
      if (rankMode === "profit") byId("rankSkill").value = "";
      displayRanks();
    });
    atlas.start();
    for (const id of ["rankSkill", "sellSide", "rankScope", "targetLevel", "targetXP"]) {
      byId(id).addEventListener(id.startsWith("target") ? "input" : "change", event => {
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

  return { start, show, observe, add, isPicked, togglePick, viewPicks, preview, inspect: atlas.inspect, reset: atlas.reset };
}
