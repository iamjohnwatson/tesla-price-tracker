const STORAGE_KEYS = {
  HISTORY: 'priceHistory',
  CONFIG: 'config',
  LAST_CHECK: 'lastCheck',
  VARIANT_CACHE: 'variantCache'
};

const DEFAULT_CONFIG = {
  intervalMinutes: 1,
  condition: 'new',
  region: {
    market: 'US',
    language: 'en',
    superRegion: 'north america',
    region: 'CA',
    zip: '90210',
    range: 0,
    lat: 34.1030,
    lng: -118.3269
  },
  models: [
    { code: 'm3', label: 'Model 3', enabled: true },
    { code: 'my', label: 'Model Y', enabled: true },
    { code: 'ms', label: 'Model S', enabled: true },
    { code: 'mx', label: 'Model X', enabled: true },
    { code: 'cy', label: 'Cybertruck', enabled: true }
  ],
  notifyOnPriceChange: true,
  notifyOnNewVariant: true
};

const MODEL_PATHS = {
  m3: 'model3',
  my: 'modely',
  ms: 'models',
  mx: 'modelx',
  cy: 'cybertruck'
};

const INVENTORY_ENDPOINT = 'https://www.tesla.com/inventory/api/v1/inventory-results';

chrome.runtime.onInstalled.addListener(() => {
  ensureDefaultConfig();
  scheduleAlarm();
});

chrome.runtime.onStartup.addListener(() => {
  scheduleAlarm();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm?.name !== 'poll-prices') return;
  await runPricePolling({ reason: 'alarm' });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    switch (message?.type) {
      case 'refreshNow': {
        await runPricePolling({ reason: 'manual' });
        sendResponse({ ok: true });
        break;
      }
      case 'getState': {
        const [history, config, lastCheck] = await Promise.all([
          getFromStorage(STORAGE_KEYS.HISTORY, {}),
          getFromStorage(STORAGE_KEYS.CONFIG, DEFAULT_CONFIG),
          getFromStorage(STORAGE_KEYS.LAST_CHECK, null)
        ]);
        sendResponse({ history, config, lastCheck });
        break;
      }
      case 'saveConfig': {
        await saveConfig(message.payload);
        sendResponse({ ok: true });
        break;
      }
      case 'exportHistory': {
        const history = await getFromStorage(STORAGE_KEYS.HISTORY, {});
        sendResponse({ history });
        break;
      }
      default:
        sendResponse({ ok: false, error: 'Unknown message type' });
    }
  })();
  return true;
});

async function ensureDefaultConfig() {
  const existing = await getFromStorage(STORAGE_KEYS.CONFIG);
  if (!existing) {
    await chrome.storage.local.set({ [STORAGE_KEYS.CONFIG]: DEFAULT_CONFIG });
  }
}

async function scheduleAlarm() {
  const config = await getFromStorage(STORAGE_KEYS.CONFIG, DEFAULT_CONFIG);
  chrome.alarms.create('poll-prices', { delayInMinutes: 1, periodInMinutes: Math.max(1, config.intervalMinutes) });
}

async function runPricePolling({ reason }) {
  const config = await getFromStorage(STORAGE_KEYS.CONFIG, DEFAULT_CONFIG);
  const enabledModels = config.models.filter((m) => m.enabled);
  if (!enabledModels.length) {
    await setLastCheck({ at: new Date().toISOString(), reason, result: 'no-enabled-models' });
    return;
  }

  const results = await Promise.allSettled(
    enabledModels.map((model) => fetchModelSnapshot(model, config))
  );

  const variantCache = await getFromStorage(STORAGE_KEYS.VARIANT_CACHE, {});
  const history = await getFromStorage(STORAGE_KEYS.HISTORY, {});
  let updates = 0;
  let newVariants = 0;
  let errorCount = 0;

  for (const result of results) {
    if (result.status !== 'fulfilled') {
      errorCount += 1;
      continue;
    }
    const { model, variants, errors } = result.value;
    if (errors?.length) {
      console.warn(`[Tesla Price Tracker] ${model.code} errors`, errors);
      errorCount += errors.length;
    }
    if (!variants.length) continue;

    history[model.code] = history[model.code] || {};
    variantCache[model.code] = variantCache[model.code] || { knownVariants: [] };
    const knownVariants = new Set(variantCache[model.code].knownVariants);

    for (const variant of variants) {
      const { key, price, currency = 'USD', sample } = variant;
      history[model.code][key] = history[model.code][key] || [];
      const entries = history[model.code][key];
      const previous = entries[entries.length - 1];
      if (!previous || previous.price !== price) {
        entries.push({
          price,
          currency,
          change: previous ? price - previous.price : 0,
          timestamp: new Date().toISOString(),
          source: sample?.source || 'inventory',
          label: variant.label
        });
        if (entries.length > 100) {
          entries.splice(0, entries.length - 100);
        }
        updates += 1;
        if (config.notifyOnPriceChange) {
          notify(
            `${model.label}: ${variant.label}`,
            previous
              ? `Price updated to ${formatCurrency(price, currency)} (${formatDelta(price - previous.price, currency)})`
              : `Initial price recorded at ${formatCurrency(price, currency)}`
          );
        }
      }

      if (!knownVariants.has(key)) {
        knownVariants.add(key);
        newVariants += 1;
        if (config.notifyOnNewVariant) {
          notify(
            `New variant detected: ${model.label}`,
            variant.label
              ? `${variant.label} is now listed.`
              : `A new configuration is now available.`
          );
        }
      }
    }

    variantCache[model.code].knownVariants = Array.from(knownVariants);
  }

  await chrome.storage.local.set({
    [STORAGE_KEYS.HISTORY]: history,
    [STORAGE_KEYS.VARIANT_CACHE]: variantCache
  });

  await setLastCheck({
    at: new Date().toISOString(),
    reason,
    result: 'ok',
    updates,
    newVariants,
    errors: errorCount
  });
}

