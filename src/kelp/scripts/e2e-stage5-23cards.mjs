import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CARD_CATALOG } from '../engine/card-catalog.js';
import { buildDebugFixture } from '../engine/debug-fixtures.js';
import { decodeSave } from '../interaction/local-save.js';

const HERE = normalize(join(fileURLToPath(import.meta.url), '..'));
const SRC_ROOT = normalize(join(HERE, '..'));
const REPO_ROOT = normalize(join(SRC_ROOT, '../..'));
const SITE_ROOT = join(REPO_ROOT, 'sites/game/kelp');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeoutMs = 8000, stepMs = 20, label = 'condition') {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastErr = err;
    }
    await sleep(stepMs);
  }
  throw new Error(`Timeout waiting for ${label} after ${timeoutMs}ms${lastErr ? `: ${lastErr.message}` : ''}`);
}

function startStaticServer(root, requestedUrls = []) {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      requestedUrls.push(url.pathname + url.search);
      let reqPath = decodeURIComponent(url.pathname);
      if (reqPath.endsWith('/')) reqPath += 'index.html';
      const file = normalize(join(root, reqPath));
      if (file !== root && !file.startsWith(root + sep)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      const buf = await readFile(file);
      res.writeHead(200, {
        'content-type': MIME[extname(file)] || 'application/octet-stream',
        'cache-control': 'no-store',
      });
      res.end(buf);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

async function findChrome() {
  if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
  for (const p of [
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/opt/google/chrome/chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ]) {
    if (existsSync(p)) return p;
  }
  for (const base of ['/opt/hermes/tools', join(process.env.HOME ?? '/tmp', '.cache')]) {
    try {
      for (const entry of await readdir(base)) {
        if (!entry.startsWith('chromium')) continue;
        for (const rel of ['chrome-linux/chrome', 'chrome-linux64/chrome']) {
          const p = join(base, entry, rel);
          if (existsSync(p)) return p;
        }
      }
    } catch {}
  }
  throw new Error('找不到可用 Google Chrome / Chromium 可执行文件');
}

function createCdpClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();

  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', reject);
  });

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id) {
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if (msg.error) entry.reject(new Error(`${entry.method}: ${msg.error.message}`));
      else entry.resolve(msg.result);
    } else if (msg.method) {
      const set = listeners.get(msg.method);
      if (set) for (const fn of set) fn(msg.params);
    }
  });

  async function send(method, params = {}) {
    await ready;
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, method });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  function on(method, fn) {
    if (!listeners.has(method)) listeners.set(method, new Set());
    listeners.get(method).add(fn);
    return () => listeners.get(method)?.delete(fn);
  }

  async function evalJs(expression) {
    const res = await send('Runtime.evaluate', {
      expression: `(() => (${expression}))()`,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Runtime exception: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'unknown'}`);
    }
    return res.result?.value;
  }

  async function close() {
    try { ws.close(); } catch {}
  }

  return { send, on, evalJs, close };
}

async function launchChrome(bin, userDataDir) {
  const port = 9650 + Math.floor(Math.random() * 250);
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
    '--window-size=1600,1080',
    'about:blank',
  ], { stdio: 'ignore' });
  await waitFor(async () => {
    const r = await fetch(`http://127.0.0.1:${port}/json/version`);
    return r.ok;
  }, 10000, 40, 'Chrome CDP');
  return {
    port,
    close: async () => {
      try { child.kill('SIGTERM'); } catch {}
      await sleep(150);
      try { child.kill('SIGKILL'); } catch {}
    },
  };
}

