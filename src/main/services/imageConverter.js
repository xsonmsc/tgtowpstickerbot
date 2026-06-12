const fs = require('node:fs/promises');
const sharp = require('sharp');

const format = require('../../shared/wastickersFormatConfig');

async function normalizeStaticSticker(sourcePath, outputPath) {
  let bestBuffer = null;
  let bestMetadata = null;

  for (const quality of [92, 86, 80, 74, 68, 62, 56, 50, 44, 38, 32, 26, 20, 14, 10]) {
    const firstPass = await sharp(sourcePath, { animated: false, limitInputPixels: false })
      .rotate()
      .resize({
        width: format.stickerCanvasSize,
        height: format.stickerCanvasSize,
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
        withoutEnlargement: false,
        kernel: sharp.kernel.lanczos3
      })
      .webp({
        quality,
        effort: 6,
        lossless: false,
        smartSubsample: true
      })
      .toBuffer();

    const buffer = await sharp(firstPass, { animated: false, limitInputPixels: false })
      .resize({
        width: format.stickerCanvasSize,
        height: format.stickerCanvasSize,
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 }
      })
      .webp({
        quality,
        effort: 6,
        lossless: false,
        smartSubsample: true
      })
      .toBuffer();

    bestBuffer = buffer;
    bestMetadata = await sharp(buffer, { animated: false }).metadata();
    if (buffer.length <= format.stickerMaxBytes) break;
  }

  await fs.writeFile(outputPath, bestBuffer);
  await validateStaticSticker(outputPath);

  return {
    outputPath,
    size: bestBuffer.length,
    width: bestMetadata.width,
    height: bestMetadata.height,
    withinTargetSize: bestBuffer.length <= format.stickerMaxBytes
  };
}

async function createTrayIcon(sourcePath, outputPath) {
  let bestBuffer = null;

  for (const quality of [96, 90, 84, 78, 72, 66, 60]) {
    const buffer = await sharp(sourcePath, { animated: false, limitInputPixels: false })
      .resize({
        width: format.trayIconSize,
        height: format.trayIconSize,
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
        withoutEnlargement: false
      })
      .png({
        compressionLevel: 9,
        quality,
        adaptiveFiltering: true,
        palette: quality < 80
      })
      .toBuffer();

    bestBuffer = buffer;
    if (buffer.length <= format.trayIconMaxBytes) break;
  }

  await fs.writeFile(outputPath, bestBuffer);
  await validateTrayIcon(outputPath);

  return outputPath;
}

async function validateStaticSticker(filePath) {
  const buffer = await fs.readFile(filePath);
  const header = buffer.subarray(0, 12).toString('ascii');
  if (!header.startsWith('RIFF') || header.slice(8, 12) !== 'WEBP') {
    throw new Error(`Invalid WebP sticker file: ${filePath}`);
  }

  const metadata = await sharp(buffer, { animated: false }).metadata();
  if (metadata.format !== 'webp') {
    throw new Error(`Sticker is not WebP: ${filePath}`);
  }
  if (metadata.width !== format.stickerCanvasSize || metadata.height !== format.stickerCanvasSize) {
    throw new Error(`Sticker must be ${format.stickerCanvasSize}x${format.stickerCanvasSize}: ${filePath}`);
  }
  if (buffer.length > format.stickerMaxBytes) {
    throw new Error(`Sticker exceeds ${format.stickerMaxBytes} bytes: ${filePath}`);
  }

  return {
    filePath,
    size: buffer.length,
    width: metadata.width,
    height: metadata.height,
    hasAlpha: Boolean(metadata.hasAlpha)
  };
}

async function validateAnimatedSticker(filePath) {
  const buffer = await fs.readFile(filePath);
  const header = buffer.subarray(0, 12).toString('ascii');
  if (!header.startsWith('RIFF') || header.slice(8, 12) !== 'WEBP') {
    throw new Error(`Invalid animated WebP sticker file: ${filePath}`);
  }

  const metadata = await sharp(buffer, { animated: true }).metadata();
  const frameHeight = metadata.pageHeight || metadata.height;
  const frameCount = metadata.pages || 1;

  if (metadata.format !== 'webp') {
    throw new Error(`Animated sticker is not WebP: ${filePath}`);
  }
  if (metadata.width !== format.stickerCanvasSize || frameHeight !== format.stickerCanvasSize) {
    throw new Error(`Animated sticker frames must be ${format.stickerCanvasSize}x${format.stickerCanvasSize}: ${filePath}`);
  }
  if (frameCount < 2) {
    throw new Error(`Animated sticker must contain more than one frame: ${filePath}`);
  }
  if (buffer.length > format.animatedStickerMaxBytes) {
    throw new Error(`Animated sticker exceeds ${format.animatedStickerMaxBytes} bytes: ${filePath}`);
  }

  const totalDurationMs = Array.isArray(metadata.delay)
    ? metadata.delay.reduce((sum, delay) => sum + Number(delay || 0), 0)
    : 0;
  if (totalDurationMs > format.animatedMaxDurationSeconds * 1000) {
    throw new Error(`Animated sticker exceeds ${format.animatedMaxDurationSeconds} seconds: ${filePath}`);
  }

  return {
    filePath,
    size: buffer.length,
    width: metadata.width,
    height: frameHeight,
    frames: frameCount,
    durationMs: totalDurationMs,
    hasAlpha: Boolean(metadata.hasAlpha)
  };
}

async function validateStickerAsset(filePath, { animated = false } = {}) {
  if (animated) return validateAnimatedSticker(filePath);
  return validateStaticSticker(filePath);
}

async function validateAnyStickerAsset(filePath) {
  const buffer = await fs.readFile(filePath);
  const metadata = await sharp(buffer, { animated: true }).metadata();
  const isAnimated = (metadata.pages || 1) > 1;
  return validateStickerAsset(filePath, { animated: isAnimated });
}

async function validateTrayIcon(filePath) {
  const buffer = await fs.readFile(filePath);
  const pngSignature = buffer.subarray(0, 8).toString('hex');
  if (pngSignature !== '89504e470d0a1a0a') {
    throw new Error(`Tray icon must be PNG: ${filePath}`);
  }

  const metadata = await sharp(buffer, { animated: false }).metadata();
  if (metadata.format !== 'png') {
    throw new Error(`Tray icon is not PNG: ${filePath}`);
  }
  if (metadata.width !== format.trayIconSize || metadata.height !== format.trayIconSize) {
    throw new Error(`Tray icon must be ${format.trayIconSize}x${format.trayIconSize}: ${filePath}`);
  }
  if (buffer.length > format.trayIconMaxBytes) {
    throw new Error(`Tray icon exceeds ${format.trayIconMaxBytes} bytes: ${filePath}`);
  }

  return {
    filePath,
    size: buffer.length,
    width: metadata.width,
    height: metadata.height
  };
}

async function revalidateAndRewriteSticker(sourcePath, outputPath = sourcePath) {
  await normalizeStaticSticker(sourcePath, outputPath);
  return outputPath;
}

module.exports = {
  normalizeStaticSticker,
  createTrayIcon,
  validateStaticSticker,
  validateAnimatedSticker,
  validateStickerAsset,
  validateAnyStickerAsset,
  validateTrayIcon,
  revalidateAndRewriteSticker
};
