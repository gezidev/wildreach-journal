function createWorkLibrary(content, labels, resolve) {
  const definitions = content.items;
  const recipes = Object.values(content.recipes ?? {});
  const items = [];
  const byId = new Map();
  const byName = new Map();
  const special = [];
  const itemIds = new Map();
  const tiers = new Map();
  const firstRecipe = new Map();
  const discounted = new Set();
  const bossDrops = new Set();
  const mentors = { mining: "stone", herbalism: "mushroom", smithing: "dwarf", cooking: "vole", tailoring: "suman", hunting: "fox", woodworking: "treant" };
  const table = [];
  let previous;
  let formulaKey;
  let progressKey;

  for (const [id, definition] of Object.entries(definitions)) {
    if (!definition) continue;
    if (definition.base && definition.tier) tiers.set(definition.base + "#" + definition.tier, id);
    const item = resolve(id, 0);
    if (!item) continue;
    const entry = { ...item, id, art: definition.shopOf ?? definition.base ?? id, tradable: !(definition.noTrade || definition.bound || definition.shopOf) };
    items.push(entry);
    byId.set(id, entry);
    if (!byName.has(item.name)) byName.set(item.name, entry);
    itemIds.set(item.name, itemIds.has(item.name) ? null : id);
  }
  for (const enemy of Object.values(content.enemies ?? {})) {
    if (!enemy?.boss) continue;
    for (const drop of enemy.drops ?? []) if (drop.chance === 1) bossDrops.add(drop.item);
  }

  function mainInput(recipe) {
    if (recipe.main) return recipe.main;
    const product = definitions[recipe.output];
    const earlier = product?.tier === 2 ? product.base : tiers.get(product?.base + "#" + (product?.tier - 1));
    let main;
    for (const [id, need] of Object.entries(recipe.inputs)) {
      if (id !== earlier && need > (recipe.inputs[main] ?? 0)) main = id;
    }
    return main;
  }

  function merchantResolver(modern, useQuantities) {
    const base = id => {
      const item = definitions[id];
      if (!item || !Number.isFinite(item.price)) return null;
      if (!modern) return item.price;
      return item.price * (discounted.has(item.shopOf ?? id) ? 0.125 / 1.45 : 0.125);
    };
    const blocked = item => item.bankOnly || item.bound || item.deco || item.noNpcSell;
    function bonus(id, grade, path) {
      const item = definitions[id];
      if (!grade || !item || blocked(item) || "slot" in item || path.has(id)) return 0;
      if (item.rarityRolled) return base(id) * [0, 0.5, 2, 7, 19][grade];
      const recipe = firstRecipe.get(id);
      if (!recipe || !item.rarityFromMain || item.boost || item.boost2 || item.supply) return 0;
      const main = mainInput(recipe);
      if (!main) return 0;
      path.add(id);
      return bonus(main, grade, path) * recipe.inputs[main] / (useQuantities ? recipe.outputQty ?? 1 : 1);
    }
    const prices = new Map();
    return item => {
      const id = itemIds.get(item.name.trim());
      const grade = Number((item.rarity || "rarity-0").split("-")[1]);
      if (!id || !(grade >= 0 && grade <= 4)) return null;
      if (blocked(definitions[id])) return 0;
      const key = id + "#" + grade;
      if (!prices.has(key)) {
        const basic = base(id);
        const value = basic == null ? null : basic + bonus(id, grade, new Set());
        prices.set(key, Number.isFinite(value) && value >= 0 ? value : null);
      }
      return prices.get(key);
    };
  }

  for (const recipe of recipes) {
    if (!recipe?.inputs || !recipe.output || !definitions[recipe.output]) continue;
    if (!firstRecipe.has(recipe.output)) firstRecipe.set(recipe.output, recipe);
    const inputs = Object.entries(recipe.inputs);
    const unusual = recipe.talisman || recipe.upgrade;
    const yieldEligible = !unusual && !("slot" in definitions[recipe.output]) && !inputs.some(([id]) => bossDrops.has(id));
    if (yieldEligible) discounted.add(recipe.output);
    const product = resolve(recipe.output, 0);
    const materials = inputs.map(([id, need]) => {
      const item = resolve(id, recipe.inputRarity?.[id] ?? 0);
      return item && Number.isSafeInteger(need) && need > 0 ? { ...item, need } : null;
    });
    if (!product || !recipe.id || !materials.length || materials.includes(null)) continue;
    const { skill, level, labor = 1, goldFee } = recipe;
    if (unusual) {
      special.push({
        ...product, code: "craft:" + recipe.id, skill: labels.get("skill." + skill) || skill,
        kind: "制作", level, materials, output: recipe.outputQty ?? 1, line: recipe.line,
        special: recipe.talisman ? "护符" : "升品"
      });
      continue;
    }
    const base = Math.round(8 * (1 + (level - 1) * 19 / 444) * 10) / 10;
    const tier = goldFee && Math.max(1, Math.min(feeRates.length, Math.trunc(goldFee.tier)));
    const fee = goldFee ? Math.ceil(feeRates[tier - 1] * 3600 * goldFee.hours) : 0;
    if (!(base > 0 && labor > 0 && Number.isSafeInteger(fee) && fee >= 0)) continue;
    table.push({
      ...product, code: "craft:" + recipe.id, skillId: skill, kind: "制作", level, materials, fee,
      line: recipe.line, output: recipe.outputQty ?? 1, yieldEligible, baseSeconds: base * labor,
      baseXP: Math.round(base * 3 * (1 + (level - 1) * 1.25 / 74)) * labor
    });
  }
  for (const node of Object.values(content.nodes ?? {})) {
    if (!node?.id || node.far || !(node.baseMs > 0 && node.xp > 0)) continue;
    const drops = node.table?.length ? node.table : [{ item: node.item, weight: 1 }];
    const products = drops.map(drop => {
      const product = resolve(drop.item, 0);
      return product && drop.weight > 0 ? { ...product, weight: drop.weight } : null;
    });
    if (products.includes(null)) continue;
    table.push({
      ...products[0], code: "gather:" + node.id, skillId: node.skill, kind: "采集", level: node.level,
      products, place: labels.get("site." + node.id), materials: [], output: 1, yieldEligible: true, fee: 0,
      baseSeconds: node.baseMs / 1000, baseXP: node.xp,
      adjustment: node.stock > 0 && node.stepM > 0 ? node.stepM / 2.6 / node.stock : 0
    });
  }
  table.sort((first, second) => first.level - second.level);
  const professions = new Map(table.map(row => [row.skillId, row.kind]));

  return function readWork(state, rules, stacked) {
    const perks = state.perks ?? {};
    const effects = new Map();
    for (const slot of state.boostSlots ?? []) {
      for (const effect of slot?.effects ?? []) {
        if (effect.amount > (effects.get(effect.kind) ?? 0)) effects.set(effect.kind, effect.amount);
      }
    }
    const unlocked = name => (state.bonds?.[name]?.line ?? 0) >= 2;
    const skills = new Map();
    const factors = new Map();
    for (const [id, kind] of professions) {
      const skill = labels.get("skill." + id) || id;
      const { level, xp } = state.skills?.[id] ?? {};
      const known = Number.isInteger(level) && level > 0;
      const craft = kind === "制作";
      const group = craft ? "craft" : "gather";
      const speed = craft ? (perks.craftPct ?? 0) + (perks.clanCraft ?? 0) : perks.gatherPct ?? 0;
      const other = speed / 100 + (effects.get(group + "-speed") ?? 0) + (mentors[id] && unlocked(mentors[id]) ? 0.02 : 0);
      const meta = state.toolMeta?.[id] ?? {};
      const rarityPct = (rules.gearRarityPct ?? [0, 5, 10, 20, 30])[meta.rarity ?? 0] ?? 0;
      const tool = (definitions[state.toolBelt?.[id]]?.tool?.bonus ?? 0) * (1 + rarityPct / 100) *
        (1 + (meta.enhance ?? 0) * (rules.gearEnhanceStep ?? 0.02));
      const experience = 1 + Math.max(effects.get(group + "-xp") ?? 0, effects.get("xp") ?? 0) +
        (perks.xpPct ?? 0) / 100 + (perks.clanXp ?? 0) / 1000;
      skills.set(skill, { name: skill, kind, level: known ? level : null, xp: known && Number.isFinite(xp) ? xp : null });
      factors.set(id, { skill, level: known ? level : null, tool, other, experience });
    }
    const quantities = rules.recipeOutputQty !== false;
    // 未提供经济阶段的区服直接给出商人基价，不能再打一次折。
    const modern = rules.econStep >= 2;
    const cap = rules.levelBonusCapLevel ?? 100;
    const additive = rules.speedFormula === "additive";
    const key = JSON.stringify([[...factors.values()], quantities, modern, cap, additive, stacked,
      Object.keys(state.bonds ?? {}).filter(unlocked)]);
    const progress = JSON.stringify([...skills.values()].map(skill => skill.xp));
    if (previous && key === formulaKey && progress === progressKey) return previous;
    let options = previous?.options;
    let merchant = previous?.merchant;
    if (!previous || key !== formulaKey) {
      merchant = merchantResolver(modern, quantities);
      options = [];
      for (const row of table) {
        if (row.kind === "采集" && stacked?.includes(row.code.slice(7))) continue;
        const { skill, level, tool, other, experience } = factors.get(row.skillId);
        const bonus = Math.max(0, Math.min(level ?? 0, cap) - row.level) * 0.005;
        const speedBase = 1 + bonus + other;
        const seconds = toolSeconds({ ...row, speedBase, additive }, tool);
        const locked = !level ? "未读取技能" : level < row.level ? "等级不足" : row.line && !unlocked(row.line) ? "羁绊未解锁" : "";
        const output = quantities ? row.output : 1;
        if (!(seconds > 0 && Number.isSafeInteger(output) && output > 0)) continue;
        options.push({ ...row, skill, locked, output, seconds, speedBase, additive, experience: row.baseXP * experience });
      }
    }
    formulaKey = key;
    progressKey = progress;
    previous = { items, byId, byName, skills, options, special, merchant };
    return previous;
  };
}
