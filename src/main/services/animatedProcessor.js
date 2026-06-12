const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const format = require('../../shared/wastickersFormatConfig');
const { validateAnimatedSticker } = require('./imageConverter');

const execFileAsync = promisify(execFile);

async function runExecutable(command, args, options = {}) {
  try {
    return await execFileAsync(command, args, {
      windowsHide: true,
      maxBuffer: 1024 * 1024 * 10,
      ...options
    });
  } catch (error) {
    const stderr = error.stderr ? `\n${error.stderr}` : '';
    const stdout = error.stdout ? `\n${error.stdout}` : '';
    throw new Error(`${command} failed.${stderr}${stdout}`.trim());
  }
}

async function assertTool(command, args) {
  try {
    await runExecutable(command, args);
  } catch {
    throw new Error(`${command} is required for animated sticker conversion. Install it and make sure it is available in PATH.`);
  }
}

async function getFileSize(filePath) {
  const stats = await fs.stat(filePath);
  return stats.size;
}

function animatedFilter(fps) {
  return [
    `fps=${fps}`,
    `scale=${format.stickerCanvasSize}:${format.stickerCanvasSize}:force_original_aspect_ratio=decrease:flags=lanczos`,
    `pad=${format.stickerCanvasSize}:${format.stickerCanvasSize}:(ow-iw)/2:(oh-ih)/2:color=black@0`,
    'setsar=1',
    'format=yuva420p'
  ].join(',');
}

async function encodeAnimatedWebp(inputFile, outputFile, { fps, quality, duration }) {
  await fs.mkdir(path.dirname(outputFile), { recursive: true });
  await runExecutable('ffmpeg', [
    '-y',
    '-t',
    String(duration),
    '-i',
    inputFile,
    '-an',
    '-vf',
    animatedFilter(fps),
    '-vcodec',
    'libwebp',
    '-lossless',
    '0',
    '-compression_level',
    '6',
    '-q:v',
    String(quality),
    '-loop',
    '0',
    '-vsync',
    '0',
    outputFile
  ]);
}

async function compressAnimatedWebp(inputFile, outputFile) {
  await assertTool('ffmpeg', ['-version']);

  const candidates = [];
  for (const duration of [format.animatedMaxDurationSeconds, 5, 4, 3]) {
    for (const fps of [24, 18, 15, 12, 10, 8]) {
      for (const quality of [82, 74, 66, 58, 50, 42, 34, 26]) {
        candidates.push({ duration, fps, quality });
      }
    }
  }

  let lastError = null;
  const tempOutput = `${outputFile}.tmp.webp`;

  for (const candidate of candidates) {
    try {
      await encodeAnimatedWebp(inputFile, tempOutput, candidate);
      const size = await getFileSize(tempOutput);
      if (size <= format.animatedStickerMaxBytes) {
        await fs.rename(tempOutput, outputFile);
        await validateAnimatedSticker(outputFile);
        return {
          outputFile,
          size,
          ...candidate
        };
      }
      lastError = new Error(`Animated WebP is still too large at ${size} bytes`);
    } catch (error) {
      lastError = error;
    }
  }

  await fs.rm(tempOutput, { force: true });
  throw lastError || new Error('Animated WebP compression failed');
}

async function convertWebmToAnimatedWebp(inputFile, outputFile) {
  await assertTool('ffmpeg', ['-version']);
  return compressAnimatedWebp(inputFile, outputFile);
}

async function runLottieConvert(inputFile, outputFile) {
  const candidates = [
    { command: process.env.LOTTIE_CONVERT_BIN || 'lottie_convert.py', args: [inputFile, outputFile] }
  ];

  const errors = [];
  for (const candidate of candidates) {
    try {
      await runExecutable(candidate.command, candidate.args);
      return;
    } catch (error) {
      errors.push(error.message);
    }
  }

  throw new Error(
    'TGS conversion requires python-lottie. Install with: pip install lottie cairosvg pillow. ' +
      `Tried converters:\n${errors.join('\n')}`
  );
}

async function convertTgsToAnimatedWebp(inputFile, outputFile) {
  await assertTool('ffmpeg', ['-version']);

  const rawWebp = `${outputFile}.lottie.webp`;
  try {
    await runLottieConvert(inputFile, rawWebp);
    return await compressAnimatedWebp(rawWebp, outputFile);
  } finally {
    await fs.rm(rawWebp, { force: true });
  }
}

module.exports = {
  convertTgsToAnimatedWebp,
  convertWebmToAnimatedWebp,
  compressAnimatedWebp
};
