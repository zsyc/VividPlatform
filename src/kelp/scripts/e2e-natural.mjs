#!/usr/bin/env node
/**
 * 自然局端到端浏览器回归（真实 Chrome + CDP，无第三方依赖）
 *
 * B1/B2/B3/B4固定自然路径：真实鼠标、实体行动及双角色混洗；不注入游戏状态。
 *
 * 用法：
 *   node scripts/e2e-natural.mjs [--seed 1] [--topdeck choose|skip] [--out <已有scratch目录>]
 *   node scripts/e2e-natural.mjs --b2-case hide-two|tactics-trash|tactics-skip|blend-swap|blend-skip
 *   node scripts/e2e-natural.mjs --b3-case starter-1|starter-8|yellow
 *   node scripts/e2e-natural.mjs --b4-case lobster|snail|abalone|crab
 * 产物：已有scratch目录下唯一kelp-B4-*前缀的截图/JSONL/摘要，不建项目输出目录、不覆盖旧证据。
 *
 * 环境：需要本机 Chrome/Chromium；用 CHROME_BIN 指定，否则自动搜索常见路径。
 *      注意：这是本地单机原型回归，不是多人安全或性能测试。
 */
import { createServer } from 'node:http';
import { readFile, readdir, stat, writeFile, appendFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { extname, join, normalize, sep, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {exhaustionSeed176,exhaustionUi176} from './exhaustion-seed176.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0 && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) return argv[i + 1];
  return fallback;
};
function fail(message) {
  console.error(message);
  process.exit(2);
}
// 与预览页 parseSeed 同一口径：只接受 0–4294967295 的十进制整数，非法立即退出而不是静默改写。
const OCTO=opt('octopus-case',null),OCTO_CASES={o26:{seed:5,id:'octopus-O2-6',name:'敏锐感官'},o26skip:{seed:5,id:'octopus-O2-6',name:'敏锐感官'},o26eat:{seed:5,id:'octopus-O2-6',name:'敏锐感官'},o25:{seed:4,id:'octopus-O2-5',name:'狡诈技俩'},o25simple:{seed:4,id:'octopus-O2-5',name:'狡诈技俩'},o28:{seed:3,id:'octopus-O2-8',name:'诡计多端'},o28trash:{seed:3,id:'octopus-O2-8',name:'诡计多端'},o32:{seed:2,id:'octopus-O3-2',name:'突然闪避'},o33:{seed:6,id:'octopus-O3-3',name:'墨汁云雾'},o34:{seed:12,id:'octopus-O3-4',name:'铤而走险'},o27:{seed:1,id:'octopus-O2-7',name:'足智多谋'},o31:{seed:1,id:'octopus-O3-1',name:'这是陷阱！'}};
if(OCTO&&!Object.hasOwn(OCTO_CASES,OCTO))fail('--octopus-case 无效');
const B2=opt('b2-case',null);
const B6=opt('b6-case',null),B6_CASES={'shadow':7,'shadow-zero':4};
if(B6&&!Object.hasOwn(B6_CASES,B6))fail('--b6-case 无效');
const B5=opt('b5-case',null),B5_CASES={'trash':2,'trash-skip':2,'draw':1,'draw-skip':1,'hide-kelp':3,'hide-kelp-zero':3};
if(B5&&!Object.hasOwn(B5_CASES,B5))fail('--b5-case 无效');
const SHARK=opt('shark-case',null),SHARK_CASES={'natural-market':14,'daring-window':119,'cunning-swap':1,'adventure-gain':2,'adventure-keep':2,'swift-s2-4':12,'swift-s4-2':52,'fraud-search':750,'hostile-purchase':14,'target-overlap':17};
const SCENARIO=SHARK==='target-overlap'?'shark-vigilant':opt('scenario',null);
if(SHARK&&!Object.hasOwn(SHARK_CASES,SHARK))fail('--shark-case 无效');
const B4=opt('b4-case',null),B4_CASES={snail:{seed:1,id:'octopus-O3-6',name:'海螺',effectName:'海螺',zone:'中央暴露区',dest:'cur-17'},lobster:{seed:3,id:'octopus-O3-5',name:'南非龙虾',effectName:'开普岩龙虾',zone:'海藻区·北',dest:'cur-19'},abalone:{seed:4,id:'octopus-O3-7',name:'南非鲍鱼',effectName:'南非鲍',zone:'海藻区·北',dest:'cur-18'},crab:{seed:5,id:'octopus-O3-8',name:'红黄道蟹',effectName:'红岩蟹',zone:'海藻区·南',dest:'cur-19'}};
B4_CASES['four-food']={seed:9};
if(B4&&!Object.hasOwn(B4_CASES,B4))fail('--b4-case 无效');
const B3=opt('b3-case',null),B3_SEEDS={'starter-1':4,'starter-8':1,'yellow':10,'same-color-win':10,'hunger-win':9,'growth-full':1,'save-reload':10,'exhaustion':176};
if(B3&&!Object.hasOwn(B3_SEEDS,B3))fail('--b3-case 无效');
if([B2,B3,B4,B5,B6,OCTO,SHARK].filter(Boolean).length>1)fail('不能同时指定多个批次');
const B2_SEEDS={'hide-two':2,'tactics-trash':3,'tactics-skip':3,'blend-swap':1,'blend-skip':1};
if(B2&&!Object.hasOwn(B2_SEEDS,B2))fail('--b2-case 无效');
const rawSeed = opt('seed', String(SHARK?SHARK_CASES[SHARK]:OCTO?OCTO_CASES[OCTO].seed:B6?B6_CASES[B6]:B5?B5_CASES[B5]:B4?B4_CASES[B4].seed:B3?B3_SEEDS[B3]:B2?B2_SEEDS[B2]:1));
if (!/^\d{1,10}$/.test(rawSeed) || Number(rawSeed) > 0xffffffff) fail(`--seed 只接受 0–4294967295 的整数，收到「${rawSeed}」`);
const SEED = Number(rawSeed);
if(B2&&SEED!==B2_SEEDS[B2])fail('B2固定轨迹不接受其他seed');
if(B3&&SEED!==B3_SEEDS[B3])fail('B3固定轨迹不接受其他seed');
if(B4&&SEED!==B4_CASES[B4].seed)fail('B4固定轨迹不接受其他seed');
if(B5&&SEED!==B5_CASES[B5])fail('B5固定轨迹不接受其他seed');
if(B6&&SEED!==B6_CASES[B6])fail('B6固定轨迹不接受其他seed');
if(OCTO&&SEED!==OCTO_CASES[OCTO].seed)fail('八牌固定轨迹不接受其他seed');
if(SHARK&&SEED!==SHARK_CASES[SHARK])fail('鲨鱼自然轨迹不接受其他seed');
if(argv.includes('--expect-search'))fail('B1不验收鲨鱼搜索，请使用 --topdeck choose|skip；不静默降级旧入口。');
const TOPDECK=opt('topdeck','choose');
if(!['choose','skip'].includes(TOPDECK))fail('--topdeck 只接受 choose 或 skip');
const KEEP_OPEN = argv.includes('--keep-open');
const SAVE_CHECKPOINTS = argv.includes('--save-checkpoints');
const TO_GAMEOVER = argv.includes('--to-gameover');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const SCRATCH='/opt/data/cache/scratch';
const OUT_DIR=resolve(opt('out',SCRATCH));
if(OUT_DIR!==SCRATCH&&!OUT_DIR.startsWith(SCRATCH+sep))fail('--out 必须为已有scratch目录');
const PREFIX=join(OUT_DIR,`kelp-${OCTO?'octopus-complete':SHARK?'shark-market-natural':'B6'}-${B4==='four-food'?'four-food-chrome-':''}${stamp}-${process.pid}-seed${SEED}-${OCTO??SHARK??B6??B5??B4??B3??B2??TOPDECK}`);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const checks = [];
function check(label, condition, detail = '') {
  checks.push({ label, pass: Boolean(condition), detail });
  if (!condition) failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
}

/* ---------- 1. 静态服务器 ---------- */
// 只暴露回归需要的目录：预览页、引擎、几何、本地地图。local/ 下的底图、字体、截图不对外。
const ALLOWED_PREFIXES = ['/preview/', '/engine/', '/interaction/', '/geometry/', '/local/demo/', '/local/baseline/v15/'];
function serve(root) {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      let path = decodeURIComponent(url.pathname);
      if (!ALLOWED_PREFIXES.some((prefix) => path.startsWith(prefix))) {
        res.writeHead(403).end('forbidden');
        return;
      }
      if (path.endsWith('/')) path += 'index.html';
      const file = normalize(join(root, path));
      // 只允许 root 本身或其子路径；单纯 startsWith 会放行 kelp-evil/ 这类兄弟目录。
      if (file !== root && !file.startsWith(root + sep)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      // 只发已知的前端资源类型：地图 ZIP（.zip）、字体（.otf）等一律不通过。
      if (!MIME[extname(file)]) {
        res.writeHead(403).end('forbidden');
        return;
      }
      const buf = await readFile(file);
      res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(buf);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/* ---------- 2. Chrome ---------- */
async function findChrome() {
  if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
  const direct = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/opt/google/chrome/chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  for (const p of direct) if (existsSync(p)) return p;
  // Hermes 自带的 chromium 目录
  for (const base of ['/opt/hermes/tools', join(process.env.HOME ?? '/opt/data', '.cache')]) {
    try {
      for (const entry of await readdir(base)) {
        if (!entry.startsWith('chromium')) continue;
        for (const rel of ['chrome-linux/chrome', 'chrome-linux64/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium']) {
          const p = join(base, entry, rel);
          if (existsSync(p)) return p;
        }
      }
    } catch {}
  }
  return null;
}

async function launchChrome(bin, userDataDir) {
  const port = 9500 + Math.floor(Math.random() * 400);
  const child = spawn(bin, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    `--user-data-dir=${userDataDir}`,
    `--remote-debugging-port=${port}`,
    '--window-size=1600,1100',
    'about:blank',
  ], { stdio: 'ignore' });
  // 子进程起不来（CHROME_BIN 不可执行）时立刻失败，别等到 10 秒超时。
  let spawnError = null;
  child.on('error', (error) => { spawnError = error; });
  let exitCode = null;
  child.on('exit', (code) => { exitCode = code; });
  for (let i = 0; i < 100; i += 1) {
    if (spawnError) throw new Error(`Chrome 启动失败：${spawnError.message}`);
    if (exitCode !== null) throw new Error(`Chrome 在端口 ${port} 启动前退出（code ${exitCode}）`);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) {
        const version = await res.json();
        // 端口可能被别的 Chrome 占着：确认连上的就是刚启动的那个实例。
        if (String(version.webSocketDebuggerUrl ?? '').includes(`:${port}/`)) {
          return { child, port, wsUrl: version.webSocketDebuggerUrl };
        }
        throw new Error(`端口 ${port} 被另一个浏览器占用`);
      }
    } catch {}
    await sleep(100);
  }
  child.kill('SIGKILL');
  throw new Error(`Chrome 未在端口 ${port} 启动`);
}

/* ---------- 3. CDP 客户端 ---------- */
class CDP {
  constructor(ws) {
    this.ws = ws;
    this.pending = new Map();
    this.id = 0;
    this.sessionId = null;
    this.pageEvents = [];
    this.problems = [];
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject, timer } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(timer);
        if (msg.error) reject(new Error(`${msg.error.message}${msg.error.data ? ` (${msg.error.data})` : ''}`));
        else resolve(msg.result);
        return;
      }
      // 事件流只用于排查问题，保留最近 300 条，避免长期运行内存膨胀。
      this.pageEvents.push(msg);
      if (this.pageEvents.length > 300) this.pageEvents.splice(0, this.pageEvents.length - 300);
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params?.exceptionDetails;
        this.problems.push(`页面异常：${d?.exception?.description ?? d?.text ?? 'unknown'}`);
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        this.problems.push(`console.error：${(msg.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ')}`);
      }
      if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') {
        this.problems.push(`日志错误：${msg.params.entry.text} ${msg.params.entry.url ?? ''}`);
      }
    });
  }

  static async open(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('CDP websocket 连接失败')), { once: true });
    });
    return new CDP(ws);
  }

  send(method, params = {}, sessionId = this.sessionId) {
    this.id += 1;
    const id = this.id;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    this.ws.send(JSON.stringify(payload));
    return new Promise((resolve, reject) => {
      // 定时器必须随响应一起清掉：否则 process 结束时 event loop 还要空等 30 秒。
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`CDP 超时：${method}`));
      }, 30000);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
    });
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (res.exceptionDetails) {
      throw new Error(`页面求值失败：${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text}`);
    }
    return res.result.value;
  }
}

/* ---------- 4. 页面辅助 ---------- */
const PAGE_HELPERS = `
window.__e2e = {
  norm: (s) => (s ?? '').replace(/\\s+/g, ' ').trim(),
  list(scope) { return [...document.querySelectorAll(scope)]; },
  find(scope, text, mode = 'exact') {
    const norm = window.__e2e.norm;
    const inner = [...document.querySelectorAll(scope + ' button')];
    const candidates = inner.length ? inner : [...document.querySelectorAll(scope)];
    return candidates.find((el) => {
      const t = norm(el.textContent);
      return mode === 'exact' ? t === text : mode === 'prefix' ? t.startsWith(text) : t.includes(text);
    }) ?? null;
  },
  target(prefix) {
    return window.__e2e.list('#overlay .target').find((el) => window.__e2e.norm(el.getAttribute('aria-label')).startsWith(prefix)) ?? null;
  },
  rect(el) {
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height,
      visible: r.width > 1 && r.height > 1 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight };
  },
  describe(el) { return window.__e2e.norm(el.textContent || el.getAttribute('aria-label')); },
  hit(x, y) { const el = document.elementFromPoint(x, y); return el ? window.__e2e.norm(el.textContent || el.getAttribute('aria-label')) : null; },
  snap() {
    const t = (id) => window.__e2e.norm(document.getElementById(id)?.textContent);
    const buttons = (scope) => window.__e2e.list(scope + ' button').map((b) => ({ text: window.__e2e.norm(b.textContent), disabled: b.disabled }));
    return {
      phase: t('phase'), status: t('status'), selection: t('selection'), saveNotice: t('saveNotice'),
      actions: buttons('#actions'), builder: buttons('#builder'),
      builderCards: window.__e2e.list('#builder .card').map((c) => window.__e2e.norm(c.textContent)),
      hand: window.__e2e.list('#hand .card').map((c) => window.__e2e.norm(c.textContent)),
      handIds: window.__e2e.list('#hand .card').map((c) => c.dataset.physicalId),
      publicPiles: window.__e2e.list('#hand [data-public-pile]').map(c=>({pile:c.dataset.publicPile,text:c.textContent})),
      sharkCards: window.__e2e.list('#sharkCards .card').map((c) => window.__e2e.norm(c.textContent)),
      targets: window.__e2e.list('#overlay .target').map((r) => window.__e2e.norm(r.getAttribute('aria-label'))),
      log: window.__e2e.list('#log > *').map((d) => window.__e2e.norm(d.textContent)),
    };
  },
};
true;
`;

class Page {
  constructor(cdp) {
    this.cdp = cdp;
  }

  async snap() {
    return this.cdp.evaluate('window.__e2e.snap()');
  }

  async text(scope, want, mode = 'exact') {
    return this.cdp.evaluate(`(() => { const el = window.__e2e.find(${JSON.stringify(scope)}, ${JSON.stringify(want)}, ${JSON.stringify(mode)}); return el ? window.__e2e.describe(el) : null; })()`);
  }

  async targetText(prefix) {
    return this.cdp.evaluate(`(() => { const el = window.__e2e.target(${JSON.stringify(prefix)}); return el ? window.__e2e.describe(el) : null; })()`);
  }

  /** 真实鼠标点击：滚动到可视区、取中心点、派发 press/release，并校验命中元素。 */
  async click(scope, want, { mode = 'exact', label = null } = {}) {
    const prepared = await this.cdp.evaluate(`(() => {
      const el = ${scope === 'target' ? `window.__e2e.target(${JSON.stringify(want)})` : `window.__e2e.find(${JSON.stringify(scope)}, ${JSON.stringify(want)}, ${JSON.stringify(mode)})`};
      if (!el) return null;
      if (el.disabled) return { disabled: true, text: window.__e2e.describe(el) };
      const r = window.__e2e.rect(el);
      return { ...r, text: window.__e2e.describe(el) };
    })()`);
    if (!prepared) throw new Error(`找不到可点击元素：${label ?? want}`);
    if (prepared.disabled) throw new Error(`元素被禁用，不能点击：${prepared.text}`);
    if (!prepared.visible) throw new Error(`元素不在可视区：${prepared.text}`);

    // 命中校验必须在派发点击之前做：点击会触发重渲染，点后再测拿到的是新布局。
    const hit = await this.cdp.evaluate(`window.__e2e.hit(${prepared.x}, ${prepared.y})`);
    const expected = prepared.text.replace(/\s+/g, ' ').trim();
    const actual = (hit ?? '').replace(/\s+/g, ' ').trim();
    if (!actual) throw new Error(`点击命中为空：${expected}（坐标 ${Math.round(prepared.x)},${Math.round(prepared.y)}）`);
    if (actual !== expected && !actual.includes(expected) && !expected.includes(actual)) {
      throw new Error(`点击被其它元素截获：期望「${expected}」，实际命中「${actual}」`);
    }

    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: prepared.x, y: prepared.y, button: 'none' });
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: prepared.x, y: prepared.y, button: 'left', clickCount: 1 });
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: prepared.x, y: prepared.y, button: 'left', clickCount: 1 });
    await sleep(80);
    return { text: prepared.text, hit };
  }

  async clickWith(scope, text, mode = 'includes', label) {
    return this.click(scope, text, { mode, label: label ?? text });
  }

  async screenshot(path) {
    const { data } = await this.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 82, captureBeyondViewport: false });
    await writeFile(path, Buffer.from(data, 'base64'),{flag:'wx'});
    return path;
  }
}

