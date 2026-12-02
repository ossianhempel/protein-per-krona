#!/usr/bin/env node
// The one way verification drives Protein per krona. See .agents/skills/verify-protein-per-krona/SKILL.md.
// Runs its own wrangler dev instance with its own D1 state, so it never touches `npm run dev` or
// the default .wrangler/state database.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const stateDir = join(root, '.wrangler/verify');
const persistDir = join(stateDir, 'state');
const pidFile = join(stateDir, 'dev.pid');
const portFile = join(stateDir, 'dev.port');
const logFile = join(stateDir, 'dev.log');
const evidenceRoot = join(root, '.wrangler/verify-evidence');
const defaultPort = 8799;
const productionOrigin = 'https://protein-per-krona.plate-snap-admin.workers.dev';
const wrangler = join(root, 'node_modules/.bin/wrangler');
const self = 'scripts/control-protein-per-krona.mjs';

const ok = (message) => console.log(`ok    ${message}`);
const bad = (message) => console.log(`FAIL  ${message}`);
function die(message) {
  console.error(`FAIL  ${message}`);
  process.exit(1);
}

// ---------- process and instance helpers ----------

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

// The saved pid counts as ours only while it is still a wrangler process; a reused pid is not.
function isOurWrangler(pid) {
  if (!alive(pid)) return false;
  try {
    return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).includes(wrangler);
  } catch { return false; }
}

function readInstance() {
  if (!existsSync(pidFile)) return null;
  const pid = Number(readFileSync(pidFile, 'utf8'));
  const port = Number(readFileSync(portFile, 'utf8'));
  return { pid, port, running: isOurWrangler(pid) };
}

function listeners(port) {
  try {
    return execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' })
      .split('\n').filter(Boolean).map(Number);
  } catch { return []; }
}

function descendants(pid) {
  let children = [];
  try {
    children = execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }).split('\n').filter(Boolean).map(Number);
  } catch { /* none */ }
  return children.flatMap((child) => [child, ...descendants(child)]);
}

// Commands without --origin drive only the instance this checkout started, never whatever owns the port.
function localOrigin() {
  const instance = readInstance();
  if (!instance?.running) die(`no verification server from this checkout; run: ${self} dev (or pass --origin)`);
  return `http://127.0.0.1:${instance.port}`;
}

function freePort() {
  return new Promise((done) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

function d1(args, { json = true } = {}) {
  const output = execFileSync(wrangler, ['d1', ...args, '--local', '--persist-to', persistDir, ...(json ? ['--json'] : [])],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1' } });
  return json ? JSON.parse(output) : output;
}

function query(sql) {
  return d1(['execute', 'PRICES', '--command', sql])[0].results;
}

const stockholmDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' });
const quote = (text) => `'${String(text).replaceAll("'", "''")}'`;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function get(url, init, timeout = 10000) {
  try { return await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) }); } catch { return null; }
}

// ---------- subcommands ----------

