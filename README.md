# Protein per krona

[Jämför proteinpulver](https://protein-per-krona.plate-snap-admin.workers.dev/) på den svenska marknaden. Webbplatsen rankar valda förpackningar efter kronor per 100 gram deklarerat protein och visar hur priset förändras över tid.

Vassle visas som standard. Välj en annan proteintyp eller alla typer med filtret som styr både prisjämförelsen och prishistoriken.

Webbplatsen och den schemalagda prisinsamlingen körs på Cloudflare Workers. Cloudflare D1 lagrar prisobservationerna. GitHub innehåller källkoden.

## Data

- Varje rad avser en produkt i en förpackningsstorlek på 750–1000 g hos en butik. Alla smaker i den storleken bevakas, och raden visar den smak som är billigast per gram protein den dagen. På så sätt syns en rea på en enskild smak. [Produktkatalogen](worker/catalog.js) anger vikt och protein per smak från respektive näringsdeklaration.
- En Cloudflare Worker hämtar publika butikspriser dagligen mellan kl. 05.00 och 06.00 UTC, i omgångar om högst 40 förfrågningar. Atron, IronVision och Proteinbolaget nekar förfrågningar från Cloudflare Workers, och Apotea svarar 403 på Workerns förfrågan kl. 05.00 UTC. Därför hämtas även deras priser av en Mac mini varje morgon. Se [mac/README.md](mac/README.md). Cloudflare D1 lagrar högst en observation per produkt och svensk kalenderdag, även vid omkörning. Ett saknat pris lämnar en lucka i diagrammet.
- Jämförpriset är butikspris i kronor delat med gram protein i förpackningen, multiplicerat med 100. Frakt och rabatter som kräver inloggning, rabattkod eller ett flerköp ingår inte.
- Proteinkvalitet visas med ingrediensdata från [Mathai, Liu & Stein (2017), tabell 7](https://doi.org/10.1017/S0007114517000125). DIAAS för färdiga produkter är okänt. Tabellen rangordnar produkter efter pris.
- [Prisdata i JSON](https://protein-per-krona.plate-snap-admin.workers.dev/api/prices) visar upp till 365 dagar. Priset anges i öre. Observationen sparar smaken, vikten och mängden protein som användes vid mätningen så att äldre jämförpriser förblir korrekta vid ändrade näringsvärden.

## Kör lokalt

Du behöver Node.js 24 och npm.

```sh
npm ci
npm test
npm run db:local
npm run dev
```

Öppna `http://localhost:8787`. Initiera den lokala databasen medan utvecklingsservern körs med `curl -fsS 'http://localhost:8787/cdn-cgi/local/scheduled'`. `npm run probe` kontrollerar butikspriserna utan att skriva till databasen.

Den gamla TanStack-appen finns i Git-historiken. Dess SQLite-fil avsåg dagligvaror och hör till den tidigare versionen av projektet. Den aktuella jämförelsen hämtar priser för proteinpulver.

## Publicera en egen instans

Frontend är vanlig HTML, CSS och JavaScript i `public/`. Worker och schemaläggning konfigureras i `wrangler.jsonc`. Skapa en egen Cloudflare D1-databas med `npx wrangler d1 create protein-per-krona` och ersätt databasens ID i konfigurationen. Byt även Worker-namn om du vill ha ett annat namn.

```sh
npm run db:remote
npm run deploy
```

## Lägg till ett proteinpulver

[Föreslå en produkt på GitHub](https://github.com/ossianhempel/protein-per-krona/issues/new?title=Produktf%C3%B6rslag) och länka till butikens sida för den aktuella smaken och storleken.

1. Lägg till en rad i [produktkatalogen](worker/catalog.js) med ett unikt produkt-ID, nettovikt och deklarerat protein i gram per 100 g. Lista alla smaker i förpackningsstorleken under `variants` med butikens variant-ID, länk och, om de skiljer sig, smakens egen vikt och protein. Ange `page` om en sida innehåller priserna för alla smaker, så hämtas den bara en gång. Välj en förpackning på 750–1000 g, eftersom större förpackningar nästan alltid är billigare per gram och då inte går att jämföra. Ange proteinkällan enligt ingredienslistan. Sätt `vegan: true` för veganska varianter.
2. Kör `npm run probe` och jämför priset för varje smak med butikens pris för en enskild förpackning. Kör sedan `npm test`.
3. Publicera med `npm run deploy`. Kommandot hämtar direkt dagens pris för produkter som saknar observationer, så att den nya produkten syns på webbplatsen utan att vänta på nästa dagliga prisinsamling. Misslyckas hämtningen kör du `npm run backfill` igen. Efter ändrade smaker uppdaterar `npm run backfill -- --all` dagens pris för alla produkter. Prishistoriken börjar med den första observationen.

När ett nytt märke får en vassle läggs märkets kasein till samtidigt, om märket säljer ett.

Gymgrossisten, MM Sports, Svenskt Kosttillskott, Tyngre, Bulk, Proteinbolaget, Myprotein, Bodypower, Apotea och Fitnessnord stöds. En butik med ett nytt prisformat behöver stöd i [prisinsamlingen](worker/retailers.js).

## Licens

Projektets kod är tillgänglig under [MIT](LICENSE). Marketingskills-filerna i `.agents/skills` (som `.claude/skills` länkar till) har en [separat upphovsrättsnotis](THIRD_PARTY_LICENSES.md).

Diagrammet använder varumärkenas logotyper för att identifiera produkterna. Logotyperna omfattas inte av projektets MIT-licens. Källor är [Orklas årsrapport, sidan 20](https://etiskhandel.no/wp-content/uploads/2026/04/Orkla-rapport-2025-gjelder-Orkla-ASA-Orkla-Foods-Orkla-Snacks.pdf#page=20) för Star Nutrition, [MM Sports](https://www.mmsports.se/Body-Science) för Body Science, [produktförpackningen hos Svenskt Kosttillskott](https://www.svensktkosttillskott.se/core-whey-protein?da=1-7852,14-8) för Core och [Tyngre](https://tyngre.se/) för Tyngre.

Övriga logotyper kommer från [Bulk](https://www.bulk.com/se/), [Optimum Nutrition](https://www.optimumnutrition.com/), [GAAM](https://www.gaamnutrition.com/) och [Myprotein](https://www.myprotein.se/).
