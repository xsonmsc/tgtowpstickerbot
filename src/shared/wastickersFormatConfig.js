module.exports = {
  archiveExtension: '.wastickers',
  titleFileName: 'title.txt',
  authorFileName: 'author.txt',
  trayIconFileName: 'cover.png',
  stickerExtension: '.webp',
  minStickersPerPack: 3,
  maxStickersPerPack: 30,
  stickerCanvasSize: 512,
  stickerMaxBytes: 100 * 1024,
  animatedStickerMaxBytes: 500 * 1024,
  animatedMaxDurationSeconds: 5.9,
  ffmpegEncodeTimeoutMs: 45000,
  lottieConvertTimeoutMs: 90000,
  trayIconSize: 96,
  trayIconMaxBytes: 50 * 1024,
  defaultAuthor: 'StickerBot',
  // Viko & Co Sticker Maker-compatible exports are flat zip archives.
  // Keep every entry at ZIP root level; do not add metadata.json or folders.
  allowNestedZipEntries: false
};
