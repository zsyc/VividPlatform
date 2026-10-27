#!/usr/bin/env node
/**
 * Kelp 对战页浏览器验收（plans/D1.md §5、§6）。
 *
 * 职责：只驱动浏览器观察页面，不实现任何规则判定：
 * 1. 打开页面并等待版图/引擎视图渲染完成。
 * 2. 断言版图、两条轨道、命令区、角色与阶段信息均来自页面自身渲染。
 * 3. 断言首屏在两种视口下都没有横向/纵向滚动。
 * 4. 截图写入 --out，控制台记录写入 --console。
 * 5. 切到鲨鱼视角审计隐藏方块渲染是否有身份泄露。
 * 6. 切回章鱼视角提交一条合法命令，确认页面状态确实推进。
 * 7. 汇总 console.error / pageerror / 未处理 rejection / 网络失败，任一出现即退出非 0。
 *
 * 用法：
 *   node scripts/capture-review.mjs --url http://127.0.0.1:4173 \
 *     --out reviews/d1-home.png --console reviews/d1-console.log
 *
 * 可选参数：
 *   --width 1280 --height 633          首屏视口（默认 1280×633）
 *   --alt-width 1440 --alt-height 900  第二视口（默认 1440×900）
 *   --chrome <path>                    指定 Chromium/Chrome 可执行文件
 *   --timeout 30000                    页面加载与交互等待上限（毫秒）
 *
 * 浏览器查找顺序：--chrome → KELP_CHROME_PATH / CHROME_PATH / CHROME_BIN →
 * /opt/hermes/tools 下的 chromium-<版本>/chrome-linux/chrome → 系统 Chromium/Chrome 常见位置。
 * 只使用 Node 内置能力（child_process + 全局 WebSocket + CDP），不安装任何 npm 依赖。
 *
 * 退出码：0 = 全部检查通过；1 = 任一检查失败或浏览器无法启动。
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const USAGE = `用法：node scripts/capture-review.mjs --url <页面地址> --out <截图路径> --console <控制台日志路径>
可选：--width 1280 --height 633 --alt-width 1440 --alt-height 900 --chrome <浏览器路径> --timeout <毫秒>`;

const ERROR_KINDS = new Set(['console.error', 'console.assert', 'pageerror', 'unhandledrejection', 'network.error', 'fatal']);
const CHROME_FALLBACKS = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/opt/google/chrome/chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/* ------------------------------------------------------------------ */
/* 参数                                                                */
/* ------------------------------------------------------------------ */

function parseArgs(argv) {
  const options = { width: 1280, height: 633, altWidth: 1440, altHeight: 900, timeout: 30000 };
  const flags = {
    '--url': 'url',
    '--out': 'out',
    '--console': 'console',
    '--width': 'width',
    '--height': 'height',
    '--alt-width': 'altWidth',
    '--alt-height': 'altHeight',
    '--chrome': 'chrome',
    '--timeout': 'timeout',
  };
  const numeric = new Set(['width', 'height', 'altWidth', 'altHeight', 'timeout']);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      console.log(USAGE);
      process.exit(0);
    }
    let flag = arg;
    let inline;
    if (arg.startsWith('--') && arg.includes('=')) {
      const cut = arg.indexOf('=');
      flag = arg.slice(0, cut);
      inline = arg.slice(cut + 1);
    }
    const key = flags[flag];
    if (!key) throw new Error(`未知参数：${arg}\n${USAGE}`);
    const value = inline === undefined ? argv[++index] : inline;
    if (value === undefined) throw new Error(`参数 ${flag} 缺少取值\n${USAGE}`);
    if (numeric.has(key)) {
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed <= 0) throw new Error(`参数 ${flag} 必须是正数，收到 ${value}`);
      options[key] = Math.trunc(parsed);
    } else {
      options[key] = value;
    }
  }
  for (const required of ['url', 'out', 'console']) {
    if (!options[required]) throw new Error(`缺少必填参数 --${required}\n${USAGE}`);
  }
  return options;
}

/* ------------------------------------------------------------------ */
/* 浏览器                                                              */
/* ------------------------------------------------------------------ */

