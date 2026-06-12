const path = require('node:path');

const { convertTgsToAnimatedWebp, convertWebmToAnimatedWebp } = require('./animatedProcessor');

async function convertAnimatedSticker({ inputFile, outputFile, sourceExtension }) {
  const extension = sourceExtension.toLowerCase();
  if (extension === '.tgs') {
    return convertTgsToAnimatedWebp(inputFile, outputFile);
  }
  if (extension === '.webm') {
    return convertWebmToAnimatedWebp(inputFile, outputFile);
  }

  const detectedExtension = path.extname(inputFile).toLowerCase();
  if (detectedExtension === '.tgs') {
    return convertTgsToAnimatedWebp(inputFile, outputFile);
  }
  if (detectedExtension === '.webm') {
    return convertWebmToAnimatedWebp(inputFile, outputFile);
  }

  throw new Error(`Unsupported animated sticker format: ${sourceExtension || detectedExtension || 'unknown'}`);
}

module.exports = {
  convertAnimatedSticker
};
