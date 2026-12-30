export function readBrowserTabId(req) {
  const tabId = req.get('X-SSMS-Browser-Tab');
  return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(tabId)
    ? tabId
    : null;
}

export function rejectReplacedTab(res) {
  return res.status(409).json({
    code: 'BROWSER_TAB_REPLACED',
    title: 'This session moved to another browser tab.',
  });
}

export function requireActiveBrowserTab(req, res, next) {
  if (req.activeBrowserTab && req.activeBrowserTab !== readBrowserTabId(req)) {
    return rejectReplacedTab(res);
  }
  next();
}

// Attachment links cannot set custom headers. The tab ID is still checked
// against the authenticated login, and does not authenticate by itself.
export function requireActiveDownloadTab(req, res, next) {
  const tabId = readBrowserTabId(req) ?? req.query._browserTab;
  if (req.activeBrowserTab && req.activeBrowserTab !== tabId) {
    return rejectReplacedTab(res);
  }
  next();
}
