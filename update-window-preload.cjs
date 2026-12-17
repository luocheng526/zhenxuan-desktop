const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('versionUpdates', {
  onAppearance: callback => ipcRenderer.on('xm:appearance:paint', (_event, paint) => callback(paint)),
  invoke: action => ipcRenderer.invoke('xm:update', action),
  onState: callback => ipcRenderer.on('xm:update-state', (_event, state) => callback(state)),
});
