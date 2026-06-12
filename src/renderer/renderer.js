const state = {
  packName: '',
  stickers: [],
  outputDir: ''
};

const elements = {
  packLink: document.getElementById('packLink'),
  includeAnimated: document.getElementById('includeAnimated'),
  loadPack: document.getElementById('loadPack'),
  cancelLoad: document.getElementById('cancelLoad'),
  statusText: document.getElementById('statusText'),
  progressBar: document.getElementById('progressBar'),
  previewGrid: document.getElementById('previewGrid'),
  selectionCount: document.getElementById('selectionCount'),
  selectAll: document.getElementById('selectAll'),
  deselectAll: document.getElementById('deselectAll'),
  buildPack: document.getElementById('buildPack'),
  openOutput: document.getElementById('openOutput'),
  logList: document.getElementById('logList'),
  clearLog: document.getElementById('clearLog'),
  outputPanel: document.getElementById('outputPanel'),
  outputSummary: document.getElementById('outputSummary'),
  outputFiles: document.getElementById('outputFiles')
};

function addLog(message, level = 'info') {
  const item = document.createElement('div');
  item.className = `log-entry ${level}`;
  item.textContent = `[${new Date().toLocaleTimeString()}] ${message}`;
  elements.logList.appendChild(item);
  elements.logList.scrollTop = elements.logList.scrollHeight;
}

function setStatus(message) {
  elements.statusText.textContent = message;
}

function updateProgress(current, total) {
  elements.progressBar.max = total || 100;
  elements.progressBar.value = current || 0;
}

function selectedStickers() {
  return state.stickers.filter((sticker) => sticker.selected);
}

function updateActions() {
  const hasStickers = state.stickers.length > 0;
  const selectedCount = selectedStickers().length;
  elements.selectionCount.textContent = `${selectedCount} selected`;
  elements.selectAll.disabled = !hasStickers;
  elements.deselectAll.disabled = !hasStickers;
  elements.buildPack.disabled = selectedCount < 3;
  elements.openOutput.disabled = !state.outputDir && !state.packName;
}

function setLoading(isLoading) {
  elements.loadPack.disabled = isLoading;
  elements.cancelLoad.disabled = !isLoading;
  elements.packLink.disabled = isLoading;
  elements.includeAnimated.disabled = isLoading;
}

function renderSticker(sticker) {
  const card = document.createElement('article');
  card.className = 'sticker-card';
  card.dataset.id = sticker.id;

  const image = document.createElement('img');
  image.alt = `Sticker ${sticker.index}`;
  image.src = sticker.previewUrl;

  if (sticker.isAnimated) {
    const badge = document.createElement('span');
    badge.className = 'animated-badge';
    badge.textContent = 'Animated';
    card.appendChild(badge);
  }

  const label = document.createElement('label');
  const text = document.createElement('span');
  text.textContent = `#${sticker.index}`;
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = sticker.selected;
  checkbox.addEventListener('change', () => {
    sticker.selected = checkbox.checked;
    updateActions();
  });

  label.append(text, checkbox);
  card.append(image, label);
  elements.previewGrid.appendChild(card);
}

function resetLoadedPack() {
  state.stickers = [];
  state.outputDir = '';
  elements.previewGrid.replaceChildren();
  elements.outputPanel.classList.add('hidden');
  elements.outputFiles.replaceChildren();
  updateActions();
}

window.stickerBot.onJobEvent((event) => {
  if (event.type === 'status') setStatus(event.message);
  if (event.type === 'log') addLog(event.message, event.level);
  if (event.type === 'progress') {
    updateProgress(event.current, event.total);
    if (event.message) setStatus(event.message);
  }
  if (event.type === 'sticker-loaded') {
    state.stickers.push(event.sticker);
    renderSticker(event.sticker);
    updateActions();
  }
});