async function doctor() {
  let failed = false;
  const fail = (message) => { failed = true; bad(message); };

  const major = Number(process.versions.node.split('.')[0]);
  major >= 24 ? ok(`node ${process.versions.node}`) : fail(`node ${process.versions.node}, need 24+ (README)`);
  existsSync(wrangler) ? ok('wrangler installed') : fail('wrangler missing; run: npm ci');
  const browser = browserBinary();
  browser ? ok(`browser ${browser}`) : fail('no Chromium found; run: npx playwright install chromium-headless-shell');

  if (existsSync(wrangler)) {
    try {
      const applied = query('SELECT name FROM d1_migrations ORDER BY id').map(({ name }) => name);
      const wanted = readdirSync(join(root, 'migrations')).filter((name) => name.endsWith('.sql')).sort();
      const missing = wanted.filter((name) => !applied.includes(name));
      missing.length ? fail(`verify D1 lacks migrations ${missing.join(', ')}; run: ${self} migrate`)
        : ok(`verify D1 migrated (${applied.length} migrations, ${persistDir})`);
      const [{ count, days }] = query('SELECT COUNT(*) AS count, COUNT(DISTINCT day) AS days FROM observations');
      count > 0 ? ok(`${count} observations over ${days} days`)
        : fail(`no observations; run: ${self} seed   (synthetic)   or   ${self} scheduled --batch 0   (live retailers)`);
    } catch {
      fail(`verify D1 not created; run: ${self} migrate`);
    }
  }

  const instance = readInstance();
  if (!instance) {
    fail(`no verification server; run: ${self} dev`);
  } else if (!instance.running) {
    fail(`stale pid ${instance.pid}; run: ${self} stop && ${self} dev`);
  } else {
    const owners = listeners(instance.port);
    const ours = new Set([instance.pid, ...descendants(instance.pid)]);
    owners.length && owners.every((pid) => ours.has(pid))
      ? ok(`port ${instance.port} owned by our wrangler (pid ${instance.pid})`)
      : fail(`port ${instance.port} listeners ${owners.join(',') || 'none'} are not ours (pid ${instance.pid})`);
    const response = await get(`${localOrigin()}/api/prices`);
    if (response?.ok) {
      const { products } = await response.json();
      const { catalog } = await import('../worker/catalog.js');
      const served = new Set(products.map(({ id }) => id));
      const wanted = new Set(catalog.map(({ id }) => id));
      const missing = [...wanted].filter((id) => !served.has(id));
      const extra = [...served].filter((id) => !wanted.has(id));
      !missing.length && !extra.length ? ok(`/api/prices serves all ${catalog.length} catalog products`)
        : fail(`/api/prices is out of date (missing ${missing.join(', ') || 'none'}; extra ${extra.join(', ') || 'none'}); restart: ${self} stop && ${self} dev`);
    } else {
      fail(`/api/prices answered ${response?.status ?? 'nothing'}; see ${logFile}`);
    }
  }
  if (failed) process.exit(1);
}

function migrate() {
  mkdirSync(stateDir, { recursive: true });
  process.stdout.write(d1(['migrations', 'apply', 'PRICES'], { json: false }));
  ok(`migrations applied to ${persistDir}`);
}

async function dev(args) {
  const instance = readInstance();
  if (instance?.running) {
    const response = await get(`http://127.0.0.1:${instance.port}/api/prices`, { method: 'HEAD' });
    if (!response?.ok) die(`running pid ${instance.pid} answers /api/prices with ${response?.status ?? 'nothing'}; run: ${self} stop && ${self} dev`);
    ok(`already running at http://127.0.0.1:${instance.port} (pid ${instance.pid})`);
    return;
  }
  const port = Number(option(args, '--port') ?? defaultPort);
  if (listeners(port).length) die(`port ${port} is taken by pid ${listeners(port).join(',')}, not by us; pass --port <free port>`);
  migrate();
  const inspectorPort = await freePort();
  const log = openSync(logFile, 'w');
  const child = spawn(wrangler, ['dev', '--test-scheduled', '--ip', '127.0.0.1', '--port', String(port),
    '--inspector-port', String(inspectorPort), '--persist-to', persistDir, '--show-interactive-dev-session=false'],
  { cwd: root, detached: true, stdio: ['ignore', log, log], env: { ...process.env, CI: '1' } });
  child.unref();
  writeFileSync(pidFile, String(child.pid));
  writeFileSync(portFile, String(port));
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    await sleep(500);
    if (!alive(child.pid)) die(`wrangler exited; see ${logFile}`);
    const response = await get(`http://127.0.0.1:${port}/api/prices`, { method: 'HEAD' }, Math.max(1, Math.min(5000, deadline - Date.now())));
    if (response?.ok) {
      ok(`ready at http://127.0.0.1:${port} (pid ${child.pid}, log ${logFile})`);
      return;
    }
  }
  die(`not ready after 60 s; see ${logFile}`);
}

async function stop() {
  const instance = readInstance();
  if (!instance) {
    ok('nothing to stop');
    return;
  }
  if (instance.running) {
    // wrangler was started detached, so its pid is the process group of everything it spawned.
    try { process.kill(-instance.pid, 'SIGTERM'); } catch { /* already gone */ }
    for (let attempt = 0; attempt < 20 && isOurWrangler(instance.pid); attempt++) await sleep(250);
    if (isOurWrangler(instance.pid)) try { process.kill(-instance.pid, 'SIGKILL'); } catch { /* gone */ }
  }
  rmSync(pidFile, { force: true });
  rmSync(portFile, { force: true });
  const left = listeners(instance.port);
  left.length ? die(`port ${instance.port} still held by ${left.join(',')}`) : ok(`stopped pid ${instance.pid}, port ${instance.port} free`);
}