function findChrome(explicit) {
  const candidates = [];
  if (explicit) candidates.push(explicit);
  for (const name of ['KELP_CHROME_PATH', 'CHROME_PATH', 'CHROME_BIN']) {
    if (process.env[name]) candidates.push(process.env[name]);
  }
  const toolsDir = '/opt/hermes/tools';
  if (existsSync(toolsDir)) {
    const bundled = readdirSync(toolsDir)
      .filter((entry) => entry.startsWith('chromium-'))
      .sort()
      .reverse();
    for (const entry of bundled) {
      candidates.push(join(toolsDir, entry, 'chrome-linux', 'chrome'));
      candidates.push(join(toolsDir, entry, 'chrome-linux64', 'chrome'));
    }
  }
  candidates.push(...CHROME_FALLBACKS);
  const found = candidates.find((candidate) => candidate && existsSync(candidate));
  if (!found) throw new Error(`未找到 Chromium/Chrome，已尝试：\n${candidates.join('\n')}`);
  return found;
}

const CHROME_FLAGS = [
  '--headless=new',
  '--remote-debugging-port=0',
  '--no-sandbox',
  '--disable-gpu',
  '--disable-dev-shm-usage',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-sync',
  '--metrics-recording-only',
  '--mute-audio',
  '--force-color-profile=srgb',
  '--font-render-hinting=none',
];

async function waitForDevToolsPort(userDataDir, child, timeoutMs, readStderr) {
  const file = join(userDataDir, 'DevToolsActivePort');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`浏览器在暴露调试端口前退出（code=${child.exitCode}）\n${readStderr()}`);
    }
    if (existsSync(file)) {
      const lines = readFileSync(file, 'utf8').trim().split('\n');
      if (lines.length >= 2 && lines[0]) return { port: Number(lines[0]), path: lines[1].trim() };
    }
    await sleep(100);
  }
  throw new Error(`等待 DevToolsActivePort 超时（${timeoutMs}ms）\n${readStderr()}`);
}

/* ------------------------------------------------------------------ */
/* 极简 CDP 客户端（全局 WebSocket，无第三方依赖）                      */
/* ------------------------------------------------------------------ */

class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
    socket.addEventListener('message', (event) => this.#receive(event));
    socket.addEventListener('close', () => {
      for (const { reject } of this.pending.values()) reject(new Error('CDP 连接已关闭'));
      this.pending.clear();
    });
  }

  static async connect(url, timeoutMs) {
    const socket = new WebSocket(url);
    await new Promise((resolveOpen, rejectOpen) => {
      const timer = setTimeout(() => rejectOpen(new Error(`连接 CDP 超时：${url}`)), timeoutMs);
      socket.addEventListener(
        'open',
        () => {
          clearTimeout(timer);
          resolveOpen();
        },
        { once: true },
      );
      socket.addEventListener(
        'error',
        () => {
          clearTimeout(timer);
          rejectOpen(new Error(`连接 CDP 失败：${url}`));
        },
        { once: true },
      );
    });
    return new Cdp(socket);
  }

  #receive(event) {
    let message;
    try {
      message = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8'));
    } catch {
      return;
    }
    if (typeof message.id === 'number' && this.pending.has(message.id)) {
      const { resolveSend, rejectSend } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) rejectSend(new Error(`${message.error.message}${message.error.data ? `：${message.error.data}` : ''}`));
      else resolveSend(message.result);
      return;
    }
    if (message.method) {
      const listeners = this.handlers.get(message.method);
      if (listeners) for (const listener of listeners) listener(message.params || {});
    }
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    return new Promise((resolveSend, rejectSend) => {
      this.pending.set(id, { resolveSend, rejectSend });
      this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }

  on(method, listener) {
    const listeners = this.handlers.get(method) || [];
    listeners.push(listener);
    this.handlers.set(method, listeners);
  }

  close() {
    try {
      this.socket.close();
    } catch {
      /* 已关闭 */
    }
  }
}

/* ------------------------------------------------------------------ */
/* 页面内探针（不实现规则，只读 DOM）                                  */
/* ------------------------------------------------------------------ */

