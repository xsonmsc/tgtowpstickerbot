const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const yauzl = require('yauzl');

const format = require('../../shared/wastickersFormatConfig');
const { validateAnyStickerAsset, validateTrayIcon } = require('./imageConverter');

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

async function inspectArchive(zipPath) {
  const zipFile = await openZip(zipPath);
  const entries = [];

  return new Promise((resolve, reject) => {
    zipFile.readEntry();
    zipFile.on('entry', (entry) => {
      entries.push(entry);
      zipFile.readEntry();
    });
    zipFile.on('end', () => resolve(entries));
    zipFile.on('error', reject);
  });
}

async function extractEntryToTemp(zipPath, entryName, destination) {
  const zipFile = await openZip(zipPath);

  return new Promise((resolve, reject) => {
    let found = false;

    zipFile.readEntry();
    zipFile.on('entry', async (entry) => {
      if (entry.fileName !== entryName) {
        zipFile.readEntry();
        return;
      }

      found = true;
      try {
        const buffer = await readZipEntry(zipFile, entry);
        await fs.writeFile(destination, buffer);
        zipFile.close();
        resolve(destination);
      } catch (error) {
        reject(error);
      }
    });
    zipFile.on('end', () => {
      if (!found) reject(new Error(`Missing ZIP entry: ${entryName}`));
    });
    zipFile.on('error', reject);
  });
}

async function validateWastickersArchive(zipPath) {
  if (path.extname(zipPath).toLowerCase() !== format.archiveExtension) {
    throw new Error(`Archive extension must be ${format.archiveExtension}: ${zipPath}`);
  }

  const entries = await inspectArchive(zipPath);
  const names = entries.map((entry) => entry.fileName);
  const nested = names.filter((name) => name.includes('/') || name.includes('\\'));
  if (!format.allowNestedZipEntries && nested.length > 0) {
    throw new Error(`Archive must be flat. Nested entries found: ${nested.join(', ')}`);
  }

  for (const required of [format.titleFileName, format.authorFileName, format.trayIconFileName]) {
    if (!names.includes(required)) {
      throw new Error(`Archive is missing ${required}`);
    }
  }

  const stickerNames = names.filter((name) => name.toLowerCase().endsWith(format.stickerExtension));
  if (stickerNames.length < format.minStickersPerPack || stickerNames.length > format.maxStickersPerPack) {
    throw new Error(
      `Archive must contain ${format.minStickersPerPack}-${format.maxStickersPerPack} stickers, found ${stickerNames.length}`
    );
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wastickers-validate-'));
  try {
    const coverPath = path.join(tempDir, format.trayIconFileName);
    await extractEntryToTemp(zipPath, format.trayIconFileName, coverPath);
    await validateTrayIcon(coverPath);

    for (const stickerName of stickerNames) {
      const stickerPath = path.join(tempDir, stickerName);
      await extractEntryToTemp(zipPath, stickerName, stickerPath);
      await validateAnyStickerAsset(stickerPath);
    }
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }

  return {
    ok: true,
    entries: names,
    stickerCount: stickerNames.length
  };
}

module.exports = {
  validateWastickersArchive
};
