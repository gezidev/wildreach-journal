import { evaluateOption, expired, itemKey, itemTitle } from "./economy.js";

const feeRates = [0.772, 1.588, 2.74, 5.47, 9.101, 17.323, 32.9137];
const gearStyles = {
  "copper-helm": "melee", "copper-mail": "melee", "copper-boots": "melee",
  "leather-cap": "ranged", "leather-armor": "ranged", "leather-boots": "ranged",
  "mage-hat": "magic", "mage-robe": "magic", "cloth-shoes": "magic"
};
const gearSlots = { main: "主手", off: "副手", head: "头部", body: "身体", feet: "足部", ring: "戒指", neck: "项链", mount: "坐骑" };
const gearLevels = [1, 15, 30, 45, 60, 75, 90, 100];
const gearJewels = {
  "copper-ring": ["ringAttack", [0.007, 0.01, 0.013, 0.017, 0.02, 0.023, 0.027]],
  "copper-necklace": ["pierce", [0.02, 0.03, 0.035, 0.045, 0.055, 0.065, 0.07]],
  "garnet-ring": ["move", [0.013, 0.019, 0.025, 0.031, 0.038, 0.044, 0.05]],
  "garnet-necklace": ["move", [0.008, 0.011, 0.015, 0.019, 0.023, 0.026, 0.03]]
};
const gearHours = [0.2, 0.3, 0.4, 0.5, 0.6, 2.5, 4.5, 7, 10, 14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52];
const gearStats = ["dps", "hit", "phys", "magicDef", "dodge", "pierce", "move", "ride"];
const gearTraitSlots = ["off", "head", "body", "feet", "ring"];
const gearDelta = (before, after, name) => Math.round((after[name] - before[name]) * 1e8) / 1e8;

export function toolSeconds(option, bonus) {
  const speed = option.additive ? option.speedBase + bonus : option.speedBase * (1 + bonus);
  return Math.round((option.baseSeconds / speed - (option.adjustment ?? 0)) * 10) / 10;
}

function equipmentBoost(state, rules) {
  let boost = 0;
  for (const slot of state.boostSlots ?? []) {
    for (const effect of slot?.effects ?? []) if (effect.kind === "attack") boost = Math.max(boost, effect.amount ?? 0);
  }
  for (const buff of state.fight?.buffs ?? []) if (buff.buff === "attack") boost += buff.amount ?? 0;
  if (rules.mealTiers !== false && state.mealUntilMs >= state.nowMs) boost += state.mealAttack ?? 0;
  return boost;
}

function compatibleOff(main, off, rules) {
  if (!off) return true;
  if (off.def.offhand) return main?.def.weapon?.skill === off.def.offhand.skill;
  if (off.def.weapon) return rules.dualWield !== false && main?.dual && off.dual;
  return main?.def.hands !== 2;
}

function outfitStats(worn, levels, boost, rules) {
  const weapon = worn.main?.def.weapon ?? { skill: "melee", attack: 2, intervalMs: 2400 };
  const style = weapon.skill;
  const level = levels[style];
  const stats = { style, mixed: 0, phys: 0, magicDef: 0, hit: level, dodge: 0, pierce: 0, move: 0, ride: 0, ringAttack: 0 };
  const mainScale = worn.main?.scale ?? 1;
  let base = weapon.attack * mainScale;
  let damage = 1;
  let accuracy = 1;
  stats.hit += (weapon.hit ?? 0) * mainScale;
  for (const [slot, piece] of Object.entries(worn)) {
    if (!piece || !Object.hasOwn(gearSlots, slot)) continue;
    const { def, scale, type, tier } = piece;
    for (const stat of ["phys", "magicDef", "dodge", "hit"]) {
      const value = def[stat] ?? 0;
      stats[stat] += value < 0 ? value : value * scale;
    }
    if (rules.armorStylePenalty !== false && gearStyles[type] && gearStyles[type] !== style) stats.mixed++;
    if (gearTraitSlots.includes(slot)) {
      base += (def.flats?.[style + "-attack"] ?? 0) * scale;
      damage += (def.traits?.[style + "-damage"] ?? 0) + (def.traits?.["all-damage"] ?? 0);
      accuracy += def.traits?.[style + "-hit"] ?? 0;
    }
    if (rules.jewelryRoles !== false && gearJewels[type]) {
      const [stat, rates] = gearJewels[type];
      stats[stat] += (rates[tier - 1] ?? 0) * scale * 100;
    }
    if (slot === "mount") stats.ride = piece.ride;
  }
  const off = worn.off;
  const extra = !off || !compatibleOff(worn.main, off, rules) ? 0
    : off.def.weapon ? [0.09, 0.10, 0.11, 0.12, 0.13, 0.14, 0.15][off.tier - 1] ?? 0 : off.def.offhand?.bonus ?? 0;
  stats.hit *= accuracy;
  stats.penalty = stats.mixed * 8;
  stats.interval = weapon.intervalMs / 1000;
  const attack = rules.attackMultiplicative === false ? base + 1.5 * level : base * (1 + Math.min(level, 100) / 50);
  stats.attack = attack * (1 + boost + stats.ringAttack / 100) * (1 - stats.penalty / 100) * (1 + extra * (off?.scale ?? 1)) * damage;
  stats.dps = stats.attack / stats.interval;
  return stats;
}

