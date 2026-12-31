(() => {
  const reader = createWildreachReader((kind, message) => {
    chrome.runtime.sendMessage({ type: "wr:alert", kind, message }).catch(() => {});
  });
  chrome.storage.local.get("alerts").then(data => reader.setAlerts(data.alerts));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.alerts) reader.setAlerts(changes.alerts.newValue);
  });
  chrome.runtime.onMessage.addListener((request, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !["wr:read", "wr:reset"].includes(request.type)) return;
    reply(reader.snapshot(request.type === "wr:reset"));
  });
  const poll = setInterval(() => {
    if (!chrome.runtime?.id) return clearInterval(poll);
    reader.tick();
  }, 2000);
})();