async function fetchModelSnapshot(model, config) {
  const { region, condition } = config;
  const variants = [];
  const errors = [];

  try {
    const inventoryVariants = await fetchInventoryVariants(model.code, region, condition);
    inventoryVariants.forEach((v) => variants.push(v));
  } catch (error) {
    console.warn(`[Tesla Price Tracker] inventory fetch failed for ${model.code}`, error);
    errors.push({ source: 'inventory', message: error.message });
  }

  if (!variants.length) {
    try {
      const fallbackVariant = await fetchFallbackVariant(model.code);
      if (fallbackVariant?.length) {
        fallbackVariant.forEach((v) => variants.push(v));
      }
    } catch (error) {
      console.warn(`[Tesla Price Tracker] fallback scrape failed for ${model.code}`, error);
      errors.push({ source: 'fallback', message: error.message });
    }
  }

  return { model, variants, errors };
}

async function fetchInventoryVariants(modelCode, region, condition) {
  const query = {
    query: {
      model: modelCode,
      condition,
      arrangeby: 'Price',
      order: 'asc',
      market: region.market,
      language: region.language,
      super_region: region.superRegion,
      region: region.region,
      zip: region.zip,
      range: region.range,
      lng: region.lng,
      lat: region.lat
    },
    offset: 0,
    count: 50,
    outsideOffset: 0,
    outsideSearch: false
  };

  const url = new URL(INVENTORY_ENDPOINT);
  url.searchParams.set('query', JSON.stringify(query));

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      'Accept': 'application/json, text/plain, */*',
      'Sec-Fetch-Mode': 'cors'
    },
    credentials: 'omit'
  });

  if (!response.ok) {
    throw new Error(`Inventory request failed (${response.status})`);
  }

  const payload = await response.json();
  const results = Array.isArray(payload?.results) ? payload.results : [];
  const variantsByKey = new Map();

  for (const record of results) {
    const price = extractPrice(record);
    if (price == null) continue;
    const variantKey = deriveVariantKey(record, modelCode);
    const variantLabel = deriveVariantLabel(record, modelCode);
    const currency = record?.CurrencyCode || record?.currency || 'USD';
    const candidate = variantsByKey.get(variantKey);
    const sample = {
      trim: record?.TrimName || record?.trimName || null,
      optionCodes: record?.OptionCode || record?.optionCodes || null,
      source: 'inventory'
    };

    if (!candidate) {
      variantsByKey.set(variantKey, {
        key: variantKey,
        label: variantLabel,
        price,
        currency,
        sample
      });
      continue;
    }

    if (price < candidate.price) {
      candidate.price = price;
      candidate.sample = sample;
    }
  }

  return Array.from(variantsByKey.values());
}

async function fetchFallbackVariant(modelCode) {
  const slug = MODEL_PATHS[modelCode];
  if (!slug) return [];
  const url = `https://www.tesla.com/${slug}`;
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      'Accept': 'text/html,application/xhtml+xml'
    },
    credentials: 'omit'
  });
  if (!response.ok) {
    throw new Error(`Fallback request failed (${response.status})`);
  }
  const html = await response.text();
  const variants = [];
  const nextDataMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([^<]+)<\/script>/);
  if (nextDataMatch) {
    try {
      const json = JSON.parse(nextDataMatch[1]);
      const extracted = extractVariantsFromObject(json, modelCode);
      variants.push(...extracted);
    } catch (error) {
      console.warn('[Tesla Price Tracker] Failed to parse __NEXT_DATA__', error);
    }
  }
  if (!variants.length) {
    variants.push(...parsePricesFromHtml(html, modelCode));
  }
  return variants;
}

function extractVariantsFromObject(source, modelCode) {
  const variants = [];
  const seen = new Set();
  const stack = [source];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (const item of node) stack.push(item);
      continue;
    }
    const price = extractPrice(node);
    const name = node?.TrimName || node?.trimName || node?.name || node?.title || null;
    if (price != null && name) {
      const key = `${modelCode}-${slugify(name)}`;
      if (!seen.has(key)) {
        seen.add(key);
        variants.push({
          key,
          label: name,
          price,
          currency: node?.CurrencyCode || node?.currency || 'USD',
          sample: { source: 'next-data' }
        });
      }
    }
    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }
  return variants;
}