const PAGE_PROBE = `(() => {
  if (window.__kelpReview) return true;
  window.__reviewUnhandled = window.__reviewUnhandled || [];
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event && event.reason;
    const text = reason && (reason.stack || reason.message) ? (reason.stack || reason.message) : reason;
    window.__reviewUnhandled.push(String(text === undefined ? 'unknown rejection' : text));
  });
  const text = (selector) => {
    const node = document.querySelector(selector);
    return node ? String(node.textContent || '').trim() : '';
  };
  const snapshot = () => {
    const root = document.documentElement;
    const board = document.querySelector('#board');
    const buttons = document.querySelectorAll('#commands button.command');
    return {
      readyState: document.readyState,
      role: (document.querySelector('#role') || {}).value || '',
      phase: text('#phase'),
      summary: text('#summary'),
      badges: text('#badges'),
      tracks: text('#tracks'),
      cards: text('#cards'),
      commandsText: text('#commands'),
      zoneCount: board ? board.querySelectorAll('polygon.zone').length : 0,
      blockCount: board ? board.querySelectorAll('.block').length : 0,
      hiddenCount: board ? board.querySelectorAll('.block.hidden').length : 0,
      commandCount: buttons.length,
      commandLabels: Array.prototype.map.call(buttons, (node) => String(node.textContent || '').trim()),
      scroll: {
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
        innerWidth: window.innerWidth,
        scrollHeight: root.scrollHeight,
        clientHeight: root.clientHeight,
        innerHeight: window.innerHeight
      },
      unhandled: (window.__reviewUnhandled || []).slice()
    };
  };
  const setRole = (role) => {
    const select = document.querySelector('#role');
    if (!select) return 'missing-role-control';
    select.value = role;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return select.value;
  };
  const auditShark = () => {
    const problems = [];
    const keywords = ['章鱼', '食物', '陷阱', '贝壳', '双壳'];
    const allowedAttributes = ['class', 'x', 'y', 'width', 'height', 'rx', 'ry', 'aria-label', 'role', 'tabindex'];
    const board = document.querySelector('#board');
    if (!board) return { blockCount: 0, hiddenCount: 0, revealedCount: 0, problems: ['缺少 #board 版图'] };
    const blocks = Array.prototype.slice.call(board.querySelectorAll('.block'));
    const hidden = blocks.filter((node) => node.classList.contains('hidden'));
    hidden.forEach((node) => {
      const own = String(node.textContent || '').trim();
      if (own && own !== '？') problems.push('隐藏方块文本泄露：' + own);
      Array.prototype.forEach.call(node.getAttributeNames(), (name) => {
        if (allowedAttributes.indexOf(name) === -1) {
          problems.push('隐藏方块出现非白名单属性 ' + name + '="' + node.getAttribute(name) + '"');
        }
      });
      const dataset = node.dataset || {};
      Object.keys(dataset).forEach((key) => {
        if (key !== 'zoneId' && key !== 'visibility') problems.push('隐藏方块 data-' + key + ' 越界');
      });
      const accessible = node.getAttribute('aria-label') || node.getAttribute('title') || '';
      if (accessible && !/隐藏方块$/.test(accessible)) problems.push('隐藏方块可访问名泄露：' + accessible);
      const html = node.outerHTML;
      if (/block-|\\bb\\d{1,3}\\b/.test(html)) problems.push('隐藏方块 outerHTML 含内部 id：' + html);
      keywords.forEach((keyword) => {
        if (html.indexOf(keyword) !== -1) problems.push('隐藏方块含类型关键词「' + keyword + '」');
      });
    });
    Array.prototype.forEach.call(board.querySelectorAll('text.block-text'), (label) => {
      const previous = label.previousElementSibling;
      const belongsToHidden = Boolean(
        previous && previous.classList && previous.classList.contains('block') && previous.classList.contains('hidden'),
      );
      const value = String(label.textContent || '').trim();
      if (belongsToHidden && value !== '？') problems.push('隐藏方块标签文本泄露：' + value);
    });
    return {
      blockCount: blocks.length,
      hiddenCount: hidden.length,
      revealedCount: blocks.length - hidden.length,
      problems: problems
    };
  };
  const clickFirstCommand = () => {
    const button = document.querySelector('#commands button.command');
    if (!button) return { status: 'no-command', label: '', picks: 0 };
    const labelText = String(button.textContent || '').trim();
    button.click();
    if (!document.querySelector('#submit-selection')) return { status: 'dispatched', label: labelText, picks: 0 };
    let picks = 0;
    while (picks < 8) {
      const submit = document.querySelector('#submit-selection');
      if (!submit) return { status: 'selection-lost', label: labelText, picks: picks };
      if (!submit.disabled) break;
      const option = document.querySelector('#commands [data-gain]:not(.selected)');
      if (!option) break;
      option.click();
      picks += 1;
    }
    const finalSubmit = document.querySelector('#submit-selection');
    if (!finalSubmit) return { status: 'selection-lost', label: labelText, picks: picks };
    if (finalSubmit.disabled) return { status: 'selection-blocked', label: labelText, picks: picks };
    finalSubmit.click();
    return { status: 'dispatched-selection', label: labelText, picks: picks };
  };
  window.__kelpReview = {
    snapshot: snapshot,
    setRole: setRole,
    auditShark: auditShark,
    clickFirstCommand: clickFirstCommand
  };
  return true;
})()`;

