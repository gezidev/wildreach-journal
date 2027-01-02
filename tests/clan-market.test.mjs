import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = ["game-data", "native"].map(file =>
  readFileSync(new URL("../userscript/" + file + ".js", import.meta.url), "utf8")).join("\n");

function donation() {
  const opened = [];
  const perks = {};
  const items = { iron: {}, wood: {}, silver: {}, lock: { bound: true }, gift: { noTrade: true }, shop: { shopOf: "iron" } };
  const board = {
    rt: { ctx: { content: { items } }, market: {}, state: () => ({ perks }) },
    marketFocus: undefined, onMarket: (...args) => opened.push(args)
  };
  const root = { __reactProps$test: { children: [
    { props: { children: [{ props: { onMarket: () => assert.fail("不能使用 HUD 跳转") } }] } },
    { props: { children: { props: board } } }
  ] } };
  const amount = { value: "0" };
  const row = {
    dataset: { row: "iron" },
    querySelector(selector) {
      if (selector === ":scope > .icon") return { after(button) { row.button = button; button.parentElement = row; } };
      if (selector === ".ib-line > span") return { firstChild: { textContent: "铁锭" } };
      if (selector === "[data-wr-clan-market]") return row.button;
    }
  };
  const panel = {
    isConnected: true, closest: selector => selector === ".ui-root" && root, contains: node => node === row,
    querySelector: selector => selector === "fieldset[disabled]" && panel.busy,
    querySelectorAll(selector) {
      if (selector === ".ib-give-list .ib-mat") return [row];
      if (selector === '.ib-pick input[type="number"]') return [amount];
      return row.button ? [row.button] : [];
    }
  };
  const body = { querySelectorAll: selector => selector === ".clan-sheet .ib-narrow > .ib-give" ? [panel] : [] };
  const document = {
    createElement: () => Object.assign(new EventTarget(), {
      dataset: {}, style: {}, setAttribute(key, value) { this[key] = value; },
      append(child) { this.badge = child; }, remove() { delete row.button; },
      click() { this.dispatchEvent(new Event("click")); }
    })
  };
  const window = { confirm: () => assert.fail("未填数量时不应弹窗") };
  const navigator = { onLine: true };
  const render = runInNewContext(source + "\ncreateClanMarketLinks()", {
    document, window, navigator, visibleGameEntry: node => !node.hidden
  });
  return { render, body, panel, row, amount, board, perks, window, navigator, opened };
}

test("公会材料图标只挂一次，点击时用当前面板按 ID 打开普通商品，不传买卖参数", () => {
  const { render, body, row, board, opened } = donation();
  render(body);
  const button = row.button;
  assert.equal(button.type, "button");
  assert.equal(button["aria-label"], "前往市场：铁锭");
  assert.equal(button.badge.textContent, "市场");
  render(body);
  assert.equal(row.button, button);
  assert.deepEqual(opened, []);
  board.onMarket = (...args) => opened.push(["当前", ...args]);
  button.click();
  assert.deepEqual(opened, [["当前", "iron", 0]]);
  render(undefined);
  assert.equal(row.button, undefined);
});

test("材料切换、银币、不可交易、受限模式和离线不会打开错误商品", () => {
  const { render, body, row, board, opened, perks, navigator } = donation();
  render(body);
  row.dataset.row = "wood";
  row.button.click();
  render(body);
  row.button.click();
  assert.deepEqual(opened, [["wood", 0]]);
  for (const id of ["silver", "missing", "lock", "gift", "shop", "constructor"]) {
    row.dataset.row = id;
    render(body);
    assert.equal(row.button, undefined);
  }
  row.dataset.row = "iron";
  for (const [target, key, value] of [[perks, "ironman", true], [navigator, "onLine", false],
    [board.rt, "market", null], [board, "onMarket", null]]) {
    const original = target[key];
    render(body);
    target[key] = value;
    row.button.click();
    render(body);
    assert.equal(row.button, undefined);
    target[key] = original;
  }
  assert.deepEqual(opened, [["wood", 0]]);
});

test("捐献提交中不跳转，已填数量时先确认，取消或离开都不改数量", () => {
  const { render, body, panel, row, amount, window, opened } = donation();
  render(body);
  panel.busy = true;
  row.button.click();
  panel.busy = false;
  amount.value = "12";
  window.confirm = () => false;
  row.button.click();
  assert.deepEqual(opened, []);
  window.confirm = () => true;
  row.button.click();
  assert.deepEqual(opened, [["iron", 0]]);
  assert.equal(amount.value, "12");
});