elements.loadPack.addEventListener('click', async () => {
  try {
    resetLoadedPack();
    setLoading(true);
    elements.buildPack.disabled = true;
    updateProgress(0, 100);
    setStatus('Loading pack...');
    addLog('Starting Telegram pack load');

    const result = await window.stickerBot.loadPack({
      link: elements.packLink.value,
      includeAnimated: elements.includeAnimated.checked
    });

    state.packName = result.packName;
    state.stickers = result.stickers;
    elements.previewGrid.replaceChildren();
    state.stickers.forEach(renderSticker);
    const counts = result.counts || { static: state.stickers.length, animated: 0, skipped: result.skipped?.length || 0 };
    setStatus(
      `Loaded ${counts.static} static and ${counts.animated} animated stickers from ${result.title || result.packName}. ` +
        `Skipped ${counts.skipped}.`
    );
    addLog(`Temporary folder: ${result.tempDir}`);
    updateActions();
  } catch (error) {
    const message = error.message || String(error);
    if (message === 'Load cancelled') {
      setStatus('Loading stopped.');
      addLog('Loading stopped by user.', 'warn');
    } else {
      setStatus('Load failed.');
      addLog(message, 'error');
    }
  } finally {
    setLoading(false);
    updateActions();
  }
});

elements.cancelLoad.addEventListener('click', async () => {
  try {
    elements.cancelLoad.disabled = true;
    setStatus('Stopping load...');
    addLog('Stop requested. Current download or conversion will be cancelled.', 'warn');
    await window.stickerBot.cancelLoad();
  } catch (error) {
    addLog(error.message || String(error), 'error');
  }
});

elements.selectAll.addEventListener('click', () => {
  state.stickers.forEach((sticker) => {
    sticker.selected = true;
  });
  elements.previewGrid.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => {
    checkbox.checked = true;
  });
  updateActions();
});

elements.deselectAll.addEventListener('click', () => {
  state.stickers.forEach((sticker) => {
    sticker.selected = false;
  });
  elements.previewGrid.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => {
    checkbox.checked = false;
  });
  updateActions();
});

elements.buildPack.addEventListener('click', async () => {
  try {
    elements.buildPack.disabled = true;
    setStatus('Building .wastickers files...');
    addLog('Starting .wastickers build');

    const selectedCount = selectedStickers().length;
    const remainder = selectedCount % 30;
    if (selectedCount > 30 && remainder > 0 && remainder < 3) {
      const shouldSkipTail = window.confirm(
        `The last ${remainder} sticker(s) cannot form a WhatsApp pack because the minimum is 3.\n\n` +
          'OK: skip the last sticker(s) and continue.\n' +
          'Cancel: go back and select more stickers.'
      );
      if (!shouldSkipTail) {
        setStatus('Build cancelled. Select more stickers to complete the last pack.');
        addLog('Build cancelled so more stickers can be selected for the last pack.', 'warn');
        return;
      }
      addLog(`Last ${remainder} sticker(s) will be skipped because WhatsApp requires at least 3 stickers per pack.`, 'warn');
    }

    const result = await window.stickerBot.buildWastickers({
      packName: state.packName,
      author: 'StickerBot',
      stickers: state.stickers
    });

    state.outputDir = result.outputDir;
    elements.outputSummary.textContent = `Created ${result.files.length} .wastickers files`;
    elements.outputFiles.replaceChildren();
    for (const file of result.files) {
      const item = document.createElement('li');
      item.textContent = `${file.packName}: ${file.stickerCount} stickers - ${file.path}`;
      elements.outputFiles.appendChild(item);
    }
    elements.outputPanel.classList.remove('hidden');
    setStatus(`Created ${result.files.length} .wastickers files.`);
    updateActions();
  } catch (error) {
    setStatus('Build failed.');
    addLog(error.message || String(error), 'error');
  } finally {
    updateActions();
  }
});

elements.openOutput.addEventListener('click', async () => {
  try {
    await window.stickerBot.openOutputFolder(state.packName);
    addLog('Opened output folder');
  } catch (error) {
    addLog(error.message || String(error), 'error');
  }
});

elements.clearLog.addEventListener('click', () => {
  elements.logList.replaceChildren();
});

elements.packLink.addEventListener('change', async () => {
  try {
    const result = await window.stickerBot.parsePackLink(elements.packLink.value);
    state.packName = result.packName;
    updateActions();
  } catch {
    state.packName = '';
    updateActions();
  }
});

updateActions();
