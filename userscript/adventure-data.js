function createAdventureReader(content, labels, resolve) {
  const aliases = new Map();
  const forbidden = new Set();
  const byName = new Map();
  const enemies = new Map();
  const areas = new Map();
  const loot = new Map();
  const recipes = content.recipes ?? {};
  const itemName = id => resolve(id, 0)?.name ?? id;
  const enemyName = id => labels.get("enemy." + id) ?? id;
  const siteName = id => labels.get("site." + id) ?? labels.get("area." + id) ?? id;
  for (const [id, definition] of Object.entries(content.items)) {
    if (!definition) continue;
    const item = resolve(id, 0);
    if (!item) continue;
    byName.set(item.name, definition);
    if (definition.bound || definition.shopOf) forbidden.add(item.name);
    if (definition.book) aliases.set(item.name, definition.book);
  }
  const people = residentGuide.map(person => {
    const npc = content.npcs?.[person.id];
    const likes = {};
    const names = Array.isArray(npc?.likes) ? npc.likes.map(itemName) : Object.keys(person.likes);
    for (const name of names) {
      const price = byName.get(name)?.price;
      likes[name] = Number.isFinite(price) ? 2 + [30, 150, 500].filter(limit => price >= limit).length : person.likes[name] ?? 2;
    }
    const avoid = Array.isArray(npc?.dislikes) ? npc.dislikes.map(itemName) : person.avoid;
    return { ...person, name: labels.get("npc." + person.id) ?? person.name, likes, avoid, present: !content.npcs || Boolean(npc),
      romance: npc?.romanceable === false ? null : person.romance };
  });
  for (const [id, definition] of Object.entries(content.enemies ?? {})) {
    if (!definition) continue;
    const offering = resolve("offering-" + id, 0);
    const enemy = {
      id, name: enemyName(id), level: definition.level, band: definition.band, dodge: definition.dodge,
      weak: definition.weak ?? [], resist: definition.resist ?? [], boss: Boolean(definition.boss),
      offering: offering && { ...offering, id: "offering-" + id }, drops: [], areas: []
    };
    enemies.set(id, enemy);
    for (const row of [...definition.drops ?? [], ...definition.extraDrops ?? []]) {
      const item = resolve(row.item, 0);
      if (!item || !(row.chance > 0 && row.chance <= 1)) continue;
      const spec = content.items[row.item];
      const quantity = Array.isArray(row.qty) ? (row.qty[0] + row.qty[1]) / 2 : row.qty ?? 1;
      const drop = { ...item, id: row.item, chance: row.chance, rare: Boolean(row.rareDrop),
        quantity, book: spec.book, bound: spec.bound };
      enemy.drops.push(drop);
      if (!loot.has(item.name)) loot.set(item.name, []);
      loot.get(item.name).push({ enemy, drop });
    }
  }
  for (const [id, area] of Object.entries(content.areas ?? {})) {
    const rows = (area?.enemies ?? []).filter(row => row?.enemy && row.weight > 0)
      .map(row => ({ enemy: row.enemy, weight: row.weight }));
    if (!rows.length) continue;
    const entry = { id, name: siteName(id), enemies: rows };
    areas.set(id, entry);
    for (const row of rows) enemies.get(row.enemy)?.areas.push(entry);
  }
  const combat = createCombatReader(content, labels, resolve, enemies, areas);
  function goal(kind, target) {
    const item = kind === "craft" ? recipes[target]?.output : target;
    const name = kind === "talk" ? "对话" : kind === "kill" ? enemyName(target) : itemName(item);
    return { kind, target, name: name ?? "未识别目标" };
  }
  const quests = Object.entries(content.quests ?? {}).flatMap(([id, quest]) => {
    const spec = quest?.goal;
    if (!spec || !quest.npc) return [];
    return [{ id: quest.id ?? id, npc: quest.npc, branch: quest.kind, step: quest.step, min: quest.min,
      need: spec.qty ?? 1, ...goal(spec.k, spec.item ?? spec.recipe ?? spec.enemy) }];
  });
  function order(row, board, active) {
    const source = row.board ?? board;
    return {
      id: row.id ?? source + "#" + row.slot, board: source, owner: labels.get("board." + source) ?? source ?? "公告栏",
      ...goal(row.kind, row.target), active, done: row.done ?? 0, need: row.need, gold: row.gold,
      site: row.site && siteName(row.site), cross: row.cross
    };
  }

  function work(spec, index, state, library) {
    const target = spec?.target;
    if (!target || !["craft", "gather", "fight"].includes(target.k)) return [];
    const id = target.recipe ?? target.site ?? target.area;
    const code = target.k + ":" + id;
    const option = library?.options.find(entry => entry.code === code);
    const limit = spec.limit;
    const count = limit?.t === "count" ? Math.max(0, limit.n - (index ? 0 : state.job.done ?? 0)) : null;
    const seconds = limit?.t === "time" ? Math.max(0, limit.ms - (index ? 0 : state.job.elapsedMs ?? 0)) / 1000 : null;
    const name = option?.place ?? option?.name ?? (target.k === "craft" ? itemName(recipes[id]?.output) : siteName(id));
    const site = target.k === "gather" && content.nodes?.[id];
    const table = site && (site.table ?? [{ item: site.item, weight: 1 }]);
    const gathered = table ? table.map(row => ({ id: row.item, name: itemName(row.item), weight: row.weight })) : null;
    return [{ code, id, name, index, count, seconds, limit: limit?.t, grade: target.offering ?? 0, gathered }];
  }

  return (state, rules, library, ready, now) => {
    const day = Number.isFinite(state.nowMs) ? Math.floor((state.nowMs + (state.wallOffsetMs ?? 0) + 28800000) / 86400000) : null;
    const partner = state.relations?.partner;
    const bonds = {};
    for (const person of people) {
      const bond = state.bonds?.[person.id];
      const interval = partner === person.id && person.lunch ? 1 : 7;
      bonds[person.id] = { points: bond?.points ?? 0, line: bond?.line ?? 0, romance: bond?.romance ?? 0,
        parted: bond?.parted, talked: day == null ? null : bond?.talkDay === day, gifted: day == null ? null : bond?.giftDay === day,
        treatIn: day == null ? null : Math.max(0, interval - (day - (bond?.treatDay ?? -interval))) };
    }
    const accepted = (state.relations?.quests ?? []).map(row => ({ id: row.id, done: row.done }));
    const known = Boolean(ready && state.bonds && Array.isArray(state.relations?.quests));
    const commissions = state.commissions;
    const boards = ready && commissions && !(commissions.frozen ?? (rules.commissions === false));
    const orders = boards ? (commissions.active ?? []).filter(Boolean).map(row => order(row, row.board, true)) : [];
    const offers = boards ? Object.entries(commissions.boards ?? {}).flatMap(([board, group]) =>
      (group?.offers ?? []).filter(Boolean).map(row => order(row, board, false))) : [];
    const jobs = ready ? [state.job?.spec, ...state.queue ?? []].flatMap((spec, index) => work(spec, index, state, library)) : [];
    const moves = new Map();
    for (const [name, id] of aliases) {
      const move = state.moves?.[id];
      moves.set(name, { id, level: move?.level ?? (state.moves ? 0 : null), xp: move?.xp });
    }
    let battle;
    try {
      battle = combat(state, rules, ready, now);
    } catch {
      battle = null;
    }
    const paused = Boolean(state.paused);
    const socialKey = JSON.stringify([known, day, bonds, accepted, partner, orders, offers, Boolean(boards)]);
    const routeKey = JSON.stringify([jobs, paused, battle?.dropPct, battle?.grade, battle?.area]);
    return {
      people, quests, bonds, partner, accepted, known, forbidden, orders, offers, boards: Boolean(boards), jobs, paused,
      enemies, areas, loot, moves, battle, socialKey, routeKey
    };
  };
}