export function createEquipmentReader(content, labels) {
  let previous, previousKey, catalog;
  return function readGear(state, rules, library) {
    if (!library || !state.skills || (!state.equipment && !state.toolBelt)) return null;
    const levels = Object.fromEntries(Object.entries(state.skills).map(([skill, value]) => [skill, value?.level]));
    levels.combat = Math.max(...["melee", "ranged", "magic"].map(skill => levels[skill] ?? 0));
    const boost = equipmentBoost(state, rules);
    const flags = {
      gearRarityPct: rules.gearRarityPct ?? [0, 5, 10, 20, 30], gearEnhanceStep: rules.gearEnhanceStep ?? 0.02,
      dualWield: rules.dualWield, jewelryRoles: rules.jewelryRoles, armorStylePenalty: rules.armorStylePenalty,
      attackMultiplicative: rules.attackMultiplicative, enhanceCost: rules.enhanceCost, econStep: rules.econStep, enhanceOdds: rules.enhanceOdds
    };
    const key = JSON.stringify([levels, boost, flags, state.equipment, state.equipMeta, state.toolBelt, state.toolMeta, state.locks]);
    if (key === previousKey && catalog === library.byId) return previous;
    const entries = new Map();
    const slots = new Map();
    const current = {};
    function pieceOf(entry, item) {
      const rarity = Number(item.rarity?.split("-")[1] ?? 0);
      const enhance = item.enhance ?? 0;
      const scale = (1 + (flags.gearRarityPct[rarity] ?? 0) / 100) * (1 + enhance * flags.gearEnhanceStep);
      return { ...entry, item: { ...entry.item, rarity: "rarity-" + rarity, enhance }, scale };
    }
    for (const [id, item] of library.byId) {
      const def = content.items[id];
      if (!def || def.hidden || !Object.hasOwn(gearSlots, def.slot)) continue;
      const tool = def.tool?.skill;
      if (tool ? !state.toolBelt : !state.equipment) continue;
      const slot = tool ? "tool:" + tool : def.slot;
      const type = (def.base ?? def.shopOf ?? id).replace(/@shop$/, "");
      const skill = tool ?? def.weapon?.skill ?? def.offhand?.skill ?? def.style ?? "combat";
      const tier = def.tier ?? 1;
      const recipeId = def.shopOf ?? id;
      const recipe = content.recipes?.[recipeId];
      const required = def.rideId ? 1 : (tool && recipe?.level) || gearLevels[tier - 1] || 1;
      const level = levels[skill];
      const label = skill === "combat" ? "战斗" : labels.get("skill." + skill) ?? skill;
      const basis = recipe?.output === recipeId ? recipe.enhanceBasis : null;
      const modern = (rules.enhanceCost ?? "bulk-scroll") === "bulk-scroll" && (rules.econStep ?? 4) >= 4 && rules.enhanceOdds !== "legacy";
      const entry = {
        item, def, type, slot, skill, label, level, required, tier, dual: ["sword", "mace"].includes(type),
        ride: content.rides?.[def.rideId]?.speedPct ?? 0,
        basis: modern && basis?.hours > 0 && basis.bulk ? basis : null,
        scrollPrice: basis?.scroll && content.items[basis.scroll]?.price
      };
      entries.set(item.name, entry);
      slots.set(slot, tool ? label + "工具" : gearSlots[slot]);
      if ((tool ? state.toolBelt[tool] : state.equipment[slot]) === id) {
        const meta = (tool ? state.toolMeta?.[tool] : state.equipMeta?.[slot]) ?? {};
        const piece = pieceOf(entry, { rarity: "rarity-" + (meta.rarity ?? 0), enhance: meta.enhance ?? 0 });
        piece.locked = state.locks?.[id + "#" + (meta.rarity ?? 0) + (meta.enhance ? "+" + meta.enhance : "")] === true;
        current[slot] = piece;
      }
    }
    if (state.equipment?.off && !current.off) {
      const item = library.byId.get(state.equipment.off);
      const entry = entries.get(item?.name);
      if (entry?.dual) {
        const meta = state.equipMeta?.off ?? {};
        current.off = pieceOf(entry, { rarity: "rarity-" + (meta.rarity ?? 0), enhance: meta.enhance ?? 0 });
      }
    }
    const beforeFight = outfitStats(current, levels, boost, flags);
    const cache = new Map();
    function compare(item, targetSlot) {
      const entry = entries.get(item?.name);
      if (!entry) return null;
      const slot = targetSlot ?? entry.slot;
      if (slot !== entry.slot && !(slot === "off" && entry.dual && flags.dualWield !== false)) return null;
      const key = slot + itemKey(item);
      if (cache.has(key)) return cache.get(key);
      const piece = pieceOf(entry, item);
      const prior = current[slot];
      const locked = !entry.level ? "等级未知" : entry.level < entry.required ? entry.label + "需 " + entry.required + " 级" : "";
      const removed = slot === "main" && !compatibleOff(piece, current.off, flags);
      const conflict = slot === "off" && !compatibleOff(current.main, piece, flags);
      const toolStats = part => ({
        speed: (part?.def.tool?.bonus ?? 0) * (part?.scale ?? 1) * 100,
        yield: (part?.def.tool?.yieldBonus ?? 0) * (part?.scale ?? 1) * 100
      });
      const before = entry.def.tool ? toolStats(prior) : beforeFight;
      const after = entry.def.tool ? toolStats(piece) : outfitStats({ ...current, [slot]: piece, ...(removed && { off: null }) }, levels, boost, flags);
      const stats = entry.def.tool ? ["speed", "yield"] : gearStats;
      const changes = Object.fromEntries(stats.map(name => [name, gearDelta(before, after, name)]));
      const gains = Object.values(changes).some(value => value > 0);
      const losses = Object.values(changes).some(value => value < 0);
      const different = slot === "main" && !!prior && before.style !== after.style;
      const badge = locked ? (entry.level ? "locked" : "") : conflict || different || removed || (gains && losses) ? "trade" : gains ? "up" : "";
      const result = {
        slot, prior, piece, before, after, changes, badge, different, removed, locked,
        reason: locked || (conflict ? "与主手不兼容" : ""),
        percent: before.dps > 0 && Number.isFinite(after.dps) ? (after.dps / before.dps - 1) * 100 : null
      };
      cache.set(key, result);
      return result;
    }
    previousKey = key;
    catalog = library.byId;
    previous = { entries, slots, current, compare, dual: flags.dualWield !== false };
    return previous;
  };
}

