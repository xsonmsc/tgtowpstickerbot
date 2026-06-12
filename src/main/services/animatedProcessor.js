const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const format = require('../../shared/wastickersFormatConfig');
const { validateAnimatedSticker } = require('./imageConverter');

const execFileAsync = promisify(execFile);

async function runExecutable(command, args, options = {}) {
  if (options.signal?.aborted) {
    throw new Error('Load cancelled');
  }

  try {
    return await execFileAsync(command, args, {
      windowsHide: true,
      maxBuffer: 1024 * 1024 * 10,
      ...options
    });
  } catch (error) {
    if (options.signal?.aborted || error.name === 'AbortError') {
      throw new Error('Load cancelled');
    }

    const stderr = error.stderr ? `\n${error.stderr}` : '';
    const stdout = error.stdout ? `\n${error.stdout}` : '';
    throw new Error(`${command} failed.${stderr}${stdout}`.trim());
  }
}

async function assertTool(command, args, options = {}) {
  try {
    await runExecutable(command, args, options);
  } catch (error) {
    if (error.message === 'Load cancelled') {
      throw error;
    }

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

async function getMediaDuration(inputFile, signal) {
  try {
    const { stdout } = await runExecutable(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', inputFile],
      { signal, timeout: 15000 }
    );
    const duration = Number.parseFloat(stdout);
    return Number.isFinite(duration) && duration > 0 ? duration : format.animatedMaxDurationSeconds;
  } catch {
    return format.animatedMaxDurationSeconds;
  }
}

async function encodeAnimatedWebp(inputFile, outputFile, { fps, quality, duration, compressionLevel }, signal) {
  await fs.mkdir(path.dirname(outputFile), { recursive: true });
  await runExecutable(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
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
      String(compressionLevel),
      '-q:v',
      String(quality),
      '-loop',
      '0',
      '-vsync',
      '0',
      outputFile
    ],
    { signal, timeout: format.ffmpegEncodeTimeoutMs }
  );
}

function buildCompressionCandidates(inputDuration) {
  const baseDuration = Math.min(inputDuration || format.animatedMaxDurationSeconds, format.animatedMaxDurationSeconds);
  const durationSteps = [...new Set([baseDuration, 5, 4, 3].filter((duration) => duration > 0 && duration <= baseDuration))];
  const presets = [
    { fps: 15, quality: 58, compressionLevel: 4 },
    { fps: 12, quality: 50, compressionLevel: 4 },
    { fps: 10, quality: 42, compressionLevel: 5 },
    { fps: 8, quality: 34, compressionLevel: 6 },
    { fps: 8, quality: 26, compressionLevel: 6 }
  ];

  return durationSteps.flatMap((duration) => presets.map((preset) => ({ duration, ...preset })));
}

async function compressAnimatedWebp(inputFile, outputFile, { signal } = {}) {
  await assertTool('ffmpeg', ['-version'], { signal, timeout: 15000 });

  const inputDuration = await getMediaDuration(inputFile, signal);
  const candidates = buildCompressionCandidates(inputDuration);

  let lastError = null;
  const tempOutput = `${outputFile}.tmp.webp`;

  for (const candidate of candidates) {
    if (signal?.aborted) {
      throw new Error('Load cancelled');
    }

    try {
      await encodeAnimatedWebp(inputFile, tempOutput, candidate, signal);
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
      if (error.message === 'Load cancelled') {
        throw error;
      }

      lastError = error;
    }
  }

  await fs.rm(tempOutput, { force: true });
  throw lastError || new Error('Animated WebP compression failed');
}

async function convertWebmToAnimatedWebp(inputFile, outputFile, options = {}) {
  await assertTool('ffmpeg', ['-version'], { signal: options.signal, timeout: 15000 });
  return compressAnimatedWebp(inputFile, outputFile, options);
}

async function runLottieConvert(inputFile, outputFile, signal) {
  const candidates = [
    { command: process.env.LOTTIE_CONVERT_BIN || 'lottie_convert.py', args: [inputFile, outputFile] }
  ];

  const errors = [];
  for (const candidate of candidates) {
    try {
      await runExecutable(candidate.command, candidate.args, { signal, timeout: format.lottieConvertTimeoutMs });
      return;
    } catch (error) {
      if (error.message === 'Load cancelled') {
        throw error;
      }

      errors.push(error.message);
    }
  }

  throw new Error(
    'TGS conversion requires python-lottie. Install with: pip install lottie cairosvg pillow. ' +
      `Tried converters:\n${errors.join('\n')}`
  );
}

async function convertTgsToAnimatedWebp(inputFile, outputFile, options = {}) {
  await assertTool('ffmpeg', ['-version'], { signal: options.signal, timeout: 15000 });

  const rawWebp = `${outputFile}.lottie.webp`;
  try {
    await runLottieConvert(inputFile, rawWebp, options.signal);
    return await compressAnimatedWebp(rawWebp, outputFile, options);
  } finally {
    await fs.rm(rawWebp, { force: true });
  }
}

module.exports = {
  convertTgsToAnimatedWebp,
  convertWebmToAnimatedWebp,
  compressAnimatedWebp
};
