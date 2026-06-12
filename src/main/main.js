const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const dotenv = require('dotenv');

const { extractStickerSetName, loadStickerPack } = require('./services/telegram');
const { buildWastickersArchives } = require('./services/WastickersBuilder');
const {
  collectImageFilesFromDirectory,
  extractWastickersArchive,
  importImageFiles
} = require('./services/localPackImporter');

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

ipcMain.handle('import-image-files', async (event, { packName, startIndex }) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select images to add as stickers',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }
    ]
  });

  if (result.canceled || result.filePaths.length === 0) {
    return { ok: true, cancelled: true, stickers: [], skipped: [] };
  }

  const paths = getAppDataPaths(packName || 'CustomPack');
  await fs.mkdir(paths.convertedDir, { recursive: true });

  const imported = await importImageFiles({
    filePaths: result.filePaths,
    paths,
    startIndex: Number(startIndex || 0),
    onEvent: (payload) => sendJobEvent(event, payload)
  });

  return { ok: true, cancelled: false, ...imported };
});

ipcMain.handle('import-image-folder', async (event, { packName, startIndex }) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select a folder of images',
    properties: ['openDirectory']
  });

  if (result.canceled || result.filePaths.length === 0) {
    return { ok: true, cancelled: true, stickers: [], skipped: [] };
  }

  const filePaths = await collectImageFilesFromDirectory(result.filePaths[0]);
  const paths = getAppDataPaths(packName || path.basename(result.filePaths[0]) || 'CustomPack');
  await fs.mkdir(paths.convertedDir, { recursive: true });

  const imported = await importImageFiles({
    filePaths,
    paths,
    startIndex: Number(startIndex || 0),
    onEvent: (payload) => sendJobEvent(event, payload)
  });

  return {
    ok: true,
    cancelled: false,
    title: path.basename(result.filePaths[0]),
    ...imported
  };
});

ipcMain.handle('import-wastickers', async (event, { packName, startIndex }) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select a .wastickers pack to edit',
    properties: ['openFile'],
    filters: [
      { name: 'Sticker Maker packs', extensions: ['wastickers'] }
    ]
  });

  if (result.canceled || result.filePaths.length === 0) {
    return { ok: true, cancelled: true, stickers: [], skipped: [] };
  }

  const selectedPath = result.filePaths[0];
  const paths = getAppDataPaths(packName || path.basename(selectedPath, '.wastickers') || 'ImportedPack');
  await fs.mkdir(paths.convertedDir, { recursive: true });

  const imported = await extractWastickersArchive({
    archivePath: selectedPath,
    paths,
    startIndex: Number(startIndex || 0),
    onEvent: (payload) => sendJobEvent(event, payload)
  });

  return { ok: true, cancelled: false, ...imported };
});

ipcMain.handle('open-output-folder', async (_event, packName) => {
  const paths = getAppDataPaths(packName || 'output');
  await fs.mkdir(packName ? paths.outputDir : paths.outputRoot, { recursive: true });
  await shell.openPath(packName ? paths.outputDir : paths.outputRoot);
  return { ok: true };
});
