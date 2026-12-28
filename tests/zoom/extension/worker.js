// No permissions or content scripts. The isolated test context invokes the
// native browser zoom API on its active tab only.
chrome.runtime.onInstalled.addListener(() => {});
