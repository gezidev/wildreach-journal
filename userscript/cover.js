const coverSide = 22;
const coverEditor = '.rst[data-testid="record-studio"][data-step="cover"] .cve-inside[data-testid="canvas-editor"]';

function coverPalette(editor) {
  const buttons = Array.from(editor.querySelectorAll('.cve-palette button.cve-swatch[role="radio"]'));
  const invalid = "无法识别封面的 31 色调色板，请重新打开封面。";
  if (buttons.length !== 32 || buttons.pop().dataset.clear !== "true") throw new Error(invalid);
  const palette = [[0, 0, 0, 0]];
  for (const button of buttons) {
    const rgb = /^rgb\(\s*(\d+),\s*(\d+),\s*(\d+)\s*\)$/.exec(button.style.backgroundColor);
    const index = button.getAttribute("aria-label")?.match(/(\d+)\s*$/);
    if (button.dataset.clear !== "false" || !rgb || (index && Number(index[1]) !== palette.length)) throw new Error(invalid);
    palette.push([...rgb.slice(1).map(Number), 255]);
  }
  return palette;
}

function coverDraft(editor) {
  const unavailable = "未识别到 22×22 唱片画板，请重新打开封面或检查油猴权限。";
  if (!editor?.isConnected || !editor.matches(coverEditor) ||
      editor.closest('[hidden],[inert],[aria-hidden="true"],[data-goo-ghost]')) throw new Error(unavailable);
  const canvas = editor.querySelector('canvas.cve-canvas[data-testid="px-canvas"]');
  if (canvas?.width !== coverSide || canvas.height !== coverSide) throw new Error(unavailable);
  const busy = "画板正在编辑或保存，请稍后再导入。";
  if (editor.closest('[aria-busy="true"]') || !editor.querySelector(".cve-templates button.cve-template:enabled")) throw new Error(busy);
  const page = typeof unsafeWindow === "undefined" ? null : unsafeWindow.document;
  const match = page && page !== editor.ownerDocument &&
    Array.from(page.querySelectorAll(coverEditor)).find(candidate => editor.isSameNode(candidate));
  const node = editor.wrappedJSObject ?? (match || editor);
  const key = Object.keys(node).find(name => name.startsWith("__reactFiber$"));
  if (!key || !node[key]) throw new Error(unavailable);
  const host = node[key];
  const props = node[key.replace("__reactFiber$", "__reactProps$")];
  const owner = (props && host.alternate?.memoizedProps === props ? host.alternate : host).return;
  const options = owner?.memoizedProps;
  if (options?.size?.w !== coverSide || options.size.h !== coverSide || options.draftKey !== null ||
      options.mask?.x !== 10.5 || options.mask.y !== 10.5 || options.mask.r !== 9.5 ||
      typeof options.onChange !== "function") throw new Error(unavailable);
  let hook = owner.memoizedState;
  for (let count = 0; hook && count < 40; count++, hook = hook.next) {
    const model = hook.memoizedState?.[0];
    if (model?.w !== coverSide || model.h !== coverSide || model.px?.length !== coverSide ** 2 ||
        typeof model.replace !== "function" || typeof model.committed !== "function" || typeof model.undo !== "function") continue;
    if (model.drawing !== false) throw new Error(busy);
    return { editor, model, onChange: options.onChange, original: Array.from(model.committed()), palette: coverPalette(editor) };
  }
  throw new Error(unavailable);
}

function applyCover(draft, pixels) {
  const current = coverDraft(draft.editor);
  if (current.model !== draft.model || current.original.some((value, index) => value !== draft.original[index]) ||
      current.palette.toString() !== draft.palette.toString()) throw new Error("封面或调色板已变化，请重新导入。");
  if (pixels?.length !== coverSide ** 2 || !pixels.every(value => Number.isInteger(value) && value >= 0 && value < 32) ||
      !pixels.some(Boolean)) throw new Error("没有有效的封面像素。");
  if (pixels.every((value, index) => value === current.original[index])) return;
  const { model, onChange } = current;
  const next = model.px.slice();
  for (let index = 0; index < pixels.length; index++) next[index] = pixels[index];
  model.replace(next);
  const committed = model.committed();
  if (pixels.some((value, index) => value !== committed[index])) throw new Error("画板未接受这张图片，请重新打开封面。");
  try {
    onChange(committed.slice());
  } catch {
    model.undo();
    throw new Error("草稿同步失败，已撤销这次填入。请重新打开封面。");
  }
}

function fitCover(width, height) {
  const ratio = coverSide / Math.max(width, height);
  const drawWidth = Math.max(1, Math.round(width * ratio));
  const drawHeight = Math.max(1, Math.round(height * ratio));
  return [Math.floor((coverSide - drawWidth) / 2), Math.floor((coverSide - drawHeight) / 2), drawWidth, drawHeight];
}

function colorCover(data, palette) {
  const pixels = new Uint8Array(coverSide ** 2);
  const colors = new Set();
  for (let index = 0; index < pixels.length; index++) {
    const offset = index * 4;
    if (data[offset + 3] >= 128) {
      let best = Infinity;
      for (let code = 1; code < palette.length; code++) {
        const [red, green, blue] = palette[code];
        const distance = 2 * (red - data[offset]) ** 2 + 4 * (green - data[offset + 1]) ** 2 + 3 * (blue - data[offset + 2]) ** 2;
        if (distance < best) {
          best = distance;
          pixels[index] = code;
        }
      }
      colors.add(pixels[index]);
    }
    data.set(palette[pixels[index]], offset);
  }
  if (!colors.size) throw new Error("缩放后全是透明像素，请换一张图。");
  return { pixels, colors: colors.size };
}

