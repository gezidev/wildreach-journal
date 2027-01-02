import { residentGuide } from "./residents.js";
import { itemKey, evaluateOption } from "./economy.js";
import { estimateSale } from "./calculations.js";

const bondMarks = [[0, 0], [15, 20], [40, 60], [60, 120], [90, 180]];

export function bondPoints(score) {
  const index = Math.max(1, bondMarks.findIndex(([display]) => display >= score));
  const [lower, raw] = bondMarks[index - 1];
  const [upper, end] = bondMarks[index];
  return score >= 90 ? 180 : raw + Math.ceil((Math.max(score, 0) - lower) * (end - raw) / (upper - lower));
}

export function bondScore(points) {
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

export const goalVerbs = { hand: "交付", craft: "制作", kill: "击败", gather: "采集", talk: "对话" };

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

export function buildAdviser(adventure, stock, owned) {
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

export function giftChoices(person, target, mode, context, allocated = new Map()) {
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

export function dropChance(drop, enemy, battle, grade) {
  const offering = enemy.offering && drop.rare ? [1, 1.25, 1.6, 2, 2.5][grade ?? 0] ?? 1 : 1;
  const bonus = drop.rare || drop.chance <= 0.01 ? 1 + (battle?.dropPct ?? 0) / 100 : 1;
  return Math.min(1, Math.max(0, drop.chance * offering * bonus));
}

export function likelyWithin(rate, count) {
  return rate >= 1 && count > 0 ? 1 : count > 0 && rate > 0 ? -Math.expm1(count * Math.log1p(-rate)) : 0;
}

export function actionFor(code, context, details = {}) {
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

export function remainingFor(task) {
  if (task.status === "待交" || task.status === "完成") return 0;
  if (task.kind === "hand") return task.short ? task.short + (task.before ?? 0) : task.short;
  return Math.max(0, task.need - (task.done ?? 0)) + (task.before ?? 0);
}

export function routeEstimate(task, action, adventure) {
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

export function routePlan(context, includeAlternatives = true) {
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

export function checkEnemy(enemy, battle) {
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

export function bestWage(context) {
  let best;
  for (const option of context.live.library?.options ?? []) {
    if (option.locked) continue;
    const hourly = evaluateOption(option, context.state.book, "bid").hourly;
    if (hourly != null && (!best || hourly > best.hourly)) best = { name: option.place ?? option.name, hourly: Math.max(0, hourly) };
  }
  return best;
}

export function bookEstimate(source, context, wage) {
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