async function clean() {
  await stop();
  rmSync(stateDir, { recursive: true, force: true });
  ok(`removed ${stateDir}; evidence kept in ${evidenceRoot}`);
}

async function seed(args) {
  const days = Number(option(args, '--days') ?? 30);
  const { catalog } = await import('../worker/catalog.js');
  const { flavoursOf } = await import('../worker/flavours.js');
  const statements = catalog.map((product, index) => {
    const { flavour, weight, protein } = flavoursOf(product)[0];
    const rows = [];
    for (let back = 0; back < days; back++) {
      const when = Date.now() - back * 86400000;
      const day = stockholmDay.format(when);
      // Deterministic synthetic prices: a per-product base with a small weekly wave.
      const priceOre = 24900 + ((index * 3701) % 20000) + Math.round(1500 * Math.sin((back + index) / 3.5));
      rows.push(`(${quote(product.id)}, '${day}', '${new Date(when).toISOString()}', 'ok', ${priceOre}, ${weight * protein / 100}, ${quote(flavour)}, ${weight})`);
    }
    // One statement per product keeps each under SQLite's statement size limit.
    return `INSERT INTO observations (product_id, day, observed_at, status, price_ore, protein_grams, flavour, weight_grams) VALUES\n${rows.join(',\n')}\nON CONFLICT (product_id, day) DO NOTHING;`;
  });
  const file = join(stateDir, 'seed.sql');
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(file, `${statements.join('\n')}\n`);
  d1(['execute', 'PRICES', '--file', file], { json: false });
  const [{ count }] = query('SELECT COUNT(*) AS count FROM observations');
  ok(`seeded ${catalog.length} products x ${days} days of SYNTHETIC prices; table now has ${count} rows`);
}

async function scheduled(args) {
  const instance = readInstance();
  if (!instance?.running) die(`no verification server; run: ${self} dev`);
  const batch = Number(option(args, '--batch') ?? 0);
  const { batchFor } = await import('../worker/index.js');
  const time = new Date();
  time.setUTCHours(5, batch * 5, 0, 0);
  const products = batchFor(time).map(({ id }) => id);
  if (!products.length) die(`batch ${batch} is empty`);
  console.log(`batch ${batch} (${time.toISOString()}): ${products.join(', ')}`);
  const startedAt = new Date().toISOString();
  const response = await fetch(`${localOrigin()}/cdn-cgi/local/scheduled?time=${time.getTime()}&format=json`, { signal: AbortSignal.timeout(180000) });
  const result = await response.json();
  console.log(JSON.stringify(result));
  const day = stockholmDay.format(time);
  const list = products.map(quote).join(',');
  const rows = query(`SELECT product_id, status, price_ore, flavour, observed_at FROM observations WHERE day = '${day}' AND product_id IN (${list}) ORDER BY product_id`);
  // The collector never lets an error replace an earlier ok row for the same day, so such a row is
  // kept rather than rewritten. It is shown as "kept" so it is never mistaken for a fresh write.
  const fresh = rows.filter((row) => row.observed_at >= startedAt);
  for (const row of rows) console.log(`      ${row.observed_at >= startedAt ? 'wrote' : 'kept '} ${row.product_id} ${row.status} ${row.price_ore ?? ''} ${row.flavour ?? ''}`);
  if (result.outcome !== 'ok') die(`scheduled outcome ${result.outcome}; see ${logFile}`);
  if (rows.length !== products.length) die(`${rows.length}/${products.length} rows for ${day}`);
  if (!fresh.length) die(`this run wrote no rows for ${day}; every row predates ${startedAt}`);
  const product = option(args, '--product');
  if (product && !fresh.some((row) => row.product_id === product)) die(`${product} has no row written by this run (an error keeps an earlier ok row)`);
  ok(`${fresh.length}/${products.length} rows written by this run for ${day}${fresh.length < products.length ? `, ${products.length - fresh.length} kept from earlier` : ''}`);
}

