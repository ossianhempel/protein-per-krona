# Prisinsamling på Mac mini

Några butiker nekar förfrågningar från Cloudflare Workers. Atron, IronVision och Proteinbolaget (GAAM) svarar med en "Access denied"-sida sedan 1 december 2026, medan samma sidor går att hämta från en vanlig dator. Apotea svarar 403 på Workerns förfrågan kl. 05.00 UTC (06.00 svensk tid), men sidorna går att hämta från Macen.

Produkterna från de butikerna har `collector: 'mac'` i [produktkatalogen](../worker/catalog.js), inklusive BSc från Apotea. Workerns dagliga prisinsamling hoppar över dem. I stället hämtar Mac mini deras priser varje morgon kl. 06.30 svensk tid och skriver dem till samma D1-databas. Mac mini är alltid på.

## Så fungerar det

- Ett launchd-jobb kör `node worker/backfill.js --mac` från den här mappen. Skriptet hämtar alla smaker för produkterna med `collector: 'mac'`, väljer den billigaste per gram protein och sparar dagens observation med Wrangler.
- Wrangler använder inloggningen från `npx wrangler login` på Macen. Samma inloggning används för `npm run deploy`.
- Skriptet använder katalogen i den här mappen. Publicera därför från samma mapp, så att Worker och Mac har samma katalog.
- Om en hämtning misslyckas sparas inget för den dagen, och webbplatsen visar det senaste priset. Ett pris som är äldre än en dag räknas inte i rankningen.
- Utskriften hamnar i `~/Library/Logs/protein-per-krona-collect.log`.

## Installera eller uppdatera

```sh
./mac/install.sh
```

Skriptet skriver `~/Library/LaunchAgents/com.protein-per-krona.collect.plist` och laddar jobbet. Det sparar sökvägen till mappen och till den Node-version som körs. Kör skriptet igen om mappen flyttas eller Node byts, till exempel med nvm.

## Kontrollera

```sh
launchctl kickstart "gui/$(id -u)/com.protein-per-krona.collect"   # kör jobbet nu
tail -n 20 ~/Library/Logs/protein-per-krona-collect.log
launchctl print "gui/$(id -u)/com.protein-per-krona.collect" | grep -E 'state|last exit'
```

En lyckad körning slutar med `Saved today's price for 4 product(s).`

## Flytta en butik

Lägg till eller ta bort `collector: 'mac'` på produkten i katalogen och publicera med `npm run deploy`. Om Shopify slutar blockera Workers kan markeringen tas bort, och då hämtar Workern priserna igen.

## Avinstallera

```sh
launchctl bootout "gui/$(id -u)/com.protein-per-krona.collect"
rm ~/Library/LaunchAgents/com.protein-per-krona.collect.plist
```