async function openTab(port, url) {
  const res = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });
  const target = await res.json();
  const cdp = createCdpClient(target.webSocketDebuggerUrl);
  const exceptions = [];
  const consoleErrors = [];
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  cdp.on('Runtime.exceptionThrown', (p) => {
    exceptions.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'exception');
  });
  cdp.on('Log.entryAdded', (p) => {
    if (p.entry?.level === 'error') consoleErrors.push(p.entry.text);
  });
  return {
    targetId: target.id,
    cdp,
    exceptions,
    consoleErrors,
    async navigate(nextUrl) {
      await cdp.send('Page.navigate', { url: nextUrl });
    },
    async close() {
      await cdp.close();
      await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`, { method: 'PUT' }).catch(() => {});
    },
  };
}

async function readDomSummary(tab) {
  return tab.cdp.evalJs(`({
    ready: document.documentElement.dataset.kelpDebugReady === '1',
    seat: document.getElementById('shell')?.dataset.seat || '',
    phaseBadge: document.getElementById('phase-badge')?.textContent || '',
    veilOpen: document.querySelectorAll('#privacy-veil.open').length,
    modeModalOpen: document.getElementById('mode-modal')?.classList.contains('open') || false,
    hasLegacyAlert: Boolean(document.getElementById('legacy-save-alert')),
    hasPrivacyVeil: Boolean(document.getElementById('privacy-veil')),
    hasBtnPrivacy: Boolean(document.getElementById('btn-privacy')),
    hasSeatBtn: Boolean(document.querySelector('[data-seat-btn]')),
    hasDemoTag: Boolean(document.querySelector('.hud-brand .demo-tag')),
    hasDirectSeat: Boolean(document.getElementById('btn-direct-seat')),
    hasOpenPeerStrip: Boolean(document.getElementById('btn-open-peer-strip')),
    modeBadge: document.getElementById('mode-badge')?.textContent || '',
    duelOpen: document.getElementById('duel-overlay')?.classList.contains('open') || false,
    handoverBtn: Boolean(document.getElementById('btn-handover-now')),
    stripBadge: document.querySelector('#action-strip .action-badge')?.textContent || '',
    stripTitle: document.querySelector('#action-strip .guide-title')?.textContent || '',
    stripDetail: document.querySelector('#action-strip .guide-detail')?.textContent || '',
    gameover: document.getElementById('action-strip')?.classList.contains('gameover-banner') || false,
    revPill: document.getElementById('kdbg-rev-pill')?.textContent || '',
    invPill: document.getElementById('kdbg-inv-pill')?.textContent || '',
    lsSentinel: localStorage.getItem('kelp-local-save-1-seed-17'),
    lsLen: localStorage.length,
    energyFilled: document.querySelectorAll('.energy-slot.filled').length,
    hungerOnBoard: document.querySelectorAll('.board-mini-die.hunger-die').length,
    acquiredCards: [...document.querySelectorAll('#acquired-row .acquired-chip')].map(el => ({
      cardId: el.dataset.cardId || '',
      ready: el.dataset.cardReady || '0',
      text: el.textContent,
    })),
    emptyMarketCount: document.querySelectorAll('.shark-market-empty').length,
  })`);
}

function parseRev(revPill) {
  const m = /rev:(\d+)/.exec(revPill || '');
  return m ? Number(m[1]) : -1;
}

function assertCleanTabs(tabOct, tabShk, label) {
  assert.equal(tabOct.exceptions.length, 0, `${label} octopus uncaught exceptions: ${tabOct.exceptions}`);
  assert.equal(tabShk.exceptions.length, 0, `${label} shark uncaught exceptions: ${tabShk.exceptions}`);
}

async function assertCleanPlayerText(tab, label) {
  const txt = await tab.cdp.evalJs(`(() => {
    const c = document.body.cloneNode(true);
    c.querySelector('#kelp-debug-root')?.remove();
    return c.innerText || c.textContent || '';
  })()`);
  const bad = txt.match(/\bcur-\d+\b|\brock-(?:nw|ne|se|sw)\b|\bkelp-[nesw]\b|\bedge-[0-9a-f-]+|\bundefined\b|\bNaN\b|凹口|棋盘/g);
  assert.equal(bad, null, `${label} 玩家可见文案包含内部 ID 或禁用词: ${JSON.stringify(bad)}`);
}

async function assertDomPrivacy(tabOct, tabShk, baseState, label) {
  const [octHtml, shkData] = await Promise.all([
    tabOct.cdp.evalJs(`(() => {
      const c = document.body.cloneNode(true);
      c.querySelector('#kelp-debug-root')?.remove();
      return c.innerHTML;
    })()`),
    tabShk.cdp.evalJs(`(() => {
      const c = document.body.cloneNode(true);
      c.querySelector('#kelp-debug-root')?.remove();
      return {
        html: c.innerHTML,
        zones: [...document.querySelectorAll('#board-overlay .board-block')].map(el => ({
          zoneId: el.dataset.zoneId || '',
          hiddenFace: el.classList.contains('is-hidden-face'),
          text: el.textContent.trim(),
        })),
      };
    })()`),
  ]);

  // 鲨鱼 DOM 绝不能泄露任何内部 blk-* ID 或章鱼私密手牌/暗抽牌堆
  for (const blockId of Object.keys(baseState.blocks)) {
    assert.equal(shkData.html.includes(blockId), false, `${label} 鲨鱼 DOM 泄露内部方块 ID: ${blockId}`);
  }
  for (const z of baseState.zones) {
    const blk = z.blockId ? baseState.blocks[z.blockId] : null;
    if (blk && blk.visibility === 'hidden') {
      const domZone = shkData.zones.find((x) => x.zoneId === z.id);
      if (domZone) {
        assert.equal(domZone.hiddenFace, true, `${label} 鲨鱼视图区域 ${z.id} 隐藏方块未加 is-hidden-face`);
        assert.equal(domZone.text.includes('章鱼'), false, `${label} 鲨鱼 DOM 泄露隐藏章鱼字样 (${z.id})`);
        assert.equal(domZone.text.includes('食物'), false, `${label} 鲨鱼 DOM 泄露隐藏食物字样 (${z.id})`);
        assert.equal(domZone.text.includes('陷阱'), false, `${label} 鲨鱼 DOM 泄露隐藏陷阱字样 (${z.id})`);
        assert.equal(domZone.text.includes('双壳'), false, `${label} 鲨鱼 DOM 泄露隐藏双壳字样 (${z.id})`);
      }
    }
  }
  for (const c of [...baseState.octopus.hand, ...baseState.octopus.draw]) {
    if (c.physicalId) {
      assert.equal(shkData.html.includes(c.physicalId), false, `${label} 鲨鱼 DOM 泄露章鱼手牌/牌堆 ID: ${c.physicalId}`);
    }
  }
  // 双方 DOM 均绝不能泄露暗置鲨鱼牌库卡牌 ID；章鱼 DOM 绝不能泄露鲨鱼骰池骰子 ID
  for (const c of baseState.shark.deck) {
    assert.equal(shkData.html.includes(c.physicalId), false, `${label} 鲨鱼 DOM 泄露暗牌库 ID: ${c.physicalId}`);
    assert.equal(octHtml.includes(c.physicalId), false, `${label} 章鱼 DOM 泄露鲨鱼暗牌库 ID: ${c.physicalId}`);
  }
  for (const d of [...baseState.shark.pool, ...(baseState.shark.drawnDice || [])]) {
    assert.equal(octHtml.includes(`data-die-id="${d.id}"`), false, `${label} 章鱼 DOM 泄露鲨鱼骰子 ID: ${d.id}`);
  }
}

async function openDualFixture(chromePort, srcPort, fixtureId, room, seed = 17) {
  const octUrl = `http://127.0.0.1:${srcPort}/ui/table.html?debug=1&seat=octopus&fixture=${fixtureId}&seed=${seed}&room=${room}`;
  const shkUrl = `http://127.0.0.1:${srcPort}/ui/table.html?debug=1&seat=shark&fixture=${fixtureId}&seed=${seed}&room=${room}`;
  const tabOct = await openTab(chromePort, octUrl);
  const tabShk = await openTab(chromePort, shkUrl);
  await waitFor(() => tabOct.cdp.evalJs('document.documentElement.dataset.kelpDebugReady === "1"'), 8000, 20, `${fixtureId} oct ready`);
  await waitFor(() => tabShk.cdp.evalJs('document.documentElement.dataset.kelpDebugReady === "1"'), 8000, 20, `${fixtureId} shk ready`);
  return { tabOct, tabShk };
}

const chromeBin = await findChrome();
const srcRequests = [];
const siteRequests = [];
const srcServer = await startStaticServer(SRC_ROOT, srcRequests);
const siteServer = await startStaticServer(SITE_ROOT, siteRequests);
const profileDir = await mkdtemp(join(tmpdir(), 'kelp-stage5-chrome-'));
const chrome = await launchChrome(chromeBin, profileDir);

const SENTINEL = '{"sentinel":true}';
const summary = {
  cards23: [],
  boundaries: [],
  viewports: [],
  nonDebug: null,
  packagedOptionA: null,
  stage6: [],
  timingsMs: [],
};

try {
  // 预写入哨兵 localStorage，验证整个阶段 5 调试回归过程零读写污染
  const seedTab = await openTab(chrome.port, `http://127.0.0.1:${srcServer.port}/ui/uikit.html`);
  await waitFor(() => seedTab.cdp.evalJs('location.pathname.endsWith("/ui/uikit.html") && document.readyState === "complete"'), 5000, 20, 'uikit seed');
  await seedTab.cdp.evalJs(`(() => { localStorage.clear(); localStorage.setItem('kelp-local-save-1-seed-17', '${SENTINEL}'); })()`);
  await seedTab.close();

  // ========== Suite 1: 全部 23 张实体鲨鱼牌真 Chrome 双标签页回归 ==========
  const sharkCards = CARD_CATALOG.filter((c) => c.faction === 'shark');
  assert.equal(sharkCards.length, 23);

  for (let i = 0; i < sharkCards.length; i += 1) {
    const face = sharkCards[i];
    const fixtureId = `card-${face.physicalId}`;
    const room = `s5-card-${i + 1}`;
    const baseState = buildDebugFixture(fixtureId, 17);
    const { tabOct, tabShk } = await openDualFixture(chrome.port, srcServer.port, fixtureId, room, 17);

    try {
      await assertDomPrivacy(tabOct, tabShk, baseState, fixtureId);
      const t0 = Date.now();
      let targetRev = 1;
      let usedKeyboard = false;

      if (face.physicalId === 'shark-S1-4') {
        // 凶狠：市场 10 费直接点击购买
        await tabShk.cdp.evalJs(`(() => {
          const el = document.querySelector('.shark-card.is-buyable[data-market-card-id="shark-S1-4"]');
          if (!el) throw new Error('missing buyable shark-S1-4 card');
          el.click();
        })()`);
      } else if (['shark-S1-5', 'shark-S3-2'].includes(face.physicalId)) {
        // 敏锐：行动条直接选择使用「敏锐」忽略陷阱
        await tabShk.cdp.evalJs(`(() => {
          const btns = [...document.querySelectorAll('#action-strip .choice-chip')];
          const useBtn = btns.find(b => b.textContent.includes('敏锐') || b.textContent.includes('忽略'));
          if (!useBtn) throw new Error('missing observant chip');
          useBtn.click();
        })()`);
      } else if (face.physicalId === 'shark-S2-2') {
        // 欺诈：行动条直接选择使用「欺诈」
        await tabShk.cdp.evalJs(`(() => {
          const btns = [...document.querySelectorAll('#action-strip .choice-chip')];
          const useBtn = btns.find(b => b.textContent.includes('欺诈') && !b.textContent.includes('放弃'));
          if (!useBtn) throw new Error('missing fraud chip');
          useBtn.click();
        })()`);
      } else if (['shark-S2-4', 'shark-S4-2'].includes(face.physicalId)) {
        // 矫健（Swift）：点击技能芯片激活疾行模式，验证版图亮起 swift-dest，再从指引条执行首条疾行路线
        await tabShk.cdp.evalJs(`(() => {
          const chip = document.querySelector('.acquired-chip.is-activatable[data-card-id="${face.physicalId}"]');
          if (!chip) throw new Error('missing ready Swift chip');
          chip.click();
        })()`);
        await waitFor(() => tabShk.cdp.evalJs(`Boolean(document.querySelector('.current-spot.swift-dest') && document.querySelector('#action-strip [data-swift-idx="0"]'))`), 4000, 20, `${fixtureId} swift picker`);
        const swiftChipTxt = await tabShk.cdp.evalJs(`document.querySelector('#action-strip [data-swift-idx="0"]')?.textContent || ''`);
        assert.equal(swiftChipTxt.includes('undefined'), false, `${fixtureId} Swift 路线文案不应含 undefined: ${swiftChipTxt}`);
        await tabShk.cdp.evalJs(`document.querySelector('#action-strip [data-swift-idx="0"]').click()`);
      } else if (face.physicalId === 'shark-S3-5') {
        // 冒险：先测 GAIN 分支（rev=2），随后独立开双窗再测 KEEP 分支并校验留牌入“待使用”
        await tabShk.cdp.evalJs(`document.querySelector('.acquired-chip.is-activatable[data-card-id="shark-S3-5"]').click()`);
        await waitFor(() => tabShk.cdp.evalJs(`Boolean(document.querySelector('[data-cmd-action="SHARK_ADVENTURE_GAIN"]'))`), 4000, 20, 'adventure gain btn');
        await tabShk.cdp.evalJs(`document.querySelector('[data-cmd-action="SHARK_ADVENTURE_GAIN"]').click()`);
        targetRev = 2;
      } else {
        // 其余全部已购技能牌（包含反应/警觉/勇猛/残忍/无情/饥饿/灵活/敌视/多谋）
        // 在 shark-S3-3 上顺便实测键盘 Enter 激活
        if (face.physicalId === 'shark-S3-3') {
          usedKeyboard = true;
          await tabShk.cdp.evalJs(`document.querySelector('.acquired-chip.is-activatable[data-card-id="shark-S3-3"]').focus()`);
          await tabShk.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
          await tabShk.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        } else {
          await tabShk.cdp.evalJs(`(() => {
            const chip = document.querySelector('.acquired-chip.is-activatable[data-card-id="${face.physicalId}"]');
            if (!chip) throw new Error('missing ready chip for ${face.physicalId}');
            chip.click();
          })()`);
        }
        // 多子选项牌打开了第 7 节技能选择器时，核对牌名呈现并点击第 1 个子命令
        const hasSkillMenu = await tabShk.cdp.evalJs(`Boolean(document.querySelector('#action-strip [data-skill-idx="0"]'))`);
        if (hasSkillMenu) {
          const title = await tabShk.cdp.evalJs(`document.querySelector('#action-strip .guide-title')?.textContent || ''`);
          assert.ok(title.includes(face.name), `${fixtureId} 技能指引应包含牌名「${face.name}」，实际：${title}`);
          await tabShk.cdp.evalJs(`document.querySelector('#action-strip [data-skill-idx="0"]').click()`);
        }
        // 灵活（Agile）翻转 180° 后再点一步移动终点，完整验证转向后可继续移动
        if (['shark-S3-1', 'shark-S4-3'].includes(face.physicalId)) {
          await waitFor(async () => parseRev((await readDomSummary(tabShk)).revPill) >= 1, 4000, 20, `${fixtureId} agile rev 1`);
          await tabShk.cdp.evalJs(`(() => {
            const dst = document.querySelector('.current-spot.move-dest');
            if (!dst) throw new Error('missing reversed move dest');
            dst.click();
          })()`);
          targetRev = 2;
        }
      }

      await waitFor(async () => {
        const [oct, shk] = await Promise.all([readDomSummary(tabOct), readDomSummary(tabShk)]);
        return parseRev(oct.revPill) >= targetRev && parseRev(shk.revPill) >= targetRev;
      }, 6000, 20, `${fixtureId} dual-tab sync rev ${targetRev}`);

      const syncMs = Date.now() - t0;
      summary.timingsMs.push(syncMs);
      const [octEnd, shkEnd] = await Promise.all([readDomSummary(tabOct), readDomSummary(tabShk)]);
      assert.equal(octEnd.veilOpen, 0, `${fixtureId} oct opened veil`);
      assert.equal(shkEnd.veilOpen, 0, `${fixtureId} shk opened veil`);
      assert.ok(octEnd.invPill.includes('守恒 OK'), `${fixtureId} oct invariant bad: ${octEnd.invPill}`);
      assert.ok(shkEnd.invPill.includes('守恒 OK'), `${fixtureId} shk invariant bad: ${shkEnd.invPill}`);
      assert.equal(octEnd.lsSentinel, SENTINEL);
      assert.equal(shkEnd.lsSentinel, SENTINEL);
      assert.equal(octEnd.lsLen, 1);
      assertCleanTabs(tabOct, tabShk, fixtureId);

      // 冒险 KEEP 第二分支验证
      if (face.physicalId === 'shark-S3-5') {
        const keepPair = await openDualFixture(chrome.port, srcServer.port, 'card-shark-S3-5', 's5-adv-keep', 17);
        try {
          await keepPair.tabShk.cdp.evalJs(`document.querySelector('.acquired-chip.is-activatable[data-card-id="shark-S3-5"]').click()`);
          await waitFor(() => keepPair.tabShk.cdp.evalJs(`Boolean(document.querySelector('[data-cmd-action="SHARK_ADVENTURE_KEEP"]'))`), 4000, 20, 'adv keep btn');
          await keepPair.tabShk.cdp.evalJs(`document.querySelector('[data-cmd-action="SHARK_ADVENTURE_KEEP"]').click()`);
          await waitFor(async () => {
            const [o, s] = await Promise.all([readDomSummary(keepPair.tabOct), readDomSummary(keepPair.tabShk)]);
            return parseRev(o.revPill) === 2 && parseRev(s.revPill) === 2;
          }, 5000, 20, 'adventure keep sync');
          const afterKeep = await readDomSummary(keepPair.tabShk);
          assert.ok(afterKeep.acquiredCards.some((c) => c.text.includes('待使用')), '冒险留牌后应在已购技能区展示「待使用」牌');
          assertCleanTabs(keepPair.tabOct, keepPair.tabShk, 'shark-S3-5-KEEP');
        } finally {
          await keepPair.tabOct.close();
          await keepPair.tabShk.close();
        }
      }

      summary.cards23.push({
        physicalId: face.physicalId,
        name: face.name,
        ok: true,
        targetRev,
        syncMs,
        usedKeyboard,
      });
    } finally {
      await tabOct.close();
      await tabShk.close();
    }
  }

  // ========== Suite 2: 10 项高危边界与 UI 修复专项 Chrome 验证 ==========

  // 2.1 empty-market-energy：空市场占位 + 精准文案 + 3 骰无饥饿回袋
  {
    const { tabOct, tabShk } = await openDualFixture(chrome.port, srcServer.port, 'empty-market-energy', 's5-b1', 17);
    try {
      const initShk = await readDomSummary(tabShk);
      assert.equal(initShk.emptyMarketCount, 1, '空市场应渲染 .shark-market-empty 占位框');
      assert.ok(initShk.stripTitle.includes('已空'), `空市场标题应准确提示，实际：${initShk.stripTitle}`);
      await tabShk.cdp.evalJs(`document.querySelector('[data-cmd-action="END_SHARK_ENERGY"]').click()`);
      await waitFor(async () => parseRev((await readDomSummary(tabOct)).revPill) === 1, 5000, 20, 'b1 empty energy sync');
      const endOct = await readDomSummary(tabOct);
      assert.equal(endOct.hungerOnBoard, 0);
      assert.equal(endOct.energyFilled, 0);
      assert.equal(endOct.veilOpen, 0);
      assertCleanTabs(tabOct, tabShk, 'empty-market-energy');
      summary.boundaries.push({ id: 'empty-market-energy', ok: true });
    } finally {
      await tabOct.close();
      await tabShk.close();
    }
  }

  // 2.2 shark-swift-two-segments：Swift 芯片激活 + 版图 swift-dest + 跨空水流格两段各自递减移动
  {
    const { tabOct, tabShk } = await openDualFixture(chrome.port, srcServer.port, 'shark-swift-two-segments', 's5-b2', 17);
    try {
      await tabShk.cdp.evalJs(`document.querySelector('.acquired-chip.is-activatable[data-card-id="shark-S2-4"]').click()`);
      await waitFor(() => tabShk.cdp.evalJs(`document.querySelectorAll('.current-spot.swift-dest').length > 0 && document.querySelectorAll('#action-strip [data-swift-idx]').length > 0`), 4000, 20, 'swift two segs ui');
      const firstSwiftTxt = await tabShk.cdp.evalJs(`document.querySelector('#action-strip [data-swift-idx="0"]')?.textContent || ''`);
      assert.equal(firstSwiftTxt.includes('undefined'), false, `Swift 路线文案不应含 undefined: ${firstSwiftTxt}`);
      await tabShk.cdp.evalJs(`(() => {
        const chips = [...document.querySelectorAll('#action-strip [data-swift-idx]')];
        const twoSeg = chips.find(b => b.textContent.includes('越过') || b.textContent.includes('2')) || chips[chips.length - 1];
        twoSeg.click();
      })()`);
      await waitFor(async () => parseRev((await readDomSummary(tabOct)).revPill) === 1, 5000, 20, 'b2 swift sync');
      const shkEnd = await readDomSummary(tabShk);
      assert.equal(shkEnd.stripBadge, '放置搜索 / 打击骰');
      assertCleanTabs(tabOct, tabShk, 'shark-swift-two-segments');
      summary.boundaries.push({ id: 'shark-swift-two-segments', ok: true });
    } finally {
      await tabOct.close();
      await tabShk.close();
    }
  }

  // 2.3 shark-vigilant-store-energy：骰盘展示带「警觉」标记的保留骰并可点选，再触发 Vigilant 移入储能
  {
    const { tabOct, tabShk } = await openDualFixture(chrome.port, srcServer.port, 'shark-vigilant-store-energy', 's5-b3', 17);
    try {
      const vigDieText = await tabShk.cdp.evalJs(`(() => {
        const d = document.querySelector('#dice-tray-pool .die-actor[data-from-vigilant="1"]');
        if (!d) throw new Error('missing Vigilant saved die in dice tray');
        const lbl = d.textContent.trim();
        d.click();
        return lbl;
      })()`);
      assert.ok(vigDieText.includes('警觉'), `保留骰应带警觉标记，实际：${vigDieText}`);
      const selectedTitle = await tabShk.cdp.evalJs(`document.querySelector('#action-strip .guide-title')?.textContent || ''`);
      assert.ok(selectedTitle.includes('蓝骰不能用于搜索或打击') || selectedTitle.includes('已选'), '点选警觉保留骰后行动条应响应');
      await tabShk.cdp.evalJs(`document.querySelector('.acquired-chip.is-activatable[data-card-id="shark-S1-2"]').click()`);
      await waitFor(async () => parseRev((await readDomSummary(tabOct)).revPill) === 1, 5000, 20, 'b3 vigilant store sync');
      const endShk = await readDomSummary(tabShk);
      assert.equal(endShk.energyFilled, 1);
      assertCleanTabs(tabOct, tabShk, 'shark-vigilant-store-energy');
      summary.boundaries.push({ id: 'shark-vigilant-store-energy', ok: true });
    } finally {
      await tabOct.close();
      await tabShk.close();
    }
  }

  // 2.4 蓝骰放水流 vs 移动终点重叠优先级（S5-R02）
  {
    const { tabOct, tabShk } = await openDualFixture(chrome.port, srcServer.port, 'shark-growth-reroll-window', 's5-b4', 17);
    try {
      const moveSpaceId = await tabShk.cdp.evalJs(`document.querySelector('.current-spot.move-dest')?.dataset.spaceId || ''`);
      assert.ok(moveSpaceId, '初始应有合法移动终点');
      await tabShk.cdp.evalJs(`document.querySelector('#dice-tray-pool .die-actor[data-die-color="current"]').click()`);
      const overlap = await tabShk.cdp.evalJs(`(() => {
        const sp = document.querySelector('.current-spot[data-space-id="${moveSpaceId}"]');
        if (!sp) throw new Error('missing overlap current-spot');
        const rect = sp.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return {
          actionKind: sp.dataset.actionKind,
          hasInvite: sp.classList.contains('empty-invite'),
          hasMoveDest: sp.classList.contains('move-dest'),
          hitSelf: Boolean(hit && hit.closest('.current-spot') === sp),
        };
      })()`);
      assert.equal(overlap.actionKind, 'place');
      assert.equal(overlap.hasInvite, true);
      assert.equal(overlap.hasMoveDest, false);
      assert.equal(overlap.hitSelf, true);

      await tabShk.cdp.evalJs(`document.querySelector('.current-spot[data-space-id="${moveSpaceId}"]').click()`);
      await waitFor(async () => parseRev((await readDomSummary(tabOct)).revPill) === 1, 5000, 20, 'b4 place current sync');
      const afterPlace = await readDomSummary(tabShk);
      assert.equal(afterPlace.stripBadge, '移动 / 放水流', '放置水流不应被移动吞没，阶段仍须停留在 shark-move');
      assertCleanTabs(tabOct, tabShk, 'blue-die-vs-move-overlap');
      summary.boundaries.push({ id: 'blue-die-vs-move-overlap', ok: true, spaceId: moveSpaceId });
    } finally {
      await tabOct.close();
      await tabShk.close();
    }
  }

  // 2.5 confrontation-duel：双盲选对峙 + 零隐私泄漏 + 饥饿骰颜色渲染
  {
    const { tabOct, tabShk } = await openDualFixture(chrome.port, srcServer.port, 'confrontation-duel', 's5-b5', 17);
    try {
      assert.equal((await readDomSummary(tabOct)).duelOpen, true);
      assert.equal((await readDomSummary(tabShk)).duelOpen, true);
      await tabOct.cdp.evalJs(`document.querySelector('#duel-overlay .duel-full-card[data-duel-color="yellow"]').click()`);
      await waitFor(async () => parseRev((await readDomSummary(tabShk)).revPill) === 1, 5000, 20, 'b5 oct choice sync');
      const octChosenText = await tabOct.cdp.evalJs(`document.getElementById('duel-overlay').textContent`);
      const shkBeforeText = await tabShk.cdp.evalJs(`document.getElementById('duel-overlay').textContent`);
      assert.ok(octChosenText.includes('等待对侧标签页选择'));
      assert.equal(shkBeforeText.includes('已暗选'), false, '章鱼暗选后鲨鱼对峙舞台不应泄露对侧已选牌');

      await tabShk.cdp.evalJs(`document.querySelector('#duel-overlay .duel-full-card[data-duel-color="red"]').click()`);
      await waitFor(async () => {
        const [o, s] = await Promise.all([readDomSummary(tabOct), readDomSummary(tabShk)]);
        return parseRev(o.revPill) === 2 && parseRev(s.revPill) === 2 && !o.duelOpen && !s.duelOpen;
      }, 5000, 20, 'b5 duel resolved');
      const strikeHungerCount = await tabOct.cdp.evalJs(`document.querySelectorAll('.board-mini-die.hunger-die.strike').length`);
      assert.equal(strikeHungerCount, 1);
      assertCleanTabs(tabOct, tabShk, 'confrontation-duel');
      summary.boundaries.push({ id: 'confrontation-duel', ok: true });
    } finally {
      await tabOct.close();
      await tabShk.close();
    }
  }

  // 2.6 confrontation-last-pair：敌意受保护不可激活 + 打击自动匹配鲨鱼胜
  {
    const { tabOct, tabShk } = await openDualFixture(chrome.port, srcServer.port, 'confrontation-last-pair', 's5-b6', 17);
    try {
      const initShk = await readDomSummary(tabShk);
      assert.equal(initShk.acquiredCards.find((c) => c.cardId === 'shark-S3-3')?.ready, '0', '最后 1 对同色时敌意应为未就绪保护状态');
      await tabShk.cdp.evalJs(`document.querySelector('#dice-tray-pool .die-actor[data-die-color="strike"]').click()`);
      await tabShk.cdp.evalJs(`document.querySelector('.action-die-slot.is-strike[data-zone-id="rock-nw"]').click()`);
      await tabShk.cdp.evalJs(`document.querySelector('[data-cmd-type="END_ACTION_PLACEMENT"]').click()`);
      await tabShk.cdp.evalJs(`document.querySelector('.action-die-slot.is-revealable[data-zone-id="rock-nw"]').click()`);
      await waitFor(async () => {
        const [o, s] = await Promise.all([readDomSummary(tabOct), readDomSummary(tabShk)]);
        return o.gameover && s.gameover && parseRev(o.revPill) === 3;
      }, 6000, 20, 'b6 last-pair gameover');
      assert.ok((await readDomSummary(tabOct)).stripTitle.includes('鲨鱼获胜'));
      assertCleanTabs(tabOct, tabShk, 'confrontation-last-pair');
      summary.boundaries.push({ id: 'confrontation-last-pair', ok: true });
    } finally {
      await tabOct.close();
      await tabShk.close();
    }
  }

  // 2.7 shark-no-strike-hopeless-brink：购非红骰牌 + 第 6 红骰入饥饿触发无红骰绝境判章鱼胜
  {
    const { tabOct, tabShk } = await openDualFixture(chrome.port, srcServer.port, 'shark-no-strike-hopeless-brink', 's5-b7', 17);
    try {
      await tabShk.cdp.evalJs(`document.querySelector('.shark-card.is-buyable[data-market-card-id="shark-S3-1"]').click()`);
      await waitFor(async () => parseRev((await readDomSummary(tabShk)).revPill) === 1, 4000, 20, 'b7 buy card');
      await tabShk.cdp.evalJs(`(() => {
        const strikeEnd = [...document.querySelectorAll('#action-strip [data-cmd-action="END_SHARK_ENERGY"]')]
          .find(b => b.textContent.includes('打击骰'));
        if (!strikeEnd) throw new Error('missing strike hunger end button');
        strikeEnd.click();
      })()`);
      await waitFor(async () => {
        const [o, s] = await Promise.all([readDomSummary(tabOct), readDomSummary(tabShk)]);
        return o.gameover && s.gameover && parseRev(o.revPill) === 2;
      }, 6000, 20, 'b7 hopeless gameover');
      assert.ok((await readDomSummary(tabOct)).stripTitle.includes('章鱼获胜'));
      assertCleanTabs(tabOct, tabShk, 'shark-no-strike-hopeless-brink');
      summary.boundaries.push({ id: 'shark-no-strike-hopeless-brink', ok: true });
    } finally {
      await tabOct.close();
      await tabShk.close();
    }
  }

  // 2.8 shuffle-dual-role：章鱼盲抽 -> 鲨鱼点击空混洗槽放回（修复 S5-R08 + 零 blk-* 泄漏）
  {
    const { tabOct, tabShk } = await openDualFixture(chrome.port, srcServer.port, 'shuffle-dual-role', 's5-b8', 17);
    const baseState = buildDebugFixture('shuffle-dual-role', 17);
    try {
      await tabOct.cdp.evalJs(`document.querySelector('[data-cmd-type="SHUFFLE_DRAW"]').click()`);
      await waitFor(async () => parseRev((await readDomSummary(tabShk)).revPill) === 1, 5000, 20, 'b8 shuffle draw sync');
      await assertDomPrivacy(tabOct, tabShk, baseState, 'shuffle-dual-role-after-draw');
      const emptyCount = await tabShk.cdp.evalJs(`document.querySelectorAll('#board-overlay .is-empty-shuffle-slot').length`);
      assert.ok(emptyCount >= 2, `鲨鱼端应渲染可点击的空混洗槽，实际 ${emptyCount}`);
      await tabShk.cdp.evalJs(`document.querySelector('#board-overlay .is-empty-shuffle-slot').click()`);
      await waitFor(async () => parseRev((await readDomSummary(tabOct)).revPill) === 2, 5000, 20, 'b8 shuffle place sync');
      assertCleanTabs(tabOct, tabShk, 'shuffle-dual-role');
      summary.boundaries.push({ id: 'shuffle-dual-role', ok: true, emptySlotsShown: emptyCount });
    } finally {
      await tabOct.close();
      await tabShk.close();
    }
  }

  // 2.9 octopus-learn-eat-hidden：同回合暗置展示（「暗置」非「已售罄」）+ 回合末翻开同步
  {
    const { tabOct, tabShk } = await openDualFixture(chrome.port, srcServer.port, 'octopus-learn-eat-hidden', 's5-b9', 17);
    try {
      const beforeOct = await tabOct.cdp.evalJs(`document.querySelector('[data-pile-key="eat"]')?.textContent || ''`);
      const beforeShk = await tabShk.cdp.evalJs(`document.querySelector('[data-opp-pile="eat"]')?.textContent || ''`);
      assert.ok(beforeOct.includes('暗置'), `暗置进食堆不应显示已售罄，实际：${beforeOct}`);
      assert.ok(beforeShk.includes('暗置'), `对手进食堆胶囊应显示暗置，实际：${beforeShk}`);
      await tabOct.cdp.evalJs(`document.querySelector('[data-cmd-type="END_OCTOPUS_TURN"]').click()`);
      await waitFor(async () => parseRev((await readDomSummary(tabShk)).revPill) === 1, 5000, 20, 'b9 end oct turn sync');
      const afterShk = await tabShk.cdp.evalJs(`document.querySelector('[data-opp-pile="eat"]')?.textContent || ''`);
      assert.equal(afterShk.includes('暗置'), false, `回合末翻开后应露出进食牌名，实际：${afterShk}`);
      assertCleanTabs(tabOct, tabShk, 'octopus-learn-eat-hidden');
      summary.boundaries.push({ id: 'octopus-learn-eat-hidden', ok: true });
    } finally {
      await tabOct.close();
      await tabShk.close();
    }
  }

  // 2.10 shark-growth-reroll-window：重掷窗口启用 REROLL -> 移动后重掷芯片立即消失
  {
    const { tabOct, tabShk } = await openDualFixture(chrome.port, srcServer.port, 'shark-growth-reroll-window', 's5-b10', 17);
    try {
      const rrBefore = await tabShk.cdp.evalJs(`document.querySelectorAll('#action-strip [data-reroll-idx]').length`);
      assert.ok(rrBefore >= 1);
      await tabShk.cdp.evalJs(`document.querySelector('#action-strip [data-reroll-idx="0"]').click()`);
      await waitFor(async () => parseRev((await readDomSummary(tabOct)).revPill) === 1, 5000, 20, 'b10 reroll sync');
      await tabShk.cdp.evalJs(`document.querySelector('.current-spot.move-dest').click()`);
      await waitFor(async () => parseRev((await readDomSummary(tabOct)).revPill) === 2, 5000, 20, 'b10 move after reroll sync');
      const rrAfter = await tabShk.cdp.evalJs(`document.querySelectorAll('#action-strip [data-reroll-idx]').length`);
      assert.equal(rrAfter, 0);
      assertCleanTabs(tabOct, tabShk, 'shark-growth-reroll-window');
      summary.boundaries.push({ id: 'shark-growth-reroll-window', ok: true });
    } finally {
      await tabOct.close();
      await tabShk.close();
    }
  }

  // 2.11 octopus-fast-learning-two-steps：快速学习桌面 UI 完整两步学习 + 弃牌查看 + 玩家视角门禁（双屏开局）
  {
    const learnTab = await openTab(chrome.port, `http://127.0.0.1:${srcServer.port}/ui/table.html?mode=dual&seat=octopus&seed=1&room=s5-b11`);
    const shkSetupTab = await openTab(chrome.port, `http://127.0.0.1:${srcServer.port}/ui/table.html?mode=dual&seat=shark&seed=1&room=s5-b11`);
    try {
      await waitFor(() => learnTab.cdp.evalJs(`Boolean(document.querySelector('#action-strip [data-eff-idx="0"]'))`), 6000, 20, 'b11 oct setup ready');
      await waitFor(() => shkSetupTab.cdp.evalJs(`Boolean(document.querySelector('[data-cmd-type="SETUP_AUTO_PLACE_BLOCKS"]'))`), 6000, 20, 'b11 shk setup ready');
      await sleep(80);
      await learnTab.cdp.evalJs(`document.querySelector('#action-strip [data-eff-idx="0"]').click()`);
      await waitFor(() => shkSetupTab.cdp.evalJs(`Boolean(document.querySelector('.shark-piece'))`), 5000, 20, 'b11 shk synced den');
      await shkSetupTab.cdp.evalJs(`document.querySelector('[data-cmd-type="SETUP_AUTO_PLACE_BLOCKS"]').click()`);
      await waitFor(() => learnTab.cdp.evalJs(`Boolean([...document.querySelectorAll('#hand-dock .oct-card')].find(el => el.querySelector('.oct-card-title')?.textContent?.trim() === '快速学习'))`), 5000, 20, 'b11 fast-learning in hand');

      // 玩家视角门禁：进食牌有食物块不得显示「缺食物」；悬停手牌不弹出冗余浮窗
      const eatText = await learnTab.cdp.evalJs(`document.querySelector('[data-pile-key="eat"]')?.textContent || ''`);
      assert.equal(eatText.includes('含食物块'), true, `进食堆应显示「含食物块」，实际：${eatText}`);
      assert.equal(eatText.includes('缺食物'), false, `进食堆不应误显示「缺食物」，实际：${eatText}`);
      const hoverInspectorVisible = await learnTab.cdp.evalJs(`(() => {
        const card = document.querySelector('#hand-dock .oct-card');
        card.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
        card.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
        return document.getElementById('card-inspector')?.classList.contains('visible') || false;
      })()`);
      assert.equal(hoverInspectorVisible, false, '手牌悬停不应再弹出冗余 #card-inspector');

      const clickedPlay = await learnTab.cdp.evalJs(`(() => {
        const card = [...document.querySelectorAll('#hand-dock .oct-card.is-actionable')].find(el => el.querySelector('.oct-card-title')?.textContent?.trim() === '快速学习');
        if (!card) return false;
        card.click();
        return true;
      })()`);
      assert.equal(clickedPlay, true, 'seed=1 开局手牌应可点击打出「快速学习」');

      await waitFor(() => learnTab.cdp.evalJs(`document.querySelectorAll('.board-block.is-target').length > 0`), 5000, 20, 'b11 payment zones');
      await learnTab.cdp.evalJs(`document.querySelector('.board-block.is-target').click()`);

      await waitFor(() => learnTab.cdp.evalJs(`document.querySelectorAll('#active-market-grid .market-stack.is-learnable').length > 0`), 5000, 20, 'b11 first learnable market');
      const pickFirstOk = await learnTab.cdp.evalJs(`(() => {
        const stacks = [...document.querySelectorAll('#active-market-grid .market-stack.is-learnable')];
        const nonEat = stacks.find(el => el.dataset.pileKey !== 'eat') || stacks[0];
        if (!nonEat) return null;
        nonEat.click();
        return nonEat.dataset.pileKey;
      })()`);
      assert.ok(pickFirstOk, '第 1 项学习应存在可点击高亮牌堆');
      if (pickFirstOk === 'eat') {
        await waitFor(() => learnTab.cdp.evalJs(`document.querySelectorAll('.board-block.is-target').length > 0`), 5000, 20, 'b11 first eat exchange');
        await learnTab.cdp.evalJs(`document.querySelector('.board-block.is-target').click()`);
      }

      await waitFor(() => learnTab.cdp.evalJs(`Boolean(document.getElementById('btn-cont-learn'))`), 5000, 20, 'b11 continue learning button');
      await learnTab.cdp.evalJs(`document.getElementById('btn-cont-learn').click()`);

      await waitFor(
        () => learnTab.cdp.evalJs(`(document.querySelectorAll('#active-market-grid .market-stack.is-learnable').length + document.querySelectorAll('#reserve-grid .reserve-chip.is-learnable').length) > 0`),
        5000,
        20,
        'b11 second learnable market/reserve'
      );
      const secondGuide = await readDomSummary(learnTab);
      assert.equal(secondGuide.stripBadge, '学习选择', `第 2 项学习应进入学习选择指引，实际：${JSON.stringify(secondGuide)}`);

      const pickSecondOk = await learnTab.cdp.evalJs(`(() => {
        const stacks = [...document.querySelectorAll('#active-market-grid .market-stack.is-learnable')];
        const nonEat = stacks.find(el => el.dataset.pileKey !== 'eat') || stacks[0];
        if (nonEat) { nonEat.click(); return nonEat.dataset.pileKey; }
        const chip = document.querySelector('#reserve-grid .reserve-chip.is-learnable');
        if (chip) { chip.click(); return 'reserve'; }
        return null;
      })()`);
      assert.ok(pickSecondOk, '第 2 项学习应成功点选高亮牌堆或备用池方块');
      if (pickSecondOk === 'eat' || pickSecondOk === 'reserve') {
        await waitFor(() => learnTab.cdp.evalJs(`document.querySelectorAll('.board-block.is-target').length > 0`), 5000, 20, 'b11 second exchange');
        await learnTab.cdp.evalJs(`document.querySelector('.board-block.is-target').click()`);
      }

      await waitFor(() => learnTab.cdp.evalJs(`document.querySelectorAll('#action-strip [data-eff-idx]').length > 0`), 5000, 20, 'b11 topdeck choices');
      await learnTab.cdp.evalJs(`document.querySelector('#action-strip [data-eff-idx="0"]').click()`);
      await waitFor(() => learnTab.cdp.evalJs(`/剩 1 步/.test(document.getElementById('phase-badge')?.textContent || '')`), 5000, 20, 'b11 action decremented');

      // 弃牌堆点击弹窗查看与废弃区切换
      await waitFor(() => learnTab.cdp.evalJs(`Boolean(document.querySelector('[data-pile-modal-trigger="discard"]'))`), 5000, 20, 'b11 discard slot trigger');
      await learnTab.cdp.evalJs(`document.querySelector('[data-pile-modal-trigger="discard"]').click()`);
      await waitFor(() => learnTab.cdp.evalJs(`document.getElementById('pile-modal')?.classList.contains('open') && document.querySelectorAll('#pile-modal .pile-modal-item').length >= 1`), 5000, 20, 'b11 pile modal open');
      await learnTab.cdp.evalJs(`document.querySelector('#pile-modal [data-pile-tab="trash"]').click()`);
      await waitFor(() => learnTab.cdp.evalJs(`Boolean(document.querySelector('#pile-modal [data-pile-tab="trash"].active'))`), 5000, 20, 'b11 pile modal trash tab');
      await learnTab.cdp.evalJs(`document.getElementById('btn-close-pile-modal').click()`);
      await waitFor(() => learnTab.cdp.evalJs(`!document.getElementById('pile-modal')?.classList.contains('open')`), 5000, 20, 'b11 pile modal closed');

      await assertCleanPlayerText(learnTab, 'octopus-fast-learning-two-steps');
      await assertCleanPlayerText(shkSetupTab, 'octopus-fast-learning-two-steps-shk');
      assertCleanTabs(learnTab, shkSetupTab, 'octopus-fast-learning-two-steps');
      summary.boundaries.push({ id: 'octopus-fast-learning-two-steps', ok: true });
    } finally {
      await learnTab.close();
      await shkSetupTab.close();
    }
  }

  // 2.12 parallel-setup-dual：双窗并行开局（鲨鱼逐格盲摆 1 枚 -> 章鱼选巢 -> 鲨鱼一键盲摆剩余 8 枚 -> 进入第 1 回合）
  {
    const { tabOct, tabShk } = await openDualFixture(chrome.port, srcServer.port, 'fresh-setup', 's5-b12', 17);
    try {
      const freshState = buildDebugFixture('fresh-setup', 17);
      await waitFor(() => tabShk.cdp.evalJs(`document.querySelectorAll('.is-empty-setup-slot').length === 9`), 5000, 20, 'b12 9 empty setup slots');
      await tabShk.cdp.evalJs(`document.querySelector('.is-empty-setup-slot').click()`);
      await waitFor(async () => parseRev((await readDomSummary(tabOct)).revPill) === 1, 5000, 20, 'b12 shark place 1 sync');
      await assertDomPrivacy(tabOct, tabShk, freshState, 'parallel-setup-step1');

      await tabOct.cdp.evalJs(`document.querySelector('#action-strip [data-eff-idx="0"]').click()`);
      await waitFor(async () => parseRev((await readDomSummary(tabShk)).revPill) === 2, 5000, 20, 'b12 oct den sync');
      const shkMid = await readDomSummary(tabShk);
      assert.equal(shkMid.stripBadge, '开局并行布置');

      await tabShk.cdp.evalJs(`document.querySelector('[data-cmd-type="SETUP_AUTO_PLACE_BLOCKS"]').click()`);
      await waitFor(async () => parseRev((await readDomSummary(tabOct)).revPill) === 3, 5000, 20, 'b12 shark finish setup sync');
      const octStarted = await readDomSummary(tabOct);
      assert.ok(octStarted.phaseBadge.includes('章鱼行动'), `双方完成开局后应进入章鱼第 1 回合，实际：${octStarted.phaseBadge}`);
      await assertCleanPlayerText(tabOct, 'parallel-setup-dual-oct');
      await assertCleanPlayerText(tabShk, 'parallel-setup-dual-shk');
      assertCleanTabs(tabOct, tabShk, 'parallel-setup-dual');
      summary.boundaries.push({ id: 'parallel-setup-dual', ok: true });
    } finally {
      await tabOct.close();
      await tabShk.close();
    }
  }

  // 2.13 shark-growth-color-and-pending：游过水流格实时 pendingGrowth 预览 + 回合末蓝骰进成长、未用黄骰进储能 + 无内部 ID 文案（双屏同步）
  {
    const tabOct = await openTab(chrome.port, `http://127.0.0.1:${srcServer.port}/ui/table.html?mode=dual&seat=octopus&seed=8&room=s5-b13`);
    const tabShk = await openTab(chrome.port, `http://127.0.0.1:${srcServer.port}/ui/table.html?mode=dual&seat=shark&seed=8&room=s5-b13`);
    try {
      await waitFor(() => tabOct.cdp.evalJs(`Boolean(document.querySelector('#action-strip [data-eff-idx="0"]'))`), 6000, 20, 'b13 oct setup ready');
      await waitFor(() => tabShk.cdp.evalJs(`Boolean(document.querySelector('[data-cmd-type="SETUP_AUTO_PLACE_BLOCKS"]'))`), 6000, 20, 'b13 shk setup ready');
      await sleep(80);
      await tabOct.cdp.evalJs(`document.querySelector('#action-strip [data-eff-idx="0"]').click()`);
      await waitFor(() => tabShk.cdp.evalJs(`Boolean(document.querySelector('.shark-piece'))`), 5000, 20, 'b13 shk synced den');
      await tabShk.cdp.evalJs(`document.querySelector('[data-cmd-type="SETUP_AUTO_PLACE_BLOCKS"]').click()`);
      await waitFor(() => tabOct.cdp.evalJs(`/章鱼行动/.test(document.getElementById('phase-badge')?.textContent || '')`), 5000, 20, 'b13 oct turn 1');

      for (let i = 0; i < 2; i += 1) {
        await waitFor(() => tabOct.cdp.evalJs(`Boolean(document.querySelector('#hand-dock .discard-mini-btn'))`), 5000, 20, `b13 discard ${i}`);
        await tabOct.cdp.evalJs(`document.querySelector('#hand-dock .discard-mini-btn').click()`);
        const hasNoHide = await tabOct.cdp.evalJs(`Boolean(document.getElementById('btn-discard-no-hide'))`);
        if (hasNoHide) await tabOct.cdp.evalJs(`document.getElementById('btn-discard-no-hide').click()`);
        await sleep(50);
      }
      await waitFor(() => tabOct.cdp.evalJs(`Boolean(document.querySelector('[data-cmd-type="END_OCTOPUS_TURN"]'))`), 5000, 20, 'b13 end oct turn');
      await tabOct.cdp.evalJs(`document.querySelector('[data-cmd-type="END_OCTOPUS_TURN"]').click()`);

      await waitFor(() => tabShk.cdp.evalJs(`Boolean(document.querySelector('[data-draw-idx="0"]'))`), 5000, 20, 'b13 shark draw');
      await tabShk.cdp.evalJs(`document.querySelector('[data-draw-idx="0"]').click()`);
      await waitFor(() => tabShk.cdp.evalJs(`Boolean(document.querySelector('[data-cmd-type="ROLL_DRAWN_DICE"]'))`), 5000, 20, 'b13 shark roll');
      await tabShk.cdp.evalJs(`document.querySelector('[data-cmd-type="ROLL_DRAWN_DICE"]').click()`);

      await waitFor(() => tabShk.cdp.evalJs(`Boolean(document.querySelector('.die-actor[data-die-color="current"]'))`), 5000, 20, 'b13 current die');
      await tabShk.cdp.evalJs(`document.querySelector('.die-actor[data-die-color="current"]').click()`);
      await waitFor(() => tabShk.cdp.evalJs(`Boolean(document.querySelector('.current-spot.empty-invite[data-space-id="cur-1"]'))`), 5000, 20, 'b13 cur-1 invite');
      await tabShk.cdp.evalJs(`document.querySelector('.current-spot.empty-invite[data-space-id="cur-1"]').click()`);
      await waitFor(() => tabShk.cdp.evalJs(`Boolean(document.querySelector('.current-spot.move-dest[data-space-id="cur-2"]'))`), 5000, 20, 'b13 cur-2 dest');
      await assertCleanPlayerText(tabShk, 'shark-place-current-toast');

      await tabShk.cdp.evalJs(`document.querySelector('.current-spot.move-dest[data-space-id="cur-2"]').click()`);
      await waitFor(() => tabShk.cdp.evalJs(`document.querySelectorAll('.growth-pips i.pending.current').length >= 1`), 5000, 20, 'b13 pendingGrowth current preview');

      await waitFor(() => tabShk.cdp.evalJs(`Boolean(document.querySelector('[data-cmd-type="END_SHARK_TURN"]'))`), 5000, 20, 'b13 end shark turn');
      await tabShk.cdp.evalJs(`document.querySelector('[data-cmd-type="END_SHARK_TURN"]').click()`);
      await waitFor(() => tabShk.cdp.evalJs(`document.querySelectorAll('.growth-pips i.filled.current').length === 1`), 5000, 20, 'b13 filled current in growth');

      const growthStats = await tabShk.cdp.evalJs(`({
        filledCurrent: document.querySelectorAll('.growth-pips i.filled.current').length,
        filledSearch: document.querySelectorAll('.growth-pips i.filled.search').length,
        energySearch: document.querySelectorAll('.energy-slot.filled.search').length,
      })`);
      assert.deepEqual(growthStats, { filledCurrent: 1, filledSearch: 0, energySearch: 1 }, `成长轨应为蓝骰、储能槽应为未用黄骰，实际：${JSON.stringify(growthStats)}`);
      await assertCleanPlayerText(tabShk, 'shark-growth-color-and-pending');
      await assertCleanPlayerText(tabOct, 'shark-growth-color-and-pending-oct');
      assertCleanTabs(tabOct, tabShk, 'shark-growth-color-and-pending');
      summary.boundaries.push({ id: 'shark-growth-color-and-pending', ok: true });
    } finally {
      await tabOct.close();
      await tabShk.close();
    }
  }

  // ========== Suite 3: 双视口布局核验 + 非 Debug 零加载 + 打包 Option A 降级 ==========
  const vpPair = await openDualFixture(chrome.port, srcServer.port, 'fresh-setup', 's5-viewport', 17);
  try {
    const freshState = buildDebugFixture('fresh-setup', 17);
    await assertDomPrivacy(vpPair.tabOct, vpPair.tabShk, freshState, 'fresh-setup');
    for (const [w, h] of [[1600, 1080], [1280, 800]]) {
      await vpPair.tabOct.cdp.send('Emulation.setDeviceMetricsOverride', {
        width: w, height: h, deviceScaleFactor: 1, mobile: false,
      });
      await sleep(100);
      const layout = await vpPair.tabOct.cdp.evalJs(`(() => {
        const doc = document.documentElement;
        const dbg = document.getElementById('kelp-debug-root')?.getBoundingClientRect();
        const strip = document.getElementById('action-strip')?.getBoundingClientRect();
        const overlap = Boolean(dbg && strip && !(dbg.right <= strip.left || dbg.left >= strip.right || dbg.bottom <= strip.top || dbg.top >= strip.bottom));
        return { scrollWidth: doc.scrollWidth, innerWidth: window.innerWidth, overlap };
      })()`);
      assert.ok(layout.scrollWidth <= layout.innerWidth + 2, `${w}x${h} 发生横向溢出: ${layout.scrollWidth} > ${layout.innerWidth}`);
      assert.equal(layout.overlap, false, `${w}x${h} 折叠调试条不得遮挡行动指引条`);
      summary.viewports.push({ width: w, height: h, ok: true, ...layout });
    }
  } finally {
    await vpPair.tabOct.close();
    await vpPair.tabShk.close();
  }

  // 非 ?debug=1 零请求、零热座与模式弹窗检查
  srcRequests.length = 0;
  const normalTab = await openTab(chrome.port, `http://127.0.0.1:${srcServer.port}/ui/table.html?seed=17`);
  await waitFor(() => normalTab.cdp.evalJs(`document.getElementById('mode-modal')?.classList.contains('open') === true`), 6000, 20, 'non-debug mode modal ready');
  await sleep(150);
  const debugReqs = srcRequests.filter((u) => u.includes('debug-'));
  const hasDbgRoot = await normalTab.cdp.evalJs(`Boolean(document.getElementById('kelp-debug-root'))`);
  const normalDom = await readDomSummary(normalTab);
  assert.equal(debugReqs.length, 0);
  assert.equal(hasDbgRoot, false);
  assert.equal(normalDom.hasPrivacyVeil, false);
  assert.equal(normalDom.hasBtnPrivacy, false);
  assert.equal(normalDom.hasSeatBtn, false);
  assert.equal(normalDom.hasDemoTag, true);
  assert.equal(normalTab.exceptions.length, 0);
  summary.nonDebug = { ok: true, debugRequests: 0, modeModalOpen: true, exceptions: 0 };
  await normalTab.close();

  // 打包生产站点 ?debug=1 Option A 静默降级检查
  const pkgTab = await openTab(chrome.port, `http://127.0.0.1:${siteServer.port}/ui/table.html?debug=1&seed=17`);
  await waitFor(() => pkgTab.cdp.evalJs(`Boolean(document.querySelector('#action-strip .action-badge'))`), 5000, 20, 'packaged site ready');
  await sleep(200);
  const pkgUi = await readDomSummary(pkgTab);
  const pkgHasDbg = await pkgTab.cdp.evalJs(`Boolean(document.getElementById('kelp-debug-root'))`);
  assert.equal(pkgHasDbg, false);
  assert.equal(pkgTab.exceptions.length, 0);
  assert.equal(pkgUi.stripBadge, '开局并行布置');
  summary.packagedOptionA = { ok: true, badge: pkgUi.stripBadge, exceptions: 0 };
  await pkgTab.close();

  // ========== Suite 4: Stage 6 打包生产站点（模式弹窗、AI 对战、断点续玩、双屏同步、旧档锁定） ==========
  // 4.1 裸开模式选择弹窗 + 同浏览器提示 + 零热座 + 零 debug 请求
  {
    siteRequests.length = 0;
    const entryTab = await openTab(chrome.port, `http://127.0.0.1:${siteServer.port}/ui/table.html?seed=101`);
    try {
      await waitFor(() => entryTab.cdp.evalJs(`document.getElementById('mode-modal')?.classList.contains('open') === true`), 6000, 20, 's6-4.1 mode modal');
      const info = await entryTab.cdp.evalJs(`({
        modalText: document.getElementById('mode-modal')?.innerText || '',
        hasStartAi: Boolean(document.getElementById('btn-start-ai')),
        hasStartDual: Boolean(document.getElementById('btn-start-dual')),
      })`);
      const dom = await readDomSummary(entryTab);
      assert.equal(dom.modeModalOpen, true);
      assert.equal(info.hasStartAi, true);
      assert.equal(info.hasStartDual, true);
      assert.equal(info.modalText.includes('同一浏览器的普通窗口'), true, `应显示同浏览器同步提示，实际：${info.modalText}`);
      assert.equal(dom.hasPrivacyVeil, false);
      assert.equal(dom.hasBtnPrivacy, false);
      assert.equal(dom.hasSeatBtn, false);
      assert.equal(dom.hasDemoTag, true);
      assert.equal(siteRequests.filter((u) => u.includes('debug-')).length, 0);
      await assertCleanPlayerText(entryTab, 'stage6-mode-modal');
      assert.equal(entryTab.exceptions.length, 0);
      summary.stage6.push({ id: '4.1-mode-modal-entry', ok: true });
    } finally {
      await entryTab.close();
    }
  }

  // 4.2 单人人机（人类章鱼 vs 标准鲨鱼 AI）：9 枚按序盲摆 -> 人类首回合 -> AI 鲨鱼回合 -> 刷新断点续玩
  {
    const aiOctTab = await openTab(chrome.port, `http://127.0.0.1:${siteServer.port}/ui/table.html?seed=102&fastAi=1`);
    try {
      await waitFor(() => aiOctTab.cdp.evalJs(`document.getElementById('mode-modal')?.classList.contains('open') === true`), 6000, 20, 's6-4.2 modal open');
      await aiOctTab.cdp.evalJs(`(() => { localStorage.clear(); document.getElementById('btn-start-ai').click(); })()`);
      await waitFor(
        () => aiOctTab.cdp.evalJs(`!document.getElementById('mode-modal')?.classList.contains('open') && document.querySelectorAll('.board-block').length === 9 && document.querySelectorAll('#action-strip [data-eff-idx]').length > 0 && document.querySelector('#action-strip .action-badge')?.textContent !== 'AI 行动中'`),
        12000,
        25,
        's6-4.2 AI shark 9-tile setup finished'
      );
      await aiOctTab.cdp.evalJs(`document.querySelector('#action-strip [data-eff-idx="0"]').click()`);
      for (let i = 0; i < 2; i += 1) {
        await waitFor(() => aiOctTab.cdp.evalJs(`Boolean(document.querySelector('#hand-dock .discard-mini-btn'))`), 6000, 25, `s6-4.2 discard ${i}`);
        await aiOctTab.cdp.evalJs(`document.querySelector('#hand-dock .discard-mini-btn').click()`);
        await sleep(30);
        const hasNoHide = await aiOctTab.cdp.evalJs(`Boolean(document.getElementById('btn-discard-no-hide'))`);
        if (hasNoHide) await aiOctTab.cdp.evalJs(`document.getElementById('btn-discard-no-hide').click()`);
      }
      await waitFor(() => aiOctTab.cdp.evalJs(`Boolean(document.querySelector('[data-cmd-type="END_OCTOPUS_TURN"]'))`), 6000, 25, 's6-4.2 end oct turn');
      await aiOctTab.cdp.evalJs(`document.querySelector('[data-cmd-type="END_OCTOPUS_TURN"]').click()`);

      await waitFor(
        () => aiOctTab.cdp.evalJs(`(() => {
          const badge = document.getElementById('phase-badge')?.textContent || '';
          const strip = document.querySelector('#action-strip .action-badge')?.textContent || '';
          return !strip.includes('AI') && (/R[2-9]/.test(badge) && badge.includes('章鱼行动') || badge.includes('触发陷阱') || badge.includes('秘密对峙') || badge.includes('对局结束'));
        })()`),
        20000,
        40,
        's6-4.2 AI shark turn 1 finished'
      );
      await sleep(80);

      const rawSave = await aiOctTab.cdp.evalJs(`localStorage.getItem('kelp-local-save-1-seed-102')`);
      assert.ok(rawSave, '人机对局应写入 kelp-local-save-1-seed-102 槽位');
      const parsedSave = JSON.parse(rawSave);
      assert.equal(parsedSave.format, 'kelp-local-save-2');
      assert.equal(parsedSave.contract, 'graph-28-ai');
      assert.equal(parsedSave.mode, 'ai');
      assert.equal(parsedSave.seat, 'octopus');
      assert.equal(parsedSave.difficulty, 'normal');
      assert.equal(Number.isInteger(parsedSave.aiRngState), true);
      assert.equal(parsedSave.aiMemory?.role, 'shark');
      const decoded = decodeSave(rawSave);
      assert.equal(decoded.mode, 'ai');

      const phaseBeforeReload = await aiOctTab.cdp.evalJs(`document.getElementById('phase-badge')?.textContent || ''`);
      await aiOctTab.navigate(`http://127.0.0.1:${siteServer.port}/ui/table.html?seed=102&fastAi=1`);
      await waitFor(
        () => aiOctTab.cdp.evalJs(`(document.querySelector('#phase-badge')?.textContent || '').includes('（') && !document.getElementById('mode-modal')?.classList.contains('open')`),
        8000,
        25,
        's6-4.2 reload resume without modal'
      );
      const resumed = await readDomSummary(aiOctTab);
      assert.equal(resumed.modeModalOpen, false);
      assert.equal(resumed.seat, 'octopus');
      assert.ok(resumed.phaseBadge.includes(phaseBeforeReload.split('（')[0]), `刷新应恢复至相同回合阶段，原=${phaseBeforeReload}，现=${resumed.phaseBadge}`);
      await assertCleanPlayerText(aiOctTab, 'stage6-ai-octopus-resume');
      assert.equal(aiOctTab.exceptions.length, 0);
      summary.stage6.push({ id: '4.2-ai-octopus-and-save-resume', ok: true, resumedPhase: resumed.phaseBadge });
    } finally {
      await aiOctTab.close();
    }
  }

  // 4.3 单人人机（人类鲨鱼 vs 标准章鱼 AI）：AI 自动布巢 -> 人类盲摆 -> AI 章鱼首回合交接人类抽骰
  {
    const aiShkTab = await openTab(chrome.port, `http://127.0.0.1:${siteServer.port}/ui/table.html?mode=ai&seat=shark&ai=normal&seed=103&fastAi=1`);
    try {
      await waitFor(
        () => aiShkTab.cdp.evalJs(`Boolean(document.querySelector('[data-cmd-type="SETUP_AUTO_PLACE_BLOCKS"]')) && Boolean(document.querySelector('.shark-piece'))`),
        12000,
        25,
        's6-4.3 AI octopus chose den'
      );
      await aiShkTab.cdp.evalJs(`document.querySelector('[data-cmd-type="SETUP_AUTO_PLACE_BLOCKS"]').click()`);
      await waitFor(
        () => aiShkTab.cdp.evalJs(`(() => {
          const badge = document.getElementById('phase-badge')?.textContent || '';
          const strip = document.querySelector('#action-strip .action-badge')?.textContent || '';
          const slot = document.querySelector('.is-empty-shuffle-slot'); if (slot) slot.click();
          return !strip.includes('AI') && !slot && (badge.includes('鲨鱼抽骰') || badge.includes('秘密对峙') || badge.includes('对局结束'));
        })()`),
        20000,
        40,
        's6-4.3 AI octopus turn 1 handed to shark'
      ).catch(async (e) => {
        const diag = await aiShkTab.cdp.evalJs(`JSON.stringify({badge: document.getElementById('phase-badge')?.textContent, strip: document.getElementById('action-strip')?.innerText, toast: document.body.innerText.slice(0,300)})`);
        throw new Error(`${e.message} diag=${diag}`);
      });
      const hiddenLeak = await aiShkTab.cdp.evalJs(`document.querySelectorAll('.board-block.is-hidden-face.type-octopus').length`);
      assert.equal(hiddenLeak, 0, '鲨鱼视角暗方块绝不能暴露章鱼真实类型');
      await assertCleanPlayerText(aiShkTab, 'stage6-ai-shark');
      assert.equal(aiShkTab.exceptions.length, 0);
      summary.stage6.push({ id: '4.3-ai-shark-vs-octopus', ok: true });
    } finally {
      await aiShkTab.close();
    }
  }

  // 4.4 生产本地双屏同步（零 debug 请求、零切席/遮罩）
  {
    siteRequests.length = 0;
    const tabA = await openTab(chrome.port, `http://127.0.0.1:${siteServer.port}/ui/table.html?mode=dual&seat=octopus&seed=104&room=s6-dual-104`);
    const tabB = await openTab(chrome.port, `http://127.0.0.1:${siteServer.port}/ui/table.html?mode=dual&seat=shark&seed=104&room=s6-dual-104`);
    try {
      await waitFor(() => tabA.cdp.evalJs(`Boolean(document.querySelector('#action-strip [data-eff-idx="0"]'))`), 6000, 20, 's6-4.4 tabA ready');
      await waitFor(() => tabB.cdp.evalJs(`Boolean(document.querySelector('[data-cmd-type="SETUP_AUTO_PLACE_BLOCKS"]'))`), 6000, 20, 's6-4.4 tabB ready');
      await sleep(80);
      await tabA.cdp.evalJs(`document.querySelector('#action-strip [data-eff-idx="0"]').click()`);
      await waitFor(() => tabB.cdp.evalJs(`Boolean(document.querySelector('.shark-piece'))`), 5000, 20, 's6-4.4 tabB synced den');
      const waitUi = await readDomSummary(tabA);
      assert.equal(waitUi.stripBadge, '双屏同步等待');
      assert.equal(waitUi.hasOpenPeerStrip, true);
      assert.equal(waitUi.hasDirectSeat, false);
      assert.equal(waitUi.handoverBtn, false);

      await tabB.cdp.evalJs(`document.querySelector('.is-empty-setup-slot').click()`);
      await waitFor(() => tabA.cdp.evalJs(`document.querySelectorAll('.board-block').length === 1`), 5000, 20, 's6-4.4 tabA synced 1 block');
      await tabB.cdp.evalJs(`document.querySelector('[data-cmd-type="SETUP_AUTO_PLACE_BLOCKS"]').click()`);
      await waitFor(() => tabA.cdp.evalJs(`/章鱼行动/.test(document.getElementById('phase-badge')?.textContent || '')`), 5000, 20, 's6-4.4 tabA turn 1');
      await waitFor(() => tabB.cdp.evalJs(`/章鱼行动/.test(document.getElementById('phase-badge')?.textContent || '')`), 5000, 20, 's6-4.4 tabB turn 1');

      assert.equal(siteRequests.filter((u) => u.includes('debug-')).length, 0);
      await assertCleanPlayerText(tabA, 'stage6-dual-oct');
      await assertCleanPlayerText(tabB, 'stage6-dual-shk');
      assertCleanTabs(tabA, tabB, 'stage6-dual');
      summary.stage6.push({ id: '4.4-prod-dual-screen-sync', ok: true });
    } finally {
      await tabA.close();
      await tabB.close();
    }
  }

  // 4.5 旧版 kelp-local-save-1 存档锁定与显式清除解锁
  {
    const legTab = await openTab(chrome.port, `http://127.0.0.1:${siteServer.port}/ui/uikit.html`);
    try {
      await waitFor(() => legTab.cdp.evalJs(`document.readyState === 'complete'`), 5000, 20, 's6-4.5 uikit ready');
      const legacyRaw = JSON.stringify({
        format: 'kelp-local-save-1',
        role: 'octopus',
        state: buildDebugFixture('fresh-setup', 105),
      });
      await legTab.cdp.evalJs(`localStorage.setItem('kelp-local-save-1-seed-105', ${JSON.stringify(legacyRaw)})`);
      await legTab.navigate(`http://127.0.0.1:${siteServer.port}/ui/table.html?seed=105&fastAi=1`);
      await waitFor(() => legTab.cdp.evalJs(`Boolean(document.getElementById('legacy-save-alert'))`), 6000, 25, 's6-4.5 legacy save alert');
      const intactRaw = await legTab.cdp.evalJs(`localStorage.getItem('kelp-local-save-1-seed-105')`);
      assert.equal(intactRaw, legacyRaw, '加载旧档锁定时绝不得私自覆盖或清空原槽位');

      await legTab.cdp.evalJs(`document.getElementById('btn-clear-locked-save').click()`);
      await waitFor(() => legTab.cdp.evalJs(`!document.getElementById('legacy-save-alert')`), 4000, 20, 's6-4.5 legacy cleared');
      const clearedRaw = await legTab.cdp.evalJs(`localStorage.getItem('kelp-local-save-1-seed-105')`);
      assert.equal(clearedRaw, null);

      await legTab.cdp.evalJs(`document.getElementById('btn-start-ai').click()`);
      await waitFor(() => legTab.cdp.evalJs(`!document.getElementById('mode-modal')?.classList.contains('open') && Boolean(localStorage.getItem('kelp-local-save-1-seed-105'))`), 10000, 25, 's6-4.5 fresh save v2 written');
      const newParsed = JSON.parse(await legTab.cdp.evalJs(`localStorage.getItem('kelp-local-save-1-seed-105')`));
      assert.equal(newParsed.format, 'kelp-local-save-2');
      assert.equal(newParsed.contract, 'graph-28-ai');
      assert.equal(legTab.exceptions.length, 0);
      summary.stage6.push({ id: '4.5-legacy-save-lock-and-clear', ok: true });
    } finally {
      await legTab.close();
    }
  }

  const maxSyncMs = Math.max(...summary.timingsMs);
  const avgSyncMs = Math.round(summary.timingsMs.reduce((a, b) => a + b, 0) / summary.timingsMs.length);
  console.log(JSON.stringify({
    ok: true,
    cardsCount: summary.cards23.length,
    boundariesCount: summary.boundaries.length,
    stage6Count: summary.stage6.length,
    maxSyncMs,
    avgSyncMs,
    summary,
  }, null, 2));
} finally {
  await chrome.close();
  await srcServer.close();
  await siteServer.close();
  await rm(profileDir, { recursive: true, force: true }).catch(() => {});
}
