const intervalInput = document.getElementById('interval');
const marketInput = document.getElementById('market');
const languageInput = document.getElementById('language');
const superRegionInput = document.getElementById('superRegion');
const regionInput = document.getElementById('region');
const zipInput = document.getElementById('zip');
const rangeInput = document.getElementById('range');
const latInput = document.getElementById('lat');
const lngInput = document.getElementById('lng');
const modelsList = document.getElementById('models');
const modelTemplate = document.getElementById('model-item');
const addModelBtn = document.getElementById('add-model');
const saveBtn = document.getElementById('save');
const statusEl = document.getElementById('status');
const notifyPriceInput = document.getElementById('notifyPrice');
const notifyVariantsInput = document.getElementById('notifyVariants');
const exportBtn = document.getElementById('export');
const downloadLink = document.getElementById('download');

let currentModels = [];

document.addEventListener('DOMContentLoaded', async () => {
  const state = await chrome.runtime.sendMessage({ type: 'getState' });
  populateForm(state.config);
});

addModelBtn.addEventListener('click', () => {
  const row = addModelRow({ code: '', label: '', enabled: true });
  row.querySelector('.code').focus();
});

saveBtn.addEventListener('click', async () => {
  const config = collectConfig();
  setStatus('Saving…');
  saveBtn.disabled = true;
  try {
    await chrome.runtime.sendMessage({ type: 'saveConfig', payload: config });
    setStatus('Saved!');
  } catch (error) {
    console.error(error);
    setStatus(`Save failed: ${error.message}`);
  } finally {
    saveBtn.disabled = false;
  }
});

exportBtn.addEventListener('click', async () => {
  setStatus('Exporting history…');
  try {
    const { history } = await chrome.runtime.sendMessage({ type: 'exportHistory' });
    const blob = new Blob([JSON.stringify(history, null, 2)], { type: 'application/json' });
    if (downloadLink.href) {
      URL.revokeObjectURL(downloadLink.href);
    }
    const url = URL.createObjectURL(blob);
    downloadLink.href = url;
    downloadLink.download = `tesla-price-history-${new Date().toISOString().split('T')[0]}.json`;
    downloadLink.textContent = 'Download JSON';
    downloadLink.hidden = false;
    setStatus('History exported.');
  } catch (error) {
    console.error(error);
    setStatus(`Export failed: ${error.message}`);
  }
});

function populateForm(config) {
  const cfg = config || {};
  intervalInput.value = cfg.intervalMinutes ?? 1;
  marketInput.value = cfg.region?.market ?? 'US';
  languageInput.value = cfg.region?.language ?? 'en';
  superRegionInput.value = cfg.region?.superRegion ?? 'north america';
  regionInput.value = cfg.region?.region ?? 'CA';
  zipInput.value = cfg.region?.zip ?? '90210';
  rangeInput.value = cfg.region?.range ?? 0;
  latInput.value = cfg.region?.lat ?? 34.1030;
  lngInput.value = cfg.region?.lng ?? -118.3269;
  notifyPriceInput.checked = cfg.notifyOnPriceChange ?? true;
  notifyVariantsInput.checked = cfg.notifyOnNewVariant ?? true;

  currentModels = Array.isArray(cfg.models) && cfg.models.length ? cfg.models : [];
  renderModels(currentModels);
}

function renderModels(models) {
  modelsList.innerHTML = '';
  models.forEach((model) => addModelRow(model));
}

function addModelRow(model) {
  const fragment = modelTemplate.content.cloneNode(true);
  const li = fragment.querySelector('li');
  const enabled = li.querySelector('.enabled');
  const codeInput = li.querySelector('.code');
  const labelInput = li.querySelector('.label');
  const removeBtn = li.querySelector('.remove');

  enabled.checked = model.enabled ?? true;
  codeInput.value = model.code ?? '';
  labelInput.value = model.label ?? '';

  removeBtn.addEventListener('click', () => {
    li.remove();
  });

  modelsList.appendChild(li);
  return li;
}

function collectConfig() {
  const region = {
    market: marketInput.value.trim() || 'US',
    language: languageInput.value.trim() || 'en',
    superRegion: superRegionInput.value.trim() || 'north america',
    region: regionInput.value.trim() || 'CA',
    zip: zipInput.value.trim() || '90210',
    range: Number(rangeInput.value) || 0,
    lat: Number(latInput.value) || 0,
    lng: Number(lngInput.value) || 0
  };

  const seen = new Set();
  const models = [];
  for (const li of modelsList.querySelectorAll('li')) {
    const code = li.querySelector('.code').value.trim().toLowerCase();
    const label = li.querySelector('.label').value.trim();
    if (!code || seen.has(code)) continue;
    models.push({
      enabled: li.querySelector('.enabled').checked,
      code,
      label
    });
    seen.add(code);
  }

  return {
    intervalMinutes: Math.max(1, Number(intervalInput.value) || 1),
    region,
    models,
    notifyOnPriceChange: notifyPriceInput.checked,
    notifyOnNewVariant: notifyVariantsInput.checked
  };
}

function setStatus(text) {
  statusEl.textContent = text;
}
