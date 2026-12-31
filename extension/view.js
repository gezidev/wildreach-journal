import { parseValue } from "./calculations.js";
import { platform } from "./platform.js";

let toastTimer;

export const root = platform.root;
export const stepSize = 10;
export const byId = id => root.getElementById(id);
export const all = selector => Array.from(root.querySelectorAll(selector));
export const formatter = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
export const fmt = value => Number.isFinite(value) ? formatter.format(value) : "—";
export const signed = value => (value > 0 ? "+" : "") + fmt(value);
export const tone = value => value > 0 ? "good" : value < 0 ? "warn" : "";
export const pad = value => String(value).padStart(2, "0");
export const fieldNumber = value => Number.isFinite(value) ? String(Number(value.toFixed(4))) : "";
export function put(id, value, color = "") {
  const node = byId(id);
  if (node.textContent !== value) node.textContent = value;
  if (node.dataset.tone !== color) node.dataset.tone = color;
}

export function toast(message) {
  clearTimeout(toastTimer);
  put("toast", message);
  byId("toast").hidden = false;
  toastTimer = setTimeout(() => { byId("toast").hidden = true; }, 2400);
}

export function duration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds === 0) return "0 秒";
  if (seconds > 86400 * 9999) return "超过 9999 天";
  const total = Math.ceil(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor(total / 3600) % 24;
  const minutes = Math.floor(total / 60) % 60;
  if (days) return `${days} 天 ${hours} 时 ${minutes} 分`;
  if (hours) return `${hours} 时 ${minutes} 分`;
  return (minutes ? `${minutes} 分 ` : "") + `${total % 60} 秒`;
}

export function validate(input) {
  if (!input.dataset.type) return;
  const value = parseValue(input.value, input.dataset.type);
  const invalid = input.value !== "" && (value == null || (input.hasAttribute("data-positive") && !value));
  input.setAttribute("aria-invalid", String(invalid));
  const hint = { money: "金额最多两位小数", count: "数量须为整数", decimal: "请填写有效数字" };
  input.title = invalid ? hint[input.dataset.type] + (input.hasAttribute("data-positive") ? "，须大于 0" : "，不能为负") : "";
}

export function element(tag, content, className = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content != null) node.textContent = content;
  return node;
}

export function action(label, onClick, className = "link") {
  const button = element("button", label, className);
  button.addEventListener("click", onClick);
  return button;
}

export function markItem(node, item) {
  if (!item?.name) return node;
  node.dataset.wrItem = item.name;
  node.dataset.wrGrade = item.rarity || "rarity-0";
  node.dataset.wrEnhance = String(item.enhance || 0);
  return node;
}

export function setChoices(select, choices, selected) {
  if (select.options.length !== choices.length || choices.some(([value, label], index) =>
      select.options[index].value !== value || select.options[index].text !== label)) {
    select.replaceChildren(...choices.map(([value, label]) => new Option(label, value)));
  }
  const value = choices.some(([value]) => value === selected) ? selected : choices[0]?.[0] ?? "";
  if (select.value !== value) select.value = value;
  return value;
}

export function paintRows(section, rows, limit, render, empty) {
  const nodes = rows.slice(0, limit).map(render);
  if (!nodes.length) nodes.push(element("p", empty, "empty-note"));
  byId(section + "Rows").replaceChildren(...nodes);
  const more = byId(section + "More");
  more.hidden = rows.length <= limit;
  if (!more.hidden) more.textContent = `显示更多 · 还有 ${rows.length - limit} 种`;
}

export function pressGroup(attribute, current) {
  for (const button of all(`[data-${attribute}]`)) {
    button.setAttribute("aria-pressed", String(button.getAttribute("data-" + attribute) === current));
  }
}

