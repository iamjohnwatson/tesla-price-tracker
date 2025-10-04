# Tesla Price Tracker Chrome Extension

This Chrome extension polls the public Tesla website to record pricing changes for vehicle models and alerts you when a new trim or variant appears. Data is stored locally so you can review the price history in the popup or export it as JSON.

## Features
- Periodically queries Tesla's inventory endpoints for each enabled model and records the lowest advertised price per trim.
- Falls back to scraping the retail product page when the inventory API is unavailable.
- Keeps a local history (up to 100 data points per variant) to highlight price deltas in the popup UI.
- Sends optional desktop notifications for price changes and new variants.
- Configurable polling interval, market/region parameters, and tracked models via the options page.
- One-click export of recorded history as JSON.

## Project Structure
- `manifest.json` – Chrome extension manifest (MV3) configuration.
- `background.js` – Service worker that schedules polling, performs fetches, maintains history, and raises notifications.
- `popup.html|css|js` – Popup UI for reviewing the latest prices and deltas.
- `options.html|css|js` – Options page to adjust polling cadence, region data, and model list.
- `icons/` – Minimal red placeholder icons referenced by the manifest and notifications.

## Installation
1. Open Chrome and navigate to `chrome://extensions/`.
2. Enable **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked** and choose the repository directory (`Tesla price changes`).
4. The extension should now appear in the toolbar. Pin it for faster access.

## Configuration & Usage
1. Click the extension icon and open **Options** (either from the popup header menu or via `chrome://extensions/ > Details > Extension options`).
2. Set the polling interval (minimum 1 minute, default 1 minute) and update the market/region values to match your locale. Tesla’s inventory API is geo-sensitive, so accurate latitude/longitude and ZIP improve results.
3. Toggle which Tesla models you wish to track. You can add additional model codes if Tesla introduces new ones (e.g. `ct` for Cybertruck if Tesla changes their code).
4. Save the configuration. The background worker will reschedule the alarm using the new interval.
5. Use the popup’s **Refresh** button to request an immediate check, or wait for the scheduled polling run. The popup displays:
   - Each tracked model and its known variants.
   - Current recorded price, timestamp of the last change, and delta from the previous value.
   - A `new` badge for variants that only have a single data point so far.
6. Export your history at any time from the options page. The download link generates a JSON snapshot of all stored data.

## Data Sources & Notes
- Primary data comes from `https://www.tesla.com/inventory/api/v1/inventory-results`. The query is parameterized with region data supplied via the options page. Tesla may rate limit or block some regions; if the inventory call fails, the worker falls back to parsing the retail model page (`https://www.tesla.com/{model}`) and Next.js payloads.
- Because we determine the lowest advertised price per trim from inventory listings, the recorded price reflects the cheapest available configuration Tesla currently surfaces (which may include incentives or destination fees). Adjust the search range/ZIP if the results feel off for your market.
- The fallback HTML/Next.js parsing is heuristic-based. Inspect `background.js` (`extractVariantsFromObject` and `parsePricesFromHtml`) if Tesla changes their markup.
- History is capped at 100 entries per variant to bound storage size. Extend this limit in `background.js` if you need longer archives.
- Notifications rely on Chrome’s notification permission. If you disable Chrome notifications system-wide, price alerts will be suppressed.

## Development Tips
- Use the **Service Worker** section in `chrome://extensions/` to inspect logs (look for `[Tesla Price Tracker]` messages) and monitor fetch errors.
- To validate the Tesla inventory API manually, open the network tab on `https://www.tesla.com/inventory/new/{model}` while browsing in Chrome. Copy the request that the page issues and mirror it in `background.js` if Tesla modifies their parameters.
- When adjusting UI, remember the popup has a narrow width (360px). Keep tables succinct.

## Troubleshooting
- **No data appears**: Confirm your region parameters are valid for Tesla’s inventory API. Try enabling “outside search” by increasing the range or using a more central ZIP code.
- **Repeated errors in status**: Hover the extension in `chrome://extensions/`, open the service worker console, and look for HTTP status codes. Update headers or query shape if Tesla’s API changes.
- **Missing variants**: Tesla might not expose every configuration via the public inventory feed. Add additional model codes or consider expanding fallback parsing tailored to new landing pages.

Feel free to customize the scrapers, add analytics, or persist history externally if you want longer-term tracking beyond the local storage cap.
