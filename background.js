// 仅首次升级时清空旧坐标，让默认居中立即生效；之后不再重置用户拖动过的位置
chrome.runtime.onInstalled.addListener(async () => {
  const marker = await chrome.storage.local.get('sd_center_default_v2');
  if (marker.sd_center_default_v2) return;
  const data = await chrome.storage.local.get('sd_state');
  if (data.sd_state) {
    await chrome.storage.local.set({
      sd_state: Object.assign({}, data.sd_state, { position: null })
    });
  }
  await chrome.storage.local.set({ sd_center_default_v2: true });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message) return;

  if (message.type === 'sd:open-settings') {
    chrome.tabs.create({ url: chrome.runtime.getURL('popup.html?standalone=1') });
    sendResponse({ ok: true });
    return;
  }

  if (message.type === 'sd:status') {
    chrome.tabs.query({}, tabs => {
      const pageTabs = (tabs || []).filter(
        t => t.id != null && (!t.url || /^https?:\/\//i.test(t.url))
      );
      Promise.all(
        pageTabs.map(t =>
          chrome.tabs.sendMessage(t.id, { type: 'sd:probe' })
            .then(() => t.id)
            .catch(() => null)
        )
      ).then(ids => {
        sendResponse({
          checked: pageTabs.length,
          injected: ids.filter(Boolean).length
        });
      });
    });
    return true; // 异步响应
  }
});
