chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

const sites = new Set(["https://cn.wildreachidle.com", "https://wildreachidle.com"]);
const titles = {
  stop: "工作已停下",
  full: "背包已满",
  level: "技能升级"
};

chrome.permissions.onRemoved.addListener(removed => {
  if (removed.permissions?.includes("notifications")) chrome.storage.local.set({ alerts: {} });
});

chrome.runtime.onMessage.addListener((request, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  const test = request.type === "wr:test" && sender.url === chrome.runtime.getURL("panel.html");
  const fromGame = request.type === "wr:alert" && sender.tab && sites.has(sender.origin);
  if (!test && !(fromGame && Object.hasOwn(titles, request.kind))) return;
  if (!chrome.notifications) {
    reply(false);
    return;
  }

  const key = test ? "test" : `${sender.tab.id}-${request.kind}`;
  chrome.notifications.create(`wildreach-${key}`, {
    type: "basic",
    iconUrl: chrome.runtime.getURL("icons/128.png"),
    title: test ? "荒野手札 · 提醒测试" : titles[request.kind],
    message: test ? "桌面提醒已就绪，游戏标签页需保持打开。" : String(request.message).slice(0, 120)
  }).then(() => reply(true), () => reply(false));
  return true;
});
