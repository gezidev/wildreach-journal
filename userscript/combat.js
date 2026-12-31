function createCombatReader(content, labels, resolve, enemies, areas) {
  const items = content.items;
  const armor = {
    "copper-helm": "melee", "copper-mail": "melee", "copper-boots": "melee",
    "leather-cap": "ranged", "leather-armor": "ranged", "leather-boots": "ranged",
    "mage-hat": "magic", "mage-robe": "magic", "cloth-shoes": "magic"
  };
  const slots = [
    ["hpMeal", "料理", "hp", "over-time"], ["hpPotion", "疗伤药", "hp", "burst"],
    ["mpScroll", "魔力卷轴", "mp", "over-time"], ["mpElixir", "魔力药", "mp", "burst"]
  ];
  const supplies = Object.entries(items).filter(([, item]) => item?.supply && !item.hidden && !item.shopOf);
  const baseId = id => items[id]?.base ?? id;
  const supplyId = id => items[id]?.shopOf ?? id;
  const itemName = id => resolve(id, 0)?.name ?? id;
  const sessions = new Map();
  let previous;

  function inventory(state) {
    if (!Array.isArray(state.bag) || !state.bank) return null;
    const counts = new Map();
    function add(id, rarity, quantity, source) {
      if (!id || !(quantity > 0) || (!items[supplyId(id)]?.supply && !id.startsWith("offering-"))) return;
      const key = id + "#" + rarity;
      if (!counts.has(key)) counts.set(key, { id, rarity, bag: 0, bank: 0 });
      counts.get(key)[source] += quantity;
    }
    for (const slot of state.bag) {
      if (slot && !slot.enhance) add(slot.item, slot.rarity ?? 0, slot.qty, "bag");
    }
    for (const [key, quantity] of Object.entries(state.bank)) {
      const match = key.match(/^(.+)#([0-4])$/);
      if (match) add(match[1], Number(match[2]), quantity, "bank");
    }
    return counts;
  }

  function supplyReport(state, counts, rules) {
    const amounts = new Map();
    for (const row of counts?.values() ?? []) {
      const id = supplyId(row.id);
      const total = amounts.get(id) ?? { bag: 0, bank: 0, normal: 0 };
      total.bag += row.bag;
      total.bank += row.bank;
      if (!row.rarity) total.normal += row.bag + row.bank;
      amounts.set(id, total);
    }
    return slots.map(([key, title, stat, mode]) => {
      const matches = spec => spec?.stat === stat && (spec.mode ?? "burst") === mode;
      const rulesForStat = (state.supplyRules ?? []).filter(rule => rule?.stat === stat);
      const legacy = rulesForStat.length === 1 && rulesForStat[0].item === (stat === "hp" ? "bread" : "mana-potion")
        && rulesForStat[0].belowPct === 50 && rulesForStat[0].carry === 20;
      const auto = state.supplyAuto?.[key] ?? state.supplyAuto?.[stat] ?? legacy;
      const rule = rulesForStat.find(row => matches(items[supplyId(row.item)]?.supply));
      let id = rule && supplyId(rule.item);
      if (auto) {
        let best = -1;
        let tier = -1;
        for (const [candidate, item] of supplies) {
          if (!matches(item.supply) || !amounts.get(candidate)?.normal) continue;
          const amount = item.supply.v2Amount ?? item.supply.amount;
          if (amount > best || amount === best && item.tier > tier) {
            id = candidate;
            best = amount;
            tier = item.tier ?? 0;
          }
        }
      }
      const total = amounts.get(id);
      const bag = counts ? total?.bag ?? 0 : null;
      const bank = counts ? total?.bank ?? 0 : null;
      const ends = mode === "burst" ? state.potionCdUntil?.[stat] : stat === "hp" ? state.mealUntilMs : state.scrollUntilMs;
      const remaining = Math.max(0, Math.ceil(((ends ?? 0) - state.nowMs) / 1000)) || 0;
      return {
        key, title, stat, auto, mode, name: id && itemName(id), bag, bank,
        carry: !auto || rule && supplyId(rule.item) === id ? rule?.carry : null,
        below: !auto || rule && supplyId(rule.item) === id ? rule?.belowPct : null,
        out: state.supplyOut?.[key] ?? state.supplyOut?.[stat] ??
          (rules.supplyOverTime === false ? "stop" : key === "hpMeal" && state.job?.spec?.target?.k === "world-boss" ? "other" : "refill"), remaining,
        low: Boolean(counts && (id || auto) && bag + bank <= (rules.supplyReserve ?? 2))
      };
    });
  }

  function outfit(state, rules) {
    const gear = state.equipment ?? {};
    const main = items[gear.main];
    const off = items[gear.off];
    const weapon = main?.weapon;
    const style = weapon?.skill ?? "melee";
    const skill = state.skills?.[style];
    const mismatches = [];
    const issues = [];
    const shields = [baseId(gear.main), baseId(gear.off)];
    const hasShield = shields.some(id => id === "small-shield" || id === "great-shield");
    let hit = skill?.level;
    let multiplier = 1;
    for (const [slot, id] of Object.entries(gear)) {
      const item = items[id];
      if (!item) continue;
      const meta = state.equipMeta?.[slot] ?? {};
      const grade = (rules.gearRarityPct ?? [0, 5, 10, 20, 30])[meta.rarity ?? 0] ?? 0;
      const adjust = (1 + grade / 100) * (1 + (meta.enhance ?? 0) * (rules.gearEnhanceStep ?? 0.02));
      hit += ((item.hit ?? 0) + (slot === "main" ? weapon?.hit ?? 0 : 0)) * adjust;
      if (["off", "head", "body", "feet", "ring"].includes(slot)) multiplier += item.traits?.[style + "-hit"] ?? 0;
      if (["head", "body", "feet"].includes(slot) && armor[baseId(id)] && armor[baseId(id)] !== style) {
        mismatches.push(itemName(id));
      }
    }
    if (!weapon) issues.push("主手未装武器，按空手近战估算。");
    if (off?.offhand ? off.offhand.skill !== weapon?.skill : off && main?.hands === 2) {
      issues.push(itemName(gear.off) + " 与主手不匹配，请核对副手。");
    }
    if (mismatches.length) issues.push(mismatches.join("、") + " 混穿，伤害约降 " + mismatches.length * 8 + "%。");
    const boosts = new Map();
    const duplicates = new Set();
    for (const slot of state.boostSlots ?? []) {
      for (const effect of slot?.effects ?? []) {
        if (boosts.has(effect.kind)) duplicates.add(effect.kind);
        boosts.set(effect.kind, Math.max(boosts.get(effect.kind) ?? 0, effect.amount));
      }
    }
    if (duplicates.size) issues.push("有 " + duplicates.size + " 类重复增益，同类只取最高值。");
    hit = hit * Math.max(0, multiplier) + (boosts.get("hit") ?? 0);
    let ratio = 0;
    for (const buff of state.fight?.buffs ?? []) {
      if (buff.buff !== "hit") continue;
      if (buff.ratio) ratio += buff.amount;
      else hit += buff.amount;
    }
    hit *= 1 + ratio;
    function suited(need) {
      if (!need || need === "any") return true;
      if (["melee", "ranged", "magic"].includes(need)) return weapon?.skill === need;
      if (need === "shield") return hasShield;
      if (need === "small-shield" || need === "great-shield") return shields.includes(need);
      return baseId(gear.main) === need;
    }
    const moves = (state.loadout?.[style] ?? []).slice(0, 4).map(entry => {
      if (!entry?.move) return null;
      const move = content.moves?.[entry.move];
      const name = labels.get("move." + entry.move) ?? entry.move;
      const need = move?.needs;
      const required = { melee: "近战武器", magic: "法术武器", ranged: "远程武器", shield: "盾", "small-shield": "小盾", "great-shield": "大盾" };
      const problem = !move ? "条件未知" : !suited(need) ? "需要" + (required[need] ?? itemName(need))
        : state.moves && !state.moves[entry.move]?.level ? "未学会" : "";
      return { name, problem, level: state.moves?.[entry.move]?.level, conditional: Boolean(entry.when) };
    });
    const usesMana = Boolean(weapon?.manaPerSwing || (state.loadout?.[style] ?? []).some(entry => {
      const move = content.moves?.[entry?.move];
      return move && (move.manaPct || move.mana || move.mp);
    }));
    return {
      style, skill: labels.get("skill." + style) ?? style, level: skill?.level, hit: Number.isFinite(hit) ? hit : null,
      type: weapon?.type ?? (style === "ranged" ? "pierce" : !weapon ? "blunt" : null),
      main: main ? itemName(gear.main) : "空手", off: off ? itemName(gear.off) : null,
      usesMana, issues, moves, xpV2: rules.xpV2 !== false
    };
  }

  function sample(state, counts, kit, setup, ready, now) {
    const job = state.job;
    const target = job?.spec?.target;
    if (!ready || target?.k !== "fight" || state.paused || job.id == null || !Number.isFinite(job.elapsedMs) ||
        !areas.has(target.area) || !counts) {
      previous = null;
      return;
    }
    const area = areas.get(target.area);
    const grade = target.offering ?? 0;
    const profile = JSON.stringify([target.area, grade, setup]);
    const skill = state.skills?.[kit.style];
    const kills = area.enemies.map(row => state.collection?.kills?.[row.enemy] ?? 0);
    const prior = previous;
    previous = { id: job.id, profile, kills, counts, done: job.done, elapsed: job.elapsedMs, level: skill?.level, xp: skill?.xp, now };
    if (!prior || prior.id !== job.id || prior.profile !== profile || job.done < prior.done || now - prior.now > 30000) return;
    const elapsed = job.elapsedMs - prior.elapsed;
    if (elapsed <= 0 || elapsed > 60000) return;
    const increments = kills.map((count, index) => count - prior.kills[index]);
    if (increments.some(value => value < 0)) return;
    if (area.enemies.length === 1 && !increments[0] && job.done > prior.done) increments[0] = job.done - prior.done;
    const costs = [];
    for (const key of new Set([...counts.keys(), ...prior.counts.keys()])) {
      const before = prior.counts.get(key);
      const after = counts.get(key);
      const used = (before ? before.bag + before.bank : 0) - (after ? after.bag + after.bank : 0);
      if (!used || (before ?? after).id.startsWith("offering-")) continue;
      if (used < 0 || used > 12) return;
      const item = resolve(before.id, before.rarity);
      if (!item) return;
      costs.push({ ...item, key, used });
    }
    let record = sessions.get(profile);
    if (!record) {
      record = { setup, area: area.id, grade, duration: 0, kills: {}, spent: {}, xp: 0, xpMs: 0 };
      sessions.set(profile, record);
      if (sessions.size > 40) sessions.delete(sessions.keys().next().value);
    }
    record.duration += elapsed;
    record.updated = now;
    for (const row of costs) {
      const entry = record.spent[row.key] ??= { ...row, used: 0 };
      entry.used += row.used;
    }
    for (const [index, count] of increments.entries()) {
      const id = area.enemies[index].enemy;
      record.kills[id] = (record.kills[id] ?? 0) + count;
    }
    if (prior.level === skill?.level && skill?.xp >= prior.xp) {
      record.xp += skill.xp - prior.xp;
      record.xpMs += elapsed;
    }
  }

  return (state, rules, ready, now) => {
    const kit = outfit(state, rules);
    const counts = inventory(state);
    const target = state.job?.spec?.target;
    const active = target?.k === "fight" ? target : null;
    const lineup = (state.fight?.enemies ?? []).filter(row => row?.hp > 0 && enemies.has(row.enemy))
      .map(row => ({ id: row.enemy, weak: row.weak, grade: row.boss?.rarity, minion: row.minion }));
    const setup = JSON.stringify([kit.style, state.equipment, state.equipMeta, state.loadout?.[kit.style],
      state.supplyRules, state.supplyAuto, state.perks?.dropPct]);
    sample(state, counts, kit, setup, ready, now);
    const samples = [...sessions.values()].filter(row => row.setup === setup).sort((first, second) => second.updated - first.updated);
    const offering = active && areas.get(active.area)?.enemies.find(row => enemies.get(row.enemy)?.offering);
    const grade = lineup.find(row => row.grade != null)?.grade ?? active?.offering ?? 0;
    const tribute = offering && enemies.get(offering.enemy).offering;
    const pile = tribute && counts?.get(tribute.id + "#" + grade);
    return {
      ...kit, area: active?.area, grade, lineup, samples, supplies: supplyReport(state, counts, rules),
      offering: tribute && { ...tribute, rarity: "rarity-" + grade, quantity: counts ? (pile?.bag ?? 0) + (pile?.bank ?? 0) : null },
      bagFull: Array.isArray(state.bag) && state.bag.length > 0 && state.bag.slice(0, state.bagLimit ?? state.bag.length).every(Boolean),
      reserve: rules.supplyReserve ?? 2, dropPct: state.perks?.dropPct ?? 0
    };
  };
}
