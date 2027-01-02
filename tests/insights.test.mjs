import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = ["extension/reader.js", "userscript/insights.js"].map(path =>
  readFileSync(new URL("../" + path, import.meta.url), "utf8")).join("\n");
const marker = "[data-wr-grade-mark]";
const children = (target, addedNodes, removedNodes = []) => ({ type: "childList", target, addedNodes, removedNodes });

function tile(kind, label, parentElement) {
  return {
    nodeType: 1, isConnected: true, className: kind, label, parentElement, dataset: {},
    matches(selector) {
      const parts = selector.split(/,\s*/);
      return parts.includes("." + kind) || Boolean(this.label && parts.includes("." + kind + "[aria-label]"));
    },
    closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector); },
    getAttribute(name) { return name === "class" ? this.className : name === "aria-label" ? this.label : null; },
    querySelector(selector) { if (selector === marker) return this.badge; },
    append(badge) { this.badge = badge; badge.parentElement = this; }
  };
}

function market(count, { visibility = true, cost = 0 } = {}) {
  const cells = Array.from({ length: count }, (_, index) => index % 2 ? tile("market-row", "钢斧") : tile("market-cell", "铁镐"));
  const observed = new Set();
  const frames = new Map();
  const comparisons = [], layout = [];
  let notify, intersect, clock = 0, serial = 0;
  const gear = {
    compare(item) {
      comparisons.push(item);
      clock += cost;
      if (item.name === "铁矿石") return null;
      if (item.name === "钢斧") return { badge: "locked", reason: "伐木需 45 级" };
      return { badge: item.rarity === "rarity-0" ? "up" : "trade" };
    }
  };
  const document = {
    body: tile("board"), head: { append() {} }, createElement: () => ({ remove() {} }),
    querySelectorAll(selector) {
      if (selector === marker) return cells.map(cell => cell.badge).filter(Boolean);
      if (selector === "[data-wr-gear-anchor]") return cells.filter(cell => cell.dataset.wrGearAnchor !== undefined);
      return cells.filter(cell => cell.isConnected && cell.matches(selector));
    }
  };
  const render = runInNewContext(source + "\ncreateNativeInsights(createWildreachReader().cell)", {
    document, Node: { ELEMENT_NODE: 1 }, performance: { now: () => clock },
    requestAnimationFrame(callback) { frames.set(++serial, callback); return serial; },
    cancelAnimationFrame: id => frames.delete(id),
    MutationObserver: class {
      constructor(callback) { notify = callback; }
      observe() {}
      disconnect() {}
    },
    IntersectionObserver: visibility ? class {
      constructor(callback) { intersect = callback; }
      observe(node) { observed.add(node); }
      unobserve(node) { observed.delete(node); }
      disconnect() { observed.clear(); }
    } : undefined,
    getComputedStyle() { layout.push("read"); return { position: "static" }; },
    element: () => ({
      style: {}, dataset: {}, matches: selector => selector.includes(marker),
      getAttribute(name) { return this[name]; },
      setAttribute(name, value) { this[name] = value; if (name === "aria-label") layout.push("write"); },
      remove() { delete this.parentElement.badge; }
    })
  });
  render({ status: { gear } }, true);
  function show(targets, isIntersecting = true) {
    intersect(targets.map(target => ({ target, isIntersecting })));
  }
  function frame() {
    assert.equal(frames.size, 1);
    const [callback] = frames.values();
    frames.clear();
    callback();
  }
  return { cells, observed, frames, comparisons, layout, gear, render, notify, show, frame, body: document.body };
}

test("市场网格和列表只比较视野附近的工具，快速划过不补画，整批先读后写", () => {
  const { cells, observed, frames, comparisons, layout, show, frame } = market(360);
  assert.equal(frames.size, 0);
  assert.equal(observed.size, 360);
  show(cells.slice(0, 6));
  show(cells.slice(2, 6), false);
  frame();
  assert.equal(comparisons.length, 2);
  assert.deepEqual(layout, ["read", "read", "write", "write"]);
  assert.equal(cells[0].badge.textContent, "↑");
  assert.equal(cells[1].badge.textContent, "锁");
  assert.equal(cells[1].badge["aria-label"], "伐木需 45 级");
  assert.equal(observed.size, 358);
  show(cells.slice(0, 4));
  frame();
  assert.equal(comparisons.length, 4);
  assert.equal(frames.size, 0);
});

test("回写角标、更新价格、切换外观不触发装备重算，换装结果相同不再写入", () => {
  const { cells, observed, frames, comparisons, layout, gear, render, notify, show, frame } = market(2);
  show(cells);
  frame();
  const [cell, row] = cells;
  const price = tile("market-price", null, row);
  cell.className += " selected";
  notify([
    children(cell, [cell.badge]), children(price, [{ nodeType: 3 }]), children(row, [price], [tile("market-price")]),
    { type: "attributes", target: cell, attributeName: "class", oldValue: "market-cell" },
    { type: "attributes", target: row, attributeName: "aria-label", oldValue: row.label }
  ]);
  render({ status: { gear } }, true);
  assert.equal(observed.size, 0);
  assert.equal(frames.size, 0);
  render({ status: { gear: { ...gear } } }, true);
  assert.equal(observed.size, 2);
  show(cells);
  frame();
  assert.equal(comparisons.length, 4);
  assert.deepEqual(layout, ["read", "read", "write", "write"]);
});

test("复用市场格时响应品级和物品变化，不保留旧角标", () => {
  const { cells, notify, show, frame } = market(2);
  show(cells);
  frame();
  const [cell, row] = cells;
  cell.className += " rarity-frame-2";
  row.label = "铁矿石";
  notify([
    { type: "attributes", target: cell, attributeName: "class", oldValue: "market-cell" },
    { type: "attributes", target: row, attributeName: "aria-label", oldValue: "钢斧" }
  ]);
  show(cells);
  frame();
  assert.equal(cell.badge.textContent, "⇄");
  assert.equal(row.badge, undefined);
  assert.equal(row.dataset.wrGearAnchor, undefined);
  cell.label = null;
  notify([{ type: "attributes", target: cell, attributeName: "aria-label", oldValue: "铁镐" }]);
  frame();
  assert.equal(cell.badge, undefined);
});

test("切换分类或停用时丢弃排队中的旧格子，释放观察和角标", () => {
  const { body, cells, observed, frames, comparisons, notify, show, frame, render } = market(5);
  show(cells.slice(0, 2));
  const removed = cells.slice(0, 3);
  for (const cell of removed) cell.isConnected = false;
  notify([children(body, [], [{ nodeType: 1, childElementCount: 3, querySelectorAll: () => removed }])]);
  assert.equal(observed.size, 2);
  show([cells[3]]);
  frame();
  assert.equal(comparisons.length, 1);
  show([cells[4]]);
  render(null);
  assert.equal(frames.size, 0);
  assert.equal(observed.size, 0);
  assert.equal(cells[3].badge, undefined);
  assert.equal(cells[3].dataset.wrGearAnchor, undefined);
});

test("没有可见性观察器时分帧处理，单帧受格数和计算耗时双重限制", () => {
  const fast = market(50, { visibility: false });
  fast.frame();
  assert.equal(fast.comparisons.length, 24);
  fast.frame();
  fast.frame();
  assert.equal(fast.comparisons.length, 50);
  assert.equal(fast.frames.size, 0);
  const slow = market(5, { visibility: false, cost: 2 });
  slow.frame();
  assert.equal(slow.comparisons.length, 2);
  slow.frame();
  slow.frame();
  assert.equal(slow.comparisons.length, 5);
  assert.equal(slow.frames.size, 0);
});