export function enhanceEstimate(piece, from, to, byId) {
  const { basis, tier, scrollPrice } = piece;
  if (!basis || !(from >= 0 && from < to && to <= gearHours.length) || !(tier > 0)) return null;
  const rates = new Map();
  let fees = 0, attempts = 0, priorFees = 0, priorAttempts = 0;
  function consume(id, need) {
    rates.set(id, (rates.get(id) ?? 0) + need);
  }
  const prior = new Map();
  for (let level = 1; level <= to; level++) {
    const hours = gearHours[level - 1];
    const chance = 0.95 * Math.exp(-0.05 * (level - 1));
    const amount = count => Math.max(1, Math.ceil(count * hours / 2 / basis.hours - 1e-9));
    let fee = Math.ceil(hours * (feeRates[Math.min(tier, 7) - 1] * 3600) / 2);
    for (const [id, count] of Object.entries(basis.bulk)) consume(id, amount(count));
    if (basis.boss) consume(basis.boss, 1);
    if (basis.scroll && basis.scrollBasis > 0) {
      if (!Number.isFinite(scrollPrice)) return null;
      fee += amount(basis.scrollBasis) * scrollPrice;
    }
    fees = (fees + fee) / chance;
    attempts = (attempts + 1) / chance;
    for (const [id, quantity] of rates) rates.set(id, quantity / chance);
    if (level === from) {
      priorFees = fees;
      priorAttempts = attempts;
      for (const [id, quantity] of rates) prior.set(id, quantity);
    }
  }
  const materials = [];
  for (const [id, quantity] of rates) {
    const item = byId.get(id);
    if (!item) return null;
    materials.push({ ...item, need: quantity - (prior.get(id) ?? 0) });
  }
  return { fees: fees - priorFees, attempts: attempts - priorAttempts, materials };
}