async function readCoverImage(file, palette) {
  if (!(file.type ? /^image\/(?:png|jpeg|webp)$/.test(file.type) : /\.(png|jpe?g|webp)$/i.test(file.name))) {
    throw new Error("请选择 PNG、JPG 或 WebP 图片。");
  }
  if (file.size > 10 * 1024 * 1024) throw new Error("图片超过 10 MB，请缩小后再试。");
  const canvas = element("canvas");
  canvas.width = canvas.height = coverSide;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前浏览器无法读取像素。");
  let bitmap;
  let width;
  let height;
  let url;
  try {
    if (typeof createImageBitmap === "function") {
      bitmap = await createImageBitmap(file);
    } else {
      bitmap = new Image();
      url = URL.createObjectURL(file);
      bitmap.src = url;
      await bitmap.decode();
    }
    ({ width, height } = bitmap);
    context.imageSmoothingEnabled = false;
    context.drawImage(bitmap, ...fitCover(width, height));
  } catch {
    throw new Error("无法解码图片，请换一张 PNG、JPG 或 WebP。");
  } finally {
    bitmap?.close?.();
    if (url) URL.revokeObjectURL(url);
  }
  const image = context.getImageData(0, 0, coverSide, coverSide);
  const result = colorCover(image.data, palette);
  return { ...result, image, width, height };
}

function createCoverImporter({ host, row }, shadow) {
  host.dataset.location = "cover";
  const open = element("button", "导入");
  open.append(element("span", "像素图"));
  open.type = "button";
  open.title = "导入 22×22 像素图";
  open.setAttribute("aria-label", open.title);
  open.setAttribute("aria-haspopup", "dialog");
  row.append(open);

  const dialog = element("dialog");
  dialog.id = "wr-cover";
  dialog.setAttribute("aria-label", "导入唱片封面");
  const input = element("input");
  input.type = "file";
  input.accept = "image/png,image/jpeg,image/webp";
  input.hidden = true;
  const heading = element("div", null, "heading");
  heading.append(element("h2", "唱片封面预览"), element("strong", "22 × 22", "gold"));
  const frame = element("div", null, "cover-frame");
  const canvas = element("canvas");
  canvas.width = canvas.height = coverSide;
  canvas.setAttribute("aria-label", "匹配游戏色板后的封面，圆框外已压暗");
  frame.append(canvas);
  const message = element("p");
  message.setAttribute("role", "status");
  const hint = element("p", "圆框外的像素也会保留。填入后可撤销，需手动保存。", "hint");
  const controls = element("div", null, "actions");
  const cancel = action("取消", () => dialog.close(), "link");
  const choose = action("换图", () => input.click(), "");
  const apply = element("button", "填入封面", "primary");
  controls.append(cancel, choose, apply);
  dialog.append(input, heading, frame, message, hint, controls);
  shadow.append(dialog);

  let toolbar;
  let draft;
  let selection;
  function reset() {
    draft = selection = null;
    input.value = "";
    canvas.width = coverSide;
    if (dialog.open) dialog.close();
  }
  function status(text, retry) {
    frame.hidden = hint.hidden = apply.disabled = true;
    choose.hidden = apply.hidden = !retry;
    cancel.textContent = retry ? "取消" : "关闭";
    message.textContent = text;
    if (!dialog.open) dialog.showModal();
  }

  dialog.addEventListener("close", () => {
    if (!dialog.open) reset();
  });
  input.addEventListener("cancel", () => {
    if (!dialog.open) draft = null;
  });
  window.addEventListener("keydown", event => {
    if (!dialog.open) return;
    event.stopImmediatePropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      dialog.close();
    }
  }, true);
  open.addEventListener("click", () => {
    try {
      draft = coverDraft(toolbar?.closest(".cve-inside"));
      input.click();
    } catch (error) {
      status(error.message, false);
    }
  });
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.value = "";
    if (!file || !draft) return;
    const request = selection = { draft };
    status("正在匹配游戏色板…", true);
    try {
      const result = await readCoverImage(file, draft.palette);
      if (selection !== request || !dialog.open) return;
      canvas.getContext("2d").putImageData(result.image, 0, 0);
      request.pixels = result.pixels;
      frame.hidden = hint.hidden = false;
      const size = result.width === coverSide && result.height === coverSide ? "原尺寸" : result.width + "×" + result.height + " 等比居中";
      apply.disabled = result.pixels.every((value, index) => value === draft.original[index]);
      message.textContent = apply.disabled ? "与当前封面相同，无需替换。" :
        size + " · 使用 " + result.colors + " 色" + (result.pixels.includes(0) ? " · 含透明" : "");
    } catch (error) {
      if (selection === request && dialog.open) status(error.message, true);
    }
  });
  apply.addEventListener("click", () => {
    if (!dialog.open || !selection?.pixels || apply.disabled) return;
    apply.disabled = true;
    try {
      applyCover(selection.draft, selection.pixels);
      reset();
    } catch (error) {
      status(error.message, false);
    }
  });

  return () => {
    const current = Array.from(document.querySelectorAll(coverEditor + " .cve-templates")).find(visibleGameEntry);
    if (current !== toolbar) {
      reset();
      host.remove();
      toolbar = current;
    }
    if (!toolbar) return;
    open.disabled = Boolean(toolbar.closest('[aria-busy="true"]') || !toolbar.querySelector("button.cve-template:enabled"));
    if (host.parentElement !== toolbar) toolbar.prepend(host);
  };
}
