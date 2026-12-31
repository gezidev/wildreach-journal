export function parseValue(value, type = "decimal") {
  const raw = String(value ?? "").normalize("NFKC").trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw)) return null;
  const result = Number(raw.replaceAll(",", ""));
  if (!Number.isFinite(result) || result > Number.MAX_SAFE_INTEGER) return null;
  if (type === "count" && !Number.isSafeInteger(result)) return null;
  if (type === "money" && (/\.\d{3}/.test(raw) || !Number.isSafeInteger(Math.round(result * 100)))) return null;
  return result;
}

const count = value => parseValue(value, "count");
const cents = value => {
  const amount = parseValue(value, "money");
  return amount === null ? null : Math.round(amount * 100);
};
const silver = value => Number.isSafeInteger(value) ? value / 100 : null;

const levelCosts = [100];

export function experienceTo(skill, goal) {
  if (!Number.isInteger(skill?.level) || skill.level < 1 || !Number.isFinite(skill.xp) || skill.xp < 0 ||
      !Number.isInteger(goal) || goal <= skill.level || goal > 200) return null;
  while (levelCosts.length < goal - 1) levelCosts.push(Math.round(levelCosts.at(-1) * 1.1));
  let required = -skill.xp;
  for (let level = skill.level; level < goal; level++) required += levelCosts[level - 1];
  return Math.max(0, required);
}

export function merchantIncome(unit, quantity) {
  if (!(unit > 0 && Number.isSafeInteger(quantity) && quantity >= 0)) return null;
  const amount = unit * quantity;
  const payment = Math.floor(amount + 1e-9 + amount * 1e-15);
  return Number.isSafeInteger(payment) ? payment : null;
}

export function estimatePlan(plan) {
  const target = count(plan.target);
  const owned = count(plan.owned);
  const missing = target !== null && owned !== null ? Math.max(0, target - owned) : null;
  const seconds = parseValue(plan.seconds);
  const perTurn = count(plan.perTurn);
  const byTurn = plan.mode === "turn";
  const rate = byTurn ? (seconds && perTurn ? 3600 * perTurn / seconds : null) : parseValue(plan.rate);
  const turns = byTurn && perTurn && missing != null ? Math.ceil(missing / perTurn) : null;
  let time = null;
  if (missing === 0) time = 0;
  else if (missing != null && rate > 0) time = byTurn ? turns * seconds : 3600 * missing / rate;
  const xpEach = byTurn && seconds ? parseValue(plan.xpEach) : null;
  const xpRate = xpEach ? xpEach * 3600 / seconds : parseValue(plan.xpRate);
  const xpNeed = parseValue(plan.xpNeed);
  const xp = xpEach && turns != null ? turns * xpEach : time != null && xpRate != null ? time * xpRate / 3600 : null;
  let upgrade = xpNeed === 0 ? 0 : null;
  if (xpNeed && xpRate) {
    upgrade = 3600 * xpNeed / xpRate;
    if (byTurn && seconds) {
      const cycles = upgrade / seconds;
      const nearest = Math.round(cycles);
      const aligned = nearest > 0 && Math.abs(cycles - nearest) <= Number.EPSILON * cycles * 2;
      upgrade = (aligned ? nearest : Math.ceil(cycles)) * seconds;
    }
  }
  return { missing, turns, rate, time, xp, upgrade };
}

export function estimateBatch(batch) {
  const output = count(batch.output);
  const fee = cents(batch.fee);
  let total = fee;
  let purchase = 0;
  const rows = batch.materials.map(row => {
    const need = count(row.need);
    const have = count(row.have);
    const price = cents(row.price);
    const short = need && have != null ? Math.max(need - have, 0) : null;
    if (!need || price == null) total = null;
    else if (total != null) total += price * need;
    if (short == null || (short && price == null)) purchase = null;
    else if (purchase != null) purchase += price * short;
    return { short, price };
  });
  return {
    rows,
    total: silver(total),
    purchase: silver(purchase),
    unit: output && silver(total) != null ? silver(total) / output : null
  };
}

export function estimateSale(sale) {
  const price = count(sale.price);
  const quantity = count(sale.quantity);
  const cost = cents(sale.cost);
  const merchant = sale.merchantRaw > 0 && Number.isFinite(sale.merchantRaw) ? sale.merchantRaw : parseValue(sale.merchant, "money");
  const minimum = Math.max(1, Math.ceil(merchant));
  let breakEven = null;
  if (quantity && cost != null) {
    const needed = Math.ceil(cost / 100);
    const minimumGross = Math.floor((needed - 1) * 100 / 97) + 1;
    breakEven = Math.max(minimum, Math.ceil(minimumGross / quantity));
  }
  const merchantNet = merchantIncome(merchant, quantity);
  const result = { minimum, breakEven, merchantNet, belowMinimum: price > 0 && price < minimum };
  if (!price || !quantity) return result;
  const gross = price * quantity;
  if (!Number.isSafeInteger(gross * 100)) return { ...result, overflow: true };
  const tax = Math.floor(gross * 3 / 100);
  const net = gross - tax;
  const profit = cost == null ? null : silver(net * 100 - cost);
  const versusMerchant = merchantNet == null ? null : net - merchantNet;
  return {
    ...result, gross, tax, net, profit, versusMerchant,
    unitProfit: profit != null ? profit / quantity : null,
    returnRate: cost && profit != null ? profit * 10000 / cost : null
  };
}
