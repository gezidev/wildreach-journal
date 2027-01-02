import { readFileSync, writeFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url));
const source = path => read(path).toString("utf8").replace(/\r\n/g, "\n").trimEnd();
const inline = path => source(path).replace(/^import \{[^}\n]+\} from "\.\/[^"]+";\n/gm, "").replace(/^export /gm, "");
const asset = (path, mime) => `data:${mime};base64,${read(path).toString("base64")}`;
const manifest = JSON.parse(source("extension/manifest.json"));
const basename = "荒野手礼";
const releaseUrl = `https://gezidev.github.io/wildreach-journal/${encodeURIComponent(basename)}`;
const icon = asset("extension/icons/48.png", "image/png");
const scenery = asset("extension/scenery.svg", "image/svg+xml");
const html = source("extension/panel.html").split("<body>")[1].split("</body>")[0].trim().replace("icons/48.png", icon);
const css = source("extension/panel.css").replace(":root {", ":host {\n  all: initial;").replace("scenery.svg", scenery)
  + "\n" + source("userscript/host.css") + "\n" + source("userscript/native.css");
const metadata = `// ==UserScript==
// @name         荒野手札
// @namespace    urn:wildreach-journal
// @version      ${manifest.version}
// @description  荒野放置增强：R 查来源、U 查用途、行情与身家、升级与换装排行、工具回本、仓库出售、送礼与委托、公会预算、出战与刷书比价、唱片封面导入。适配手机。
// @match        https://cn.wildreachidle.com/*
// @match        https://wildreachidle.com/*
// @exclude      https://cn.wildreachidle.com/legal/*
// @exclude      https://wildreachidle.com/legal/*
// @run-at       document-idle
// @author       gezi[3290300]-鸽子
// @updateURL    ${releaseUrl}.meta.js
// @downloadURL  ${releaseUrl}.user.js
// @noframes
// @sandbox      JavaScript
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        GM_notification
// ==/UserScript==`;

const core = ["calculations", "economy", "equipment", "trading", "view", "residents", "strategy", "adventure", "recipes", "ranking", "loadout", "workshop", "journal", "panel"]
  .map(name => inline(`extension/${name}.js`)).join("\n\n");

const args = [html, css, icon, source("userscript/inline.css")].map(value => JSON.stringify(value));
const body = [
  '"use strict";',
  'if (window.top !== window.self || document.getElementById("wildreach-journal")) return;',
  inline("extension/reader.js"),
  inline("userscript/library.js"),
  inline("userscript/combat.js"),
  inline("userscript/adventure-data.js"),
  inline("userscript/game-data.js"),
  inline("userscript/insights.js"),
  inline("userscript/cover.js"),
  inline("userscript/host.js"),
  inline("userscript/native.js"),
  `const platform = createUserscriptPanel(${args.join(",\n")});`,
  core
].join("\n\n");
if (/^(import|export) /m.test(body)) throw new Error("用户脚本包含未打包的模块");
if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) throw new Error("脚本版本号应为三段数字");

const script = `${metadata}\n\n(() => {\n${body}\n})();\n`;
for (const [filename, content] of [[`${basename}.user.js`, script], [`${basename}.meta.js`, metadata + "\n"]]) {
  writeFileSync(new URL(filename, import.meta.url), content);
  console.log(`${filename} v${manifest.version} · ${Buffer.byteLength(content)} bytes`);
}
