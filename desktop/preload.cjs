const { contextBridge, ipcRenderer } = require('electron');
if (process.isMainFrame && location.protocol === 'http:' && location.hostname === '127.0.0.1') {
  contextBridge.exposeInMainWorld('cuearcBluetooth', {
    openSettings: () => ipcRenderer.invoke('baton:bluetooth-settings'),
  });
  contextBridge.exposeInMainWorld('cuearcUpdates', {
    state: () => ipcRenderer.invoke('updates:state'),
    check: () => ipcRenderer.invoke('updates:check'),
    toggle: value => ipcRenderer.invoke('updates:toggle', value),
    restart: () => ipcRenderer.invoke('updates:restart'),
    subscribe: handler => {
      const receive = (_, state) => handler(state);
      ipcRenderer.on('updates:changed', receive);
      return () => ipcRenderer.removeListener('updates:changed', receive);
    },
  });
}
