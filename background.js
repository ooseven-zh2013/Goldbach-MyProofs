const TARGET_URL = 'https://www.goldbach.tech/?view=my-proofs&lang=zh';
const SITE_PATTERNS = ['https://www.goldbach.tech/*', 'https://goldbach.tech/*'];

chrome.action.onClicked.addListener(async () => {
  try {
    const tabs = await chrome.tabs.query({ url: SITE_PATTERNS });
    if (tabs.length && tabs[0] && tabs[0].id != null) {
      const tab = tabs[0];
      await chrome.tabs.update(tab.id, { active: true });
      if (tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true });
      try {
        await chrome.tabs.sendMessage(tab.id, { type: 'gbmp:open' });
        return;
      } catch (_) { /* content script not ready on this tab */ }
      await chrome.tabs.update(tab.id, { url: TARGET_URL });
      return;
    }
  } catch (_) { /* fall through to a new tab */ }
  await chrome.tabs.create({ url: TARGET_URL });
});