function db(args) {
  const sql = args.join(' ');
  if (!/^\s*select\b/i.test(sql) || /;\s*\S/.test(sql)) die('db only runs one SELECT statement');
  console.log(JSON.stringify(query(sql), null, 2));
}

async function request(args) {
  const [method = 'GET', path = '/', ...flags] = args;
  for (let index = 0; index < flags.length; index += 2) {
    if (!['--status', '--contains', '--json', '--dump', '--origin'].includes(flags[index])) die(`unknown request flag ${flags[index]}`);
    if (flags[index + 1] === undefined || flags[index + 1].startsWith('--')) die(`${flags[index]} needs a value`);
  }
  const origin = option(args, '--origin') ?? localOrigin();
  // Redirects are not followed, so --status checks the requested route itself.
  const response = await fetch(new URL(path, origin), { method, redirect: 'manual', signal: AbortSignal.timeout(20000) });
  const body = method === 'HEAD' ? '' : await response.text();
  console.log(`${method} ${new URL(path, origin)} -> ${response.status} ${response.headers.get('content-type') ?? ''} (${body.length} bytes)`);
  let failed = false;
  const expectStatus = option(args, '--status');
  if (expectStatus) {
    String(response.status) === expectStatus ? ok(`status ${expectStatus}`) : (failed = true, bad(`status ${response.status}, expected ${expectStatus}`));
  }
  for (const needle of options(args, '--contains')) {
    body.includes(needle) ? ok(`body contains ${JSON.stringify(needle)}`) : (failed = true, bad(`body lacks ${JSON.stringify(needle)}`));
  }
  for (const expression of options(args, '--json')) {
    const value = new Function('data', `return (${expression});`)(JSON.parse(body));
    value ? ok(`${expression} -> ${JSON.stringify(value)}`) : (failed = true, bad(`${expression} -> ${JSON.stringify(value)}`));
  }
  const dump = option(args, '--dump');
  if (dump) {
    const file = evidencePath(dump);
    writeFileSync(file, body);
    ok(`body saved to ${file}`);
  }
  if (failed) process.exit(1);
}

// ---------- browser (Chrome DevTools Protocol over Node's built-in WebSocket) ----------