function priceRoute(name, items, fees, upgrade, book) {
  const lines = new Map();
  for (const item of [...items, ...(upgrade?.materials ?? [])]) {
    const key = itemKey(item);
    if (lines.has(key)) lines.get(key).need += item.need;
    else lines.set(key, { item, need: item.need });
  }
  let total = fees + (upgrade?.fees ?? 0);
  const missing = [], short = [], pending = [];
  for (const line of lines.values()) {
    const { item, need } = line;
    const ask = item.tradable !== false && book.lookup(item)?.ask;
    line.price = ask?.price ?? null;
    if (!line.price) missing.push(item.name);
    else {
      total += line.price * need;
      if ((ask.quantity ?? ask.volume ?? Infinity) < need - 1e-8) short.push(item.name);
      else if (ask.quantity == null && need > 1) pending.push(item.name);
    }
  }
  const cost = missing.length || !Number.isSafeInteger(Math.ceil(total)) ? null : total;
  return { name, lines: [...lines.values()], fees: fees + (upgrade?.fees ?? 0), attempts: upgrade?.attempts, missing, short, pending, cost };
}

export function gearRoutes(change, starts, library, recipes, book) {
  const { piece } = change;
  const target = piece.item;
  const routes = [];
  const unavailable = new Set();
  const options = recipes.get(target.name) ?? [];
  for (const { item, source } of starts) {
    if (item.enhance > target.enhance || item.rarity !== target.rarity || item.name !== target.name) continue;
    const upgrading = item.enhance < target.enhance;
    const upgrade = upgrading && enhanceEstimate(piece, item.enhance, target.enhance, library.byId);
    if (upgrading && !upgrade) {
      unavailable.add("无适用强化规则");
      continue;
    }
    const suffix = upgrading ? " +" + item.enhance + " 再强化" : "";
    if (source) routes.push(priceRoute(source + suffix, [], 0, upgrade, book));
    if (item.tradable !== false) routes.push(priceRoute((upgrading ? "买底装" : "买成品") + suffix, [{ ...item, need: 1 }], 0, upgrade, book));
    if (item.enhance !== 0) continue;
    if (item.rarity !== "rarity-0" && options.length) unavailable.add("不按普通配方估高品级");
    else for (const option of options) {
      if (option.locked) unavailable.add(option.skill + " · " + option.locked);
      else if (option.output === 1) routes.push(priceRoute(upgrading ? "自制再强化" : "自制", option.materials, option.fee ?? 0, upgrade, book));
    }
  }
  routes.sort((first, second) => (first.cost ?? Infinity) - (second.cost ?? Infinity));
  const best = routes.find(route => route.cost != null && !route.short.length);
  return { best, routes, unavailable: [...unavailable] };
}

