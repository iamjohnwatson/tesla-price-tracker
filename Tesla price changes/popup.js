const statusEl = document.getElementById('status');
const contentEl = document.getElementById('content');
const refreshButton = document.getElementById('refresh');
const template = document.getElementById('model-template');

refreshButton.addEventListener('click', async () => {
  setStatus('Refreshing…');
  refreshButton.disabled = true;
  try {
    await chrome.runtime.sendMessage({ type: 'refreshNow' });
    setStatus('Refresh requested. Data will update after background fetch completes.');
    await loadAndRender();
  } catch (error) {
    console.error(error);
    setStatus(`Refresh failed: ${error.message}`);
  } finally {
    refreshButton.disabled = false;
  }
});

(async () => {
  await loadAndRender();
})();

async function loadAndRender() {
  const state = await chrome.runtime.sendMessage({ type: 'getState' });
  const { history = {}, config = {}, lastCheck } = state;

  if (!Object.keys(history).length) {
    contentEl.innerHTML = `<p class="empty-state">No data recorded yet. Use Refresh or wait for the scheduled check.</p>`;
  } else {
    renderHistory(history, config);
  }

  if (lastCheck) {
    const { at, result, updates = 0, newVariants = 0, reason, errors = 0 } = lastCheck;
    const dt = new Date(at);
    const meta = [`Result: ${result}`];
    if (updates) meta.push(`price changes: ${updates}`);
    if (newVariants) meta.push(`new variants: ${newVariants}`);
    if (errors) meta.push(`errors: ${errors}`);
    if (reason) meta.push(`triggered by: ${reason}`);
    setStatus(`Last check ${dt.toLocaleString()} (${meta.join(', ')})`);
  } else {
    setStatus('No checks performed yet.');
  }
}

function renderHistory(history, config) {
  contentEl.innerHTML = '';
  const modelLookup = new Map((config.models || []).map((m) => [m.code, m.label]));
  for (const [modelCode, variants] of Object.entries(history)) {
    const clone = template.content.cloneNode(true);
    const article = clone.querySelector('article');
    article.querySelector('h2').textContent = modelLookup.get(modelCode) || modelCode.toUpperCase();
    const tbody = article.querySelector('tbody');

    const variantEntries = Object.entries(variants).sort(([a], [b]) => a.localeCompare(b));
    for (const [key, entries] of variantEntries) {
      const last = entries[entries.length - 1];
      const prev = entries.length > 1 ? entries[entries.length - 2] : null;
      const tr = document.createElement('tr');
      const variantLabel = last.label || humanizeKey(key, modelCode);
      tr.innerHTML = `
        <td>${variantLabel}${entries.length === 1 ? '<span class="badge-new">new</span>' : ''}</td>
        <td>${formatCurrency(last.price, last.currency || 'USD')}</td>
        <td>${formatDate(last.timestamp)}</td>
        <td class="${deltaClass(last.change)}">${formatDelta(last.change, last.currency || 'USD')}</td>
      `;
      tbody.appendChild(tr);
    }

    if (!variantEntries.length) {
      const tr = document.createElement('tr');
      tr.innerHTML = '<td colspan="4" class="empty-state">No pricing data yet.</td>';
      tbody.appendChild(tr);
    }

    contentEl.appendChild(clone);
  }
}

function setStatus(text) {
  statusEl.textContent = text;
}

function humanizeKey(key, model) {
  return key.replace(`${model}-`, '').replace(/-/g, ' ');
}

function formatCurrency(amount, currency) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
  } catch (err) {
    return `${currency} ${amount}`;
  }
}

function formatDelta(delta, currency) {
  if (!delta) return '—';
  const prefix = delta > 0 ? '+' : '-';
  return `${prefix}${formatCurrency(Math.abs(delta), currency)}`;
}

function deltaClass(delta) {
  if (delta > 0) return 'change-positive';
  if (delta < 0) return 'change-negative';
  return '';
}

function formatDate(timestamp) {
  if (!timestamp) return '—';
  try {
    return new Date(timestamp).toLocaleString();
  } catch (err) {
    return timestamp;
  }
}
