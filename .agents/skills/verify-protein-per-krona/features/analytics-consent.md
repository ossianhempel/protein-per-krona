# Analytics consent

On the production host only, a banner asks whether Google Analytics may count visits. "Tillåt statistik" loads GA, "Avstå" keeps it off, and "Ändra kakinställningar" in the footer reopens the choice. The choice is stored in `localStorage` (`analytics-consent`).

Surfaces: `#analytics-settings`, `#analytics-allow`, `#analytics-deny`

## Sub-features

- `consent-banner` shows `.analytics-choice` on the first visit to the production host.
- `consent-deny` hides the banner, stores `deny` and loads nothing from Google.
- `consent-allow` stores `allow` and loads `googletagmanager.com/gtag/js`.
- `consent-change` reopens the banner from `#analytics-settings`.
- `consent-local-off` keeps the banner and the footer button hidden on every other host, including localhost.

## How to get to it (user POV)

- Visit `https://protein-per-krona.plate-snap-admin.workers.dev/` with no stored choice.
- Choose "Ändra kakinställningar" in the footer.

## Driving it with control-protein-per-krona

Preconditions: none locally. For production, accept that you are visiting the live site.

- **Local stays off.** Run `./scripts/control-protein-per-krona.mjs browse --path / --wait '#products tr[data-product-id]' --expect-count '.analytics-choice=0' --expect-count '#analytics-settings=0'`.
- **Production banner and deny.** Run `./scripts/control-protein-per-krona.mjs browse --origin https://protein-per-krona.plate-snap-admin.workers.dev --path / --wait '.analytics-choice' --screenshot run-<date>-consent/banner.png --expect-no-request googletagmanager --expect-no-request google-analytics --click '#analytics-deny' --expect-count '.analytics-choice=0' --sleep 1000 --expect-no-request googletagmanager --expect-no-request google-analytics --eval 'localStorage.getItem("analytics-consent")'`. Expect `"deny"`; the `--expect-no-request` checks prove no Google request left the browser before the choice or after Deny.
- **Change choice.** Add `--click '#analytics-settings' --wait '.analytics-choice'` after the deny step.

## Gotchas

- Each `browse` starts a fresh Chromium profile, so the banner always shows on the first production visit.
- Do not click `#analytics-allow` on production unless the change is about consent: it sends real visits to the site's Google Analytics. If you must, say so in the report.
- Deny after allow reloads the page; wait for the banner to be gone after the reload before asserting.