export function gearCandidates({ gear, slot, library, stock, owned, book, prices, enhance }) {
  const recipes = new Map();
  for (const option of library.options) {
    if (option.kind !== "制作" || !gear.entries.has(option.name)) continue;
    if (!recipes.has(option.name)) recipes.set(option.name, []);
    recipes.get(option.name).push(option);
  }
  const groups = new Map();
  const prior = gear.current[slot];
  function add(item, source = "") {
    const entry = gear.entries.get(item?.name);
    if (!entry || (slot !== entry.slot && !(slot === "off" && entry.dual && gear.dual))) return;
    const rarity = item.rarity || "rarity-0";
    const base = { ...entry.item, rarity, enhance: 0 };
    const key = itemKey(base);
    if (!groups.has(key)) groups.set(key, new Map([[0, { item: base, source: "" }]]));
    const variants = groups.get(key);
    const level = item.enhance ?? 0;
    if (source || !variants.has(level)) variants.set(level, { item: { ...base, enhance: level }, source });
  }
  for (const entry of gear.entries.values()) if (entry.item.tradable !== false || recipes.has(entry.item.name)) add(entry.item);
  for (const quote of book.all()) if (!expired(quote) && quote.ask) add(quote);
  for (const source of ["bag", "bank"]) {
    for (const item of stock.sources[source]?.items ?? []) if (!item.locked && owned(item) > 0) add(item, "用库存");
  }
  if (prior) {
    add(prior.item, prior.locked ? "" : "用已穿");
    if (prior.basis && prior.item.enhance < 20) add({ ...prior.item, enhance: prior.item.enhance + 1 });
  }
  const result = [];
  for (const variants of groups.values()) {
    const levels = enhance == null ? [...variants.keys()] : [enhance];
    for (const level of levels) {
      const candidate = { ...variants.get(0).item, enhance: level };
      if (prior && itemKey(candidate) === itemKey(prior.item)) continue;
      const change = gear.compare(candidate, slot);
      if (!change) continue;
      const starts = [...variants.values()];
      if (!variants.has(level)) starts.push({ item: candidate });
      const routes = gearRoutes(change, starts, library, recipes, prices);
      result.push({ ...change, ...routes, item: candidate });
    }
  }
  return result;
}

export function toolReturn(change, option, book, side, cost) {
  if (!option || option.locked || option.skillId !== change.piece.skill || !change.piece.def.tool || change.reason) return null;
  const seconds = toolSeconds(option, change.after.speed / 100);
  if (!(seconds > 0 && option.seconds > 0)) return null;
  const extra = stats => option.yieldEligible ? Math.min(1, Math.max(0, (stats.yield ?? 0) / 100)) : 0;
  const before = evaluateOption({ ...option, expectedExtra: extra(change.before) }, book, side);
  const after = evaluateOption({ ...option, seconds, expectedExtra: extra(change.after) }, book, side);
  const notes = new Set([...before.missing, ...after.missing]);
  const capped = side === "bid" && [before, after].some(row => row.sales?.some(sale => sale.atBid != null && sale.atBid < sale.quantity));
  if (capped) notes.add("右一不足一小时产量");
  if (change.after.yield || change.before.yield) notes.add(option.yieldEligible ? "含额外产量期望" : "该项目不享受额外产量");
  const priced = row => row.profit != null && row.missing.every(note => note.endsWith("左一量待核"));
  const income = priced(before) && priced(after) ? after.profit - before.profit : null;
  const hours = cost == null || income == null || income <= 0 || capped ? null : cost / income;
  return { seconds, before, after, income, hours, notes: [...notes] };
}

export function rankGear(candidates, { metric, order, budget, all, search }) {
  const results = [];
  for (const row of candidates) {
    if (search && !itemTitle(row.item).toLowerCase().includes(search.toLowerCase())) continue;
    const gain = row.changes[metric];
    const eligible = gain > 0 && !row.reason && !row.different;
    const cost = row.best?.cost;
    if (!all && !eligible) continue;
    if (budget != null && (cost == null || cost > budget)) continue;
    const value = !eligible || cost == null ? null : cost === 0 ? Infinity : gain * 1000 / cost;
    const score = value == null ? null : order === "power" ? gain : order === "price" ? -cost :
      order === "return" ? (row.payback?.hours != null ? -row.payback.hours : null) : value;
    results.push({ ...row, gain, value, score });
  }
  return results.sort((first, second) => Number(first.score == null) - Number(second.score == null) ||
    second.score - first.score || Number(!!first.reason) - Number(!!second.reason) ||
    second.gain - first.gain || (first.best?.cost ?? Infinity) - (second.best?.cost ?? Infinity) ||
    first.item.name.localeCompare(second.item.name, "zh-CN"));
}
