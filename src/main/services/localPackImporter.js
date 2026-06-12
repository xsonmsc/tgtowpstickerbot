const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const yauzl = require('yauzl');
const sharp = require('sharp');

const format = require('../../shared/wastickersFormatConfig');
const { normalizeStaticSticker, validateAnyStickerAsset } = require('./imageConverter');

const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp']);

function openZip(zipPath) {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (error, zipFile) => {
      if (error) reject(error);
      else resolve(zipFile);
    });
  });
}

function readZipEntry(zipFile, entry) {
  return new Promise((resolve, reject) => {
    zipFile.openReadStream(entry, (error, stream) => {
      if (error) {
        reject(error);
        return;
      }

      const chunks = [];
      stream.on('data', (chunk) => chunks.push(chunk));
      stream.on('error', reject);
      stream.on('end', () => resolve(Buffer.concat(chunks)));
    });
  });
}

function makeRecord({ id, index, convertedPath, sourcePath, sourceType, isAnimated = false, emoji = '' }) {
  return {
    id,
    fileId: id,
    emoji,
    index,
    selected: true,
    isAnimated,
    sourceType,
    convertedPath,
    sourcePath,
    previewUrl: pathToFileURL(convertedPath).href
  };
}

async function safeReadText(filePath) {
  try {
    return (await fs.readFile(filePath, 'utf8')).trim();
  } catch {
    return '';
  }
}

async function copyValidatedWebp(sourcePath, outputPath) {
  await fs.copyFile(sourcePath, outputPath);
  const validation = await validateAnyStickerAsset(outputPath);
  return validation;
}

async function convertImageFile(sourcePath, outputPath) {
  const extension = path.extname(sourcePath).toLowerCase();
  if (!imageExtensions.has(extension)) {
    throw new Error(`Unsupported image type: ${sourcePath}`);
  }

  if (extension === '.webp') {
    const metadata = await sharp(sourcePath, { animated: true }).metadata();
    if ((metadata.pages || 1) > 1) {
      return copyValidatedWebp(sourcePath, outputPath);
    }
  }

  await normalizeStaticSticker(sourcePath, outputPath);
  return validateAnyStickerAsset(outputPath);
}

async function importImageFiles({ filePaths, paths, startIndex = 0, onEvent }) {
  await fs.mkdir(paths.convertedDir, { recursive: true });

  const stickers = [];
  const skipped = [];

  for (const filePath of filePaths) {
    const extension = path.extname(filePath).toLowerCase();
    if (!imageExtensions.has(extension)) continue;

    const nextIndex = startIndex + stickers.length + 1;
    const convertedPath = path.join(paths.convertedDir, `local_${String(nextIndex).padStart(3, '0')}.webp`);

    try {
      onEvent?.({ type: 'log', level: 'info', message: `Importing local image: ${path.basename(filePath)}` });
      const validation = await convertImageFile(filePath, convertedPath);
      stickers.push(
        makeRecord({
          id: `local-${Date.now()}-${nextIndex}`,
          index: nextIndex,
          convertedPath,
          sourcePath: filePath,
          sourceType: 'local',
          isAnimated: Boolean(validation.frames && validation.frames > 1)
        })
      );
    } catch (error) {
      skipped.push({ path: filePath, reason: error.message || String(error) });
      onEvent?.({ type: 'log', level: 'error', message: `Local image skipped: ${path.basename(filePath)} - ${error.message || error}` });
    }
  }

  return { stickers, skipped };
}

async function collectImageFilesFromDirectory(directoryPath) {
  const files = [];
  const entries = await fs.readdir(directoryPath, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(directoryPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectImageFilesFromDirectory(fullPath)));
    } else if (entry.isFile() && imageExtensions.has(path.extname(entry.name).toLowerCase())) {
      files.push(fullPath);
    }
  }

  return files;
}

async function extractWastickersArchive({ archivePath, paths, startIndex = 0, onEvent }) {
  await fs.mkdir(paths.convertedDir, { recursive: true });

  const zipFile = await openZip(archivePath);
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wastickers-import-'));
  const stickers = [];
  const skipped = [];
  let title = '';
  let author = '';

  try {
    await new Promise((resolve, reject) => {
      zipFile.readEntry();
      zipFile.on('entry', async (entry) => {
        try {
          if (/\/$/.test(entry.fileName)) {
            zipFile.readEntry();
            return;
          }

          const baseName = path.basename(entry.fileName);
          const lowerName = baseName.toLowerCase();
          const buffer = await readZipEntry(zipFile, entry);

          if (lowerName === format.titleFileName) {
            title = buffer.toString('utf8').trim();
          } else if (lowerName === format.authorFileName) {
            author = buffer.toString('utf8').trim();
          } else if (lowerName.endsWith(format.stickerExtension)) {
            const nextIndex = startIndex + stickers.length + 1;
            const extractedPath = path.join(tempDir, `${String(nextIndex).padStart(3, '0')}.webp`);
            const convertedPath = path.join(paths.convertedDir, `imported_${String(nextIndex).padStart(3, '0')}.webp`);

            await fs.writeFile(extractedPath, buffer);
            try {
              const validation = await copyValidatedWebp(extractedPath, convertedPath);
              stickers.push(
                makeRecord({
                  id: `wastickers-${Date.now()}-${nextIndex}`,
                  index: nextIndex,
                  convertedPath,
                  sourcePath: archivePath,
                  sourceType: 'wastickers',
                  isAnimated: Boolean(validation.frames && validation.frames > 1)
                })
              );
            } catch (error) {
              skipped.push({ entry: entry.fileName, reason: error.message || String(error) });
              onEvent?.({ type: 'log', level: 'error', message: `Imported sticker skipped: ${entry.fileName} - ${error.message || error}` });
            }
          }

          zipFile.readEntry();
        } catch (error) {
          reject(error);
        }
      });
      zipFile.on('end', resolve);
      zipFile.on('error', reject);
    });
  } finally {
    zipFile.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }

  onEvent?.({ type: 'log', level: 'info', message: `Imported ${stickers.length} stickers from ${path.basename(archivePath)}` });

  return {
    title: title || path.basename(archivePath, format.archiveExtension),
    author,
    stickers,
    skipped
  };
}

module.exports = {
  importImageFiles,
  collectImageFilesFromDirectory,
  extractWastickersArchive,
  safeReadText
};
