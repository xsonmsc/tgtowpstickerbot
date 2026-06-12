const path = require('node:path');

const { convertTgsToAnimatedWebp, convertWebmToAnimatedWebp } = require('./animatedProcessor');

async function convertAnimatedSticker({ inputFile, outputFile, sourceExtension, signal }) {
  const extension = sourceExtension.toLowerCase();
  if (extension === '.tgs') {
    return convertTgsToAnimatedWebp(inputFile, outputFile, { signal });
  }
  if (extension === '.webm') {
    return convertWebmToAnimatedWebp(inputFile, outputFile, { signal });
  }

  const detectedExtension = path.extname(inputFile).toLowerCase();
  if (detectedExtension === '.tgs') {
    return convertTgsToAnimatedWebp(inputFile, outputFile, { signal });
  }
  if (detectedExtension === '.webm') {
    return convertWebmToAnimatedWebp(inputFile, outputFile, { signal });
  }

  throw new Error(`Unsupported animated sticker format: ${sourceExtension || detectedExtension || 'unknown'}`);
}

module.exports = {
  convertAnimatedSticker
};
