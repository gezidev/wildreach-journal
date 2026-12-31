const api = globalThis.chrome?.runtime?.id ? chrome : null;
let activeTab;

export const platform = {
  root: document,
  available: Boolean(api),
  scrollTop: () => window.scrollTo(0, 0),
  async load(keys) {
    if (!api) return {};
    const stored = await api.storage.local.get(keys);
    if (!await api.permissions.contains({ permissions: ["notifications"] })) stored.alerts = {};
    return stored;
  },
  async save(values) {
    if (api) await api.storage.local.set(values);
  },
  async read(reset) {
    if (!api) return null;
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    const type = reset && activeTab === tab.id ? "wr:reset" : "wr:read";
    activeTab = tab.id;
    return api.tabs.sendMessage(tab.id, { type });
  },
  listen(onAlerts, refresh) {
    if (!api) return;
    api.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.alerts) onAlerts(changes.alerts.newValue);
    });
    api.tabs.onActivated.addListener(() => refresh());
  },
  async allowAlerts() {
    const granted = await api.permissions.request({ permissions: ["notifications"] });
    if (!granted) throw new Error("请允许浏览器通知后重试");
  },
  testAlert: () => api.runtime.sendMessage({ type: "wr:test" })
};
