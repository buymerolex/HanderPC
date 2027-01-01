const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hander', {
  novels: (...args) => ipcRenderer.invoke('novels', ...args),
  manga: (...args) => ipcRenderer.invoke('manga', ...args),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  listPdfs: (folder) => ipcRenderer.invoke('list-pdfs', folder),
  readFile: (filePath) => ipcRenderer.invoke('read-file', filePath),
  rpc: (action, ...args) => ipcRenderer.invoke('rpc', action, ...args),
  // Tells the page when a site's own "verify you are human" window opens / passes / fails.
  onProviderCheck: (fn) => {
    const h = (_, d) => fn(d);
    ipcRenderer.on('provider-check', h);
    return () => ipcRenderer.removeListener('provider-check', h);
  }
});
