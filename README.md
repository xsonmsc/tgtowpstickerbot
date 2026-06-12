# Telegram Sticker to .wastickers Pack Builder

Electron app for downloading Telegram sticker packs with Bot API and exporting Sticker Maker / Viko & Co compatible `.wastickers` archives.

## Setup

1. Install Node.js dependencies:

   ```powershell
   npm install
   ```

2. Copy `.env.example` to `.env` and set your Telegram bot token:

   ```powershell
   copy .env.example .env
   ```

3. Start the app:

   ```powershell
   npm start
   ```

## Animated Sticker Dependencies

Animated `.webm` stickers require FFmpeg with `libwebp` support.

Windows:

```powershell
winget install Gyan.FFmpeg
```

macOS:

```bash
brew install ffmpeg
```

Linux:

```bash
sudo apt install ffmpeg
```

Telegram `.tgs` stickers require Python Lottie conversion support. Install Python, then:

```bash
pip install lottie cairosvg pillow
```

The app calls `lottie_convert.py` from `PATH`. If it is installed in a custom location, set:

```powershell
$env:LOTTIE_CONVERT_BIN="C:\path\to\lottie_convert.py"
```

## Output Format

The generated `.wastickers` file is a flat ZIP archive with:

- `title.txt`
- `author.txt`
- `cover.png`
- root-level `.webp` sticker files

Static stickers target `512x512` WebP under `100 KB`. Animated stickers target `512x512` animated WebP under `500 KB` and less than 6 seconds.

## Large Packs and Cancellation

Large Telegram packs can be stopped while loading. Use **Stop Loading** to abort the current Telegram download or animated conversion. Already loaded stickers remain visible and can still be selected.

Animated conversion can be slow because FFmpeg may need several encode attempts to fit WhatsApp's animated sticker target. The app now starts with smaller FPS and medium quality presets, trims duration below 6 seconds, and only retries with stronger compression when the output is still above `500 KB`.

Advanced tuning lives in `src/shared/wastickersFormatConfig.js`:

- `animatedStickerMaxBytes`
- `animatedMaxDurationSeconds`
- `ffmpegEncodeTimeoutMs`
- `lottieConvertTimeoutMs`
