import { byId, all, fmt, put, duration, element, action, markItem, setChoices, pressGroup } from "./view.js";
import { itemKey, itemTitle } from "./economy.js";
import { goalVerbs, bondScore, giftChoices, remainingFor, actionFor, routeEstimate, routePlan, checkEnemy, bookEstimate, likelyWithin, bestWage } from "./strategy.js";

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

export function createAdventure({ data, showPane, inspect, choosePlan, chooseBatch }) {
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