/* ------------------------------------------------------------------ */
/* 记录                                                                */
/* ------------------------------------------------------------------ */

const records = [];
const seen = new Set();

function record(kind, message) {
  const single = String(message).replace(/\r/g, '').split('\n')[0];
  const line = `[${kind}] ${single}`;
  if (seen.has(line)) return;
  seen.add(line);
  records.push(line);
  const stream = ERROR_KINDS.has(kind) ? process.stderr : process.stdout;
  stream.write(`${line}\n`);
}

function argText(arg) {
  if (!arg) return '';
  if (arg.unserializableValue) return String(arg.unserializableValue);
  if (arg.value !== undefined && (arg.value === null || typeof arg.value !== 'object')) return String(arg.value);
  if (arg.description) return String(arg.description).split('\n')[0];
  if (arg.preview && arg.preview.properties) {
    return `{${arg.preview.properties.map((property) => `${property.name}: ${property.value}`).join(', ')}}`;
  }
  return arg.type || '';
}

function describeException(details) {
  if (!details) return 'unknown exception';
  const exception = details.exception || {};
  const text = exception.description || exception.value || details.text || 'unknown exception';
  const frame = (details.stackTrace && details.stackTrace.callFrames && details.stackTrace.callFrames[0]) || null;
  return `${String(text).split('\n')[0]}${frame ? ` @ ${frame.url}:${frame.lineNumber + 1}` : ''}`;
}

