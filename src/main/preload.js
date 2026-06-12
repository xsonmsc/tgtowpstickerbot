const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('stickerBot', {
  parsePackLink: (link) => ipcRenderer.invoke('parse-pack-link', link),
  loadPack: (payload) => ipcRenderer.invoke('load-pack', payload),
  cancelLoad: () => ipcRenderer.invoke('cancel-load'),
  buildWastickers: (payload) => ipcRenderer.invoke('build-wastickers', payload),
  importImageFiles: (payload) => ipcRenderer.invoke('import-image-files', payload),
  importImageFolder: (payload) => ipcRenderer.invoke('import-image-folder', payload),
  importWastickers: (payload) => ipcRenderer.invoke('import-wastickers', payload),
  openOutputFolder: (packName) => ipcRenderer.invoke('open-output-folder', packName),
  onJobEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('job-event', listener);
    return () => ipcRenderer.removeListener('job-event', listener);
  }
});
