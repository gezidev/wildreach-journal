import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../userscript/cover.js", import.meta.url), "utf8");
const load = (globals = {}) => runInNewContext(source + "\n({ coverPalette, coverDraft, applyCover, fitCover, colorCover, readCoverImage })", globals);
const { coverPalette, coverDraft, applyCover, fitCover, colorCover } = load();

function studio() {
  const history = [];
  const changes = [];
  const model = {
    w: 22, h: 22, drawing: false, px: new Uint8Array(484).fill(4),
    committed() { return this.px; },
    replace(image) {
      history.push(this.px.slice());
      this.px.set(image);
    },
    undo() { this.px.set(history.pop()); }
  };
  const options = {
    size: { w: 22, h: 22 }, draftKey: null, mask: { x: 10.5, y: 10.5, r: 9.5 },
    onChange: pixels => changes.push(pixels), save: () => assert.fail("不得调用保存")
  };
  const swatches = Array.from({ length: 32 }, (_, index) => ({
    dataset: { clear: String(index === 31) },
    style: { backgroundColor: index === 31 ? "" : `rgb(${8 * index}, 16, 24)` },
    getAttribute: () => "颜色 " + (index + 1)
  }));
  const canvas = { width: 22, height: 22 };
  const props = {};
  const owner = { memoizedProps: options, memoizedState: { memoizedState: null, next: { memoizedState: [model, []] } } };
  const editor = {
    isConnected: true, matches: () => true,
    closest: selector => selector.includes("aria-busy") ? editor.busy : editor.hidden,
    querySelector: selector => selector.startsWith("canvas") ? canvas : !editor.disabled,
    querySelectorAll: () => swatches,
    __reactProps$test: props,
    __reactFiber$test: { memoizedProps: {}, return: {}, alternate: { memoizedProps: props, return: owner } }
  };
  return { history, changes, model, options, swatches, canvas, editor, owner };
}

test("封面 22×22 原位，其他比例等比缩放、居中并留出透明边", () => {
  assert.deepEqual([...fitCover(22, 22)], [0, 0, 22, 22]);
  assert.deepEqual([...fitCover(220, 220)], [0, 0, 22, 22]);
  assert.deepEqual([...fitCover(44, 20)], [0, 6, 22, 10]);
  assert.deepEqual([...fitCover(10, 20)], [5, 0, 11, 22]);
  assert.deepEqual([...fitCover(1, 400)], [10, 0, 1, 22]);
});

test("封面读取实际色号，半透明按阈值映射，预览与草稿一致且圆外不裁切", () => {
  const { editor } = studio();
  const palette = coverPalette(editor);
  const rgba = new Uint8ClampedArray(484 * 4);
  rgba.set([0, 16, 24, 255, 1, 16, 24, 127, 9, 15, 23, 128]);
  rgba.set([255, 16, 24, 255], 483 * 4);
  const { pixels, colors } = colorCover(rgba, palette);
  assert.equal(colors, 3);
  assert.equal(pixels.length, 484);
  assert.deepEqual([...pixels.slice(0, 3)], [1, 0, 2]);
  assert.deepEqual([...rgba.slice(0, 12)], [0, 16, 24, 255, 0, 0, 0, 0, 8, 16, 24, 255]);
  assert.equal(pixels[483], 31);
  assert.deepEqual([...rgba.slice(-4)], [240, 16, 24, 255]);
  assert.throws(() => colorCover(new Uint8ClampedArray(484 * 4), palette), /透明/);
});

test("图片解码限制类型和体积，关闭位图后保留原始尺寸，不插值", async () => {
  const { editor } = studio();
  const palette = coverPalette(editor);
  const bitmap = { width: 11, height: 5, close() { this.width = this.height = 0; } };
  const context = {
    drawImage(source, ...area) {
      assert.equal(source, bitmap);
      assert.equal(this.imageSmoothingEnabled, false);
      assert.deepEqual(area, [0, 6, 22, 10]);
    },
    getImageData: () => ({ data: new Uint8ClampedArray(484 * 4).fill(255) })
  };
  const { readCoverImage } = load({
    element: () => ({ getContext: () => context }),
    createImageBitmap: async file => { assert.equal(file.type, "image/png"); return bitmap; }
  });
  await assert.rejects(readCoverImage({ type: "image/svg+xml" }, palette), /PNG/);
  await assert.rejects(readCoverImage({ type: "image/png", size: 11 * 1024 * 1024 }, palette), /10 MB/);
  const result = await readCoverImage({ type: "image/png", size: 123 }, palette);
  assert.equal(result.width, 11);
  assert.equal(result.height, 5);
  assert.equal(bitmap.width, 0);
  assert.equal(result.colors, 1);
});