function browserBinary() {
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH
    ?? join(homedir(), process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright');
  if (existsSync(cache)) {
    const shells = readdirSync(cache).filter((name) => name.startsWith('chromium_headless_shell-')).sort().reverse();
    for (const shell of shells) {
      const dir = join(cache, shell);
      for (const sub of readdirSync(dir)) {
        const binary = join(dir, sub, 'chrome-headless-shell');
        if (existsSync(binary)) return binary;
      }
    }
  }
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  return existsSync(chrome) ? chrome : null;
}

async function launchBrowser() {
  const binary = browserBinary();
  if (!binary) die('no Chromium found; run: npx playwright install chromium-headless-shell');
  mkdirSync(stateDir, { recursive: true });
  const profile = mkdtempSync(join(stateDir, 'chrome-'));
  const child = spawn(binary, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const endpoint = await new Promise((done, fail) => {
    let output = '';
    const timer = setTimeout(() => fail(new Error(`browser did not start: ${output}`)), 15000);
    child.stderr.on('data', (chunk) => {
      output += chunk;
      const match = output.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) { clearTimeout(timer); done(match[1]); }
    });
  });
  const socket = new WebSocket(endpoint);
  await new Promise((done) => socket.addEventListener('open', done, { once: true }));
  let nextId = 1;
  const pending = new Map();
  const listeners = [];
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id && pending.has(message.id)) {
      const { done, fail } = pending.get(message.id);
      pending.delete(message.id);
      message.error ? fail(new Error(message.error.message)) : done(message.result);
    } else if (message.method) {
      for (const listener of listeners) listener(message);
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((done, fail) => {
    const id = nextId++;
    pending.set(id, { done, fail });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const close = async () => {
    socket.close();
    const exited = child.exitCode !== null ? Promise.resolve() : new Promise((done) => child.once('exit', done));
    child.kill('SIGKILL');
    await exited;
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  return { send, listeners, close };
}

const viewports = { desktop: [1280, 900], mobile: [390, 844] };

async function browse(args) {
  const origin = option(args, '--origin') ?? localOrigin();
  const viewport = option(args, '--viewport') ?? 'desktop';
  const [width, height] = viewports[viewport] ?? viewport.split('x').map(Number);
  const browser = await launchBrowser();
  const problems = [];
  const requests = [];
  let failed = false;
  try {
    const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => browser.send(method, params, sessionId);
    let loaded = null;
    browser.listeners.push((message) => {
      if (message.sessionId !== sessionId) return;
      if (message.method === 'Page.loadEventFired') loaded?.();
      if (message.method === 'Runtime.exceptionThrown') problems.push(`exception: ${message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text}`);
      if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        problems.push(`console.error: ${message.params.args.map((arg) => arg.value ?? arg.description).join(' ')}`);
      }
      if (message.method === 'Network.requestWillBeSent') requests.push(message.params.request.url);
      if (message.method === 'Network.loadingFailed' && !message.params.canceled) problems.push(`request failed: ${message.params.errorText}`);
      if (message.method === 'Network.responseReceived' && message.params.response.status >= 400) {
        problems.push(`HTTP ${message.params.response.status} ${message.params.response.url}`);
      }
    });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: viewport === 'mobile' });
    const evaluate = async (expression) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    };
    // The first match a user could see: not hidden, with a layout box.
    const visible = (selector) => `[...document.querySelectorAll(${JSON.stringify(selector)})]
      .filter((el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))`;
    const find = (selector) => `${visible(selector)}[0]`;
    const waitFor = async (selector, timeout = 15000) => {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        const visible = await evaluate(`Boolean(${find(selector)})`);
        if (visible) return;
        await sleep(100);
      }
      throw new Error(`timed out waiting for ${selector}`);
    };
    const centre = async (selector) => {
      await waitFor(selector);
      return evaluate(`(() => { const el = ${find(selector)}; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    };

    for (let index = 0; index < args.length; index++) {
      const flag = args[index];
      const value = args[index + 1];
      if (!['--full-page', '--allow-errors'].includes(flag) && (value === undefined || value.startsWith('--'))) throw new Error(`${flag} needs a value`);
      const check = (passed, message) => { passed ? ok(message) : (failed = true, bad(message)); };
      switch (flag) {
        case '--path': {
          const url = new URL(value, origin).href;
          let timer;
          const deadline = new Promise((_, fail) => { timer = setTimeout(() => fail(new Error(`${url} did not finish loading within 20 s`)), 20000); });
          const done = new Promise((resolveLoad) => { loaded = resolveLoad; });
          try {
            await Promise.race([send('Page.navigate', { url }).then(() => done), deadline]);
          } finally {
            clearTimeout(timer);
          }
          ok(`opened ${url}`);
          break;
        }
        case '--wait': await waitFor(value); ok(`visible: ${value}`); break;
        case '--click': {
          const { x, y } = await centre(value);
          await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
          await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
          await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
          await sleep(150);
          ok(`clicked ${value}`);
          break;
        }
        case '--hover': {
          const { x, y } = await centre(value);
          await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
          await sleep(150);
          ok(`hovered ${value}`);
          break;
        }
        case '--select': {
          const [selector, choice] = splitAssignment(value);
          await waitFor(selector);
          const picked = await evaluate(`(() => { const el = ${find(selector)};
            const option = [...el.options].find((o) => o.value === ${JSON.stringify(choice)} || o.text === ${JSON.stringify(choice)});
            if (!option) return null; if (el.disabled || option.disabled) return { disabled: true }; el.value = option.value; el.dispatchEvent(new Event('change', { bubbles: true })); return option.text; })()`);
          if (picked === null) throw new Error(`${selector} has no option ${choice}`);
          if (picked.disabled) throw new Error(`${selector} or its option ${choice} is disabled, so a user could not choose it`);
          await sleep(150);
          ok(`selected "${picked}" in ${selector}`);
          break;
        }
        case '--text': {
          const texts = await evaluate(`[...document.querySelectorAll(${JSON.stringify(value)})].map((el) => el.innerText.trim())`);
          console.log(`text  ${value} (${texts.length}):`);
          for (const text of texts) console.log(`      ${text.replaceAll('\n', ' | ')}`);
          break;
        }
        case '--expect-text': {
          const [selector, needle] = splitAssignment(value);
          const text = await evaluate(`${visible(selector)}.map((el) => el.innerText).join('\\n')`);
          check(text.includes(needle), `${selector} contains ${JSON.stringify(needle)}`);
          break;
        }
        case '--expect-count': {
          const [selector, expected] = splitAssignment(value);
          const match = expected.match(/^(>=|<=|>|<)?(\d+)$/);
          if (!match) throw new Error(`--expect-count wants CSS=N or CSS=>=N, got ${value}`);
          const [, operator = '==', text] = match;
          const number = Number(text);
          const count = await evaluate(`${visible(selector)}.length`);
          const passed = { '>=': count >= number, '<=': count <= number, '>': count > number, '<': count < number, '==': count === number }[operator];
          check(passed, `${selector} visible count ${count}, expected ${operator} ${number}`);
          break;
        }
        case '--eval': console.log(`eval  ${value}\n      ${JSON.stringify(await evaluate(value))}`); break;
        case '--screenshot': {
          const file = evidencePath(value);
          const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: args.includes('--full-page') });
          writeFileSync(file, Buffer.from(data, 'base64'));
          ok(`screenshot ${file}`);
          break;
        }
        case '--expect-no-request': {
          const hits = requests.filter((url) => url.includes(value));
          check(!hits.length, `no request so far contains ${JSON.stringify(value)}${hits.length ? ` (saw ${hits.join(', ')})` : ''}`);
          break;
        }
        case '--sleep': await sleep(Number(value)); break;
        case '--origin': case '--viewport': index++; continue;
        case '--full-page': case '--allow-errors': continue;
        default: throw new Error(`unknown browse step ${flag}`);
      }
      index++;
    }
  } catch (error) {
    failed = true;
    bad(error.message);
  } finally {
    await browser.close();
  }
  if (problems.length && !args.includes('--allow-errors')) {
    failed = true;
    for (const problem of problems) bad(problem);
  } else if (!problems.length) {
    ok('no console errors, exceptions or failed requests');
  }
  if (failed) process.exit(1);
}

// ---------- feature map ----------

const skillDir = join(root, '.agents/skills/verify-protein-per-krona');
const featuresDir = join(skillDir, 'features');

function inventory() {
  const surfaces = new Map();
  // Commented-out markup is not rendered, so it is not a surface.
  const html = readFileSync(join(root, 'public/index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  for (const [, id] of html.matchAll(/<section\b[^>]*\sid=["']?([^"'\s>]+)/g)) surfaces.set(`#${id}`, 'page section');
  for (const [, tag, attributes] of html.matchAll(/<(\w+)\b([^>]*)>/g)) {
    const id = attributes.match(/\sid=["']?([^"'\s>]+)/)?.[1];
    const control = ['select', 'button', 'details', 'fieldset', 'input'].includes(tag) || /\srole="group"/.test(attributes);
    if (id && control) surfaces.set(`#${id}`, `${tag} control`);
  }
  const worker = readFileSync(join(root, 'worker/index.js'), 'utf8');
  for (const [, path] of worker.matchAll(/['"`](\/api\/[^'"`]+)['"`]/g)) surfaces.set(path, 'HTTP route');
  const config = readFileSync(join(root, 'wrangler.jsonc'), 'utf8');
  for (const [, crons] of config.matchAll(/"crons"\s*:\s*\[([^\]]*)\]/g)) {
    for (const [, cron] of crons.matchAll(/"([^"]+)"/g)) surfaces.set(`cron:${cron}`, 'scheduled trigger');
  }
  return surfaces;
}

function cited(text) {
  const line = text.split('\n').find((candidate) => candidate.startsWith('Surfaces:'));
  return line ? [...line.matchAll(/`([^`]+)`/g)].map(([, surface]) => surface) : [];
}

function map(args) {
  const surfaces = inventory();
  if (!args.includes('--check')) {
    for (const [surface, kind] of surfaces) console.log(`${surface.padEnd(28)} ${kind}`);
    return;
  }
  let failed = false;
  const fail = (message) => { failed = true; bad(message); };
  const readme = readFileSync(join(featuresDir, 'README.md'), 'utf8');
  const files = readdirSync(featuresDir).filter((name) => name.endsWith('.md') && name !== 'README.md');
  const indexed = [...readme.matchAll(/\]\(\.\/([^)]+\.md)\)/g)].map(([, name]) => name);
  for (const name of files) if (!indexed.includes(name)) fail(`features/${name} is not in features/README.md`);
  for (const name of indexed) if (!files.includes(name)) fail(`features/README.md links missing ${name}`);
  const covered = new Set(cited(readme));
  for (const name of files) {
    const text = readFileSync(join(featuresDir, name), 'utf8');
    const own = cited(text);
    if (!own.length) fail(`features/${name} has no "Surfaces:" line`);
    for (const surface of own) {
      surfaces.has(surface) ? covered.add(surface) : fail(`features/${name} cites ${surface}, which no longer exists in source`);
    }
  }
  for (const surface of surfaces.keys()) {
    if (!covered.has(surface)) fail(`${surface} (${surfaces.get(surface)}) has no feature file and no exemption in features/README.md`);
  }
  if (failed) process.exit(1);
  ok(`${surfaces.size} surfaces covered by ${files.length} feature files and the README exemptions`);
}

// ---------- plumbing ----------

// Evidence only ever lands inside .wrangler/verify-evidence, so a dump can never overwrite a repo file.
function evidencePath(name) {
  const file = resolve(evidenceRoot, name);
  if (isAbsolute(name) || !file.startsWith(`${evidenceRoot}/`)) die(`evidence path ${name} must stay inside ${evidenceRoot}`);
  mkdirSync(dirname(file), { recursive: true });
  return file;
}

// Splits CSS=VALUE at the first '=' outside [...] and quotes, so attribute selectors keep their '='.
function splitAssignment(value) {
  let depth = 0;
  let quote = null;
  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    if (quote) { if (char === quote) quote = null; continue; }
    if (char === '"' || char === "'") quote = char;
    else if (char === '[') depth++;
    else if (char === ']') depth--;
    else if (char === '=' && depth === 0) return [value.slice(0, index), value.slice(index + 1)];
  }
  throw new Error(`expected CSS=VALUE, got ${value}`);
}

function option(args, flag) {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

function options(args, flag) {
  return args.flatMap((arg, index) => (arg === flag ? [args[index + 1]] : []));
}

const commands = {
  doctor, migrate, dev, stop, clean, seed, scheduled, db, request, browse, map,
};
const [command, ...rest] = process.argv.slice(2);
if (!commands[command]) {
  console.log(`usage: ${self} <command>

  doctor                         is the verification instance worth driving? prints fixes
  migrate                        apply migrations/ to the verify D1 (.wrangler/verify/state)
  dev [--port 8799]              start wrangler dev on its own port and D1, wait until ready
  stop                           stop the instance dev started (by pid, never by name)
  clean                          stop and delete .wrangler/verify; keeps evidence
  seed [--days 30]               insert SYNTHETIC observations for every catalog product
  scheduled [--batch 0] [--product ID]  run one cron batch against live retailer pages; --product fails unless ID was written now
  db "SELECT ..."                read the verify D1
  request METHOD PATH [--status N] [--contains TEXT]... [--json EXPR]... [--dump FILE] [--origin URL]
  browse [--origin URL] [--viewport desktop|mobile|WxH] steps...  (steps run in order)
      --path P  --wait CSS  --click CSS  --hover CSS  --select CSS=VALUE  --text CSS
      --expect-text CSS=TEXT  --expect-count CSS=N|>=N  --expect-no-request TEXT  --eval JS  --sleep MS
      --screenshot FILE [--full-page]  --allow-errors
  map [--check]                  list user-facing surfaces from source / check the feature map

  production origin (read-only): ${productionOrigin}
  evidence: ${evidenceRoot}`);
  process.exit(command ? 1 : 0);
}
try {
  await commands[command](rest);
} catch (error) {
  const detail = String(error.stderr ?? '').replace(/\x1b\[[0-9;]*m/g, '').trim();
  die(`${command}: ${detail || error.message}`);
}
