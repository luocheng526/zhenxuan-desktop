const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopReminder', {
  onAppearance: callback => ipcRenderer.on('xm:appearance:paint', (_event, paint) => callback(paint)),
  onNotice: callback => ipcRenderer.on('xm:reminder:notice', (_event, notice) => callback(notice)),
  act: (key, action) => ipcRenderer.invoke('xm:reminder:action', key, action),
});