function parsePricesFromHtml(html, modelCode) {
  const variants = [];
  const currencyMatch = html.match(/\$|€|£/);
  const currency = currencyMatch ? symbolToCurrency(currencyMatch[0]) : 'USD';
  const priceRegex = /(Model\s?[SX3Y]|Cybertruck|Roadster)[^\n\r]{0,60}?\$\d{2,3},\d{3}/gi;
  const seenKeys = new Set();

  let match;
  while ((match = priceRegex.exec(html)) !== null) {
    const snippet = match[0];
    const [labelPart, pricePart] = snippet.split(/\$|€|£/);
    const cleanedLabel = labelPart.replace(/&nbsp;|<[^>]+>|\s+/g, ' ').trim();
    const digits = match[0].match(/\d{2,3},\d{3}/);
    if (!digits) continue;
    const price = Number(digits[0].replace(/,/g, ''));
    const key = `${modelCode}-${cleanedLabel || 'base'}`.toLowerCase();
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    variants.push({
      key,
      label: cleanedLabel || `${modelCode.toUpperCase()} base`,
      price,
      currency,
      sample: { source: 'html-scan' }
    });
  }
  return variants;
}

function extractPrice(record) {
  if (!record || typeof record !== 'object') return null;
  const candidates = [
    record.PurchasePrice,
    record.purchasePrice,
    record.PurchasePriceIncTax,
    record.purchasePriceIncTax,
    record.Price,
    record.price,
    record.TotalPrice,
    record.totalPrice,
    record.VehiclePrice,
    record.vehiclePrice,
    record.Msrp,
    record.msrp
  ];

  for (const candidate of candidates) {
    const numeric = normalizeNumber(candidate);
    if (typeof numeric === 'number') return numeric;
  }

  if (record?.Pricing && typeof record.Pricing === 'object') {
    return extractPrice(record.Pricing);
  }
  if (record?.pricing && typeof record.pricing === 'object') {
    return extractPrice(record.pricing);
  }

  return null;
}

function normalizeNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  if (typeof value === 'string') {
    const numeric = Number(value.replace(/[^0-9.]/g, ''));
    return Number.isFinite(numeric) ? Math.round(numeric) : null;
  }
  return null;
}

function deriveVariantKey(record, modelCode) {
  const slugSource = record?.TrimName || record?.trimName || record?.OptionCode?.join('-') || record?.optionCodes?.join('-');
  if (slugSource) {
    return `${modelCode}-${slugify(slugSource)}`;
  }
  const battery = record?.BatteryType || record?.batteryType || '';
  const drive = record?.DriveUnit || record?.driveUnit || '';
  const fallback = [modelCode, battery, drive].filter(Boolean).join('-');
  return fallback || `${modelCode}-base`;
}

function deriveVariantLabel(record, modelCode) {
  if (record?.TrimName || record?.trimName) return record.TrimName || record.trimName;
  if (record?.Description) return record.Description;
  if (record?.OptionCode && Array.isArray(record.OptionCode)) {
    return `${modelCode.toUpperCase()} ${record.OptionCode.join('/')}`;
  }
  return `${modelCode.toUpperCase()} base`;
}

function slugify(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function symbolToCurrency(symbol) {
  switch (symbol) {
    case '€':
      return 'EUR';
    case '£':
      return 'GBP';
    default:
      return 'USD';
  }
}

async function getFromStorage(key, fallback = null) {
  const items = await chrome.storage.local.get([key]);
  return items[key] ?? fallback;
}

async function saveConfig(newConfig) {
  const next = { ...DEFAULT_CONFIG, ...newConfig };
  next.models = mergeModels(newConfig?.models);
  next.region = { ...DEFAULT_CONFIG.region, ...newConfig?.region };
  await chrome.storage.local.set({ [STORAGE_KEYS.CONFIG]: next });
  scheduleAlarm();
}

function mergeModels(models) {
  if (!Array.isArray(models)) return DEFAULT_CONFIG.models;
  const defaults = new Map(DEFAULT_CONFIG.models.map((m) => [m.code, m]));
  const merged = [];
  for (const entry of models) {
    const base = defaults.get(entry.code) || { code: entry.code, label: entry.label || entry.code.toUpperCase() };
    merged.push({
      code: entry.code,
      label: entry.label || base.label,
      enabled: entry.enabled ?? base.enabled ?? true
    });
  }
  for (const base of defaults.values()) {
    if (!merged.find((m) => m.code === base.code)) {
      merged.push(base);
    }
  }
  return merged;
}

async function setLastCheck(payload) {
  await chrome.storage.local.set({ [STORAGE_KEYS.LAST_CHECK]: payload });
}

function formatCurrency(amount, currency) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency
  }).format(amount);
}

function formatDelta(delta, currency) {
  const formatted = formatCurrency(Math.abs(delta), currency);
  return `${delta >= 0 ? '+' : '-'}${formatted}`;
}

function notify(title, message) {
  chrome.notifications.create('', {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title,
    message,
    silent: true
  });
}
