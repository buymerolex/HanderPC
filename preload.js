const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hander', {
  novels: (...args) => ipcRenderer.invoke('novels', ...args),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  listPdfs: (folder) => ipcRenderer.invoke('list-pdfs', folder),
  readFile: (filePath) => ipcRenderer.invoke('read-file', filePath)
});