/* ------------------------------------------------------------------ */
/* 主流程                                                              */
/* ------------------------------------------------------------------ */

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const outPath = resolve(options.out);
  const consolePath = resolve(options.console);
  const altPath = `${outPath.replace(/\.png$/i, '')}-${options.altWidth}x${options.altHeight}.png`;
  mkdirSync(dirname(outPath), { recursive: true });
  mkdirSync(dirname(consolePath), { recursive: true });

  const problems = [];
  const check = (ok, label, detail) => {
    record(ok ? 'check' : 'check.fail', `${ok ? 'PASS' : 'FAIL'} ${label}${detail ? `（${detail}）` : ''}`);
    if (!ok) problems.push(`${label}${detail ? `：${detail}` : ''}`);
  };

  let child = null;
  let cdp = null;
  let userDataDir = null;
  let stderrText = '';

  try {
    const chromePath = findChrome(options.chrome);
    userDataDir = mkdtempSync(join(tmpdir(), 'kelp-review-'));
    child = spawn(
      chromePath,
      [...CHROME_FLAGS, `--user-data-dir=${userDataDir}`, `--window-size=${options.width},${options.height}`, 'about:blank'],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    child.stdout.on('data', () => {});
    child.stderr.on('data', (chunk) => {
      stderrText = `${stderrText}${chunk}`;
      if (stderrText.length > 20000) stderrText = stderrText.slice(-20000);
    });

    const devtools = await waitForDevToolsPort(userDataDir, child, options.timeout, () => stderrText);
    cdp = await Cdp.connect(`ws://127.0.0.1:${devtools.port}${devtools.path}`, options.timeout);

    const version = await cdp.send('Browser.getVersion');
    record('meta', `浏览器 ${version.product}`);
    record('meta', `地址 ${options.url}`);
    record('meta', `视口 ${options.width}x${options.height} / ${options.altWidth}x${options.altHeight}`);

    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const page = (method, params) => cdp.send(method, params, sessionId);

    cdp.on('Runtime.consoleAPICalled', (params) => {
      const text = (params.args || []).map(argText).join(' ');
      const kind = params.type === 'error' ? 'console.error' : params.type === 'assert' ? 'console.assert' : `console.${params.type}`;
      record(kind, text || '(空)');
    });
    cdp.on('Runtime.exceptionThrown', (params) => record('pageerror', describeException(params.exceptionDetails)));
    cdp.on('Log.entryAdded', (params) => {
      const entry = params.entry || {};
      const detail = [entry.source, entry.text, entry.url].filter(Boolean).join(' | ');
      if (entry.level === 'error') record(entry.source === 'network' ? 'network.error' : 'pageerror', detail);
      else record(`log.${entry.level || 'info'}`, detail);
    });

    await page('Page.enable');
    await page('Runtime.enable');
    await page('Log.enable');
    await page('Page.addScriptToEvaluateOnNewDocument', { source: PAGE_PROBE });

    const evaluate = async (expression) => {
      const result = await page('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
        userGesture: true,
      });
      if (result.exceptionDetails) throw new Error(`页面脚本异常：${describeException(result.exceptionDetails)}`);
      return result.result.value;
    };

    const snapshot = async () => evaluate('window.__kelpReview ? window.__kelpReview.snapshot() : null');

    const waitFor = async (probe, label, timeoutMs) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        let value = null;
        try {
          value = await probe();
        } catch {
          value = null;
        }
        if (value) return value;
        await sleep(80);
      }
      const last = await snapshot().catch(() => null);
      throw new Error(`等待超时：${label}${last ? `（当前 phase=${JSON.stringify(last.phase)} 版图区域=${last.zoneCount}）` : ''}`);
    };

    const viewports = [
      { label: `${options.width}x${options.height}`, width: options.width, height: options.height, path: outPath, primary: true },
      { label: `${options.altWidth}x${options.altHeight}`, width: options.altWidth, height: options.altHeight, path: altPath, primary: false },
    ];

    for (const viewport of viewports) {
      record('viewport', `开始检查 ${viewport.label}`);
      await page('Emulation.setDeviceMetricsOverride', {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await page('Page.navigate', { url: options.url });
      await waitFor(
        async () => {
          const state = await snapshot();
          return state && state.readyState === 'complete' && state.zoneCount > 0 ? state : null;
        },
        `${viewport.label} 页面加载与版图渲染`,
        options.timeout,
      );
      await sleep(150);

      const initial = await snapshot();

      check(initial.role === 'octopus', `${viewport.label} 初始角色为章鱼`, `实际 ${initial.role || '(空)'}`);
      check(initial.zoneCount >= 9, `${viewport.label} 版图区域渲染`, `polygon.zone=${initial.zoneCount}`);
      check(initial.blockCount >= 9, `${viewport.label} 版图方块渲染`, `block=${initial.blockCount}`);
      check(initial.phase.length > 0, `${viewport.label} 阶段信息非空`, initial.phase);
      check(initial.badges.length > 0, `${viewport.label} 状态徽章非空`, initial.badges);
      check(initial.tracks.includes('食物轨'), `${viewport.label} 食物轨渲染`, '');
      check(initial.tracks.includes('成长轨'), `${viewport.label} 成长轨渲染`, '');
      check(initial.cards.length > 0, `${viewport.label} 手牌/资源区非空`, '');
      check(initial.commandCount > 0, `${viewport.label} 命令区有可执行命令`, `count=${initial.commandCount}`);

      const { scroll } = initial;
      check(
        scroll.scrollWidth <= scroll.clientWidth + 1,
        `${viewport.label} 无横向滚动`,
        `scrollWidth=${scroll.scrollWidth} clientWidth=${scroll.clientWidth}`,
      );
      check(
        scroll.scrollHeight <= scroll.clientHeight + 1,
        `${viewport.label} 无纵向滚动`,
        `scrollHeight=${scroll.scrollHeight} clientHeight=${scroll.clientHeight}`,
      );
      check(
        Math.abs(scroll.innerWidth - viewport.width) <= 1,
        `${viewport.label} 视口宽度生效`,
        `innerWidth=${scroll.innerWidth}`,
      );

      const shot = await page('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      writeFileSync(viewport.path, Buffer.from(shot.data, 'base64'));
      const shotSize = existsSync(viewport.path) ? statSync(viewport.path).size : 0;
      check(shotSize > 0, `${viewport.label} 截图写入`, `${viewport.path} ${shotSize} 字节`);

      // 鲨鱼视角：隐藏方块只能出现「？」且不得带身份属性。
      await evaluate('window.__kelpReview.setRole("shark")');
      await sleep(80);
      const sharkView = await snapshot();
      check(sharkView.role === 'shark', `${viewport.label} 切到鲨鱼视角`, `实际 ${sharkView.role}`);
      check(sharkView.blockCount > 0, `${viewport.label} 鲨鱼视角版图仍有方块`, `block=${sharkView.blockCount}`);
      check(sharkView.hiddenCount > 0, `${viewport.label} 鲨鱼视角存在隐藏方块`, `hidden=${sharkView.hiddenCount}`);
      const audit = await evaluate('window.__kelpReview.auditShark()');
      for (const problem of audit.problems) check(false, `${viewport.label} 鲨鱼视角隐藏信息审计`, problem);
      if (audit.problems.length === 0) {
        check(true, `${viewport.label} 鲨鱼视角隐藏信息审计`, `hidden=${audit.hiddenCount}/${audit.blockCount}`);
      }

      // 章鱼视角提交一条合法命令，确认页面经 applyCommand 推进。
      await evaluate('window.__kelpReview.setRole("octopus")');
      await sleep(80);
      const before = await snapshot();
      const action = await evaluate('window.__kelpReview.clickFirstCommand()');
      check(action.status !== 'no-command', `${viewport.label} 提交前存在合法命令`, '');
      if (action.status === 'selection-blocked' || action.status === 'selection-lost') {
        check(false, `${viewport.label} 命令目标选择可完成`, `status=${action.status} picks=${action.picks}`);
      }
      const after = await waitFor(
        async () => {
          const current = await snapshot();
          const changed =
            current.summary !== before.summary ||
            current.phase !== before.phase ||
            current.commandLabels.join('|') !== before.commandLabels.join('|');
          return changed ? current : null;
        },
        `${viewport.label} 命令提交后页面状态更新`,
        8000,
      ).catch((error) => {
        check(false, `${viewport.label} 命令提交后页面状态更新`, error.message);
        return null;
      });
      if (after) {
        check(true, `${viewport.label} 命令提交后页面状态更新`, `${action.status}「${action.label}」→ ${after.summary}`);
      }
      const finalState = after || (await snapshot());
      const rejected = /COMMAND_REJECTED|命令被拒绝/.test(finalState.summary + finalState.commandsText);
      check(!rejected, `${viewport.label} 未出现 COMMAND_REJECTED`, finalState.summary);

      for (const reason of finalState.unhandled || []) record('unhandledrejection', reason);
      record('viewport', `完成 ${viewport.label}`);
    }

    for (const kind of ['console.error', 'console.assert', 'pageerror', 'unhandledrejection', 'network.error']) {
      const hits = records.filter((line) => line.startsWith(`[${kind}]`));
      if (hits.length) check(false, `控制台无 ${kind}`, `${hits.length} 条`);
    }

    if (problems.length === 0) {
      record('result', `PASS 浏览器验收通过（截图 ${outPath}${existsSync(altPath) ? ` / ${altPath}` : ''}）`);
    } else {
      record('result', `FAIL 浏览器验收 ${problems.length} 项未通过`);
    }
  } catch (error) {
    record('fatal', error && error.message ? error.message : String(error));
    record('result', 'FAIL 浏览器验收中止');
    problems.push(error && error.message ? error.message : String(error));
  } finally {
    const header = [
      '# Kelp 浏览器验收记录（scripts/capture-review.mjs 生成，请勿手工编辑）',
      `[meta] url=${options.url}`,
      `[meta] viewport=${options.width}x${options.height} alt=${options.altWidth}x${options.altHeight}`,
      `[meta] screenshot=${outPath}`,
      '',
    ];
    writeFileSync(consolePath, `${header.concat(records).join('\n')}\n`, 'utf8');
    if (cdp) cdp.close();
    if (child) {
      try {
        child.kill('SIGTERM');
      } catch {
        /* 已退出 */
      }
      await Promise.race([new Promise((done) => child.once('exit', done)), sleep(3000)]);
      try {
        child.kill('SIGKILL');
      } catch {
        /* 已退出 */
      }
    }
    if (userDataDir) {
      try {
        rmSync(userDataDir, { recursive: true, force: true });
      } catch {
        /* 临时目录清理失败不影响验收结论 */
      }
    }
  }

  if (problems.length > 0) {
    process.stderr.write(`\n浏览器验收未通过，共 ${problems.length} 项：\n${problems.map((item) => ` - ${item}`).join('\n')}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`\n浏览器验收通过；截图 ${outPath}；控制台记录 ${consolePath}\n`);
}

main().catch((error) => {
  process.stderr.write(`浏览器验收脚本异常：${error && error.stack ? error.stack : error}\n`);
  process.exitCode = 1;
});
