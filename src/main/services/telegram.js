const path = require('node:path');
const fs = require('node:fs/promises');
const { createWriteStream } = require('node:fs');
const { pathToFileURL } = require('node:url');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const { normalizeStaticSticker } = require('./imageConverter');
const { convertAnimatedSticker } = require('./animatedConverter');

function extractStickerSetName(link) {
  const value = String(link || '').trim();
  const match = value.match(/(?:https?:\/\/)?t\.me\/addstickers\/([A-Za-z0-9_]+)/i);
  if (match) return match[1];
  if (/^[A-Za-z0-9_]+$/.test(value)) return value;
  throw new Error('Invalid Telegram sticker pack link. Expected: https://t.me/addstickers/PackName');
}

function assertNotCancelled(signal) {
  if (signal?.aborted) {
    throw new Error('Load cancelled');
  }
}

async function telegramApi(botToken, method, params = {}, signal) {
  assertNotCancelled(signal);

  if (!botToken) {
    throw new Error('BOT_TOKEN is missing. Create a .env file from .env.example and add your Telegram bot token.');
  }

  const url = new URL(`https://api.telegram.org/bot${botToken}/${method}`);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }

  const response = await fetch(url, { signal });
  const body = await response.json().catch(() => null);

  if (!response.ok || !body?.ok) {
    const description = body?.description || `Telegram API request failed with HTTP ${response.status}`;
    throw new Error(`${method} failed: ${description}`);
  }

  return body.result;
}

async function downloadTelegramFile(botToken, filePath, destination, signal) {
  assertNotCancelled(signal);

  const url = `https://api.telegram.org/file/bot${botToken}/${filePath}`;
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) {
    throw new Error(`File download failed with HTTP ${response.status}`);
  }

  await fs.mkdir(path.dirname(destination), { recursive: true });
  await pipeline(Readable.fromWeb(response.body), createWriteStream(destination));
}

function isAnimatedSticker(sticker) {
  return Boolean(sticker.is_animated || sticker.is_video);
}

function makeStickerRecord(sticker, index, convertedPath, sourcePath, options = {}) {
  return {
    id: sticker.file_unique_id || sticker.file_id,
    fileId: sticker.file_id,
    emoji: sticker.emoji || '',
    index,
    selected: true,
    isAnimated: Boolean(options.isAnimated),
    sourceType: options.sourceType || 'static',
    convertedPath,
    sourcePath,
    previewUrl: pathToFileURL(convertedPath).href
  };
}

async function loadStickerPack({ botToken, packName, paths, includeAnimated, signal, onEvent }) {
  assertNotCancelled(signal);
  onEvent({ type: 'status', message: `Loading Telegram sticker set: ${packName}` });

  const stickerSet = await telegramApi(botToken, 'getStickerSet', { name: packName }, signal);
  const loaded = [];
  const skipped = [];
  let staticCount = 0;
  let animatedCount = 0;
  const total = stickerSet.stickers.length;

  onEvent({ type: 'progress', current: 0, total, message: `Found ${total} stickers` });

  for (let index = 0; index < stickerSet.stickers.length; index += 1) {
    assertNotCancelled(signal);

    const sticker = stickerSet.stickers[index];
    const displayIndex = index + 1;
    const animated = isAnimatedSticker(sticker);

    if (animated) {
      if (!includeAnimated) {
        const reason = 'Animated sticker skipped: include animated stickers is off';
        skipped.push({ fileId: sticker.file_id, reason });
        onEvent({ type: 'log', level: 'warn', message: `${reason} (${displayIndex}/${total})` });
        onEvent({ type: 'progress', current: displayIndex, total, message: `Skipped animated sticker ${displayIndex}` });
        continue;
      }
    }

    try {
      const fileInfo = await telegramApi(botToken, 'getFile', { file_id: sticker.file_id }, signal);
      const extension = path.extname(fileInfo.file_path || '') || (animated ? '.tgs' : '.webp');
      const sourcePath = path.join(paths.packTempDir, `${String(displayIndex).padStart(3, '0')}${extension}`);
      const convertedPath = path.join(paths.convertedDir, `${String(loaded.length + 1).padStart(3, '0')}.webp`);

      onEvent({ type: 'log', level: 'info', message: `Downloading sticker ${displayIndex}/${total}` });
      await downloadTelegramFile(botToken, fileInfo.file_path, sourcePath, signal);
      assertNotCancelled(signal);

      if (animated) {
        onEvent({ type: 'log', level: 'info', message: `Converting animated sticker ${displayIndex}/${total}` });
        await convertAnimatedSticker({
          inputFile: sourcePath,
          outputFile: convertedPath,
          sourceExtension: extension,
          signal
        });
        animatedCount += 1;
      } else {
        onEvent({ type: 'log', level: 'info', message: `Normalizing sticker ${displayIndex}/${total}` });
        await normalizeStaticSticker(sourcePath, convertedPath);
        assertNotCancelled(signal);
        staticCount += 1;
      }

      loaded.push(
        makeStickerRecord(sticker, loaded.length + 1, convertedPath, sourcePath, {
          isAnimated: animated,
          sourceType: animated ? extension.replace('.', '') : 'webp'
        })
      );
      onEvent({ type: 'sticker-loaded', sticker: loaded[loaded.length - 1] });
      onEvent({ type: 'progress', current: displayIndex, total, message: `Processed ${displayIndex}/${total}` });
    } catch (error) {
      if (signal?.aborted || error.name === 'AbortError' || error.message === 'Load cancelled') {
        throw new Error('Load cancelled');
      }

      const reason = error.message || String(error);
      skipped.push({ fileId: sticker.file_id, reason });
      onEvent({ type: 'log', level: 'error', message: `Sticker skipped (${displayIndex}/${total}): ${reason}` });
      onEvent({ type: 'progress', current: displayIndex, total, message: `Skipped sticker ${displayIndex}` });
    }
  }

  onEvent({
    type: 'status',
    message: `Loaded ${staticCount} static and ${animatedCount} animated stickers. Skipped ${skipped.length}.`
  });

  return {
    ok: true,
    packName,
    title: stickerSet.title,
    author: 'Telegram',
    tempDir: paths.packTempDir,
    convertedDir: paths.convertedDir,
    stickers: loaded,
    skipped,
    counts: {
      static: staticCount,
      animated: animatedCount,
      skipped: skipped.length
    }
  };
}

module.exports = {
  extractStickerSetName,
  loadStickerPack
};