test("预览不改画板，填入只新增一次原生撤销，不调用保存，同图不重复写", () => {
  const { editor, history, changes, model, options } = studio();
  const draft = coverDraft(editor);
  assert.equal(history.length, 0);
  const image = new Uint8Array(484);
  image[42] = 31;
  options.onChange = pixels => changes.push(pixels);
  draft.onChange = () => assert.fail("不得使用预览时的旧回调");
  applyCover(draft, image);
  const copy = image.slice();
  image[42] = 1;
  assert.deepEqual(model.px, copy);
  assert.deepEqual(changes, [copy]);
  applyCover(coverDraft(editor), copy);
  assert.equal(history.length, 1);
  assert.equal(changes.length, 1);
  model.undo();
  assert.deepEqual(model.px, new Uint8Array(484).fill(4));
  assert.deepEqual(changes[0], copy);
});

test("只接受当前唱片编辑器，拒绝错尺寸、其他画板、乱序和缺色", () => {
  for (const change of [
    ({ canvas }) => { canvas.width = 21; },
    ({ options }) => { options.draftKey = "house"; },
    ({ options }) => { options.mask.x = 11; },
    ({ options }) => { delete options.onChange; },
    ({ swatches }) => { swatches.pop(); },
    ({ swatches }) => { swatches.reverse(); },
    ({ swatches }) => { swatches[1] = swatches[3]; },
    ({ swatches }) => { swatches[0].style.backgroundColor = ""; },
    ({ editor }) => { delete editor.__reactFiber$test; }
  ]) {
    const state = studio();
    change(state);
    assert.throws(() => coverDraft(state.editor), /画板|调色板/);
    assert.equal(state.changes.length, 0);
  }
});

test("确认前再次核对编辑器、忙碌状态、原画和色板，拒绝覆盖后来修改的草稿", () => {
  for (const change of [
    ({ editor }) => { editor.busy = true; },
    ({ editor }) => { editor.disabled = true; },
    ({ editor }) => { editor.hidden = true; },
    ({ editor }) => { editor.isConnected = false; },
    ({ editor }) => { editor.matches = () => false; },
    ({ model }) => { model.drawing = true; },
    ({ model }) => { model.px[20] = 7; },
    ({ swatches }) => { swatches[15].style.backgroundColor = "rgb(4, 5, 6)"; },
    ({ owner, model }) => { owner.memoizedState.next.memoizedState = [{ ...model }]; }
  ]) {
    const state = studio();
    const draft = coverDraft(state.editor);
    change(state);
    assert.throws(() => applyCover(draft, new Uint8Array(484).fill(8)), /画板|变化/);
    assert.equal(state.history.length, 0);
    assert.equal(state.changes.length, 0);
  }
});

test("异常像素、空图和错长度不能清空已有封面", () => {
  const { editor, history, changes } = studio();
  const draft = coverDraft(editor);
  for (const image of [new Uint8Array(484), new Uint8Array(484).fill(32), new Uint8Array(483).fill(2)]) {
    assert.throws(() => applyCover(draft, image), /像素/);
  }
  assert.equal(history.length, 0);
  assert.equal(changes.length, 0);
});

test("编辑器拒绝同步时回退画板，不留下只改了一半的封面", () => {
  const { editor, model, options, history } = studio();
  const draft = coverDraft(editor);
  options.onChange = () => { throw new Error("无法同步"); };
  assert.throws(() => applyCover(draft, new Uint8Array(484).fill(10)), /已撤销/);
  assert.equal(history.length, 0);
  assert.deepEqual([...model.px], [...draft.original]);
});
