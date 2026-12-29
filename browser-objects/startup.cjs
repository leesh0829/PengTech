function startViewer({ browserObjects, createTray, installUpdates, startDiscord, refreshDiagnostics, createReactive }) {
  browserObjects?.openAll();
  createTray();
  installUpdates();
  return Promise.resolve().then(startDiscord).catch(() => {}).then(refreshDiagnostics).catch(() => {}).then(createReactive);
}
module.exports = { startViewer };
