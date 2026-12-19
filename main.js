const { app, BrowserWindow, Menu, ipcMain, dialog, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');

// The app is dark only, whatever Windows is set to.
nativeTheme.themeSource = 'dark';

const BG = '#080D0F';

function createWindow() {
  const win = new BrowserWindow({
    width: 1120,
    height: 780,
    minWidth: 780,
    minHeight: 560,
    backgroundColor: BG,
    title: 'Hander',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: BG, symbolColor: '#E5DDC9', height: 52 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false // keep reading aloud when minimised
    }
  });

  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

Menu.setApplicationMenu(null);

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => app.quit());

// ---------------------------------------------------------------- IPC

ipcMain.handle('pick-folder', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, {
    title: 'Select your novels folder',
    properties: ['openDirectory']
  });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('list-pdfs', async (_e, folder) => {
  try {
    const names = await fs.promises.readdir(folder);
    const books = [];
    for (const n of names) {
      if (!/\.pdf$/i.test(n)) continue;
      const p = path.join(folder, n);
      const st = await fs.promises.stat(p);
      if (!st.isFile()) continue;
      books.push({
        path: p,
        title: n.replace(/\.pdf$/i, ''),
        size: st.size,
        mtime: Math.floor(st.mtimeMs)
      });
    }
    books.sort((a, b) =>
      a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })
    );
    return {
      ok: true,
      folder: path.basename(path.normalize(folder)) || folder,
      books
    };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('read-file', async (_e, filePath) => {
  if (typeof filePath !== 'string' || !/\.pdf$/i.test(filePath)) {
    throw new Error('Not a PDF file');
  }
  return fs.promises.readFile(filePath);
});

const novels = require('./providers')
const epub = require('./epub')
ipcMain.handle('novels', async (_, action, ...args) => {
  switch(action){
    case 'sources': return Object.keys(novels.providers)
    case 'icons': return Object.fromEntries(Object.keys(novels.providers).map(p=>[p,novels.providerIcon(p)]))
    case 'search': return novels.search(...args)
    case 'details': return novels.details(...args)
    case 'read': return novels.read(...args)
    case 'import': {
      const {filePaths} = await dialog.showOpenDialog({filters:[{name:'EPUB',extensions:['epub']}]})
      if(filePaths.length) return epub.unpack(await fs.promises.readFile(filePaths[0]))
      break
    }
    case 'export': {
      const {filePath}=await dialog.showSaveDialog({defaultPath:'Novel.epub',filters:[{name:'EPUB',extensions:['epub']}]})
      if(filePath) {await fs.promises.writeFile(filePath,epub.pack(args[0]));return true}
    }
  }
})