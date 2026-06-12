const path = require('node:path');
const fs = require('node:fs/promises');
const { createWriteStream } = require('node:fs');
const archiver = require('archiver');

const format = require('../../shared/wastickersFormatConfig');
const { createTrayIcon, validateStickerAsset } = require('./imageConverter');
const { validateWastickersArchive } = require('./wastickersValidator');

function chunkStickers(stickers) {
  const chunks = [];
  for (let index = 0; index < stickers.length; index += format.maxStickersPerPack) {
    chunks.push(stickers.slice(index, index + format.maxStickersPerPack));
  }

  const last = chunks[chunks.length - 1];
  if (last && last.length > 0 && last.length < format.minStickersPerPack) {
    chunks.pop();
    return { chunks, skippedTail: last };
  }

  return { chunks, skippedTail: [] };
}

function makeTimestampName(baseTimestamp, index, extension) {
  return `${baseTimestamp + index}${extension}`;
}

function createArchive(outputPath, entries, textFiles) {
  return new Promise((resolve, reject) => {
    const output = createWriteStream(outputPath);
    const archive = archiver('zip', { zlib: { level: 9 } });

    output.on('close', resolve);
    archive.on('warning', reject);
    archive.on('error', reject);

    archive.pipe(output);

    for (const entry of entries) {
      archive.file(entry.filePath, {
        name: entry.archivePath,
        store: false
      });
    }

    for (const textFile of textFiles) {
      archive.append(textFile.content, { name: textFile.name });
    }

    archive.finalize();
  });
}

async function buildWastickersArchives({ packName, author, stickers, outputDir, onEvent }) {
  const selected = stickers.filter((sticker) => sticker.selected);
  if (selected.length < format.minStickersPerPack) {
    throw new Error(`Select at least ${format.minStickersPerPack} stickers to build a WhatsApp pack.`);
  }

  const { chunks, skippedTail } = chunkStickers(selected);
  if (skippedTail.length > 0) {
    onEvent({
      type: 'log',
      level: 'warn',
      message: `Last ${skippedTail.length} sticker(s) skipped because WhatsApp packs need at least ${format.minStickersPerPack} stickers.`
    });
  }

  const files = [];
  await fs.mkdir(outputDir, { recursive: true });

  for (let packIndex = 0; packIndex < chunks.length; packIndex += 1) {
    const chunk = chunks[packIndex];
    const numberedPackName = `${packName}_${packIndex + 1}`;
    const archivePath = path.join(outputDir, `${numberedPackName}${format.archiveExtension}`);
    const trayPath = path.join(outputDir, `${numberedPackName}_${format.trayIconFileName}`);
    const baseTimestamp = Math.floor(Date.now() / 1000) + packIndex * 1000;

    onEvent({ type: 'log', level: 'info', message: `Building ${numberedPackName} with ${chunk.length} stickers` });
    await createTrayIcon(chunk[0].convertedPath, trayPath);

    for (const sticker of chunk) {
      await validateStickerAsset(sticker.convertedPath, { animated: Boolean(sticker.isAnimated) });
    }

    const entries = [
      { filePath: trayPath, archivePath: format.trayIconFileName },
      ...chunk.map((sticker, stickerIndex) => ({
        filePath: sticker.convertedPath,
        archivePath: makeTimestampName(baseTimestamp, stickerIndex + 1, format.stickerExtension),
        emoji: sticker.emoji
      }))
    ];

    const textFiles = [
      { name: format.titleFileName, content: `${numberedPackName}\n` },
      { name: format.authorFileName, content: `${author || format.defaultAuthor}\n` }
    ];

    await createArchive(archivePath, entries, textFiles);
    const validation = await validateWastickersArchive(archivePath);
    onEvent({ type: 'log', level: 'info', message: `Validated ${path.basename(archivePath)} (${validation.stickerCount} stickers)` });
    files.push({ packName: numberedPackName, path: archivePath, stickerCount: chunk.length, validation });
  }

  onEvent({ type: 'status', message: `Created ${files.length} .wastickers files` });

  return {
    ok: true,
    outputDir,
    files,
    skippedTail
  };
}

module.exports = {
  buildWastickersArchives,
  chunkStickers
};
