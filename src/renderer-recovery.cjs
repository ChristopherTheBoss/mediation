// The native window and player can outlive the renderer that paints the library.
function attachRendererRecovery(win, { reload, record, onUnavailable, isQuitting }) {
  let exits = [];
  let generation = 0;
  const active = id => id === generation && !win.isDestroyed() && !isQuitting();

  win.webContents.on('render-process-gone', (_event, { reason, exitCode }) => {
    if (win.isDestroyed() || isQuitting()) return;
    const id = ++generation;
    const now = Date.now();
    exits = exits.filter(time => now - time < 60000);
    exits.push(now);
    record({ time: new Date(now).toISOString(), reason, exitCode });

    // Let Electron finish tearing down the old frame before navigating again.
    setImmediate(async () => {
      if (!active(id)) return;
      if (exits.length <= 2) {
        try { await reload(); return; }
        catch (error) {
          if (!active(id)) return;
          record({ time: new Date().toISOString(), reloadError: error.message });
        }
      }
      while (active(id)) {
        const retry = await onUnavailable();
        if (!retry || !active(id)) return;
        exits = [];
        try { await reload(); return; }
        catch (error) {
          if (active(id)) record({ time: new Date().toISOString(), reloadError: error.message });
        }
      }
    });
  });
}
module.exports = { attachRendererRecovery };
