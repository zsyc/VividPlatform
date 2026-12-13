import { listDebugFixtures, resolveDebugFixtureId } from '../engine/debug-fixtures.js';
import { createDebugSync } from '../interaction/debug-sync.js';
import { checkStateInvariants } from '../engine/invariants.js';

const STYLE_ID = 'kelp-debug-panel-style';
const ROOT_ID = 'kelp-debug-root';

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseUint32Seed(raw, fallback = 17) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const s = String(raw).trim();
  if (!/^\d{1,10}$/.test(s)) return null;
  const n = Number(s);
  return Number.isInteger(n) && n >= 0 && n <= 0xffffffff ? n : null;
}

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    #${ROOT_ID} {
      position: fixed;
      right: 12px;
      bottom: 12px;
      z-index: 950;
      width: min(380px, calc(100vw - 24px));
      background: rgba(8, 25, 28, 0.94);
      border: 1px solid rgba(143, 209, 158, 0.35);
      border-radius: 12px;
      box-shadow: 0 12px 30px rgba(0, 0, 0, 0.55);
      color: #f2ece0;
      font: 12px/1.45 var(--font-body, system-ui, sans-serif);
      backdrop-filter: blur(8px);
    }
    #${ROOT_ID} .kdbg-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 8px 10px;
      border-bottom: 1px solid rgba(168, 198, 178, 0.16);
    }
    #${ROOT_ID}.collapsed .kdbg-head {
      border-bottom: none;
    }
    #${ROOT_ID} .kdbg-badges {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 4px;
      min-width: 0;
    }
    #${ROOT_ID} .kdbg-pill {
      display: inline-flex;
      align-items: center;
      padding: 2px 6px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(168, 198, 178, 0.22);
      font-size: 11px;
      white-space: nowrap;
    }
    #${ROOT_ID} .kdbg-pill.ok {
      color: #9be0aa;
      border-color: rgba(143, 209, 158, 0.45);
      background: rgba(143, 209, 158, 0.14);
    }
    #${ROOT_ID} .kdbg-pill.bad {
      color: #ff9a8b;
      border-color: rgba(226, 125, 107, 0.6);
      background: rgba(226, 125, 107, 0.2);
    }
    #${ROOT_ID} .kdbg-head-actions {
      display: flex;
      gap: 4px;
      flex-shrink: 0;
    }
    #${ROOT_ID} .kdbg-btn {
      cursor: pointer;
      padding: 4px 8px;
      border-radius: 7px;
      border: 1px solid rgba(168, 198, 178, 0.28);
      background: rgba(21, 53, 56, 0.9);
      color: #f2ece0;
      font-size: 11px;
      line-height: 1.2;
    }
    #${ROOT_ID} .kdbg-btn:hover {
      border-color: rgba(230, 191, 114, 0.65);
      background: rgba(30, 72, 76, 0.95);
    }
    #${ROOT_ID} .kdbg-btn.primary {
      background: rgba(44, 113, 133, 0.85);
      border-color: rgba(108, 188, 209, 0.6);
    }
    #${ROOT_ID} .kdbg-body {
      padding: 10px;
      display: grid;
      gap: 8px;
    }
    #${ROOT_ID}.collapsed .kdbg-body {
      display: none;
    }
    #${ROOT_ID} .kdbg-row {
      display: flex;
      gap: 6px;
      align-items: center;
    }
    #${ROOT_ID} select,
    #${ROOT_ID} input {
      background: #0a1d20;
      color: #f2ece0;
      border: 1px solid rgba(168, 198, 178, 0.3);
      border-radius: 6px;
      padding: 5px 7px;
      font-size: 12px;
      min-width: 0;
    }
    #${ROOT_ID} select {
      flex: 1 1 auto;
    }
    #${ROOT_ID} input[type="number"] {
      width: 92px;
      flex: 0 0 auto;
    }
    #${ROOT_ID} .kdbg-meta {
      color: #b7cbc2;
      font-size: 11px;
      word-break: break-all;
    }
  `;
  document.head.appendChild(style);
}

export function mountDebugPanel(host) {
  const params = new URLSearchParams(location.search);
  const room = (params.get('room') || '').trim() || 'default';
  const seed = host.getSeed();
  const urlFixture = resolveDebugFixtureId(params.get('fixture'));
  const initialBase = urlFixture
    ? { kind: 'fixture', fixtureId: urlFixture, seed }
    : { kind: 'seed', seed };

  let lastStatus = '就绪';
  let lastError = '';
  let collapsed = true;

  const sync = createDebugSync({
    room,
    base: initialBase,
    onSync(payload) {
      host.replaceState(payload.state, {
        reason: 'remote',
        base: payload.base,
        rev: payload.rev,
        remoteSenderId: payload.remoteSenderId,
      });
      lastError = '';
      lastStatus = `已接收远端同步 (${payload.remoteSenderId}) -> rev ${payload.rev}`;
      renderPanel();
    },
    onRejected(err) {
      lastError = err?.message || String(err);
      lastStatus = '拦截非法同步数据包';
      renderPanel();
    },
  });

  // 先让牌桌同步到初始 Scenario Fixture（如有），再广播 HELLO
  host.replaceState(sync.getSnapshot().state, {
    reason: 'init',
    base: initialBase,
    rev: 0,
  });
  sync.start();

  injectStyle();
  const root = document.createElement('aside');
  root.id = ROOT_ID;
  root.className = collapsed ? 'collapsed' : '';
  root.setAttribute('aria-label', '本地双窗调试面板');

  const fixtures = listDebugFixtures();
  const edgeFixtures = fixtures.filter((f) => f.group === 'edge');
  const sharkFixtures = fixtures.filter((f) => f.group === 'shark-card');

  root.innerHTML = `
    <div class="kdbg-head">
      <div class="kdbg-badges">
        <span class="kdbg-pill" id="kdbg-room-pill"></span>
        <span class="kdbg-pill" id="kdbg-rev-pill"></span>
        <span class="kdbg-pill" id="kdbg-inv-pill"></span>
      </div>
      <div class="kdbg-head-actions">
        <button id="debug-open-peer" class="kdbg-btn primary" type="button" title="在新标签页打开对侧阵营视角">开对侧页</button>
        <button id="debug-toggle-btn" class="kdbg-btn" type="button" aria-expanded="false">展开</button>
      </div>
    </div>
    <div class="kdbg-body">
      <div class="kdbg-meta" id="kdbg-base-meta"></div>
      <div class="kdbg-row">
        <select id="debug-fixture-select" aria-label="选择调试场景 Fixture">
          <option value="">-- 纯 Seed 标准开局 --</option>
          <optgroup label="高危边界场景 (${edgeFixtures.length})">
            ${edgeFixtures.map((f) => `<option value="${esc(f.id)}">${esc(f.label)}</option>`).join('')}
          </optgroup>
          <optgroup label="实体鲨鱼牌直达 (${sharkFixtures.length})">
            ${sharkFixtures.map((f) => `<option value="${esc(f.id)}">${esc(f.label)}</option>`).join('')}
          </optgroup>
        </select>
        <input id="debug-seed-input" type="number" min="0" max="4294967295" value="${esc(seed)}" aria-label="调试 Seed">
      </div>
      <div class="kdbg-row">
        <button id="debug-apply-fixture" class="kdbg-btn primary" type="button">加载场景并同步</button>
        <button id="debug-reset-seed" class="kdbg-btn" type="button">重开当前 Seed</button>
      </div>
      <div class="kdbg-meta" id="kdbg-status-meta"></div>
    </div>
  `;
  document.body.appendChild(root);

  const roomPill = root.querySelector('#kdbg-room-pill');
  const revPill = root.querySelector('#kdbg-rev-pill');
  const invPill = root.querySelector('#kdbg-inv-pill');
  const baseMeta = root.querySelector('#kdbg-base-meta');
  const statusMeta = root.querySelector('#kdbg-status-meta');
  const fixtureSelect = root.querySelector('#debug-fixture-select');
  const seedInput = root.querySelector('#debug-seed-input');
  const toggleBtn = root.querySelector('#debug-toggle-btn');

  function openPeerTab(targetSeat) {
    const snap = sync.getSnapshot();
    const currentSeat = host.getSeat();
    const peerSeat = targetSeat || (currentSeat === 'octopus' ? 'shark' : 'octopus');
    const url = new URL(location.href);
    url.searchParams.set('debug', '1');
    url.searchParams.set('seat', peerSeat);
    url.searchParams.set('room', room);
    url.searchParams.set('seed', String(snap.base.seed));
    if (snap.base.kind === 'fixture') {
      url.searchParams.set('fixture', snap.base.fixtureId);
    } else {
      url.searchParams.delete('fixture');
    }
    window.open(url.toString(), '_blank', 'noopener');
  }

  function applyBaseAndNotify(nextBase, notice) {
    const res = sync.resetBase(nextBase);
    host.replaceState(res.state, {
      reason: 'reset',
      base: res.base,
      rev: res.rev,
    });
    host.setToast(notice);
    lastError = '';
    lastStatus = notice;
    renderPanel();
  }

  function renderPanel() {
    const snap = sync.getSnapshot();
    const st = sync.stats();
    const seatLabel = host.getSeat() === 'shark' ? '鲨鱼' : '章鱼';
    roomPill.textContent = `${room} · ${seatLabel}`;
    revPill.textContent = `E${snap.epochSeq} rev:${snap.rev} · 对端${st.peerIds.length}`;

    let inv = { ok: false, violations: [] };
    try {
      inv = checkStateInvariants(host.getSnapshot());
    } catch (err) {
      inv = { ok: false, violations: [{ code: 'ERROR', message: err?.message || String(err) }] };
    }
    invPill.className = `kdbg-pill ${inv.ok ? 'ok' : 'bad'}`;
    invPill.textContent = inv.ok ? '守恒 OK' : `守恒异常(${inv.violations.length})`;

    fixtureSelect.value = snap.base.kind === 'fixture' ? snap.base.fixtureId : '';
    if (document.activeElement !== seedInput) {
      seedInput.value = String(snap.base.seed);
    }
    baseMeta.textContent = snap.base.kind === 'fixture'
      ? `基态: ${snap.base.fixtureId} (seed=${snap.base.seed}) · 本端=${snap.senderId}`
      : `基态: 标准开局 (seed=${snap.base.seed}) · 本端=${snap.senderId}`;
    statusMeta.textContent = lastError
      ? `错误: ${lastError} · 拒绝包=${st.rejectedCount}`
      : `状态: ${lastStatus} · 发=${st.sentCount} 收=${st.receivedCount} 采纳=${st.adoptedCount}`;
  }

  toggleBtn.addEventListener('click', () => {
    collapsed = !collapsed;
    root.classList.toggle('collapsed', collapsed);
    toggleBtn.textContent = collapsed ? '展开' : '收起';
    toggleBtn.setAttribute('aria-expanded', String(!collapsed));
  });

  root.querySelector('#debug-open-peer').addEventListener('click', () => openPeerTab());

  root.querySelector('#debug-apply-fixture').addEventListener('click', () => {
    const parsedSeed = parseUint32Seed(seedInput.value, sync.getSnapshot().base.seed);
    if (parsedSeed === null) {
      lastError = 'Seed 须为 0–4294967295 的整数';
      renderPanel();
      return;
    }
    const chosenId = resolveDebugFixtureId(fixtureSelect.value);
    const nextBase = chosenId
      ? { kind: 'fixture', fixtureId: chosenId, seed: parsedSeed }
      : { kind: 'seed', seed: parsedSeed };
    applyBaseAndNotify(
      nextBase,
      chosenId ? `已加载并同步场景 ${chosenId} (seed=${parsedSeed})` : `已同步纯 Seed ${parsedSeed} 开局`,
    );
  });

  root.querySelector('#debug-reset-seed').addEventListener('click', () => {
    const parsedSeed = parseUint32Seed(seedInput.value, sync.getSnapshot().base.seed);
    if (parsedSeed === null) {
      lastError = 'Seed 须为 0–4294967295 的整数';
      renderPanel();
      return;
    }
    applyBaseAndNotify({ kind: 'seed', seed: parsedSeed }, `已重置并同步纯 Seed ${parsedSeed}`);
  });

  const handleUnload = () => sync.close();
  window.addEventListener('beforeunload', handleUnload);

  document.documentElement.dataset.kelpDebugReady = '1';
  renderPanel();

  return {
    isActive: () => true,
    get room() {
      return room;
    },
    get rev() {
      return sync.getSnapshot().rev;
    },
    get base() {
      return sync.getSnapshot().base;
    },
    openPeerTab,
    onLocalCommand(cmd) {
      const res = sync.commitCommand(cmd);
      if (!res.ok) {
        lastError = res.error?.message || '同步提交被拒绝';
        host.replaceState(sync.getSnapshot().state, { reason: 'resync' });
      } else {
        lastError = '';
        lastStatus = `已广播 ${cmd.type} -> rev ${res.rev}`;
      }
      renderPanel();
      return res;
    },
    resetSeed(nextSeed) {
      const safeSeed = parseUint32Seed(nextSeed, 17) ?? 17;
      applyBaseAndNotify({ kind: 'seed', seed: safeSeed }, `已使用 Seed ${safeSeed} 开启全新同步对局！`);
    },
    refresh: renderPanel,
    destroy() {
      window.removeEventListener('beforeunload', handleUnload);
      sync.close();
      root.remove();
      delete document.documentElement.dataset.kelpDebugReady;
    },
  };
}