/* ---------- 5. 回归脚本 ---------- */
async function main() {
  const chromeBin = await findChrome();
  if (!chromeBin) {
    console.error('未找到 Chrome/Chromium，请设置 CHROME_BIN 后重试。');
    process.exit(2);
  }
  if(!(await stat(OUT_DIR)).isDirectory())throw new Error('--out 必须是已有目录');
  const logPath = `${PREFIX}-run.jsonl`;
  await writeFile(logPath,'',{flag:'wx'});
  const server = await serve(ROOT);
  const base = `http://127.0.0.1:${server.address().port}`;
  const userDataDir = `${PREFIX}-profile`;
  const { child, wsUrl } = await launchChrome(chromeBin, userDataDir);

  const timeline = [];
  // 汇总对象在 try 之前建好：任何一步抛错，finally 里也能落盘失败摘要。
  const summary = {
    seed: SEED,
    scope:OCTO?'octopus-complete':B6?'B6-only':B5?'B5-subset':B4?'B4-only':B3?'B3-only':B2?'B2-only':'B1-only',octopusCase:OCTO,b6Case:B6,b5Case:B5,b4Case:B4,b3Case:B3,b2Case:B2,topdeck:TOPDECK,
    chrome: chromeBin,
    outDir: OUT_DIR,
    url: null,
    steps: 0,
    checks: 0,
    failed: 0,
    failures,
    timeline,
    problems: [],
    error: null,
  };
  let stepIndex = 0;
  let page;
  try {
    const cdp = await CDP.open(wsUrl);
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    cdp.sessionId = sessionId;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1100, deviceScaleFactor: 1, mobile: false });
    page = new Page(cdp);

    async function step(title, fn) {
      const index = (stepIndex += 1);
      const record = { index, title };
      try {
        const result = await fn();
        record.result = result ?? null;
      } catch (error) {
        record.error = error.message;
        failures.push(`第 ${index} 步「${title}」失败：${error.message}`);
        throw error;
      } finally {
        const snap = await cdp.evaluate('window.__e2e.snap()').catch(() => null);
        record.snapshot = snap;
        timeline.push({ index, title, phase: snap?.phase ?? '', status: snap?.status ?? '' });
        const shot = `${PREFIX}-step-${String(index).padStart(2, '0')}.jpg`;
        await page.screenshot(shot).catch(() => {});
        record.screenshot = shot.replace(ROOT + '/', '');
        await appendFile(logPath, JSON.stringify(record) + '\n');
      }
      return record;
    }

    const url = `${base}/preview/game.html?seed=${SEED}${SCENARIO?`&scenario=${SCENARIO}`:''}`;
    const waitReady=async (label,previousOrigin=null)=>{
      let info=null,lastError=null;const deadline=Date.now()+60000;
      while(Date.now()<deadline){
        try{info=await cdp.evaluate(`({ready:document.readyState,origin:performance.timeOrigin,href:location.href,phase:document.getElementById('phase')?.textContent??'',status:document.getElementById('status')?.textContent??'',saveNotice:document.getElementById('saveNotice')?.textContent??''})`);lastError=null;}catch(e){lastError=e.message;}
        if(info?.ready==='complete'&&info.phase&&(previousOrigin===null||info.origin!==previousOrigin))return;
        await sleep(100);
      }
      throw Error(`${label} 60秒内页面未就绪：${JSON.stringify({info,lastError,problems:cdp.problems.slice(-5)})}`);
    };
    await cdp.send('Page.navigate', { url });
    await waitReady(url);
    await cdp.evaluate(PAGE_HELPERS);
    await sleep(150);

    const initial=await page.snap();
    const saveCheckpoint=async label=>{
      if(!SAVE_CHECKPOINTS)return;
      const before=await page.snap();
      const previousOrigin=await cdp.evaluate('performance.timeOrigin');
      await cdp.send('Page.reload');
      await waitReady(`刷新后 ${label}`,previousOrigin);
      await cdp.evaluate(PAGE_HELPERS);
      const after=await page.snap();
      const pick=s=>({phase:s.phase,status:s.status,actions:s.actions,builder:s.builder,handIds:s.handIds,targets:s.targets,sharkCards:s.sharkCards,publicPiles:s.publicPiles});
      check(`${label}刷新后视图及合法选项一致`,JSON.stringify(pick(before))===JSON.stringify(pick(after)),JSON.stringify({before:pick(before),after:pick(after)}));
      await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:OUT_DIR});
      const old=new Set(await readdir(OUT_DIR));await page.click('#saveExport','导出存档');
      let name;for(let i=0;i<100;i++){name=(await readdir(OUT_DIR)).find(n=>!old.has(n)&&n.startsWith(`kelp-save-seed-${SEED}-`)&&n.endsWith('.json'));if(name)break;await sleep(100);}
      if(!name)throw Error(`${label}自然阶段存档导出失败`);
      check(`${label}自然阶段存档已导出`,true,join(OUT_DIR,name));
    };
    if(SHARK==='natural-market'){
      const discardById=async id=>{
        const info=await cdp.evaluate(`(()=>{const cards=[...document.querySelectorAll('#hand .card')],card=cards.find(x=>x.dataset.physicalId===${JSON.stringify(id)});if(!card)return null;const name=card.querySelector('strong').textContent;const ordinal=cards.filter(x=>x.querySelector('strong')?.textContent===name).indexOf(card);const buttons=[...document.querySelectorAll('#actions button')];const matches=buttons.filter(b=>b.textContent.startsWith('弃掉 '+name+'（'));const target=matches[ordinal];return target?{name,index:buttons.indexOf(target)+1}:null})()`);
        if(!info)throw Error(`手牌没有指定弃牌实体 ${id}`);
        await page.click(`#actions button:nth-child(${info.index})`,`弃掉 ${info.name}（可选隐藏）`);await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');
        check(`${id}弃牌进入公开区`,(await page.snap()).publicPiles.some(p=>p.pile==='discard'&&p.text.includes(id)));
      };
      await step('自然开局市场与章鱼弃牌',async()=>{
        check('自然首回合手牌含弃牌实体',['octopus-O1-5','octopus-O1-2','octopus-O1-1','octopus-O1-4'].every(id=>initial.handIds.includes(id)),JSON.stringify(initial.handIds));
        await discardById('octopus-O1-5');await discardById('octopus-O1-2');
        check('两次行动用尽',/两次行动已结束/.test((await page.snap()).status));
      });
      await step('第一次鲨鱼回合进入ENERGY',async()=>{
        await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');
        check('鲨鱼抽骰阶段',/鲨鱼抽骰.*当前操作方：鲨鱼/.test((await page.snap()).phase));
        await page.clickWith('#actions','抽','prefix');await page.click('#actions','掷出已抽骰子');
        await page.click('target','移动到 cur-18');await page.clickWith('#actions','确认路线：','prefix');
        await page.click('#actions','结束鲨鱼回合');
        const s=await page.snap();
        check('进入 ENERGY',/鲨鱼 ENERGY/.test(s.phase));
        check('市场开局4张',s.builderCards.length===4,JSON.stringify(s.builderCards));
        check('购买前供应8/7/9',/供应骰：青 8／黄 7／红 9/.test(s.status),s.status);
        check('残忍可购买且费用6',s.builder.some(b=>b.text.startsWith('购买 残忍')&&/费用 6/.test(b.text)),JSON.stringify(s.builder.map(b=>b.text)));
      });
      await step('购买真实残忍并验证补牌/供应/去向',async()=>{
        const before=await page.snap();
        const buy=before.builder.find(b=>b.text.startsWith('购买 残忍'));
        check('选择真实S1-6残忍而非首张勇猛',Boolean(buy));
        await page.click('#builder',buy.text);await page.click('#actions','确认购买鲨鱼牌');
        const after=await page.snap();
        check('购入真实残忍（搜索骰）',after.sharkCards.some(t=>/残忍/.test(t)&&/搜索骰/.test(t)),JSON.stringify(after.sharkCards));
        check('市场仍4张且补入矫健',after.builderCards.length===4&&after.builderCards.some(t=>/矫健/.test(t)),JSON.stringify(after.builderCards));
        check('供应搜索骰7→6',/供应骰：青 8／黄 6／红 9/.test(after.status),after.status);
        const end=after.actions.find(a=>a.text.startsWith('结束 ENERGY'));if(!end)throw Error(`购买后没有结束 ENERGY：${JSON.stringify(after.actions)}`);
        await page.click('#actions',end.text);await page.click('#actions','确认结束 ENERGY');await page.click('#viewOctopus','章鱼视角');
      });
      await step('跨回合保留真实牌',async()=>{
        const s=await page.snap();check('回到章鱼第二回合',/章鱼行动.*当前操作方：章鱼/.test(s.phase));check('残忍仍在鲨鱼牌区',s.sharkCards.some(t=>/残忍/.test(t)),JSON.stringify(s.sharkCards));
        await discardById('octopus-O1-1');await discardById('octopus-O1-4');
      });
      await step('下一鲨鱼回合使用Ruthless并正常继续',async()=>{
        await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');
        await page.clickWith('#actions','抽','prefix');await page.click('#actions','掷出已抽骰子');
        const s=await page.snap();const btn=s.actions.find(a=>a.text.startsWith('Ruthless：'));
        check('真实残忍给出Ruthless合法按钮',Boolean(btn),JSON.stringify(s.actions.map(a=>a.text)));
        await page.click('#actions',btn.text);await page.click('#actions','确认使用鲨鱼牌');
        const done=await page.snap();
        check('Ruthless实际增加骰点',done.log.some(l=>/使用 Ruthless/.test(l)),JSON.stringify(done.log.slice(0,5)));
        check('残忍标记已使用',done.sharkCards.some(t=>/残忍/.test(t)&&/已使用/.test(t)),JSON.stringify(done.sharkCards));
        const moveTarget=done.targets.find(t=>t.startsWith('移动到 '));if(!moveTarget)throw Error('使用Ruthless后缺少正常移动目标');
        await page.click('target',moveTarget);await page.clickWith('#actions','确认路线：','prefix');await page.click('#actions','结束鲨鱼回合');
        const e=await page.snap();const end=e.actions.find(a=>a.text.startsWith('结束 ENERGY')||a.text.startsWith('没有买得起的鲨鱼牌'));
        if(end){await page.click('#actions',end.text);const confirm=(await page.snap()).actions.find(a=>a.text==='确认结束 ENERGY');if(confirm)await page.click('#actions','确认结束 ENERGY');}
        await page.click('#viewOctopus','章鱼视角');
        check('使用能力后正常进入下一章鱼回合',/章鱼行动.*当前操作方：章鱼/.test((await page.snap()).phase),(await page.snap()).phase);
      });
    }else if(SHARK&&SHARK!=='target-overlap'){
      const discardById=async id=>{
        const info=await cdp.evaluate(`(()=>{const cards=[...document.querySelectorAll('#hand .card')],card=cards.find(x=>x.dataset.physicalId===${JSON.stringify(id)});if(!card)return null;const name=card.querySelector('strong').textContent;const ordinal=cards.filter(x=>x.querySelector('strong')?.textContent===name).indexOf(card);const buttons=[...document.querySelectorAll('#actions button')];const matches=buttons.filter(b=>b.textContent.startsWith('弃掉 '+name+'（'));const target=matches[ordinal];return target?{name,index:buttons.indexOf(target)+1}:null})()`);
        if(!info)throw Error(`手牌没有指定弃牌实体 ${id}`);
        await page.click(`#actions button:nth-child(${info.index})`,`弃掉 ${info.name}（可选隐藏）`);await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');
        check(`${id}弃牌进入公开区`,(await page.snap()).publicPiles.some(p=>p.pile==='discard'&&p.text.includes(id)));
      };
      const endEnergy=async()=>{
        const s=await page.snap();
        const end=s.actions.find(a=>a.text.startsWith('结束 ENERGY')||a.text.startsWith('没有买得起的鲨鱼牌'));
        if(!end)throw Error(`ENERGY没有可结束动作：${JSON.stringify(s.actions)}`);
        await page.click('#actions',end.text);
        const confirm=(await page.snap()).actions.find(a=>a.text==='确认结束 ENERGY');
        if(confirm)await page.click('#actions','确认结束 ENERGY');
      };
      const buy=async prefix=>{
        const s=await page.snap();
        const btn=s.builder.find(b=>b.text.startsWith(prefix));
        if(!btn)throw Error(`没有可购买按钮 ${prefix}：${JSON.stringify(s.builder.map(b=>b.text))}`);
        await page.click('#builder',btn.text);await page.click('#actions','确认购买鲨鱼牌');
        return await page.snap();
      };
      const sharkMove=async dest=>{
        await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');
        check(`鲨鱼抽骰 ${dest}`,/鲨鱼抽骰.*当前操作方：鲨鱼/.test((await page.snap()).phase));
        await page.clickWith('#actions','抽','prefix');await page.click('#actions','掷出已抽骰子');
        await page.click('target',`移动到 ${dest}`);await page.clickWith('#actions','确认路线：','prefix');
        if((await page.snap()).actions.some(a=>a.text.startsWith('结束回合并选择'))){
          await page.clickWith('#actions','结束回合并选择','prefix');await page.clickWith('#builder','选择 ','prefix');await page.clickWith('#actions','确认：','prefix');await page.click('#actions','确认储能分配');
        }else await page.click('#actions','结束鲨鱼回合');
        check('进入 ENERGY',/鲨鱼 ENERGY/.test((await page.snap()).phase));
      };
      if(SHARK==='daring-window'){
        await step('自然开局与真实S1-3购买',async()=>{
          check('自然手牌含固定实体',['octopus-O1-5','octopus-O1-7','octopus-O1-6','octopus-O1-2'].every(id=>initial.handIds.includes(id)),JSON.stringify(initial.handIds));
          await discardById('octopus-O1-5');await discardById('octopus-O1-7');
          await sharkMove('cur-17');
          const bought=await buy('购买 勇猛');
          check('购入真实勇猛（打击骰）',bought.sharkCards.some(t=>/勇猛/.test(t)&&/打击骰/.test(t)),JSON.stringify(bought.sharkCards));
          check('供应打击骰9→8',/供应骰：青 8／黄 7／红 8/.test(bought.status),bought.status);
          await endEnergy();await page.click('#viewOctopus','章鱼视角');
        });
        await step('第二鲨鱼回合真实Daring并保留窗口',async()=>{
          await discardById('octopus-O1-6');await discardById('octopus-O1-2');
          await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');
          await page.clickWith('#actions','抽','prefix');await page.click('#actions','掷出已抽骰子');
          const s=await page.snap();const btn=s.actions.find(a=>a.text.startsWith('Daring：'));
          check('真实勇猛给出Daring按钮',Boolean(btn),JSON.stringify(s.actions.map(a=>a.text)));
          await page.click('#actions',btn.text);await page.click('#actions','确认使用鲨鱼牌');
          const done=await page.snap();
          check('Daring实际结算',done.log.some(l=>/使用 Daring/.test(l)),JSON.stringify(done.log.slice(0,5)));
          check('勇猛标记已使用',done.sharkCards.some(t=>/勇猛/.test(t)&&/已使用/.test(t)),JSON.stringify(done.sharkCards));
          check('Daring后仍保留合法行动（窗口未关闭）',done.targets.some(t=>t.startsWith('移动到 '))||done.actions.some(a=>a.text.startsWith('重掷')),JSON.stringify({targets:done.targets,actions:done.actions}));
        });
      }else if(SHARK==='cunning-swap'){
        await step('自然开局与真实S3-4购买',async()=>{
          check('自然手牌含固定实体',['octopus-O1-5','octopus-O1-8','octopus-O1-7','octopus-O1-4'].every(id=>initial.handIds.includes(id)),JSON.stringify(initial.handIds));
          await discardById('octopus-O1-5');await discardById('octopus-O1-8');
          await sharkMove('cur-17');
          const bought=await buy('购买 多谋');
          check('购入真实多谋（双水流骰）',bought.sharkCards.some(t=>/多谋/.test(t)&&/水流骰/.test(t)),JSON.stringify(bought.sharkCards));
          check('供应水流骰8→6',/供应骰：青 6／黄 7／红 9/.test(bought.status),bought.status);
          await endEnergy();await page.click('#viewOctopus','章鱼视角');
        });
        await step('第三回合真实Cunning交换骰值并保留窗口',async()=>{
          await page.clickWith('#actions','抽牌至手牌上限','prefix');
          await discardById('octopus-O1-7');
          await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');
          await page.clickWith('#actions','抽','prefix');await page.click('#actions','掷出已抽骰子');
          const s=await page.snap();const btn=s.actions.find(a=>a.text.startsWith('Cunning：'));
          check('真实多谋给出Cunning按钮',Boolean(btn),JSON.stringify(s.actions.map(a=>a.text)));
          await page.click('#actions',btn.text);await page.click('#actions','确认使用鲨鱼牌');
          const done=await page.snap();
          check('Cunning实际交换骰值',done.log.some(l=>/使用 Cunning：交换/.test(l)),JSON.stringify(done.log.slice(0,6)));
          check('多谋标记已使用',done.sharkCards.some(t=>/多谋/.test(t)&&/已使用/.test(t)),JSON.stringify(done.sharkCards));
          check('Cunning后仍保留合法移动（窗口未关闭）',done.targets.some(t=>t.startsWith('移动到 '))||done.actions.some(a=>a.text.startsWith('重掷')),JSON.stringify({targets:done.targets,actions:done.actions}));
          await page.click('target','移动到 cur-8');await page.clickWith('#actions','确认路线：','prefix');await page.click('#actions','结束鲨鱼回合');
          await endEnergy();await page.click('#viewOctopus','章鱼视角');
          check('Cunning后正常进入下一章鱼回合',/章鱼行动.*当前操作方：章鱼/.test((await page.snap()).phase));
        });
      }else if(SHARK==='adventure-gain'||SHARK==='adventure-keep'){
        const keep=SHARK==='adventure-keep';
        await step('自然开局购买真实冒险',async()=>{
          check('自然手牌含固定实体',['octopus-O1-5','octopus-O1-2','octopus-O1-4','octopus-O1-3'].every(id=>initial.handIds.includes(id)),JSON.stringify(initial.handIds));
          await discardById('octopus-O1-5');await discardById('octopus-O1-2');
          await sharkMove('cur-19');
          const bought=await buy('购买 冒险');
          check('购入真实冒险（无获骰图标）',bought.sharkCards.some(t=>/冒险/.test(t)&&/新增骰子 无/.test(t)),JSON.stringify(bought.sharkCards));
          check('购买冒险不改变供应',/供应骰：青 8／黄 7／红 9/.test(bought.status),bought.status);
          await endEnergy();await page.click('#viewOctopus','章鱼视角');
        });
        await step(`冒险能量期间${keep?'留牌':'拿骰'}`,async()=>{
          await page.clickWith('#actions','抽牌至手牌上限','prefix');
          await discardById('octopus-O1-4');
          await sharkMove('cur-0');
          await page.clickWith('#actions','使用 冒险','prefix');await page.click('#actions','确认使用冒险');
          await saveCheckpoint('Adventure待选');
          const pending=await page.snap();
          check('冒险抽到真实牌库顶灵活',pending.builder.some(b=>/灵活/.test(b.text))||pending.status.includes('灵活'),JSON.stringify({status:pending.status,builder:pending.builder}));
          if(keep){
            await page.clickWith('#actions','冒险留牌：','prefix');await page.click('#actions','确认冒险选择');
            const done=await page.snap();
            check('留牌进入公开待使用区',done.sharkCards.some(t=>/灵活（待使用）/.test(t)),JSON.stringify(done.sharkCards));
            await saveCheckpoint('Adventure留牌（待使用牌可在自身时点使用）');
            check('留牌不改变供应',/供应骰：青 8／黄 7／红 9/.test(done.status),done.status);
            check('冒险标记已使用',done.sharkCards.some(t=>/冒险/.test(t)&&/已使用/.test(t)),JSON.stringify(done.sharkCards));
          }else{
            await page.clickWith('#actions','冒险拿骰：','prefix');await page.click('#actions','确认冒险选择');
            const done=await page.snap();
            check('拿骰按真实图标减少供应',/供应骰：青 7／黄 6／红 9/.test(done.status),done.status);
            check('拿骰后灵活进入公开弃牌',done.log.some(l=>/冒险选择拿骰/.test(l)&&/弃牌/.test(l)),JSON.stringify(done.log.slice(0,8)));
            check('冒险标记已使用',done.sharkCards.some(t=>/冒险/.test(t)&&/已使用/.test(t)),JSON.stringify(done.sharkCards));
          }
          await endEnergy();await page.click('#viewOctopus','章鱼视角');
          check('冒险选择后正常进入下一章鱼回合',/章鱼行动.*当前操作方：章鱼/.test((await page.snap()).phase));
        });
      }else if(SHARK==='swift-s2-4'||SHARK==='swift-s4-2'){
        const targetId=SHARK==='swift-s2-4'?'shark-S2-4':'shark-S4-2';
        const plan=targetId==='shark-S2-4'
          ? [{discard:['octopus-O1-5','octopus-O1-2'],move:'cur-19',buy:true},{discard:['octopus-O1-6'],draw:true,places:['cur-0','cur-1'],move:'SWIFT'}]
          : [{discard:['octopus-O1-5','octopus-O1-8'],move:'cur-19',buy:true},{discard:['octopus-O1-7'],draw:true,places:['cur-0'],move:'cur-16'},{discard:['octopus-O1-3'],draw:true,places:['cur-0'],move:'cur-4'},{discard:['octopus-O1-4'],draw:true,places:['cur-1','cur-2'],move:'SWIFT'}];
        const discardById=async id=>{
          const info=await cdp.evaluate(`(()=>{const cards=[...document.querySelectorAll('#hand .card')],card=cards.find(x=>x.dataset.physicalId===${JSON.stringify(id)});if(!card)return null;const name=card.querySelector('strong').textContent;const ordinal=cards.filter(x=>x.querySelector('strong')?.textContent===name).indexOf(card);const buttons=[...document.querySelectorAll('#actions button')];const matches=buttons.filter(b=>b.textContent.startsWith('弃掉 '+name+'（'));const target=matches[ordinal];return target?{name,index:buttons.indexOf(target)+1}:null})()`);
          if(!info)throw Error(`手牌没有指定弃牌实体 ${id}`);
          await page.click(`#actions button:nth-child(${info.index})`,`弃掉 ${info.name}（可选隐藏）`);await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');
        };
        const placeAt=async space=>{
          const entry=(await page.snap()).actions.find(a=>a.text===`放置水流到 ${space}`);
          if(!entry)throw Error(`Swift case 缺少在 ${space} 放置水流的按钮`);
          await page.click('#actions',entry.text);
          const action=(await page.snap()).actions.find(a=>a.text.startsWith('放置 ')&&a.text.includes(`水流到 ${space}`));
          if(!action)throw Error(`Swift case 缺少 ${space} 的放置骰选择`);
          await page.click('#actions',action.text);
        };
        const moveTo=async dest=>{
          const target=(await page.snap()).targets.find(t=>t===`移动到 ${dest}`);
          if(!target)throw Error(`Swift case 缺少移动到 ${dest}`);
          await page.click('target',target);
          const route=(await page.snap()).actions.find(a=>a.text.startsWith('确认路线：'));
          if(!route)throw Error(`Swift case 缺少 ${dest} 路线确认`);
          await page.click('#actions',route.text);
        };
        const trySwiftTwoCurrent=async()=>{
          const targets=(await page.snap()).targets.filter(t=>t.startsWith('移动到 '));
          const debug=[];
          for(const target of targets){
            await page.click('target',target);
            const snap=await page.snap();
            const texts=snap.actions.map(a=>a.text);
            debug.push({target,actions:texts});
            const route=snap.actions.find(a=>a.text.includes(`Swift 卡 ${targetId}`)&&/越过 [^；]+ → [^；]+/.test(a.text));
            if(route){await page.click('#actions',route.text);return true;}
            const cancel=snap.actions.find(a=>a.text==='取消选择');
            if(cancel)await page.click('#actions','取消选择');
          }
          globalThis.__swiftDebug=debug;
          return false;
        };
        const endTurn=async()=>{
          const snap=await page.snap();
          if(snap.actions.some(a=>a.text.startsWith('结束回合并选择'))){
            await page.clickWith('#actions','结束回合并选择','prefix');await page.clickWith('#builder','选择 ','prefix');await page.click('#actions','确认：','prefix');await page.click('#actions','确认储能分配');
          }else await page.click('#actions','结束鲨鱼回合');
        };
        const endEnergy=async()=>{
          const snap=await page.snap();
          const end=snap.actions.find(a=>a.text.startsWith('结束 ENERGY')||a.text.startsWith('没有买得起的鲨鱼牌'));
          if(!end)throw Error(`Swift END ENERGY 不可用：${JSON.stringify({phase:snap.phase,actions:snap.actions,builder:snap.builder})}`);
          await page.click('#actions',end.text);
          const confirm=(await page.snap()).actions.find(a=>a.text==='确认结束 ENERGY');
          if(confirm)await page.click('#actions','确认结束 ENERGY');
        };
        await step('自然购买真实矫健并完成两段水流Swift',async()=>{
          let bought=false,used=false,growthBefore=null,growthAfter=null;
          const growthCount=snap=>{
            let total=0;for(const text of snap.sharkCards){for(const m of text.matchAll(/第 \d+ 格：(\d+)\/3/g))total+=Number(m[1]);}return total;
          };
          for(let i=0;i<plan.length;i++){
            const turn=plan[i];
            if(turn.draw){await page.clickWith('#actions','抽牌至手牌上限','prefix');}
            for(const id of turn.discard)await discardById(id);
            await page.click('#actions','结束章鱼回合');
            await page.click('#viewShark','鲨鱼视角');
            await page.clickWith('#actions','抽','prefix');await page.click('#actions','掷出已抽骰子');
            for(const space of (turn.places??[]))await placeAt(space);
            if(turn.move==='SWIFT'){growthBefore=growthCount(await page.snap());used=await trySwiftTwoCurrent();if(!used)throw Error(`没有生成两段水流Swift路线：${JSON.stringify({targets:(await page.snap()).targets,actions:(await page.snap()).actions,selection:(await page.snap()).selection,status:(await page.snap()).status,debug:globalThis.__swiftDebug})}`);}
            else await moveTo(turn.move);
            await endTurn();
            if(turn.buy){const buy=(await page.snap()).builder.find(b=>b.text.startsWith('购买 矫健'));if(!buy)throw Error(`Swift 购买按钮缺失：${JSON.stringify((await page.snap()).builder)}`);await page.click('#builder',buy.text);await page.click('#actions','确认购买鲨鱼牌');bought=true;}
            await endEnergy();
            await page.click('#viewOctopus','章鱼视角');
            if(turn.move==='SWIFT')growthAfter=growthCount(await page.snap());
            if(!/章鱼行动.*当前操作方：章鱼/.test((await page.snap()).phase))throw Error(`Swift turn ${i+1} 未回到章鱼：${JSON.stringify({phase:(await page.snap()).phase,actions:(await page.snap()).actions})}`);
          }
          check('真实矫健已购买',bought);
          check('真实矫健两段水流Swift已执行',used);
          const s=await page.snap();
          check('Swift越过两段水流',s.log.some(l=>/越过 2 个水流/.test(l)),JSON.stringify(s.log.slice(0,8)));
          check('成长轨只收第一颗',growthBefore!==null&&growthAfter===growthBefore+1,JSON.stringify({growthBefore,growthAfter,cards:s.sharkCards}));
          check('矫健标记已使用',s.sharkCards.some(t=>/矫健/.test(t)&&/已使用/.test(t)),JSON.stringify(s.sharkCards));
        });
      }else if(SHARK==='fraud-search'){
        await step('自然开局与真实S2-2购买',async()=>{
          check('自然手牌含固定实体',['octopus-O1-5','octopus-O1-2','octopus-O1-6','octopus-O1-8'].every(id=>initial.handIds.includes(id)),JSON.stringify(initial.handIds));
          await discardById('octopus-O1-5');await discardById('octopus-O1-2');
          await sharkMove('cur-17');
          const bought=await buy('购买 欺诈');
          check('购入真实欺诈（搜索骰）',bought.sharkCards.some(t=>/欺诈/.test(t)&&/搜索骰/.test(t)),JSON.stringify(bought.sharkCards));
          check('供应搜索骰7→6',/供应骰：青 8／黄 6／红 9/.test(bought.status),bought.status);
          await endEnergy();await page.click('#viewOctopus','章鱼视角');
        });
        await step('第二鲨鱼回合真实搜索揭示章鱼触发欺诈',async()=>{
          await discardById('octopus-O1-6');await discardById('octopus-O1-8');
          await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');
          await page.clickWith('#actions','抽','prefix');await page.click('#actions','掷出已抽骰子');
          await page.click('target','移动到 cur-5');await page.clickWith('#actions','确认路线：','prefix');
          const target=(await page.snap()).targets.find(t=>/^搜索骰 \d+ → 海藻区·东/.test(t));
          if(!target)throw Error(`缺少海藻区·东搜索目标：${JSON.stringify((await page.snap()).targets)}`);
          const label=`搜索骰 ${target.match(/^搜索骰 (\d+)/)[1]} → 海藻区·东`;
          await page.click('target',target);await page.clickWith('#actions',label,'prefix');await page.click('#actions','确认放置');
          await page.click('#actions','结束放置并选择揭示');await page.click('target','揭示 kelp-e');
          const s=await page.snap();
          check('真实搜索揭示章鱼',s.log.some(l=>/搜索到章鱼/.test(l)),JSON.stringify(s.log.slice(0,8)));
          check('欺诈自动触发并交换中央块',s.log.some(l=>/使用欺诈/.test(l))&&s.log.some(l=>/欺诈交换/.test(l)),JSON.stringify(s.log.slice(0,8)));
          check('欺诈标记已使用',s.sharkCards.some(t=>/欺诈/.test(t)&&/已使用/.test(t)),JSON.stringify(s.sharkCards));
        });
      }else if(SHARK==='hostile-purchase'){
        await step('自然开局与第一鲨鱼回合',async()=>{
          check('自然手牌含固定实体',['octopus-O1-5','octopus-O1-2','octopus-O1-1','octopus-O1-4'].every(id=>initial.handIds.includes(id)),JSON.stringify(initial.handIds));
          await discardById('octopus-O1-5');await discardById('octopus-O1-2');
          await sharkMove('cur-18');
          await endEnergy();await page.click('#viewOctopus','章鱼视角');
        });
        await step('第二鲨鱼回合购买真实S3-3并立即触发',async()=>{
          await discardById('octopus-O1-1');await discardById('octopus-O1-4');
          await sharkMove('cur-12');
          const before=await page.snap();
          check('市场有真实敌视且费用10',before.builder.some(b=>b.text.startsWith('购买 敌视')&&/费用 10/.test(b.text)),JSON.stringify(before.builder.map(b=>b.text)));
          const bought=await buy('购买 敌视');
          check('购入真实敌视（水流骰）',bought.sharkCards.some(t=>/敌视/.test(t)&&/水流骰/.test(t)),JSON.stringify(bought.sharkCards));
          check('供应水流骰8→7',/供应骰：青 7／黄 7／红 9/.test(bought.status),bought.status);
          check('敌视立即随机废弃对峙对',bought.log.some(l=>/敌视：随机翻出并废弃章鱼/.test(l)),JSON.stringify(bought.log.slice(0,8)));
          check('敌视标记已使用',bought.sharkCards.some(t=>/敌视/.test(t)&&/已使用/.test(t)),JSON.stringify(bought.sharkCards));
          check('市场补入新顶矫健',bought.builderCards.some(t=>/矫健/.test(t)),JSON.stringify(bought.builderCards));
          await endEnergy();await page.click('#viewOctopus','章鱼视角');
        });
      }else throw Error(`未知鲨鱼自然 case ${SHARK}`);
    }else if(SHARK){
      await step('真实浏览器：同节点放置优先命中且可完成，移动有独立入口',async()=>{
        const info=await cdp.evaluate(`(()=>{const el=window.__e2e.target('在 cur-16 放置水流');if(!el)return null;const r=el.getBoundingClientRect();const x=r.x+r.width/2,y=r.y+r.height/2;const hit=document.elementFromPoint(x,y);return {x,y,hit:hit?.getAttribute('aria-label')??hit?.textContent??'',target:el.getAttribute('aria-label')};})()`);
        check('放置目标存在',Boolean(info),JSON.stringify(info));
        check('elementFromPoint 返回放置目标',String(info.hit).startsWith('在 cur-16 放置水流'),JSON.stringify(info));
        const move=(await page.snap()).actions.find(a=>a.text==='移动到 cur-16');
        check('移动有独立 actions 入口',Boolean(move),JSON.stringify((await page.snap()).actions));
        if(move){await page.click('#actions',move.text);check('移动入口打开路线选择',(await page.snap()).actions.some(a=>a.text.startsWith('确认路线：')));await page.click('#actions','取消选择');}
        await page.click('target','在 cur-16 放置水流');
        const choice=(await page.snap()).actions.find(a=>/^放置 .*水流到 cur-16/.test(a.text));
        check('点击放置目标进入骰子选择',Boolean(choice),JSON.stringify((await page.snap()).actions));
        if(choice)await page.click('#actions',choice.text);
        check('放置实际完成',(await page.snap()).log.some(l=>/在 cur-16 放置水流骰/.test(l)),JSON.stringify((await page.snap()).log.slice(0,6)));
      });
    }else if(OCTO){
      const {id,name}=OCTO_CASES[OCTO];
      const cardLabel=async()=>{const s=await page.snap();const label=s.builder.map(b=>b.text).find(t=>/^学习 .+（/.test(t));if(!label)throw Error(`没有可学习卡按钮：${JSON.stringify(s.builder)}`);return label;};
      const payMany=async n=>{for(let i=0;i<n;i++){const s=await page.snap();const label=s.builder.map(b=>b.text).find(t=>t.startsWith('揭示 '));if(!label)throw Error('缺少费用揭示按钮');await page.click('#builder',label);}};
      const learnOne=async()=>{await page.click('#builder','学习 1 项');await page.click('#builder','1 张卡');await page.click('#builder',await cardLabel());await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');};
      await step(`自然市场学习 ${name}`,async()=>{
        await page.click('#actions','打出 快速学习');await page.clickWith('#builder','揭示 中央暴露区','prefix');
        await page.click('#builder','学习 1 项');await page.click('#builder','1 张卡');await page.clickWith('#builder',`学习 ${name}`,'prefix');await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
        check('真实实体入公开弃牌',(await page.snap()).publicPiles.some(p=>p.pile==='discard'&&p.text.includes(id)));
        await page.click('#actions','继续学习');await page.clickWith('#builder','（move 牌堆','includes');await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
        await page.clickWith('#actions',`置顶 ${name}`,'prefix');await page.click('#actions','确认置顶');await page.clickWith('#actions','抽牌至手牌上限','prefix');
        check('自然抽到同一实体',(await page.snap()).handIds.includes(id));
      });
      await step(`正常鲨鱼回合后使用 ${name}`,async()=>{
        await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');await page.clickWith('#actions','抽','prefix');await page.click('#actions','掷出已抽骰子');
        const move=(await page.snap()).targets.find(t=>t.startsWith('移动到 '));if(!move)throw Error('缺少鲨鱼移动目标');
        await page.click('target',move);await page.clickWith('#actions','确认路线：','prefix');await page.click('#actions','结束鲨鱼回合');await page.clickWith('#actions','结束 ENERGY','prefix');await page.click('#actions','确认结束 ENERGY');await page.click('#viewOctopus','章鱼视角');
        await page.click('#actions',`打出 ${name}`);
        if(OCTO==='o31'){
          await page.clickWith('#builder','（隐藏陷阱）','includes');
          await page.click('#actions','确认打出');
          const first=await page.snap();check('揭示陷阱后进入任意交换',first.actions.some(a=>a.text.startsWith('交换陷阱与')));
          await page.clickWith('#actions','交换陷阱与','prefix');await page.click('#actions','确认牌效后续');
          check('陷阱揭示与交换记录',(await page.snap()).log.some(l=>/揭示 .* 的陷阱/.test(l)));
        }else if(OCTO==='o27'){
          await payMany(1);
          await page.click('#builder','学习 1 项');await page.click('#builder','1 个方块');
          const gain=(await page.snap()).builder.map(b=>b.text).find(t=>t.startsWith('获得 '));if(!gain)throw Error('没有可学习方块');
          await page.click('#builder',gain);
          const zone=(await page.snap()).builder.map(b=>b.text).find(t=>t.includes('暴露区'));if(!zone)throw Error('没有交换位');
          await page.click('#builder',zone);await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
          await page.click('#actions','继续学习');await page.click('#builder',await cardLabel());await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
          const hide=(await page.snap()).actions.find(a=>a.text.startsWith('隐藏本次所得'));if(!hide)throw Error('足智多谋应可隐藏本次所得块');
          await page.click('#actions',hide.text);await page.click('#actions','确认牌效后续');
        }else if(OCTO==='o26skip'){
          await payMany(2);await learnOne();await page.click('#actions','继续学习');await page.click('#builder',await cardLabel());await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
          check('敏锐感官可显式跳过入手',(await page.snap()).actions.some(a=>a.text==='跳过加入手牌'));
          await page.click('#actions','跳过加入手牌');await page.click('#actions','确认牌效后续');
        }else if(OCTO==='o26eat'){
          await payMany(2);
          await page.click('#builder','学习 1 项');await page.click('#builder','1 张卡');
          const eat=(await page.snap()).builder.map(b=>b.text).find(t=>t.includes('+ 配套食物方块'));if(!eat)throw Error('没有可学Eat牌');
          await page.click('#builder',eat);
          const ex=(await page.snap()).builder.map(b=>b.text).find(t=>t.includes('暴露区')||t.includes('海藻区·北'));if(!ex)throw Error('没有Eat交换位');
          await page.click('#builder',ex);await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
          await page.click('#actions','继续学习');await page.click('#builder',await cardLabel());await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
          const eatName=eat.match(/学习 (.+) \+/)?.[1];const s=await page.snap();check('Eat牌不进入入手候选',!s.actions.some(a=>a.text.includes('加入手牌：')&&a.text.includes(eatName??'__none__')));
          await page.click('#actions','跳过加入手牌');await page.click('#actions','确认牌效后续');
        }else if(OCTO==='o25simple'){
          await page.clickWith('#builder','揭示 海藻区·东','prefix');await learnOne();
          check('非陷阱费用应只Learn1',!(await page.snap()).actions.some(a=>a.text==='继续学习'));
        }else if(OCTO==='o28trash'){
          await payMany(2);await learnOne();
          for(let i=0;i<2;i++){await page.click('#actions','继续学习');await page.click('#builder',await cardLabel());await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');}
          const trash=(await page.snap()).actions.find(a=>a.text.startsWith('废弃')&&!a.text.includes('跳过'));if(!trash)throw Error('诡计多端应提供真实废弃');
          await page.click('#actions',trash.text);await page.click('#actions','确认牌效后续');
          check('废弃实体进入公开区',(await page.snap()).publicPiles.some(p=>p.pile==='trash'&&p.text!=='废弃区：无'));
        }else{
          if(OCTO==='o25')await page.clickWith('#builder','揭示 海藻区·北','prefix');else await payMany(OCTO==='o33'?3:2);
          if(OCTO==='o25'||OCTO==='o28'||OCTO==='o26'){
            await learnOne();
            if(OCTO==='o25'||OCTO==='o28'){for(let i=0;i<2;i++){await page.click('#actions','继续学习');await page.click('#builder',await cardLabel());await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');}}
            else{await page.click('#actions','继续学习');await page.click('#builder',await cardLabel());await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');}
          }
          if(OCTO==='o26'){
            const s=await page.snap();check('敏锐感官提供本次非Eat牌入手',s.actions.some(a=>a.text.startsWith('加入手牌：')));
            await page.clickWith('#actions','加入手牌：','prefix');await page.click('#actions','确认牌效后续');
          }else if(OCTO==='o28'){
            check('诡计多端提供废弃或跳过',(await page.snap()).actions.some(a=>a.text==='跳过废弃'));
            await page.click('#actions','跳过废弃');await page.click('#actions','确认牌效后续');
          }else if(OCTO==='o32'){
            await page.clickWith('#builder','选择 ','prefix');await page.click('#builder','确认交换选择');await page.click('#actions','确认交换');
            const s=await page.snap();check('第二次交换成为待续',s.actions.some(a=>a.text.startsWith('交换 ')));
            await page.clickWith('#actions','交换 ','prefix');await page.click('#actions','确认牌效后续');
          }else if(OCTO==='o33'||OCTO==='o34'){
            await page.clickWith('#builder','混洗 ','prefix');await page.clickWith('#builder','混洗 ','prefix');
            await page.click('#builder','确认混洗选择');await page.click('#actions','确认打出');
            for(let i=0;i<3;i++){await page.click('#actions','盲抽一个方块');await page.click('#actions','确认混洗步骤');await page.click('#viewShark','鲨鱼视角');const place=(await page.snap()).actions.find(a=>a.text.startsWith('放回 '));if(!place)throw Error('缺少三块混洗空位');await page.click('#actions',place.text);await page.click('#actions','确认混洗步骤');if(i<2)await page.click('#viewOctopus','章鱼视角');}
            await page.click('#viewOctopus','章鱼视角');
            if(OCTO==='o33')check('墨汁云雾三块入袋',(await page.snap()).log.some(l=>/3 个隐藏方块入袋/.test(l)));
            if(OCTO==='o34')check('铤而走险三块入袋',(await page.snap()).log.some(l=>/3 个隐藏方块入袋/.test(l)));
          }
        }
        check('完整效果后剩余1行动',/剩余行动：1/.test((await page.snap()).status));
        const discard=(await page.snap()).actions.find(a=>a.text.startsWith('弃掉 '));if(!discard)throw Error('缺少正常第二行动');
        await page.click('#actions',discard.text);await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');
        await page.click('#actions','结束章鱼回合');check('正常进入下一鲨鱼回合',/第 4 回合.*鲨鱼抽骰/.test((await page.snap()).phase));
      });
    }else if(B6==='shadow-zero'){
      await step('B6零目标自然学习遁入暗影并抽回',async()=>{
        await page.click('#actions','打出 快速学习');await page.clickWith('#builder','揭示 中央暴露区','prefix');
        await page.click('#builder','学习 1 项');await page.click('#builder','1 张卡');await page.clickWith('#builder','学习 遁入暗影','prefix');await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
        await page.click('#actions','继续学习');await page.clickWith('#builder','（move 牌堆','includes');await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
        await page.clickWith('#actions','置顶 遁入暗影','prefix');await page.click('#actions','确认置顶');await page.clickWith('#actions','抽牌至手牌上限','prefix');
        check('自然抽到遁入暗影',(await page.snap()).handIds.includes('octopus-O2-3'));
      });
      await step('B6零目标正常鲨鱼回合',async()=>{
        await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');await page.clickWith('#actions','抽','prefix');await page.click('#actions','掷出已抽骰子');
        await page.click('target','移动到 cur-18');await page.clickWith('#actions','确认路线：','prefix');await page.click('#actions','结束鲨鱼回合');await page.clickWith('#actions','结束 ENERGY','prefix');await page.click('#actions','确认结束 ENERGY');await page.click('#viewOctopus','章鱼视角');
        check('自然进入第三回合',/第 3 回合.*章鱼行动/.test((await page.snap()).phase));
      });
      await step('B6藏掉唯一揭示块后零目标不可出',async()=>{
        check('一目标时遁入暗影不可出',!(await page.snap()).actions.some(a=>a.text==='打出 遁入暗影'));
        await page.click('#actions button[data-physical-id="octopus-O1-7"]','打出 融入环境');
        await page.clickWith('#builder','中央暴露区','includes');await page.click('#actions','确认打出');
        await page.click('#actions','跳过交换');await page.click('#actions','确认牌效后续');
        const s=await page.snap();check('零目标时遁入暗影不可出',!s.actions.some(a=>a.text==='打出 遁入暗影'));
        check('零目标仍可弃掉该牌',s.actions.some(a=>a.text.startsWith('弃掉 遁入暗影')));
        const discard=s.actions.find(a=>a.text.startsWith('弃掉 遁入暗影'));
        await page.click('#actions',discard.text);await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');
        await page.click('#actions','结束章鱼回合');const end=await page.snap();
        check('零目标正常进入下一鲨鱼回合',/第 4 回合.*鲨鱼抽骰/.test(end.phase));
        const discardText=end.publicPiles.find(p=>p.pile==='discard')?.text??'',trash=end.publicPiles.find(p=>p.pile==='trash')?.text??'';
        check('未打出实体只进一次弃牌',discardText.split('octopus-O2-3').length-1===1&&!trash.includes('octopus-O2-3'));
        check('零目标未进入混洗',!end.log.some(l=>/盲抽一个方块|混洗进行中/.test(l)));
      });
    }else if(B6){
      await step('B6自然学习遁入暗影并抽回',async()=>{
        await page.click('#actions','打出 快速学习');await page.clickWith('#builder','揭示 中央暴露区','prefix');
        await page.click('#builder','学习 1 项');await page.click('#builder','1 张卡');await page.clickWith('#builder','学习 遁入暗影','prefix');await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
        check('真实实体入公开弃牌',(await page.snap()).publicPiles.some(p=>p.pile==='discard'&&p.text.includes('octopus-O2-3')));
        await page.click('#actions','继续学习');await page.clickWith('#builder','（move 牌堆','includes');await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
        await page.clickWith('#actions','置顶 遁入暗影','prefix');await page.click('#actions','确认置顶');await page.clickWith('#actions','抽牌至手牌上限','prefix');
        const s=await page.snap();check('自然抽到同一实体',s.handIds.includes('octopus-O2-3'));
      });
      await step('B6正常鲨鱼回合',async()=>{
        await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');await page.clickWith('#actions','抽','prefix');await page.click('#actions','掷出已抽骰子');
        await page.click('target','移动到 cur-17');await page.clickWith('#actions','确认路线：','prefix');await page.click('#actions','结束鲨鱼回合');await page.clickWith('#actions','结束 ENERGY','prefix');await page.click('#actions','确认结束 ENERGY');await page.click('#viewOctopus','章鱼视角');
        check('自然进入第三回合',/第 3 回合.*章鱼行动/.test((await page.snap()).phase));
      });
      await step('B6一目标不可出，揭示第二块后可出',async()=>{
        const before=await page.snap();check('仅一个已揭示块时不可出',!before.actions.some(a=>a.text==='打出 遁入暗影'));
        check('灵活躲避自然在手',before.handIds.includes('octopus-O1-3'));
        await page.click('#actions button[data-physical-id="octopus-O1-3"]','打出 灵活躲避');
        await page.clickWith('#builder','揭示 海藻区·北','prefix');
        await page.clickWith('#builder','选择 中央暴露区 ↔ 海藻区·北','prefix');
        await page.click('#builder','确认交换选择');await page.click('#actions','确认交换');
        const after=await page.snap();check('两个已揭示块后可出',after.actions.some(a=>a.text==='打出 遁入暗影'));
      });
      await step('B6藏两块后两次盲抽与鲨鱼放回',async()=>{
        await page.click('#actions','打出 遁入暗影');
        await page.clickWith('#builder','隐藏 ','prefix');await page.clickWith('#builder','隐藏 ','prefix');
        await page.click('#builder','确认隐藏选择');await page.click('#actions','确认打出');
        check('进入混洗而非普通后续',/混洗进行中/.test((await page.snap()).status));
        for(let i=0;i<2;i++){
          await page.click('#actions','盲抽一个方块');await page.click('#actions','确认混洗步骤');
          await page.click('#viewShark','鲨鱼视角');
          const place=(await page.snap()).actions.find(a=>a.text.startsWith('放回 '));if(!place)throw Error('缺少鲨鱼放回空位');
          await page.click('#actions',place.text);await page.click('#actions','确认混洗步骤');
          if(i===0)await page.click('#viewOctopus','章鱼视角');
        }
        await page.click('#viewOctopus','章鱼视角');
        const s=await page.snap();check('两次行动已结束且混洗收尾',/两次行动已结束/.test(s.status));
        check('来源暂未进入弃牌',!s.publicPiles.find(p=>p.pile==='discard')?.text.includes('octopus-O2-3'));
      });
      await step('B6正常结束回合且来源只进一次弃牌',async()=>{
        await page.click('#actions','结束章鱼回合');const s=await page.snap();
        check('正常进入下一鲨鱼回合',/第 4 回合.*鲨鱼抽骰/.test(s.phase));
        const discard=s.publicPiles.find(p=>p.pile==='discard')?.text??'',trash=s.publicPiles.find(p=>p.pile==='trash')?.text??'';
        check('来源回合末只进一次弃牌',discard.split('octopus-O2-3').length-1===1&&!trash.includes('octopus-O2-3'));
        check('日志记录两次鲨鱼指定空位',s.log.filter(l=>/鲨鱼指定 .* 放回一块隐藏方块/.test(l)).length===2);
      });
    }else if(B5==='hide-kelp'||B5==='hide-kelp-zero'){
      const zero=B5==='hide-kelp-zero',payZone=zero?'中央暴露区':'海藻区·北';
      await step('B5隐入海藻自然市场学习并抽回',async()=>{
        await page.click('#actions','打出 快速学习');await page.clickWith('#builder',`揭示 ${payZone}`,'prefix');
        await page.click('#builder','学习 1 项');await page.click('#builder','1 张卡');await page.clickWith('#builder','学习 隐入海藻','prefix');await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
        check('真实实体入公开弃牌',(await page.snap()).publicPiles.some(p=>p.pile==='discard'&&p.text.includes('octopus-O2-1')));
        await page.click('#actions','继续学习');await page.clickWith('#builder','（move 牌堆','includes');await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
        await page.clickWith('#actions','置顶 隐入海藻','prefix');await page.click('#actions','确认置顶');await page.clickWith('#actions','抽牌至手牌上限','prefix');
        const s=await page.snap();check('自然抽到同一实体',s.handIds.includes('octopus-O2-1'));
        if(!zero)check('支付揭示海藻区方块',s.log.some(l=>/支付费用：揭示 kelp-n/.test(l)));
      });
      await step('B5隐入海藻正常鲨鱼回合',async()=>{
        await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');await page.clickWith('#actions','抽','prefix');await page.click('#actions','掷出已抽骰子');
        await page.click('target','移动到 cur-19');await page.clickWith('#actions','确认路线：','prefix');await page.click('#actions','结束鲨鱼回合');await page.clickWith('#actions','结束 ENERGY','prefix');await page.click('#actions','确认结束 ENERGY');await page.click('#viewOctopus','章鱼视角');
        check('自然进入第三回合',/第 3 回合.*章鱼行动/.test((await page.snap()).phase));
      });
      await step('B5隐入海藻零目标不出牌或全隐藏后自废弃',async()=>{
        const before=await page.snap();
        const play=before.actions.find(a=>a.text==='打出 隐入海藻');
        if(zero){
          check('零目标界面不提供出牌',!play);
          check('零目标仍可正常弃牌',before.actions.some(a=>a.text.startsWith('弃掉 隐入海藻')));
          const discard=before.actions.find(a=>a.text.startsWith('弃掉 隐入海藻'));
          await page.click('#actions',discard.text);await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');
          const second=(await page.snap()).actions.find(a=>a.text.startsWith('弃掉 '));if(!second)throw Error('零目标路径缺第二行动');
          await page.click('#actions',second.text);await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');
        }else{
          check('有目标时提供出牌',Boolean(play));
          await page.click('#actions','打出 隐入海藻');await page.click('#actions','确认打出');
          const s=await page.snap();
          check('隐藏海藻区方块',s.log.some(l=>/^隐藏 kelp-n 的方块/.test(l)));
          check('来源实体入公开废弃',s.publicPiles.some(p=>p.pile==='trash'&&p.text.includes('octopus-O2-1')));
          check('来源已离手',!s.handIds.includes('octopus-O2-1'));
          check('无额外后续且剩1行动',/剩余行动：1/.test(s.status)&&!s.actions.some(a=>a.text.includes('跳过')));
          const discard=s.actions.find(a=>a.text.startsWith('弃掉 '));if(!discard)throw Error('没有正常第二行动');
          await page.click('#actions',discard.text);await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');
        }
        await page.click('#actions','结束章鱼回合');
        const end=await page.snap();
        check('正常进入下一鲨鱼回合',/第 4 回合.*鲨鱼抽骰/.test(end.phase));
        if(!zero){
          const trash=end.publicPiles.find(p=>p.pile==='trash')?.text??'';
          const discard=end.publicPiles.find(p=>p.pile==='discard')?.text??'';
          check('回合末不重复进入弃牌',trash.split('octopus-O2-1').length-1===1&&!discard.includes('octopus-O2-1'));
        }
      });
    }else if(B5){
      const trash=B5.startsWith('trash'),skip=B5.endsWith('skip'),id=trash?'octopus-O2-2':'octopus-O2-4',name=trash?'光线把戏':'眼皮底下',dest=trash?'cur-19':'cur-17';
      await step('B5自然市场学习真实实体并抽回',async()=>{
        await page.click('#actions','打出 快速学习');await page.clickWith('#builder','揭示 中央暴露区','prefix');
        await page.click('#builder','学习 1 项');await page.click('#builder','1 张卡');await page.clickWith('#builder',`学习 ${name}`,'prefix');await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
        check('市场所得真实实体入弃牌',(await page.snap()).publicPiles.some(p=>p.pile==='discard'&&p.text.includes(id)));
        await page.click('#actions','继续学习');await page.clickWith('#builder','（move 牌堆','includes');await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
        await page.clickWith('#actions',`置顶 ${name}`,'prefix');await page.click('#actions','确认置顶');await page.clickWith('#actions','抽牌至手牌上限');
        check('抽到同一实体',(await page.snap()).handIds.includes(id));
      });
      await step('B5正常鲨鱼回合',async()=>{
        await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');await page.clickWith('#actions','抽','prefix');await page.click('#actions','掷出已抽骰子');
        await page.click('target',`移动到 ${dest}`);await page.clickWith('#actions','确认路线：','prefix');await page.click('#actions','结束鲨鱼回合');await page.clickWith('#actions','结束 ENERGY','prefix');await page.click('#actions','确认结束 ENERGY');await page.click('#viewOctopus','章鱼视角');
        check('自然进入第三回合',/第 3 回合.*章鱼行动/.test((await page.snap()).phase));
      });
      await step('B5隐藏及后续选择',async()=>{
        if(trash){await page.click('#actions button[data-physical-id="octopus-O1-3"]','打出 灵活躲避');await page.clickWith('#builder','揭示 海藻区·北','prefix');await page.clickWith('#builder','选择 中央暴露区 ↔ 海藻区·北','prefix');await page.click('#builder','确认交换选择');await page.click('#actions','确认交换');}
        await page.click(`#actions button[data-physical-id="${id}"]`,`打出 ${name}`);await page.clickWith('#builder','隐藏 中央','prefix');
        if(trash)await page.clickWith('#builder','隐藏 海藻区·北','prefix');
        await page.click('#builder','确认隐藏选择');await page.click('#actions','确认打出');
        const before=await page.snap();check('后续阶段阻断其他行动',!before.actions.some(a=>a.text.startsWith('抽牌至手牌')));
        const label=skip?(trash?'跳过废弃':'跳过抽牌'):trash?'废弃手牌：隐藏伪装':'抽取 1 张牌';
        await page.clickWith('#actions',label,'prefix');await page.click('#actions','取消选择');check('取消草稿不撤销已提交隐藏',Boolean(await page.text('#actions',label,'prefix')));
        await page.click('#viewShark','鲨鱼视角');check('鲨鱼看不到后续候选',(await page.snap()).actions.length===0&&(await page.snap()).hand.length===0);await page.click('#viewOctopus','章鱼视角');
        const beforeCount=(await page.snap()).hand.length;await page.clickWith('#actions',label,'prefix');await page.click('#actions','确认牌效后续');
        const done=await page.snap();check('后续不重复扣行动',trash?/两次行动已结束/.test(done.status):/剩余行动：1/.test(done.status));
        if(!trash&&!skip)check('恰好抽一张',done.hand.length===beforeCount+1);
        if(trash&&!skip)check('真实废弃公开',done.publicPiles.some(p=>p.pile==='trash'&&p.text.includes('octopus-O1-2')));
      });
      await step('B5后续完成并正常继续',async()=>{
        if(!trash){const discard=(await page.snap()).actions.find(a=>a.text.startsWith('弃掉 '));if(!discard)throw Error('没有正常行动');await page.click('#actions',discard.text);await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');}
        await page.click('#actions','结束章鱼回合');check('正常进入下一鲨鱼回合',/第 4 回合.*鲨鱼抽骰/.test((await page.snap()).phase));
      });
    }else if(B4==='four-food'){
      const names={'octopus-O1-5':'快速学习','octopus-O1-6':'全新战术','octopus-O3-5':'南非龙虾','octopus-O3-6':'海螺','octopus-O3-7':'南非鲍鱼','octopus-O3-8':'红黄道蟹'};
      const zones={'center':'中央暴露区','kelp-n':'海藻区·北','kelp-e':'海藻区·东','kelp-s':'海藻区·南','kelp-w':'海藻区·西','rock-nw':'岩礁区·西北','rock-ne':'岩礁区·东北','rock-se':'岩礁区·东南','rock-sw':'岩礁区·西南'};
      const clickPlay=async id=>page.click(`#actions button[data-physical-id="${id}"]`,`打出 ${names[id]}`);
      const learn=async({card,food,pay,exchange,fast})=>{
        await clickPlay(card);await page.clickWith('#builder',`揭示 ${zones[pay]}`,'prefix');
        await page.click('#builder','学习 1 项');await page.click('#builder','1 张卡');
        await page.clickWith('#builder',`学习 ${names[food]} + 配套食物方块`,'prefix');await page.clickWith('#builder',zones[exchange],'prefix');
        await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
        check(`真实学习 ${food}`,(await page.snap()).publicPiles.some(p=>p.pile==='discard'&&p.text.includes(food)));
        if(fast){await page.click('#actions','继续学习');await page.clickWith('#builder','（move 牌堆','includes');await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');await page.clickWith('#actions',`置顶 ${names[food]}`,'prefix');await page.click('#actions','确认置顶');}
        else{await page.click('#actions','跳过废弃');await page.click('#actions','确认牌效后续');}
      };
      const draw=async()=>page.clickWith('#actions','抽牌至手牌上限','prefix');
      const eat=async(id,zone)=>{check(`${id}进食前真实在手`, (await page.snap()).handIds.includes(id));await clickPlay(id);await page.clickWith('#builder',zones[zone],'includes');await page.click('#actions','确认打出');check(`${id}真实进入废弃`, (await page.snap()).publicPiles.some(p=>p.pile==='trash'&&p.text.includes(id)));};
      const discard=async id=>{
        const info=await cdp.evaluate(`(()=>{const cards=[...document.querySelectorAll('#hand .card')],card=cards.find(x=>x.dataset.physicalId===${JSON.stringify(id)});if(!card)return null;const name=card.querySelector('strong').textContent;const ordinal=cards.filter(x=>x.querySelector('strong')?.textContent===name).indexOf(card);const buttons=[...document.querySelectorAll('#actions button')];const matches=buttons.filter(b=>b.textContent.startsWith('弃掉 '+name+'（'));const target=matches[ordinal];return target?{name,index:buttons.indexOf(target)+1}:null})()`);
        if(!info)throw Error(`手牌没有指定弃牌实体 ${id}`);
        await page.click(`#actions button:nth-child(${info.index})`,`弃掉 ${info.name}（可选隐藏）`);await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');
        check(`${id}弃牌进入公开区`,(await page.snap()).publicPiles.some(p=>p.pile==='discard'&&p.text.includes(id)));
      };
      const finishEnergy=async()=>{
        for(let i=0;i<20;i++){
          const snap=await page.snap();
          const end=snap.actions.find(a=>a.text.startsWith('结束 ENERGY')||a.text.startsWith('没有买得起的鲨鱼牌'));
          if(end){await page.click('#actions',end.text);const confirm=(await page.snap()).actions.find(a=>a.text==='确认结束 ENERGY');if(confirm)await page.click('#actions','确认结束 ENERGY');return;}
          const buy=snap.builder.find(b=>b.text.startsWith('购买 '));
          if(buy){await page.click('#builder',buy.text);const confirm=(await page.snap()).actions.find(a=>a.text==='确认购买鲨鱼牌');if(confirm)await page.click('#actions','确认购买鲨鱼牌');continue;}
          throw Error(`ENERGY没有可结束或可购买动作：${JSON.stringify({actions:snap.actions,builder:snap.builder})}`);
        }
        throw Error('ENERGY循环未结束');
      };
      const sharkMove=async dest=>{
        await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');
        check(`鲨鱼抽骰 ${dest}`,/鲨鱼抽骰.*当前操作方：鲨鱼/.test((await page.snap()).phase));
        await page.clickWith('#actions','抽','prefix');await page.click('#actions','掷出已抽骰子');
        await page.click('target',`移动到 ${dest}`);await page.clickWith('#actions','确认路线：','prefix');
        if((await page.snap()).actions.some(a=>a.text.startsWith('结束回合并选择'))){
          await page.clickWith('#actions','结束回合并选择','prefix');await page.clickWith('#builder','选择 ','prefix');await page.clickWith('#actions','确认：','prefix');await page.click('#actions','确认储能分配');
        }else await page.click('#actions','结束鲨鱼回合');
        await finishEnergy();await page.click('#viewOctopus','章鱼视角');
        check(`返回章鱼 ${dest}`,/章鱼行动.*当前操作方：章鱼/.test((await page.snap()).phase));
      };
      // seed 9 的合法自然轨迹：16 位鲨鱼移动 + 章鱼学/食/弃/抽；食物块放在章鱼相邻的真实区块。
      const plan=[
        {move:null,octopus:[{kind:'learn',card:'octopus-O1-5',food:'octopus-O3-7',pay:'kelp-n',exchange:'kelp-n',fast:true},{kind:'draw'}]},
        {move:'cur-17',octopus:[{kind:'eat',id:'octopus-O3-7',zone:'kelp-n'},{kind:'learn',card:'octopus-O1-6',food:'octopus-O3-8',pay:'kelp-e',exchange:'kelp-n',fast:false}]},
        {move:'cur-8',octopus:[{kind:'draw'},{kind:'discard',id:'octopus-O1-8'}]},
        {move:'cur-18',octopus:[{kind:'draw'},{kind:'discard',id:'octopus-O1-2'}]},
        {move:'cur-12',octopus:[{kind:'draw'},{kind:'discard',id:'octopus-O1-3'}]},
        {move:'cur-19',octopus:[{kind:'draw'},{kind:'learn',card:'octopus-O1-5',food:'octopus-O3-5',pay:'kelp-s',exchange:'kelp-e',fast:true}]},
        {move:'cur-0',octopus:[{kind:'draw'},{kind:'eat',id:'octopus-O3-5',zone:'kelp-e'}]},
        {move:'cur-16',octopus:[{kind:'draw'},{kind:'discard',id:'octopus-O1-1'}]},
        {move:'cur-4',octopus:[{kind:'draw'},{kind:'discard',id:'octopus-O1-7'}]},
        {move:'cur-17',octopus:[{kind:'draw'},{kind:'discard',id:'octopus-O1-4'}]},
        {move:'cur-8',octopus:[{kind:'draw'},{kind:'learn',card:'octopus-O1-6',food:'octopus-O3-6',pay:'kelp-w',exchange:'kelp-e',fast:false}]},
        {move:'cur-18',octopus:[{kind:'draw'},{kind:'eat',id:'octopus-O3-8',zone:'kelp-n'}]},
        {move:'cur-12',octopus:[{kind:'draw'},{kind:'discard',id:'octopus-O1-8'}]},
        {move:'cur-19',octopus:[{kind:'draw'},{kind:'eat',id:'octopus-O3-6',zone:'kelp-e'}]},
      ];
      let finalAccounting;
      for(let turnIndex=0;turnIndex<plan.length;turnIndex+=1){
        const entry=plan[turnIndex];
        if(turnIndex>0)await step(`自然回合 ${entry.move}`,()=>sharkMove(entry.move));
        for(const action of entry.octopus){
          if(action.kind==='eat'&&action.id==='octopus-O3-6'&&!finalAccounting){
            finalAccounting=await cdp.evaluate(`(()=>{const b=document.getElementById('builder').textContent,h=document.getElementById('hand').textContent;return {market:[...b.matchAll(/(?:move|hide|learn|eat) (\\d+) 张/g)].map(x=>Number(x[1])),draw:Number(h.match(/抽牌堆：(\\d+) 张/)?.[1]??-1)};})()`);
            const s=await page.snap(),visible=[...s.handIds,...s.publicPiles.flatMap(p=>p.text.match(/octopus-O[123]-\d+/g)??[])];
            check('终局前公开区与手牌实体无重复',new Set(visible).size===visible.length);
            check('终局前四市场及实体区总计24',finalAccounting.market.length===4&&finalAccounting.market.reduce((a,b)=>a+b,0)+finalAccounting.draw+visible.length===24,JSON.stringify(finalAccounting));
          }
          if(action.kind==='eat')await step(`进食 ${action.id}`,()=>eat(action.id,action.zone));
          else if(action.kind==='learn')await step(`学习 ${action.food}`,()=>learn(action));
          else if(action.kind==='draw')await step('抽牌至手牌上限',()=>draw());
          else if(action.kind==='discard')await step(`弃牌 ${action.id}`,()=>discard(action.id));
          else throw Error(`未知计划动作 ${action.kind}`);
        }
      }
      await step('第四食物立即终局',async()=>{
        const s=await page.snap();check('第四食物后立即章鱼胜',/对局结束/.test(s.status)&&/octopus/.test(s.status));
        check('终局无任何后续行动',s.actions.length===0&&s.builder.length===0);
        const trash=s.publicPiles.find(p=>p.pile==='trash')?.text??'';
        for(const id of ['octopus-O3-5','octopus-O3-6','octopus-O3-7','octopus-O3-8'])check(`终局废弃实体 ${id}`,trash.includes(id));
        const visible=[...s.handIds,...s.publicPiles.flatMap(p=>p.text.match(/octopus-O[123]-\d+/g)??[])];
        check('终局公开区与手牌实体无重复',new Set(visible).size===visible.length);
        check('终局24实体数量守恒',finalAccounting.market.reduce((a,b)=>a+b,0)+finalAccounting.draw+visible.length===24);
        check('四食物全部入轨',s.log.some(l=>/Food Track 4\/4/.test(l)));
      });
    }else if(B4){
      const {id,name,effectName,zone,dest}=B4_CASES[B4];
      await step('B4从真实食物市场学习对应实体与方块',async()=>{
        check('自然开局快速学习在手',initial.handIds.includes('octopus-O1-5'));
        await page.click('#actions','打出 快速学习');await page.clickWith('#builder',`揭示 ${zone}`,'prefix');
        await page.click('#builder','学习 1 项');await page.click('#builder','1 张卡');
        await page.clickWith('#builder',`学习 ${name} + 配套食物方块`,'prefix');
        await page.clickWith('#builder',zone,'prefix');await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
        check('学习后真实实体公开入弃牌',(await page.snap()).publicPiles.some(p=>p.pile==='discard'&&p.text.includes(id)));
        await page.click('#actions','继续学习');await page.clickWith('#builder','（move 牌堆','includes');await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
        await page.clickWith('#actions',`置顶 ${name}`,'prefix');await page.click('#actions','确认置顶');await page.clickWith('#actions','抽牌至手牌上限');
        check('自然抽到同一食物实体',(await page.snap()).handIds.includes(id));
      });
      await step('B4正常鲨鱼回合后进食',async()=>{
        await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');await page.clickWith('#actions','抽','prefix');await page.click('#actions','掷出已抽骰子');
        await page.click('target',`移动到 ${dest}`);await page.clickWith('#actions','确认路线：','prefix');await page.click('#actions','结束鲨鱼回合');await page.clickWith('#actions','结束 ENERGY','prefix');await page.click('#actions','确认结束 ENERGY');await page.click('#viewOctopus','章鱼视角');
        await page.click(`#actions button[data-physical-id="${id}"]`,`打出 ${name}`);await page.clickWith('#builder',zone,'includes');await page.click('#actions','确认打出');
        const s=await page.snap();check('原实体真实入公开废弃区',s.publicPiles.some(p=>p.pile==='trash'&&p.text.includes(id)));
        check('进食后仍有一次章鱼行动',/剩余行动：1/.test(s.status));
      });
      await step('B4激活真实食物效果并继续',async()=>{
        if(B4==='lobster'){
          await page.clickWith('#actions','抽牌至手牌上限');await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');
          await page.clickWith('#actions','抽','prefix');await page.click('#actions','掷出已抽骰子');
          const target=(await page.snap()).targets.find(t=>t.startsWith('移动到 '));if(!target)throw Error('保存效果后缺正常移动目标');
          await page.click('target',target);await page.clickWith('#actions','确认路线：','prefix');
          if((await page.snap()).actions.some(a=>a.text.startsWith('结束回合并选择'))){
            await page.clickWith('#actions','结束回合并选择','prefix');await page.clickWith('#builder','选择 ','prefix');await page.clickWith('#actions','确认：','prefix');await page.click('#actions','确认储能分配');
          }else await page.click('#actions','结束鲨鱼回合');
          for(let i=0;i<20;i++){
            const s=await page.snap();
            const end=s.actions.find(a=>a.text.startsWith('结束 ENERGY')||a.text.startsWith('没有买得起的鲨鱼牌'));
            if(end){await page.click('#actions',end.text);const confirm=(await page.snap()).actions.find(a=>a.text==='确认结束 ENERGY');if(confirm)await page.click('#actions','确认结束 ENERGY');break;}
            const buy=s.builder.find(b=>b.text.startsWith('购买 '));
            if(buy){await page.click('#builder',buy.text);const confirm=(await page.snap()).actions.find(a=>a.text==='确认购买鲨鱼牌');if(confirm)await page.click('#actions','确认购买鲨鱼牌');continue;}
            throw Error(`B4 ENERGY 没有可结束或可购买动作：${JSON.stringify({actions:s.actions,builder:s.builder})}`);
          }
          await page.click('#viewOctopus','章鱼视角');
          check('保存效果至后续章鱼回合',/第 5 回合.*章鱼行动/.test((await page.snap()).phase));
        }
        if(B4==='snail'){
          await page.clickWith('#actions','海螺：开始搜索弃牌堆','prefix');await page.click('#actions','确认开始搜索');
          await page.click('#viewShark','鲨鱼视角');check('鲨鱼不可见海螺候选',(await page.snap()).builder.length===0&&(await page.snap()).hand.length===0);
          await page.click('#viewOctopus','章鱼视角');
          await page.clickWith('#builder','弃牌堆：','prefix');await page.click('#actions','确认取回');
        }else{
          await page.clickWith('#actions',`使用食物效果：${effectName}`,'prefix');
          if(B4==='abalone'){
            await page.click('#builder','学习 1 项');await page.click('#builder','1 张卡');await page.clickWith('#builder','（move 牌堆','includes');await page.click('#builder','完成学习选择');await page.click('#actions','确认南非鲍学习选择');
            await page.click('#actions','继续学习');await page.clickWith('#builder','（move 牌堆','includes');await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
            await page.click('#actions','结束学习');await page.click('#actions','确认结束学习');
          }else{await page.clickWith('#builder',`确认使用 ${effectName}`,'prefix');await page.clickWith('#actions',`确认使用 ${effectName}`,'prefix');}
        }
        check('食物效果不再可重复执行',!(await page.snap()).actions.some(a=>a.text.includes(`使用食物效果：${effectName}`)||a.text.startsWith('海螺：开始搜索')));
        check('不消耗章鱼行动',new RegExp(`剩余行动：${B4==='lobster'?2:1}`).test((await page.snap()).status));
        if(B4==='crab')check('红黄道蟹立即补至5',(await page.snap()).hand.length===5);
        if(B4==='lobster')check('龙虾隐藏揭示方块',(await page.snap()).log.some(l=>/^隐藏 .* 的方块/.test(l)));
        const discard=(await page.snap()).actions.find(a=>a.text.startsWith('弃掉 '));if(!discard)throw Error('效果后没有正常行动');
        await page.click('#actions',discard.text);await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');
        check('效果后实际继续章鱼行动',B4==='lobster'?/剩余行动：1/.test((await page.snap()).status):/两次行动已结束/.test((await page.snap()).status));
      });
    }else if(B3==='exhaustion'){
      if(exhaustionSeed176.length!==164||exhaustionUi176.length!==164)throw Error('seed176 固定轨迹长度不为164');
      const auditPath=`${PREFIX}-commands.jsonl`,milestones=new Map();
      await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:OUT_DIR});
      const exportMilestone=async index=>{
        const old=new Set(await readdir(OUT_DIR));await page.click('#saveExport','导出存档');
        let name;for(let i=0;i<100;i++){name=(await readdir(OUT_DIR)).find(n=>!old.has(n)&&n.startsWith('kelp-save-seed-176-')&&n.endsWith('.json'));if(name)break;await sleep(100);}
        if(!name)throw Error(`第${index}步存档导出失败`);
        const file=join(OUT_DIR,name),{state}=JSON.parse(await readFile(file,'utf8'));
        if(state.history.length!==index)throw Error(`第${index}步历史数 ${state.history.length} 不一致`);
        const facts={index,phase:state.phase,deck:state.shark.deck.length,market:state.shark.market.length,hunger:state.shark.hunger.length,energy:state.shark.storedEnergy.map(d=>d.value),file};
        milestones.set(index,facts);return facts;
      };
      const discardById=async id=>{
        const info=await cdp.evaluate(`(()=>{const cards=[...document.querySelectorAll('#hand .card')],card=cards.find(x=>x.dataset.physicalId===${JSON.stringify(id)});if(!card)return null;const name=card.querySelector('strong').textContent;const ordinal=cards.filter(x=>x.querySelector('strong')?.textContent===name).indexOf(card);const buttons=[...document.querySelectorAll('#actions button')];const matches=buttons.filter(b=>b.textContent.startsWith('弃掉 '+name+'（'));const target=matches[ordinal];return target?{name,index:buttons.indexOf(target)+1}:null})()`);
        if(!info)throw Error(`缺少手牌实体 ${id}`);
        await page.click(`#actions button:nth-child(${info.index})`,`弃掉 ${info.name}（可选隐藏）`);await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');
      };
      const act=async(c,ui)=>{
        const [label,diceLabels,value]=ui;
        const desired=c.type.startsWith('OCTOPUS_')||c.type==='END_OCTOPUS_TURN'?'章鱼':'鲨鱼';
        if(!(await page.snap()).phase.includes(`视角：${desired}`))await page.click(desired==='章鱼'?'#viewOctopus':'#viewShark',`${desired}视角`);
        switch(c.type){
          case 'OCTOPUS_DISCARD_HIDE':await discardById(c.cardUid);break;
          case 'OCTOPUS_DRAW':await page.clickWith('#actions','抽牌至手牌上限','prefix');break;
          case 'END_OCTOPUS_TURN':await page.click('#actions','结束章鱼回合');break;
          case 'DRAW_AND_ROLL':await page.clickWith('#actions','抽','prefix');if((await page.snap()).actions.some(a=>a.text==='确认抽骰'))await page.click('#actions','确认抽骰');break;
          case 'ROLL_DRAWN_DICE':await page.click('#actions','掷出已抽骰子');break;
          case 'PLACE_CURRENT':await page.click('#actions',`放置水流到 ${c.spaceId}`);await page.click('#actions',`放置 ${value} 点水流到 ${c.spaceId}`);break;
          case 'MOVE':{
            await page.click('#actions',`移动到 ${c.destination}`);
            const suffix=c.path.join(' → '),route=(await page.snap()).actions.find(a=>a.text.startsWith('确认路线：')&&a.text.endsWith(suffix));
            if(!route)throw Error(`缺少精确路线 ${c.destination} ${suffix}`);await page.click('#actions',route.text);break;
          }
          case 'END_SHARK_TURN':{
            const end=(await page.snap()).actions.find(a=>a.text.startsWith('结束鲨鱼回合')||a.text.startsWith('结束回合并选择'));if(!end)throw Error('缺少结束鲨鱼回合');await page.click('#actions',end.text);break;
          }
          case 'STORE_ENERGY_DICE':{
            for(const die of diceLabels)await page.click('#builder',`选择 ${die}`);
            await page.clickWith('#actions','确认：','prefix');await page.click('#actions','确认储能分配');break;
          }
          case 'SHARK_REFRESH_CARD':await page.click('#builder',label);await page.click('#actions','确认换牌');break;
          case 'SHARK_BUY_CARD':await page.click('#builder',label);await page.click('#actions','确认购买鲨鱼牌');break;
          case 'END_SHARK_ENERGY':await page.click('#actions',label);await page.click('#actions','确认结束 ENERGY');break;
          case 'SHARK_ADVENTURE':await page.click('#actions',label);await page.click('#actions','确认使用冒险');break;
          case 'SHARK_ADVENTURE_KEEP':await page.click('#actions',label);await page.click('#actions','确认冒险选择');break;
          case 'REROLL':{
            const option=(await page.snap()).actions.find(a=>a.text.startsWith(label)&&a.text.includes(`（${c.dieIds[0]}）`));if(!option)throw Error(`缺少重掷 ${c.dieIds[0]}`);await page.click('#actions',option.text);break;
          }
          case 'SHARK_RUTHLESS':case 'SHARK_HUNGRY':await page.click('#actions',label);await page.click('#actions','确认使用鲨鱼牌');break;
          case 'SHARK_RELENTLESS':{
            const options=(await page.snap()).actions.filter(a=>a.text.startsWith('使用 Relentless'));
            const option=options.find(a=>a.text.includes(c.cardId))??(options.length===1?options[0]:null);
            if(!option)throw Error(`缺少指定Relentless ${c.cardId}`);await page.click('#actions',option.text);
            for(const id of c.dieIds){const die=(await page.snap()).builder.find(b=>b.text.startsWith('选择 ')&&b.text.includes(`（${id}）`));if(!die)throw Error(`缺少Relentless骰 ${id}`);await page.click('#builder',die.text);}
            await page.click('#actions','确认骰子选择');await page.click('#actions','确认使用鲨鱼牌');break;
          }
          default:throw Error(`未支持的固定UI动作 ${c.type}`);
        }
      };
      for(let start=0;start<164;start+=8)await step(`资源边界自然动作 ${start+1}–${Math.min(start+8,164)}`,async()=>{
        for(let i=start;i<Math.min(start+8,164);i++){
          const c=exhaustionSeed176[i];await act(c,exhaustionUi176[i]);
          const s=await page.snap();await appendFile(auditPath,JSON.stringify({index:i+1,type:c.type,phase:s.phase,status:s.status,log:s.log})+'\n');
          if([140,141,142,151,161,162,163,164].includes(i+1))await exportMilestone(i+1);
        }
      });
      const m=i=>milestones.get(i),ongoing=i=>m(i).phase!=='gameover';
      check('第140步牌库耗尽但未终局',m(140).deck===0&&m(140).market===4&&m(140).hunger===5&&ongoing(140),JSON.stringify(m(140)));
      check('无补牌时市场逐次缩减且未终局',m(141).market===3&&m(142).market===2&&m(141).deck===0&&m(142).deck===0&&ongoing(141)&&ongoing(142),JSON.stringify([m(141),m(142)]));
      check('第28回合两骰12点选择保留',m(151).energy.length===2&&m(151).energy.reduce((a,b)=>a+b,0)===12&&m(151).hunger===6&&ongoing(151),JSON.stringify(m(151)));
      check('第30回合三骰18点与两次购买',m(161).energy.length===3&&m(161).energy.reduce((a,b)=>a+b,0)===18&&m(162).market===1&&ongoing(162),JSON.stringify([m(161),m(162)]));
      check('第163步牌库市场皆空饥饿6仍未终局',m(163).deck===0&&m(163).market===0&&m(163).hunger===6&&ongoing(163),JSON.stringify(m(163)));
      const final=await page.snap();check('第164步第七饥饿立即章鱼胜',m(164).hunger===7&&m(164).phase==='gameover'&&/octopus/.test(final.status)&&final.log.some(x=>/第 7 颗饥饿骰/.test(x)),JSON.stringify(m(164)));
      check('终局无后续行动',final.actions.length===0&&final.builder.length===0);
    }else if(B3==='save-reload'){
      const reload=async()=>{
        const previousOrigin=await cdp.evaluate('performance.timeOrigin');
        await cdp.send('Page.reload');
        await waitReady('刷新后',previousOrigin);
        await cdp.evaluate(PAGE_HELPERS);
      };
      await step('自然开局存档入口与草稿刷新',async()=>{
        check('页面提供导出',Boolean(await page.text('#saveExport','导出存档')));
        await page.clickWith('#actions','弃掉 快速学习','prefix');
        check('提交前已有草稿',Boolean((await page.snap()).selection));
        await reload();
        check('刷新清除未提交草稿',!(await page.snap()).actions.some(a=>a.text==='确认只弃牌'));
      });
      let beforeExport,exportFile;
      const upload=async file=>{
        await cdp.send('Page.setInterceptFileChooserDialog',{enabled:true});await page.click('#saveImport','导入存档');
        const doc=await cdp.send('DOM.getDocument');const node=await cdp.send('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'#saveFile'});
        await cdp.send('DOM.setFileInputFiles',{nodeId:node.nodeId,files:[file]});
      };
      await step('章鱼已提交行动刷新恢复及导出',async()=>{
        await page.clickWith('#actions','弃掉 快速学习','prefix');await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');
        beforeExport=await page.snap();await reload();const restored=await page.snap();
        check('章鱼行动及手牌刷新恢复',restored.phase===beforeExport.phase&&JSON.stringify(restored.handIds)===JSON.stringify(beforeExport.handIds)&&/剩余行动：1/.test(restored.status),JSON.stringify({before:beforeExport.phase,after:restored.phase,status:restored.status}));
        await saveCheckpoint('普通章鱼行动');
        await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:OUT_DIR});
        const old=new Set(await readdir(OUT_DIR));await page.click('#saveExport','导出存档');
        for(let i=0;i<100;i++){exportFile=(await readdir(OUT_DIR)).find(n=>!old.has(n)&&/^kelp-save-seed-10-.*\.json$/.test(n));if(exportFile)break;await sleep(100);}
        if(!exportFile)throw Error('未收到浏览器导出文件');
        check('真实浏览器导出自然局JSON',JSON.parse(await readFile(join(OUT_DIR,exportFile),'utf8')).state.seed===10,exportFile);
      });
      await step('自然导出文件导入恢复已提交状态',async()=>{
        const bad=`${PREFIX}-invalid.json`;await writeFile(bad,'{invalid',{flag:'wx'});
        await upload(bad);
        for(let i=0;i<100;i++){if((await page.snap()).saveNotice.includes('导入失败'))break;await sleep(100);}
        check('非法JSON导入拒绝且当前局不变',(await page.snap()).saveNotice.includes('导入失败')&&JSON.stringify((await page.snap()).handIds)===JSON.stringify(beforeExport.handIds));
        const oldSave=JSON.parse(await readFile(join(OUT_DIR,exportFile),'utf8'));oldSave.state.version='kelp-day-v15-graph-23';
        const oldFile=`${PREFIX}-old-version.json`;await writeFile(oldFile,JSON.stringify(oldSave),{flag:'wx'});
        await upload(oldFile);
        for(let i=0;i<100;i++){if((await page.snap()).saveNotice.includes('旧版存档'))break;await sleep(100);}
        check('旧版本导入明确拒绝且当前局不变',(await page.snap()).saveNotice.includes('旧版存档')&&JSON.stringify((await page.snap()).handIds)===JSON.stringify(beforeExport.handIds));
        await page.clickWith('#actions','弃掉 瞒天过海','prefix');await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');
        await upload(join(OUT_DIR,exportFile));
        for(let i=0;i<100;i++){if((await page.snap()).saveNotice.includes('已导入并恢复'))break;await sleep(100);}
        const s=await page.snap();
        check('导入恢复原自然手牌及行动',JSON.stringify(s.handIds)===JSON.stringify(beforeExport.handIds)&&/剩余行动：1/.test(s.status)&&s.saveNotice.includes('已导入并恢复'),JSON.stringify({hand:s.handIds,status:s.status,notice:s.saveNotice}));
        await reload();check('导入结果刷新持久化',JSON.stringify((await page.snap()).handIds)===JSON.stringify(beforeExport.handIds));
      });
      await step('鲨鱼待掷骰刷新恢复',async()=>{
        await page.clickWith('#actions','弃掉 瞒天过海','prefix');await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');
        await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');
        await page.clickWith('#actions','抽','prefix');
        const before=await page.snap();await reload();const after=await page.snap();
        check('鲨鱼已抽骰阶段刷新恢复',/鲨鱼掷前/.test(before.phase)&&after.phase===before.phase&&after.actions.some(a=>a.text==='掷出已抽骰子'),JSON.stringify({before:before.phase,after:after.phase}));
        await saveCheckpoint('普通鲨鱼掷前');
      });
      await step('打击已放待揭示阶段刷新恢复',async()=>{
        await page.click('#actions','掷出已抽骰子');await page.click('target','移动到 cur-17');await page.clickWith('#actions','确认路线：','prefix');
        const strike=(await page.snap()).targets.find(t=>/^打击骰 \d+ → 海藻区·东/.test(t));if(!strike)throw Error('没有东区打击目标');
        await page.click('target',strike);await page.clickWith('#actions',`打击骰 ${strike.match(/^打击骰 (\d+)/)[1]} → 海藻区·东`,'prefix');await page.click('#actions','确认放置');
        await page.click('#actions','结束放置并选择揭示');
        const before=await page.snap();await reload();const after=await page.snap();
        check('打击待揭示及目标恢复',/鲨鱼揭示/.test(after.phase)&&after.phase===before.phase&&after.targets.some(t=>t.startsWith('揭示 kelp-e')),JSON.stringify({before:before.phase,after:after.phase,targets:after.targets}));
        await saveCheckpoint('打击待揭示');
      });
      await step('单方暗选对峙刷新恢复后同色终局',async()=>{
        await page.click('target','揭示 kelp-e');await page.click('#actions','选择红色');await page.click('#viewOctopus','章鱼视角');
        const before=await page.snap();await reload();const after=await page.snap();
        check('对峙一方暗选恢复且章鱼仍须选择',/秘密对峙/.test(after.phase)&&after.phase===before.phase&&after.actions.some(a=>a.text==='选择红色'),JSON.stringify({before:before.phase,after:after.phase}));
        await saveCheckpoint('对峙单方暗选');
        await page.click('#actions','选择红色');const ended=await page.snap();await reload();const restored=await page.snap();
        check('对峙终局刷新恢复',/shark/.test(ended.status)&&restored.phase===ended.phase&&/shark/.test(restored.status)&&restored.actions.length===0&&restored.builder.length===0,JSON.stringify({ended:ended.status,restored:restored.status}));
        await saveCheckpoint('游戏终局');
      });
      await step('明确新seed与损坏档保护',async()=>{
        await page.click('#restart','重新开局');const newGame=await page.snap();await reload();
        check('新局seed写入URL并可刷新恢复',newGame.saveNotice.includes('seed 11')&&(await page.snap()).saveNotice.includes('seed 11')&&await cdp.evaluate(`new URL(location.href).searchParams.get('seed')==='11'`));
        // 故意写入非游戏状态的坏字串，仅用于故障保护测试，不用于自然局推进。
        await cdp.evaluate(`localStorage.setItem('kelp-local-save-1-seed-99','{damaged')`);
        await cdp.send('Page.navigate',{url:`${base}/preview/game.html?seed=99`});
        for(let i=0;i<100;i++){if(await cdp.evaluate(`document.readyState==='complete'&&document.getElementById('phase')?.textContent.includes('存档恢复')`).catch(()=>false))break;await sleep(100);}
        await cdp.evaluate(PAGE_HELPERS);let s=await page.snap();
        check('损坏档停止操作并保留原文',/存档恢复或写入失败/.test(s.phase)&&s.actions.length===0&&s.saveNotice.includes('原档未覆盖')&&await cdp.evaluate(`localStorage.getItem('kelp-local-save-1-seed-99')==='{damaged'`),JSON.stringify({phase:s.phase,notice:s.saveNotice}));
        await upload(join(OUT_DIR,exportFile));
        for(let i=0;i<100;i++){if((await page.snap()).saveNotice.includes('导入失败'))break;await sleep(100);}
        s=await page.snap();check('锁定坏档拒绝导入覆盖',s.saveNotice.includes('导入失败')&&await cdp.evaluate(`localStorage.getItem('kelp-local-save-1-seed-99')==='{damaged'`),s.saveNotice);
      });
    }else if(B3==='growth-full'){
      // 固定自然轨迹；只有可见版图目标、骰点及牌面，不向浏览器注入状态/命令。
      const turns=[
        {p:['cur-3',4],d:'cur-6'},
        {p:['cur-7',2],d:'cur-8',search:[['rock-se','搜索骰 5 → 岩礁区·东南','die-8']],trap:true},
        {p:['cur-9',1],d:'cur-6'},
        {d:'cur-3',search:[['kelp-n','搜索骰 4 → 海藻区·北','die-10'],['rock-ne','搜索骰 5 → 岩礁区·东北','die-9']]},
        {p:['cur-4',5],d:'cur-17'}, {d:'cur-8'},
        {p:['cur-9',1],d:'cur-6'}, {p:['cur-2',1],d:'cur-15'},
        {p:['cur-0',4],d:'cur-16'}, {p:['cur-3',5],d:'cur-6'},
        {d:'cur-9',search:[['kelp-s','搜索骰 6 → 海藻区·南','die-20']]},
        {p:['cur-8',6],d:'cur-17',search:[['kelp-e','搜索骰 4 → 海藻区·东','die-10']]},
        {p:['cur-4',5],d:'cur-16'}, {p:['cur-0',5],d:'cur-19'},
        {p:['cur-12',5],d:'cur-18'}, {p:['cur-8',5],d:'cur-17'},
        {p:['cur-4',5],d:'cur-16'}, {p:['cur-0',2],d:'cur-19'},
        {p:['cur-12',3],d:'cur-18'}, {p:['cur-8',1],d:'cur-17'},
        {p:['cur-4',1],d:'cur-16'}, {p:['cur-0',3],d:'cur-19'},
        {p:['cur-12',1],d:'cur-18'},
      ];
      const flipped=new Set();let sawReturn=false,sawReshuffle=false;
      for(let index=0;index<turns.length;index++){
        const turn=turns[index];
        await step(`成长自然局第 ${index+1} 次鲨鱼行动`,async()=>{
          await page.click('#viewOctopus','章鱼视角');
          for(let i=0;i<2;i++){
            const s=await page.snap(),draw=s.actions.find(a=>a.text.startsWith('抽牌至手牌上限'));
            if(draw){await page.click('#actions',draw.text);continue;}
            const discard=s.actions.find(a=>a.text.startsWith('弃掉 '));
            if(!discard)throw Error(`章鱼无行动：${JSON.stringify(s)}`);
            await page.click('#actions',discard.text);await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');
          }
          await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');
          await page.clickWith('#actions','抽','prefix');
          if((await page.snap()).actions.some(a=>a.text==='确认抽骰'))await page.click('#actions','确认抽骰');
          await page.click('#actions','掷出已抽骰子');
          if(turn.p){await page.click('#actions',`放置水流到 ${turn.p[0]}`);await page.click('#actions',`放置 ${turn.p[1]} 点水流到 ${turn.p[0]}`);}
          await page.click('#actions',`移动到 ${turn.d}`);
          const routes=(await page.snap()).actions.filter(a=>a.text.startsWith('确认路线：'));
          const route=turn.p?routes.find(a=>a.text.includes('越过')):routes[0];
          if(!route)throw Error(`没有预期路线：${JSON.stringify(routes)}`);
          await page.click('#actions',route.text);
          for(const [zone,label,die] of turn.search??[]){
            await page.click('target',label);
            const search=(await page.snap()).actions.find(a=>a.text.startsWith(label)&&a.text.includes(`（${die}）`));
            if(!search)throw Error(`缺少指定搜索骰 ${die}：${JSON.stringify(await page.snap())}`);
            await page.click('#actions',search.text);
            await page.click('#actions','确认放置');
          }
          if(turn.search){
            await page.click('#actions','结束放置并选择揭示');
            for(const [zone] of turn.search){
              await page.click('target',`揭示 ${zone}`);
              if(turn.trap){await page.click('#viewOctopus','章鱼视角');await saveCheckpoint('陷阱待结算');await page.click('#actions','确认陷阱选择（0）');await page.click('#viewShark','鲨鱼视角');}
            }
          }
          if(index===1)await saveCheckpoint('成长待结算');
          await page.click('#actions','结束鲨鱼回合');
          if(index===0)await saveCheckpoint('ENERGY阶段');
          let s=await page.snap();
          if(s.log.some(x=>x==='弃牌堆洗回抽牌堆。'))sawReshuffle=true;
          for(let tile=1;tile<=4;tile++)if(s.log.some(x=>x.includes(`成长轨第 ${tile} 格翻面`)))flipped.add(tile);
          if(flipped.size===4&&s.log.some(x=>/直接回骰袋（成长轨已全满）/.test(x)))sawReturn=true;
          for(let i=0;i<5;i++){
            s=await page.snap();if(/对局结束|章鱼行动/.test(s.phase))break;
            const end=s.actions.find(a=>a.text.startsWith('结束 ENERGY'));
            if(end){await page.click('#actions',end.text);await page.click('#actions','确认结束 ENERGY');continue;}
            const buy=s.builder.find(b=>b.text.startsWith('购买 ')&&!b.disabled);
            if(buy){await page.click('#builder',buy.text);await page.click('#actions','确认购买鲨鱼牌');continue;}
            throw Error(`ENERGY无法继续：${JSON.stringify(s)}`);
          }
        });
      }
      const s=await page.snap();
      check('四成长板逐格翻面',flipped.size===4,JSON.stringify([...flipped]));
      check('翻满后已用骰真实回袋',sawReturn);
      check('章鱼抽堆耗尽后洗回弃牌并继续',sawReshuffle);
      check('继续到法定章鱼胜',/对局结束/.test(s.phase)&&/octopus/.test(s.status)&&s.log.some(x=>/第 7 颗饥饿骰/.test(x)),JSON.stringify({phase:s.phase,status:s.status,log:s.log}));
      check('终局无后续行动',s.actions.length===0&&s.builder.length===0);
      await saveCheckpoint('成长局终局');
    }else if(B3==='hunger-win'){
      for(let turn=0;turn<50;turn++){
        await step(`自然局第 ${turn+1} 次章鱼及鲨鱼行动`,async()=>{
          await page.click('#viewOctopus','章鱼视角');
          for(let i=0;i<2;i++){
            const s=await page.snap();
            const draw=s.actions.find(a=>a.text.startsWith('抽牌至手牌上限'));
            const discard=s.actions.find(a=>a.text.startsWith('弃掉 '));
            if(draw){await page.click('#actions',draw.text);continue;}
            if(discard){await page.click('#actions',discard.text);await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');continue;}
            throw Error(`章鱼缺少自然行动: ${JSON.stringify(s)}`);
          }
          await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');
          await page.clickWith('#actions','抽','prefix');await page.click('#actions','掷出已抽骰子');
          const move=(await page.snap()).actions.find(a=>a.text.startsWith('移动到 '));
          if(!move)throw Error(`没有移动: ${JSON.stringify(await page.snap())}`);
          await page.click('#actions',move.text);await page.clickWith('#actions','确认路线：','prefix');
          const end=(await page.snap()).actions.find(a=>a.text.startsWith('结束鲨鱼回合')||a.text.startsWith('结束回合并选择'));
          if(!end)throw Error(`没有结束回合: ${JSON.stringify(await page.snap())}`);
          await page.click('#actions',end.text);
          for(let i=0;i<12;i++){
            let s=await page.snap();
            if(/对局结束/.test(s.phase))return;
            if(/章鱼行动/.test(s.phase))return;
            if(/储能骰/.test(s.status)&&!/ENERGY 阶段/.test(s.status)){
              const choice=s.builder.find(b=>b.text.startsWith('选择 ')&&!b.disabled);
              if(choice){await page.click('#builder',choice.text);continue;}
              const confirm=s.actions.find(a=>a.text.startsWith('确认：'));
              if(confirm){await page.click('#actions',confirm.text);await page.click('#actions','确认储能分配');continue;}
            }
            const buy=s.builder.find(b=>b.text.startsWith('购买 ')&&!b.disabled);
            if(buy){await page.click('#builder',buy.text);await page.click('#actions','确认购买鲨鱼牌');continue;}
            const energy=s.actions.find(a=>a.text.startsWith('结束 ENERGY')||a.text.startsWith('没有买得起的鲨鱼牌'));
            if(energy){await page.click('#actions',energy.text);if((await page.snap()).actions.some(a=>a.text==='确认结束 ENERGY'))await page.click('#actions','确认结束 ENERGY');continue;}
            throw Error(`ENERGY 无法继续: ${JSON.stringify(s)}`);
          }
          throw Error('ENERGY 选择次数超限');
        });
        const s=await page.snap();
        if(/对局结束/.test(s.phase)){
          check('第七饥饿立即章鱼胜',/octopus/.test(s.status)&&s.log.some(l=>/饥饿轨.*7\/7/.test(l)),JSON.stringify({status:s.status,log:s.log}));
          check('饥饿终局无后续行动',s.actions.length===0&&s.builder.length===0,JSON.stringify({actions:s.actions,builder:s.builder}));
          break;
        }
        if(turn===49)throw Error('50回合内未终局');
      }
    }else if(B3==='yellow'||B3==='same-color-win'){
      await step('B3自然章鱼两次弃牌',async()=>{
        for(const name of ['快速学习','瞒天过海']){
          await page.clickWith('#actions',`弃掉 ${name}`,'prefix');await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');
        }
        await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');
      });
      await step('B3自然抽骰移动打击章鱼',async()=>{
        await page.clickWith('#actions','抽','prefix');await page.click('#actions','掷出已抽骰子');
        await page.click('target','移动到 cur-17');await page.clickWith('#actions','确认路线：','prefix');
        const strikeTarget=(await page.snap()).targets.find(t=>/^打击骰 \d+ → 海藻区·东/.test(t));
        if(!strikeTarget)throw Error(`没有海藻区·东的打击骰目标：${JSON.stringify((await page.snap()).targets)}`);
        const strikeLabel=`打击骰 ${strikeTarget.match(/^打击骰 (\d+)/)[1]} → 海藻区·东`;
        await page.click('target',strikeTarget);await page.clickWith('#actions',strikeLabel,'prefix');await page.click('#actions','确认放置');
        await page.click('#actions','结束放置并选择揭示');await page.click('target','揭示 kelp-e');
        check('真实打击进入对峙',/秘密对峙/.test((await page.snap()).phase));
      });
      if(B3==='same-color-win'){
        await step('双方选择红色后鲨鱼立即获胜',async()=>{
          await page.click('#actions','选择红色');await page.click('#viewOctopus','章鱼视角');await page.click('#actions','选择红色');
          const s=await page.snap();
          check('同色对峙立即鲨鱼胜',/对局结束/.test(s.status)&&/shark/.test(s.status),s.status);
          check('同色终局无后续行动',s.actions.length===0&&s.builder.length===0,JSON.stringify({actions:s.actions,builder:s.builder}));
          check('对峙胜利事件可见',s.log.some(l=>/对局结束.*鲨鱼胜利/.test(l)),JSON.stringify(s.log));
        });
      }else{
      await step('B3异色逃脱与黄色策略入袋',async()=>{
        await page.click('#actions','选择红色');await page.click('#viewOctopus','章鱼视角');await page.click('#actions','选择黄色');
        check('黄色异色逃脱',/逃脱策略/.test((await page.snap()).phase));
        await page.click('#actions','墨汁遁逃：隐藏章鱼');await page.click('target','混洗：与');
        check('策略入袋不提前结算',/当前操作方：章鱼/.test((await page.snap()).phase)&&Boolean(await page.text('#actions','盲抽一个方块')));
      });
      for(let i=0;i<2;i++)await step(`B3黄色策略第${i+1}次盲抽与放回`,async()=>{
        await page.click('#actions','盲抽一个方块');await page.click('#actions','确认混洗步骤');await page.click('#viewShark','鲨鱼视角');
        const s=await page.snap();check(`黄色第${i+1}次不泄方块ID`,!JSON.stringify(s).includes('blk-'));
        const c=s.actions.find(a=>a.text.startsWith('放回 '));if(!c)throw Error('缺少放回空位');
        await page.click('#actions',c.text);await page.click('#actions','确认混洗步骤');
        if(i===0)await page.click('#viewOctopus','章鱼视角');
      });
      await step('B3黄色策略完成后恢复鲨鱼行动',async()=>{
        const s=await page.snap();check('混洗后对峙收尾并继续鲨鱼行动',/鲨鱼行动/.test(s.phase));
        check('打击骰进入饥饿轨',s.log.some(l=>l.includes('饥饿轨')));
      });
      }
    }else if(B3){
      const id=B3==='starter-1'?'octopus-O1-1':'octopus-O1-8';
      await step('B3固定seed自然取得独立实体并支付2',async()=>{
        check('自然首手包含指定实体',initial.handIds.includes(id));
        await page.click(`#actions button[data-physical-id="${id}"]`,'打出 瞒天过海');
        await page.clickWith('#builder','揭示 中央暴露区','prefix');
        await page.clickWith('#builder','揭示 海藻区·北','prefix');
        check('费用后目标不含支付块',!(await page.snap()).builder.some(b=>b.text.startsWith('混洗 中央')||b.text.startsWith('混洗 海藻区·北')));
        await page.clickWith('#builder','混洗 海藻区·东','prefix');await page.clickWith('#builder','混洗 海藻区·南','prefix');
        await page.click('#builder','确认混洗选择');await page.click('#actions','确认打出');
        check('等待章鱼盲抽',/当前操作方：章鱼/.test((await page.snap()).phase)&&Boolean(await page.text('#actions','盲抽一个方块')));
      });
      for(let i=0;i<2;i++)await step(`B3第${i+1}次章鱼盲抽及鲨鱼指定空位`,async()=>{
        await page.click('#actions','盲抽一个方块');await page.click('#actions','确认混洗步骤');
        check(`第${i+1}次等待鲨鱼`,/当前操作方：鲨鱼/.test((await page.snap()).phase));
        await page.click('#viewShark','鲨鱼视角');
        if(i===0)await saveCheckpoint('混洗已抽待放');
        const shark=await page.snap();check(`第${i+1}次鲨鱼不见内部方块ID`,!JSON.stringify(shark).includes('blk-'));
        const option=shark.actions.find(a=>a.text.startsWith('放回 '));if(!option)throw Error('缺少鲨鱼放回空位');
        await page.click('#actions',option.text);await page.click('#actions','确认混洗步骤');
        await page.click('#viewOctopus','章鱼视角');
      });
      await step('B3混洗结束后正常继续',async()=>{
        const s=await page.snap();check('恢复章鱼行动且余1行动',/剩余行动：1/.test(s.status));
        check('所打实体不再在手',!s.handIds.includes(id));
        await page.clickWith('#actions','抽牌至手牌上限');await page.click('#actions','结束章鱼回合');
        check('正常进入鲨鱼回合',/第 2 回合.*鲨鱼抽骰/.test((await page.snap()).phase));
        check('实体进入公开弃牌',(await page.snap()).publicPiles.some(p=>p.pile==='discard'&&p.text.includes(id)));
      });
    }else if(B2){
      const pile=async name=>(await page.snap()).publicPiles.find(p=>p.pile===name)?.text??'';
      const play=async(id,name)=>page.click(`#actions button[data-physical-id="${id}"]`,`打出 ${name}`);
      const swap=async id=>{
        await play(id,'灵活躲避');await page.clickWith('#builder','揭示 中央','prefix');
        await page.clickWith('#builder','选择 中央暴露区 ↔ 海藻区·北','prefix');
        await page.click('#builder','确认交换选择');await page.click('#actions','确认交换');
        check(`${id}已实际打出离手`,!(await page.snap()).handIds.includes(id));
      };
      await step('B2固定seed自然开局',async()=>{
        const expected=B2==='hide-two'?['octopus-O1-5','octopus-O1-2','octopus-O1-4','octopus-O1-3']:B2.startsWith('tactics')?['octopus-O1-5','octopus-O1-3','octopus-O1-2','octopus-O1-6']:['octopus-O1-5','octopus-O1-8','octopus-O1-7','octopus-O1-4'];
        check('自然手牌实体及顺序',JSON.stringify(initial.handIds)===JSON.stringify(expected));
        check('自然首回合',/第 1 回合.*章鱼行动/.test(initial.phase));
      });
      if(B2==='hide-two'){
        await step('两张灵活躲避分别真实支付交换',async()=>{await swap('octopus-O1-3');await swap('octopus-O1-4');check('两次行动用尽',/两次行动已结束/.test((await page.snap()).status));});
        await step('自然鲨鱼抽掷移动结束并保留储能',async()=>{
          await page.click('#actions','结束章鱼回合');await page.click('#viewShark','鲨鱼视角');
          await page.clickWith('#actions','抽','prefix');await page.click('#actions','掷出已抽骰子');
          await page.click('target','移动到 cur-19');await page.clickWith('#actions','确认路线：','prefix');
          await page.click('#actions','结束鲨鱼回合');await page.clickWith('#actions','结束 ENERGY','prefix');await page.click('#actions','确认结束 ENERGY');
          await page.click('#viewOctopus','章鱼视角');check('正常进入第三回合',/第 3 回合.*章鱼行动/.test((await page.snap()).phase));
          check('双副本正常入公开弃牌',(await pile('discard')).includes('octopus-O1-3')&&(await pile('discard')).includes('octopus-O1-4'));
        });
        await step('隐藏伪装恰好隐藏两块并继续回合',async()=>{
          await play('octopus-O1-2','隐藏伪装');await page.clickWith('#builder','隐藏 中央','prefix');
          check('只选一块不能确认',!(await page.snap()).builder.some(b=>b.text==='确认隐藏选择'));
          await page.clickWith('#builder','隐藏 海藻区·北','prefix');await page.click('#builder','确认隐藏选择');await page.click('#actions','确认打出');
          const s=await page.snap();check('两块隐藏事件',s.log.filter(l=>/^隐藏 (center|kelp-n) 的方块/.test(l)).length===2);
          check('真实隐藏牌已离手',!s.handIds.includes('octopus-O1-2'));
          await page.clickWith('#actions','抽牌至手牌上限');await page.click('#actions','结束章鱼回合');
          check('隐藏牌正常入公开弃牌',(await pile('discard')).includes('octopus-O1-2'));
          check('正常继续至第四回合',/第 4 回合.*鲨鱼抽骰/.test((await page.snap()).phase));
        });
      }else{
        const tactics=B2.startsWith('tactics'),skip=B2.endsWith('skip');
        await step(tactics?'全新战术支付1强制学习真实顶牌':'融入环境先藏1',async()=>{
          if(tactics){
            await play('octopus-O1-6','全新战术');await page.clickWith('#builder','揭示 海藻区·北','prefix');await page.click('#builder','学习 1 项');await page.click('#builder','1 张卡');
            await page.clickWith('#builder','学习 隐入海藻','prefix');await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
            await saveCheckpoint('卡牌后续待选');
            check('刚所得公开入弃牌',(await pile('discard')).includes('octopus-O2-1'));
          }else{
            await swap('octopus-O1-4');await play('octopus-O1-7','融入环境');await page.clickWith('#builder','海藻区·北','includes');
            await page.click('#actions','确认打出');
          }
          check('待续阻抽牌',!(await page.snap()).actions.some(a=>a.text.startsWith('抽牌')));
          check('已支付主效果',/牌效后续/.test((await page.snap()).status));
        });
        await step('后续取消与私密角色边界再确认',async()=>{
          const label=tactics?(skip?'跳过废弃':'废弃弃牌：隐入海藻'):skip?'跳过交换':'交换刚隐藏方块与 中央';
          await page.clickWith('#actions',label,'prefix');await page.click('#actions','取消选择');
          check('取消仍在后续',Boolean(await page.text('#actions',label,'prefix')));
          await page.click('#viewShark','鲨鱼视角');check('鲨鱼无候选',(await page.snap()).actions.length===0&&(await page.snap()).hand.length===0);
          await page.click('#viewOctopus','章鱼视角');await page.clickWith('#actions',label,'prefix');await page.click('#actions','确认牌效后续');
          check('废弃区真实身份',tactics&&!skip?(await pile('trash')).includes('octopus-O2-1'):/废弃区：无/.test(await pile('trash')));
          if(!tactics)check('只隐藏一次',(await page.snap()).log.filter(l=>/^隐藏 kelp-n 的方块/.test(l)).length===1);
          await page.click('#viewShark','鲨鱼视角');check('双方公开废弃一致',tactics&&!skip?(await pile('trash')).includes('octopus-O2-1'):/废弃区：无/.test(await pile('trash')));
          await page.click('#viewOctopus','章鱼视角');
        });
        await step('正常继续回合',async()=>{
          if(tactics){await page.clickWith('#actions','抽牌至手牌上限');check('正常抽到固定实体',(await page.snap()).handIds.includes('octopus-O1-8'));}
          await page.click('#actions','结束章鱼回合');check('正常结束至鲨鱼抽骰',/第 2 回合.*鲨鱼抽骰/.test((await page.snap()).phase));
        });
      }
    }else{
    await step('B1自然实体开局',async()=>{
      check('自然第1回合章鱼，手4',/第 1 回合.*章鱼行动/.test(initial.phase)&&initial.hand.length===4);
      check('快速学习实体在手',initial.handIds.includes('octopus-O1-5'));
      check('4个独立起始实体',new Set(initial.handIds).size===4&&initial.handIds.every(id=>id.startsWith('octopus-O1-')));
      check('抽牌堆4',await cdp.evaluate("/抽牌堆：4 张/.test(document.getElementById('hand').textContent)"));
      check('章鱼完成且整局限制准确',await cdp.evaluate("/24张牌效已验收/.test(document.getElementById('builder').textContent)&&/鲨鱼真实市场与购买已接入/.test(document.getElementById('builder').textContent)&&!/市场未接入/.test(document.getElementById('builder').textContent)"));
    });
    await step('B1费用草稿可取消，重新选择支付1',async()=>{
      await page.click('#actions','打出 快速学习');
      check('费用1而非免费',/费用 0\/1/.test(await cdp.evaluate("document.getElementById('builder').textContent")));
      // B1固定seed1/17均为北区贝壳；不因实际结果改变验收分支。
      const pay=(await page.snap()).builder.find(b=>b.text.startsWith('揭示 海藻区·北'));
      if(!pay)throw new Error('没有支付候选');
      await page.click('#builder',pay.text);
      await page.click('#builder','取消打牌');
      const cancelled=await page.snap();check('取消不耗行动或手牌',/剩余行动：2/.test(cancelled.status)&&JSON.stringify(cancelled.handIds)===JSON.stringify(initial.handIds));
      await page.click('#actions','打出 快速学习');await page.click('#builder',pay.text);
      await page.click('#builder','学习 1 项');
      const composition=await page.snap();check('费用揭示可产生方块来源',composition.builder.some(b=>b.text==='1 个方块'&&!b.disabled));
      await page.click('#builder','1 张卡');
    });
    let gainedName,gainedId;
    await step('B1逐项获取第一实体',async()=>{
      const choices=(await page.snap()).builder;
      const pick=choices.find(b=>b.text.includes('（move 牌堆'));
      if(!pick)throw new Error('真实move顶牌不可学习');
      gainedName=pick.text.match(/^学习 (.+)（/)[1];
      gainedId=await cdp.evaluate(`window.__e2e.find('#builder',${JSON.stringify(pick.text)}).dataset.physicalId`);
      check('学习按钮标识当前真实顶牌实体',/^octopus-O3-[1-4]$/.test(gainedId??''),String(gainedId));
      await page.click('#builder',pick.text);await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
      await saveCheckpoint('逐项学习待续');
      const s=await page.snap();check('第一项后只能继续学习',s.actions.length===1&&s.actions[0].text==='继续学习');
      check('费用已支付1且剩1项',/剩余 1 项/.test(s.status)&&/费用已支付 1/.test(s.status));
    });
    await step('B1第二项草稿取消不撤销第一项，再获取第二实体',async()=>{
      await page.click('#actions','继续学习');await page.click('#builder','取消继续学习');
      check('仍须继续学习',Boolean(await page.text('#actions','继续学习')));
      await page.click('#actions','继续学习');
      const pick=(await page.snap()).builder.find(b=>b.text.includes('（move 牌堆'));
      if(!pick)throw new Error('新move顶牌不可学习');
      await page.click('#builder',pick.text);await page.click('#builder','完成学习选择');await page.click('#actions','确认学习');
      const s=await page.snap();check('学满后进入置顶且不能抽牌',s.actions.some(a=>a.text.startsWith('置顶 '))&&!s.actions.some(a=>a.text.startsWith('抽牌')));
      check('恰两个本次所得置顶候选',s.actions.filter(a=>a.text.startsWith('置顶 ')).length===2);
      check('支持显式跳过',s.actions.some(a=>a.text==='跳过置顶'));
    });
    await step(`B1${TOPDECK==='choose'?'置顶本次所得':'显式跳过置顶'}，角色切换与确认取消`,async()=>{
      const label=TOPDECK==='choose'?`置顶 ${gainedName}`:'跳过置顶';
      await page.click('#actions',label);await page.click('#actions','取消选择');
      check('取消仅返回重选，不退费',Boolean(await page.text('#actions',label)));
      await page.click('#viewShark','鲨鱼视角');const shark=await page.snap();
      check('鲨鱼无置顶或手牌候选',shark.actions.length===0&&shark.hand.length===0&&!shark.selection.includes(gainedName));
      await page.click('#viewOctopus','章鱼视角');await page.click('#actions',label);
      await page.click('#actions',TOPDECK==='choose'?'确认置顶':'确认跳过置顶');
      const s=await page.snap();check('后续完成，余1行动可抽牌',/剩余行动：1/.test(s.status)&&s.actions.some(a=>a.text.startsWith('抽牌')));
      check('共享日志不记录置顶选择',!s.log.some(l=>l.includes(label)));
    });
    await step('B1正常抽牌并核对同一physicalId',async()=>{
      await page.clickWith('#actions','抽牌至手牌上限');const s=await page.snap();
      check('两个行动用完、手4',/两次行动已结束/.test(s.status)&&s.hand.length===4);
      check('手牌无实体重复',new Set(s.handIds).size===4);
      const learnedId=await cdp.evaluate(`(() => {const card=[...document.querySelectorAll('#hand .card')].find(c=>c.querySelector('strong')?.textContent===${JSON.stringify(gainedName)});return card?.dataset.physicalId??null;})()`);
      if(TOPDECK==='choose') {
        check('抽到刚置顶同一实体（不是复制牌）',learnedId!==null&&learnedId===gainedId,`${learnedId} === ${gainedId}`);
        check('学到未实现牌只显示限制，不伪执行',!s.actions.some(a=>a.text===`打出 ${gainedName}`));
      } else check('跳过后未把所得强行抽入手',learnedId===null);
      return {gainedName,gainedId,learnedId,handIds:s.handIds};
    });
    await step('B1正常结束章鱼回合后停止',async()=>{
      await page.click('#actions','结束章鱼回合');const s=await page.snap();
      check('结束至鲨鱼抽骰，不声称鲨鱼实体或完整局验收',/第 2 回合.*鲨鱼抽骰/.test(s.phase));
    });

    }
    if(TO_GAMEOVER){
      if(!['fraud-search','hostile-purchase','adventure-keep'].includes(SHARK)&&B3!=='yellow')throw Error('--to-gameover 仅支持已验收的交叉前缀');
      let done=false;
      for(let batch=0;batch<100&&!done;batch++)await step(`交叉局继续至终局 ${batch+1}`,async()=>{
        for(let n=0;n<8;n++){
          let s=await page.snap();
          if(/对局结束/.test(s.phase)){done=true;return;}
          const octopus=/章鱼行动/.test(s.phase),shark=/鲨鱼(抽骰|回收水流|掷前|放置与移动|行动|揭示|储能骰选择| ENERGY)/.test(s.phase);
          if(octopus&&!s.phase.includes('视角：章鱼')){await page.click('#viewOctopus','章鱼视角');continue;}
          if(shark&&!s.phase.includes('视角：鲨鱼')){await page.click('#viewShark','鲨鱼视角');continue;}
          if(octopus){
            const draw=s.actions.find(a=>a.text.startsWith('抽牌至手牌上限'));
            const discard=s.actions.find(a=>a.text.startsWith('弃掉 '));
            const end=s.actions.find(a=>a.text==='结束章鱼回合');
            if(draw){await page.click('#actions',draw.text);continue;}
            if(discard){await page.click('#actions',discard.text);await page.click('#actions','仅弃牌，不隐藏');await page.click('#actions','确认只弃牌');continue;}
            if(end){await page.click('#actions',end.text);continue;}
          }
          if(/鲨鱼抽骰/.test(s.phase)){
            await page.clickWith('#actions','抽','prefix');if((await page.snap()).actions.some(a=>a.text==='确认抽骰'))await page.click('#actions','确认抽骰');continue;
          }
          if(/鲨鱼回收水流/.test(s.phase)){
            const target=s.targets.find(t=>t.startsWith('选择回收 '));if(!target)throw Error(`无可回收水流：${JSON.stringify(s)}`);
            await page.click('target',target);await page.click('#actions','确认回收');continue;
          }
          if(/鲨鱼掷前/.test(s.phase)){await page.click('#actions','掷出已抽骰子');continue;}
          if(/鲨鱼放置与移动/.test(s.phase)){
            const move=s.actions.find(a=>a.text.startsWith('移动到 '));
            if(move){await page.click('#actions',move.text);await page.clickWith('#actions','确认路线：','prefix');continue;}
            const place=s.actions.find(a=>a.text.startsWith('放置水流到 '));
            if(place){await page.click('#actions',place.text);const choice=(await page.snap()).actions.find(a=>/^放置 \d+ 点水流到 /.test(a.text));if(!choice)throw Error('无水流骰选择');await page.click('#actions',choice.text);continue;}
          }
          if(/鲨鱼行动/.test(s.phase)){
            const end=s.actions.find(a=>a.text.startsWith('结束鲨鱼回合')||a.text.startsWith('结束回合并选择'));
            if(end){await page.click('#actions',end.text);continue;}
          }
          if(/鲨鱼储能骰选择/.test(s.phase)){
            const choice=s.builder.find(b=>b.text.startsWith('选择 ')&&!b.disabled);
            if(choice){await page.click('#builder',choice.text);continue;}
            const confirm=s.actions.find(a=>a.text.startsWith('确认：'));
            if(confirm){await page.click('#actions',confirm.text);await page.click('#actions','确认储能分配');continue;}
          }
          if(/鲨鱼 ENERGY/.test(s.phase)){
            const keep=s.actions.find(a=>a.text.startsWith('冒险留牌：'));
            if(keep){await page.click('#actions',keep.text);await page.click('#actions','确认冒险选择');continue;}
            const buy=s.builder.find(b=>b.text.startsWith('购买 ')&&!b.disabled);
            if(buy){await page.click('#builder',buy.text);await page.click('#actions','确认购买鲨鱼牌');continue;}
            const end=s.actions.find(a=>a.text.startsWith('结束 ENERGY')||a.text.startsWith('没有买得起的鲨鱼牌'));
            if(end){await page.click('#actions',end.text);if((await page.snap()).actions.some(a=>a.text==='确认结束 ENERGY'))await page.click('#actions','确认结束 ENERGY');continue;}
          }
          throw Error(`交叉局无支持的可见行动：${JSON.stringify(s)}`);
        }
      });
      const s=await page.snap();
      check('交叉局达到法定胜负',done&&/对局结束/.test(s.phase)&&s.log.some(l=>/对局结束：/.test(l)),JSON.stringify({phase:s.phase,status:s.status,log:s.log}));
      check('交叉局终局无后续行动',s.actions.length===0&&s.builder.length===0);
      await step('导出自然终局完整存档供离线逐步守恒核对',async()=>{
        await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:OUT_DIR});
        const old=new Set(await readdir(OUT_DIR));await page.click('#saveExport','导出存档');
        let name;
        for(let i=0;i<100;i++){name=(await readdir(OUT_DIR)).find(n=>!old.has(n)&&n.startsWith(`kelp-save-seed-${SEED}-`)&&n.endsWith('.json'));if(name)break;await sleep(100);}
        if(!name)throw Error('终局自然存档导出失败');
        check('自然终局存档已导出',true,join(OUT_DIR,name));
      });
    }
    /* --- 页面健康检查 --- */
    await step('页面无 JS 异常', async () => {
      check('无页面异常/console.error/日志错误', cdp.problems.length === 0, cdp.problems.join(' | '));
      return { problems: cdp.problems };
    });

    summary.url = url;
    summary.problems = cdp.problems;
    if (failures.length) process.exitCode = 1;
  } finally {
    summary.steps = stepIndex;
    summary.checks = checks.length;
    summary.checkResults=checks;
    summary.failed = failures.length;
    summary.timeline = timeline;
    summary.error = failures.length ? failures[0] : null;
    const payload = JSON.stringify(summary, null, 2);
    await writeFile(`${PREFIX}-summary.json`, payload,{flag:'wx'});
    console.log(payload);
    if (!KEEP_OPEN) {
      child.kill('SIGKILL');
      server.close();
      await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

main().catch((error) => {
  console.error(`自然局回归中断：${error.message}`);
  process.exitCode = 1;
});
