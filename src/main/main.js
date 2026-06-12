const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const dotenv = require('dotenv');

const { extractStickerSetName, loadStickerPack } = require('./services/telegram');
const { buildWastickersArchives } = require('./services/WastickersBuilder');

dotenv.config({ path: path.join(process.cwd(), '.env') });

let mainWindow;
let activeLoadController = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#f5f7fa',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

function getAppDataPaths(packName) {
  const safePackName = packName.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
  const base = app.getPath('userData');
  return {
    tempRoot: path.join(base, 'temp'),
    outputRoot: path.join(base, 'output'),
    packTempDir: path.join(base, 'temp', safePackName),
    convertedDir: path.join(base, 'temp', safePackName, 'converted'),
    outputDir: path.join(base, 'output', safePackName)
  };
}

function sendJobEvent(event, payload) {
  event.sender.send('job-event', payload);
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('parse-pack-link', async (_event, link) => {
  return { packName: extractStickerSetName(link) };
});

ipcMain.handle('load-pack', async (event, { link, includeAnimated }) => {
  if (activeLoadController) {
    activeLoadController.abort();
  }

  const packName = extractStickerSetName(link);
  const paths = getAppDataPaths(packName);
  const botToken = process.env.BOT_TOKEN;
  const controller = new AbortController();
  activeLoadController = controller;

  await fs.mkdir(paths.packTempDir, { recursive: true });
  await fs.mkdir(paths.convertedDir, { recursive: true });

  try {
    return await loadStickerPack({
      botToken,
      packName,
      paths,
      includeAnimated: Boolean(includeAnimated),
      signal: controller.signal,
      onEvent: (payload) => sendJobEvent(event, payload)
    });
  } finally {
    if (activeLoadController === controller) {
      activeLoadController = null;
    }
  }
});

ipcMain.handle('cancel-load', async () => {
  if (!activeLoadController) {
    return { ok: true, cancelled: false };
  }

  activeLoadController.abort();
  activeLoadController = null;
  return { ok: true, cancelled: true };
});

ipcMain.handle('build-wastickers', async (event, { packName, stickers, author }) => {
  const paths = getAppDataPaths(packName);
  await fs.mkdir(paths.outputDir, { recursive: true });

  return buildWastickersArchives({
    packName,
    author,
    stickers,
    outputDir: paths.outputDir,
    onEvent: (payload) => sendJobEvent(event, payload)
  });
});

ipcMain.handle('open-output-folder', async (_event, packName) => {
  const paths = getAppDataPaths(packName || 'output');
  await fs.mkdir(packName ? paths.outputDir : paths.outputRoot, { recursive: true });
  await shell.openPath(packName ? paths.outputDir : paths.outputRoot);
  return { ok: true };
});
