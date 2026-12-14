/* ==========================================================================
   藻影追猎 · 真实引擎桌面交互层（接入 kelp-engine + interaction + 66节点几何）
   ========================================================================== */
'use strict';

import { createGame, applyCommand, getView } from '../engine/kelp-engine.js';
import { createInteraction } from '../interaction/interaction.js';
import { createSaveStore } from '../interaction/local-save.js';
import { createLocalSync } from '../interaction/local-sync.js';
import { createAiDriver, humanizeZoneId } from '../interaction/ai-driver.js';
import { describeMove } from '../interaction/swift-routes.js';
import { bindKeyboardActivation } from '../interaction/keyboard-activation.js';
import { currentForNode } from '../geometry/crosswalk.js';
import { DAY_V15_PORTS } from '../geometry/day-v15-ports.js';
import {
  BOARD_W,
  BOARD_H,
  BOARD_RECTS,
  BOARD_PORT_PATHS,
  ZONE_BLOCK_NODE,
  ZONE_ACTION_SLOT,
  SPACE_NODE,
} from '../geometry/board-slots.js';

const BW = BOARD_W;
const BH = BOARD_H;

const CAT_LABEL = { move: '移动', hide: '隐藏', learn: '学习', eat: '进食' };
const DIE_LABEL = { current: '水流', search: '搜索', strike: '打击' };
const COLOR_LABEL = { yellow: '黄色', red: '红色', turquoise: '青绿' };
const BLOCK_GLYPH = { octopus: '章', shell: '壳', trap: '陷', food: '食', 'double-shell': '双' };
const PHASE_LABEL = {
  'setup': '开局并行布置',
  'setup-shark-den': '开局放置鲨鱼',
  'octopus': '章鱼行动',
  'octopus-search': '海螺搜索',
  'shark-draw': '鲨鱼抽骰',
  'shark-draw-recycle': '回收水流骰',
  'shark-pre-roll': '鲨鱼掷骰前',
  'shark-move': '鲨鱼移动',
  'shark-actions': '鲨鱼放置行动骰',
  'shark-reveal': '揭示行动骰',
  'shark-energy-store-choice': '选择储能骰',
  'shark-energy': '能量阶段',
  'trap': '触发陷阱',
  'fraud': '欺诈抉择',
  'confrontation': '秘密对峙',
  'confrontation-strategy': '对峙生存策略',
  'confrontation-resolved': '对峙结算',
  'gameover': '对局结束',
};

const NODE_TO_ZONE = Object.fromEntries(Object.entries(ZONE_BLOCK_NODE).map(([z, n]) => [n, z]));
const NODE_TO_SPACE = Object.fromEntries(Object.entries(SPACE_NODE).map(([s, n]) => [n, s]));

function moveTargetSpaceId(mt) {
  return mt?.destination || (mt?.nodeId ? currentForNode(mt.nodeId) : null) || NODE_TO_SPACE[mt?.nodeId] || null;
}
function moveTargetRectKey(mt) {
  const sid = moveTargetSpaceId(mt);
  return sid ? SPACE_NODE[sid] : null;
}
function describeMoveTarget(mt, g) {
  const raw = describeMove({ ...mt, destination: moveTargetSpaceId(mt) }, g, mt?.arrivalHeading);
  return humanizeUiText(raw.replace(/；路径\s+[^；]+$/, ''), g);
}

const ZONE_META = {
  'rock-nw': { where: '岩礁区·西北', valueText: '5+' },
  'kelp-w':  { where: '海藻区·西',   valueText: '4+' },
  'center':  { where: '中央暴露区',   valueText: '2+' },
  'kelp-n':  { where: '海藻区·北',   valueText: '4+' },
  'rock-ne': { where: '岩礁区·东北', valueText: '5+' },
  'kelp-e':  { where: '海藻区·东',   valueText: '4+' },
  'rock-se': { where: '岩礁区·东南', valueText: '5+' },
  'kelp-s':  { where: '海藻区·南',   valueText: '4+' },
  'rock-sw': { where: '岩礁区·西南', valueText: '5+' },
};

const SPACE_ZH_NAME = {
  'cur-0': '西北岩礁巢穴',
  'cur-1': '西北内侧水流格',
  'cur-2': '北侧中央水流格',
  'cur-3': '东北内侧水流格',
  'cur-4': '东北岩礁巢穴',
  'cur-5': '东北侧水流格',
  'cur-6': '东侧中央水流格',
  'cur-7': '东南侧水流格',
  'cur-8': '东南岩礁巢穴',
  'cur-9': '东南内侧水流格',
  'cur-10': '南侧中央水流格',
  'cur-11': '西南内侧水流格',
  'cur-12': '西南岩礁巢穴',
  'cur-13': '西南侧水流格',
  'cur-14': '西侧中央水流格',
  'cur-15': '西北侧水流格',
  'cur-16': '北外侧水流格',
  'cur-17': '东外侧水流格',
  'cur-18': '南外侧水流格',
  'cur-19': '西外侧水流格',
};

const FOOD_NAME = {
  'cape-rock-lobster': '南非龙虾',
  'sea-snail': '海螺',
  'south-african-abalone': '南非鲍鱼',
  'red-rock-crab': '红黄道蟹',
};

function spaceDisplayName(spaceId, g) {
  if (!spaceId) return '水流格';
  if (SPACE_ZH_NAME[spaceId]) return SPACE_ZH_NAME[spaceId];
  const sp = g?.board?.currentSpaces?.find(x => x.id === spaceId);
  if (sp?.denZoneId && ZONE_META[sp.denZoneId]) return `${ZONE_META[sp.denZoneId].where}巢穴`;
  if (sp?.adjacentZones?.length) {
    const names = sp.adjacentZones.map(z => ZONE_META[z]?.where).filter(Boolean);
    if (names.length) return `${names.slice(0, 2).join('·')}水流格`;
  }
  return '水流格';
}

function humanizeUiText(text, g) {
  if (!text) return '';
  return String(text)
    .replace(/[（(]cur-\d+[）)]/g, '')
    .replace(/\bcur-\d+\b/g, m => spaceDisplayName(m, g))
    .replace(/\b(rock-nw|rock-ne|rock-se|rock-sw|kelp-n|kelp-e|kelp-s|kelp-w|center)\b/g, m => ZONE_META[m]?.where || m);
}

// 57 号抽牌堆原图凹口对齐轮廓（完整竖版卡牌比例，与 53/54/55 等大）
const DECK_57_PATH =
  'M 1,142 C 0,108 0,61 6,39 C 14,10 42,1 69,1 H 169 C 177,58 217,106 280,106 ' +
  'C 344,106 376,62 394,1 H 493 C 523,1 545,16 553,39 C 558,60 558,104 560,142 ' +
  'L 560,705 Q 560,738 524,738 H 37 Q 1,738 1,705 Z';

function seatPoint(p, seat) {
  return seat === 'octopus' ? { x: BW - p.x, y: BH - p.y } : { x: p.x, y: p.y };
}
function posStyle(p, seat, w, h) {
  const sp = seatPoint(p, seat);
  const wPct = w ? `--w:${(w / BW * 100).toFixed(3)}%;` : '';
  const hPct = h ? `--h:${(h / BH * 100).toFixed(3)}%;` : '';
  return `--x:${(sp.x / BW * 100).toFixed(3)}%;--y:${(sp.y / BH * 100).toFixed(3)}%;${wPct}${hPct}`;
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function highlightKeywords(text) {
  return esc(text).replace(/(学习\d|隐藏|交换|混洗|揭示|废弃|移动|抽取|保存|重掷|忽略|转向180°)/g, '<strong>$1</strong>');
}
function sharkTimingText(c) {
  if (!c?.timing) return '技能';
  return typeof c.timing === 'string' ? c.timing : (c.timing.text || '技能');
}
function allSelectableSharkDice(g) {
  const pool = [...(g?.shark?.pool || [])];
  const seen = new Set(pool.map(d => d.id));
  const legalDieIds = new Set(
    (g?.legalCommands || [])
      .filter(c => ['PLACE_CURRENT', 'SEARCH', 'STRIKE', 'SHARK_VIGILANT_STORE_ENERGY'].includes(c.type) && c.dieId)
      .map(c => c.dieId),
  );
  for (const c of [...(g?.shark?.availableCards || []), ...(g?.shark?.cards || [])]) {
    const d = c?.savedDie;
    if (d && !seen.has(d.id) && legalDieIds.has(d.id)) {
      seen.add(d.id);
      pool.push({ ...d, fromVigilant: true, sourceCardName: c.name });
    }
  }
  return pool;
}
function readySharkSkillNames(g, iv) {
  const cmds = g?.legalCommands || [];
  const moves = iv?.moveTargets || [];
  const names = [];
  for (const c of [...(g?.shark?.availableCards || []), ...(g?.shark?.cards || [])]) {
    const hasCmd = cmds.some(cmd => cmd.cardId === c.id) || moves.some(m => m.swiftCardId === c.id);
    if (hasCmd && c.name && !names.includes(c.name)) names.push(c.name);
  }
  return names;
}
function cardCat(c) {
  if (!c) return 'move';
  if (['move', 'hide', 'learn', 'eat'].includes(c.category)) return c.category;
  const eff = c.effect?.type;
  if (eff === 'eat') return 'eat';
  if (eff === 'learn') return 'learn';
  if (eff === 'hide') return 'hide';
  return 'move';
}
function dieSvg(val) {
  const pips = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] }[val] || [4];
  return `<svg viewBox="0 0 60 60" aria-hidden="true">${pips.map(n =>
    `<circle cx="${15 + 15 * (n % 3)}" cy="${15 + 15 * Math.floor(n / 3)}" r="4.6" fill="rgba(12,26,28,0.82)"/>`
  ).join('')}</svg>`;
}

const $ = id => document.getElementById(id);

// ---------- 种子与存档初始化 ----------
const _urlParams = new URLSearchParams(location.search);
const DEBUG_MODE = _urlParams.get('debug') === '1';
const FAST_AI = _urlParams.get('fastAi') === '1';
const _rawUrlMode = _urlParams.get('mode');
const URL_MODE = _rawUrlMode === 'ai' || _rawUrlMode === 'dual' ? _rawUrlMode : null;
const _rawUrlSeat = _urlParams.get('seat');
const URL_SEAT = _rawUrlSeat === 'octopus' || _rawUrlSeat === 'shark' ? _rawUrlSeat : null;
const _rawUrlDiff = _urlParams.get('ai') || _urlParams.get('difficulty');
const URL_DIFFICULTY = ['easy', 'normal', 'hard'].includes(_rawUrlDiff) ? _rawUrlDiff : 'normal';
const URL_ROOM = (_urlParams.get('room') || '').trim() || null;

const DIFF_LABEL = { easy: '入门', normal: '标准', hard: '困难' };
const otherRole = role => (role === 'octopus' ? 'shark' : 'octopus');

let debugController = null;

function parseSeed(raw) {
  if (raw === null || raw === '') return 17;
  if (!/^\d{1,10}$/.test(raw)) return 17;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 0xffffffff ? n : 17;
}

let currentSeed = parseSeed(_urlParams.get('seed'));
let saveStore = null;
let app = null;
let aiDriver = null;
let localSync = null;
let aiRunToken = 0;
let aiPumpActive = false;

const session = {
  mode: null,
  difficulty: URL_DIFFICULTY,
  room: URL_ROOM,
  peerBlockedUrl: null,
};

const ui = {
  seat: URL_SEAT || 'octopus',
  boardAtmo: _urlParams.get('atmo') || 'vibrant',
  reduceMotion: false,
  oppMarketExpanded: false,
  duelOpen: false,
  pileModal: null,
  modeModalOpen: false,
  modalAiSeat: URL_SEAT || 'octopus',
  modalAiDiff: URL_DIFFICULTY,
  modalDualSeat: URL_SEAT || 'octopus',
  lockedSaveReason: null,
  aiBusy: false,
  aiHighlightZones: new Set(),
  aiHighlightSpaces: new Set(),
  setupRevealMask: null,
  setupOrderMap: null,
  selectedDieId: null,
  hoveredMoveTarget: null,
  routePickerDestNodeId: null,
  // 交互选择暂存（仅 UI 草稿，提交必须经 interaction / engine 校验）
  draft: null,
  // 多选集合（用于 STORE_ENERGY_DICE / REROLL / RESOLVE_TRAP hide-2 / discard-2）
  multiPick: [],
  pendingCardSkillId: null,
  rollPendingAnim: false,
  rollRafId: null,
  rollRunSeq: 0,
  lastPoolSig: '',
  toast: null,
};

const cardMetaCache = new Map();
function cacheCardsFromOctopusView(oct) {
  if (!oct) return;
  for (const c of [...(oct.hand || []), ...(oct.discard || []), ...(oct.trash || [])]) {
    if (c?.uid) cardMetaCache.set(c.uid, c);
    if (c?.cardId) cardMetaCache.set(c.cardId, c);
  }
  for (const p of Object.values(oct.market || {})) {
    if (p?.top?.cardId) cardMetaCache.set(p.top.cardId, p.top);
  }
}

function clearAiVisuals() {
  ui.aiBusy = false;
  ui.aiHighlightZones = new Set();
  ui.aiHighlightSpaces = new Set();
  ui.setupRevealMask = null;
  ui.setupOrderMap = null;
}

function teardownSession() {
  aiRunToken += 1;
  aiPumpActive = false;
  clearAiVisuals();
  cancelDicePhysics();
  aiDriver = null;
  if (localSync) {
    try { localSync.destroy(); } catch (_) {}
    localSync = null;
  }
}

function waitMs(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function getAiTimings() {
  if (FAST_AI || ui.reduceMotion) {
    return { preStepMs: 12, stepHoldMs: 20, setupTileMs: 16 };
  }
  return { preStepMs: 160, stepHoldMs: 460, setupTileMs: 180 };
}

function scheduleAiPump() {
  if (DEBUG_MODE || session.mode !== 'ai' || !aiDriver || ui.modeModalOpen || aiPumpActive) return;
  const scheduledToken = aiRunToken;
  setTimeout(() => {
    if (scheduledToken === aiRunToken) {
      pumpAiQueue();
    }
  }, 0);
}

async function pumpAiQueue() {
  if (aiPumpActive || DEBUG_MODE || session.mode !== 'ai' || !aiDriver || ui.modeModalOpen) return;
  const token = aiRunToken;
  aiPumpActive = true;
  let stepped = false;

  try {
    while (token === aiRunToken && session.mode === 'ai' && aiDriver && !ui.modeModalOpen) {
      const aiRole = aiDriver.getAiRole();
      const snap = app.snapshot();
      const aiView = getView(snap, aiRole);
      if (!aiDriver.isAiTurn(aiView)) break;

      stepped = true;
      ui.aiBusy = true;
      ui.selectedDieId = null;
      ui.hoveredMoveTarget = null;
      ui.routePickerDestNodeId = null;
      ui.draft = null;
      ui.multiPick = [];
      ui.pendingCardSkillId = null;
      renderActionStrip();

      const timings = getAiTimings();
      await waitMs(timings.preStepMs);
      if (token !== aiRunToken || session.mode !== 'ai' || !aiDriver) return;

      const latestSnap = app.snapshot();
      const latestAiView = getView(latestSnap, aiRole);
      if (!aiDriver.isAiTurn(latestAiView)) break;

      const stepOut = aiDriver.step({
        aiView: latestAiView,
        apply(cmd) {
          const res = applyCommand(latestSnap, cmd);
          app = createInteraction(res.state, ui.seat);
          try {
            cacheCardsFromOctopusView(getView(res.state, 'octopus').octopus);
          } catch (_) {}
          return {
            events: res.events,
            nextAiView: getView(res.state, aiRole),
          };
        },
      });
      if (!stepOut) break;

      persistNow();
      const seq = stepOut.summary.setupSequence || [];
      if (stepOut.command.type === 'SETUP_AUTO_PLACE_BLOCKS' && seq.length > 1) {
        ui.setupRevealMask = new Set();
        ui.setupOrderMap = new Map();
        ui.aiHighlightSpaces = new Set();
        for (let i = 0; i < seq.length; i += 1) {
          if (token !== aiRunToken) return;
          const zId = seq[i];
          ui.setupRevealMask.add(zId);
          ui.setupOrderMap.set(zId, i + 1);
          ui.aiHighlightZones = new Set([zId]);
          ui.toast = `鲨鱼 AI 按序盲摆第 ${i + 1}/${seq.length} 枚方块：${humanizeZoneId(zId)}`;
          renderAll();
          const rectKey = ZONE_BLOCK_NODE[zId];
          if (rectKey && BOARD_RECTS[rectKey]) spawnRipple(BOARD_RECTS[rectKey], ui.seat);
          await waitMs(timings.setupTileMs);
        }
        if (token !== aiRunToken) return;
        ui.toast = `鲨鱼 AI 已按序完成 ${seq.length} 枚方块盲摆`;
        await waitMs(timings.stepHoldMs);
        if (token !== aiRunToken) return;
        ui.setupRevealMask = null;
        ui.setupOrderMap = null;
      } else {
        ui.toast = stepOut.summary.announcement || ui.toast;
        ui.aiHighlightZones = new Set(stepOut.summary.highlightZones || []);
        ui.aiHighlightSpaces = new Set(stepOut.summary.highlightSpaces || []);
        if (stepOut.summary.rollAnim) ui.rollPendingAnim = true;

        const after = app.view().game;
        if (after.confrontation?.active && after.decisionRoles?.includes(ui.seat) && !after.confrontation.selfChoice) {
          ui.duelOpen = true;
        } else if (!after.confrontation?.active) {
          ui.duelOpen = false;
        }

        renderAll();
        for (const zId of ui.aiHighlightZones) {
          const rectKey = ZONE_BLOCK_NODE[zId];
          if (rectKey && BOARD_RECTS[rectKey]) spawnRipple(BOARD_RECTS[rectKey], ui.seat);
        }
        for (const sId of ui.aiHighlightSpaces) {
          const rectKey = SPACE_NODE[sId];
          if (rectKey && BOARD_RECTS[rectKey]) spawnRipple(BOARD_RECTS[rectKey], ui.seat);
        }
        await waitMs(timings.stepHoldMs);
      }
    }
  } catch (err) {
    if (token === aiRunToken) {
      ui.toast = err?.message || String(err);
    }
  } finally {
    aiPumpActive = false;
    if (token === aiRunToken) {
      clearAiVisuals();
      if (app) {
        const after = app.view().game;
        if (after.confrontation?.active && after.decisionRoles?.includes(ui.seat) && !after.confrontation.selfChoice) {
          ui.duelOpen = true;
        } else if (!after.confrontation?.active) {
          ui.duelOpen = false;
        }
      }
      if (stepped || typeof renderAll === 'function') {
        try { renderAll(); } catch (_) {}
      }
    }
  }
}

function initGame(seed, opts = {}) {
  const optObj = typeof opts === 'boolean' ? { forceFresh: opts } : (opts || {});
  const forceFresh = Boolean(optObj.forceFresh);

  teardownSession();
  currentSeed = seed;
  cardMetaCache.clear();
  try {
    cacheCardsFromOctopusView(getView(createGame(seed), 'octopus').octopus);
  } catch (_) {}

  if (DEBUG_MODE) {
    saveStore = null;
    session.mode = 'debug';
    session.difficulty = 'normal';
    session.room = null;
    session.peerBlockedUrl = null;
    ui.modeModalOpen = false;
    ui.lockedSaveReason = null;
    const initial = createGame(seed);
    const startRole = optObj.seat || URL_SEAT || 'octopus';
    app = createInteraction(initial, startRole);
    ui.seat = startRole;
    resetTransientUi();
    return;
  }

  saveStore = createSaveStore(window.localStorage, seed);
  ui.lockedSaveReason = null;
  let loaded = null;
  try {
    loaded = saveStore.load();
  } catch (err) {
    ui.lockedSaveReason = err?.message || '检测到旧版或损坏存档，原数据已锁定保护';
  }

  const reqMode = optObj.mode ?? null;
  if (reqMode === 'dual' || (!reqMode && !optObj.openModal && URL_MODE === 'dual')) {
    const seat = optObj.seat || URL_SEAT || 'octopus';
    const room = optObj.room || URL_ROOM || `kelp-local-s${seed}`;
    session.mode = 'dual';
    session.difficulty = null;
    session.room = room;
    session.peerBlockedUrl = null;
    ui.seat = seat;
    ui.modeModalOpen = false;
    app = createInteraction(createGame(seed), seat);
    resetTransientUi();
    localSync = createLocalSync({
      room,
      base: { kind: 'seed', seed },
      onSync: (ev) => replaceStateFromRemote(ev.state, { reason: 'remote', rev: ev.rev, room }),
      onRejected: (err) => {
        ui.toast = `双屏同步已拦截异常报文：${err?.message || ''}`;
        try { renderActionStrip(); } catch (_) {}
      },
    });
    localSync.start();
    if (!ui.toast) {
      ui.toast = `本地双屏已连接（我方：${seat === 'octopus' ? '章鱼' : '鲨鱼'}，仅限同浏览器普通窗口互通）`;
    }
    return;
  }

  const explicitSeat = optObj.seat || URL_SEAT;
  const urlDiffParam = _urlParams.get('ai') || _urlParams.get('difficulty');
  const explicitDiff = optObj.difficulty || (urlDiffParam && ['easy', 'normal', 'hard'].includes(urlDiffParam) ? urlDiffParam : null);
  const canResumeLoaded = Boolean(
    !forceFresh
    && !optObj.openModal
    && !saveStore.isLocked()
    && loaded
    && loaded.mode === 'ai'
    && (!reqMode || reqMode === 'ai')
    && (!URL_MODE || URL_MODE === 'ai')
    && (!explicitSeat || explicitSeat === loaded.seat)
    && (!explicitDiff || explicitDiff === loaded.difficulty)
  );

  if (canResumeLoaded) {
    session.mode = 'ai';
    session.difficulty = loaded.difficulty || 'normal';
    session.room = null;
    session.peerBlockedUrl = null;
    ui.seat = loaded.seat;
    ui.modeModalOpen = false;
    app = createInteraction(loaded.state, loaded.seat);
    resetTransientUi();
    aiDriver = createAiDriver({
      aiRole: otherRole(ui.seat),
      difficulty: session.difficulty,
      baseSeed: seed,
      rngState: loaded.aiRngState,
      memory: loaded.aiMemory,
    });
    aiDriver.observeState(getView(loaded.state, otherRole(ui.seat)));
    ui.toast = `已恢复人机对战存档（我方${ui.seat === 'octopus' ? '章鱼' : '鲨鱼'} · ${DIFF_LABEL[session.difficulty] || '标准'}AI）`;
    scheduleAiPump();
    return;
  }

  const startAiMode = !optObj.openModal && (reqMode === 'ai' || (!reqMode && URL_MODE === 'ai'));
  if (startAiMode) {
    const seat = explicitSeat || 'octopus';
    const difficulty = explicitDiff || 'normal';
    session.mode = 'ai';
    session.difficulty = difficulty;
    session.room = null;
    session.peerBlockedUrl = null;
    ui.seat = seat;
    ui.modeModalOpen = false;
    app = createInteraction(createGame(seed), seat);
    resetTransientUi();
    aiDriver = createAiDriver({
      aiRole: otherRole(seat),
      difficulty,
      baseSeed: seed,
    });
    persistNow();
    scheduleAiPump();
    return;
  }

  session.mode = null;
  session.difficulty = explicitDiff || 'normal';
  session.room = null;
  session.peerBlockedUrl = null;
  ui.seat = explicitSeat || 'octopus';
  ui.modeModalOpen = true;
  app = createInteraction(createGame(seed), ui.seat);
  resetTransientUi();
}

function resetTransientUi() {
  ui.pileModal = null;
  ui.selectedDieId = null;
  ui.hoveredMoveTarget = null;
  ui.routePickerDestNodeId = null;
  ui.draft = null;
  ui.multiPick = [];
  ui.pendingCardSkillId = null;
}

function persistNow() {
  if (DEBUG_MODE || !saveStore || session.mode !== 'ai' || ui.modeModalOpen || saveStore.isLocked()) return;
  try {
    const aiMeta = aiDriver ? aiDriver.getSerializableState() : {};
    saveStore.save(app.snapshot(), ui.seat, {
      mode: 'ai',
      seat: ui.seat,
      difficulty: session.difficulty || 'normal',
      ...aiMeta,
    });
  } catch (_) {
    // 若存档槽位被锁定（例如旧档或跨标签修改），不静默覆盖，仅保留内存对局。
  }
}

function replaceStateFromRemote(nextState, meta = {}) {
  cancelDicePhysics();
  if (meta.room) session.room = meta.room;
  if (Number.isInteger(nextState?.seed)) currentSeed = nextState.seed;
  try {
    cacheCardsFromOctopusView(getView(nextState, 'octopus').octopus);
  } catch (_) {}
  app = createInteraction(nextState, ui.seat);
  resetTransientUi();
  const after = app.view().game;
  if (after.confrontation?.active && !after.confrontation.selfChoice) {
    ui.duelOpen = true;
  } else if (!after.confrontation?.active) {
    ui.duelOpen = false;
  }
  if (meta.reason === 'remote') {
    ui.toast = DEBUG_MODE
      ? `已同步对端操作 (rev ${meta.rev ?? 0})`
      : '已同步对方窗口最新操作';
  }
  renderAll();
}

function replaceStateFromDebug(nextState, meta = {}) {
  replaceStateFromRemote(nextState, meta);
}

function notifyCommittedPeers() {
  const committedCmd = app.snapshot().history?.at(-1)?.command;
  if (!committedCmd) return;
  if (debugController?.isActive()) {
    debugController.onLocalCommand(committedCmd);
  }
  if (session.mode === 'dual' && localSync) {
    const syncRes = localSync.commitCommand(committedCmd);
    if (syncRes?.ok === false) {
      ui.toast = syncRes.error?.message || '双屏同步提交失败';
    }
  }
}

function peerUrlFor(targetRole) {
  const url = new URL(location.href);
  url.searchParams.delete('debug');
  url.searchParams.set('mode', 'dual');
  url.searchParams.set('seat', targetRole);
  url.searchParams.set('seed', String(currentSeed));
  url.searchParams.set('room', session.room || `kelp-local-s${currentSeed}`);
  return url.toString();
}

function openPeerWindow(targetRole = otherRole(ui.seat)) {
  const peerUrl = peerUrlFor(targetRole);
  let win = null;
  try {
    win = window.open(peerUrl, `kelp-peer-${session.room || currentSeed}-${targetRole}`, 'noopener');
  } catch (_) {
    win = null;
  }
  if (!win) {
    session.peerBlockedUrl = peerUrl;
    ui.toast = '浏览器拦截了新窗口，请在提示栏点击链接打开对手窗口（需同一浏览器的普通窗口）。';
  } else {
    session.peerBlockedUrl = null;
    try { win.focus?.(); } catch (_) {}
  }
  renderAll();
  return win;
}

function runCommand(cmd, opts = {}) {
  if (ui.aiBusy || ui.modeModalOpen) return null;
  try {
    const res = app.execute(cmd);
    const msgs = res.events.map(e => e.message).filter(Boolean);
    ui.toast = msgs.length ? msgs[msgs.length - 1] : '操作已完成。';
    if (opts.rollAnim) ui.rollPendingAnim = true;
    resetTransientUi();
    if (session.mode === 'ai' && aiDriver) {
      aiDriver.observeState(getView(app.snapshot(), aiDriver.getAiRole()));
    }
    persistNow();
    notifyCommittedPeers();
    const after = app.view().game;
    if (after.confrontation?.active && !after.confrontation.selfChoice) {
      ui.duelOpen = true;
    } else if (!after.confrontation?.active) {
      ui.duelOpen = false;
    }
    renderAll();
    if (session.mode === 'ai' && aiDriver) scheduleAiPump();
    return res;
  } catch (err) {
    ui.toast = err.message || String(err);
    renderActionStrip();
    return null;
  }
}

function commitAppSelection(opts = {}) {
  if (ui.aiBusy || ui.modeModalOpen) return null;
  try {
    const res = app.confirm();
    const msgs = res.events.map(e => e.message).filter(Boolean);
    ui.toast = msgs.length ? msgs[msgs.length - 1] : '操作已确认。';
    if (opts.rollAnim) ui.rollPendingAnim = true;
    resetTransientUi();
    if (session.mode === 'ai' && aiDriver) {
      aiDriver.observeState(getView(app.snapshot(), aiDriver.getAiRole()));
    }
    persistNow();
    notifyCommittedPeers();
    const after = app.view().game;
    if (after.confrontation?.active && !after.confrontation.selfChoice) {
      ui.duelOpen = true;
    } else if (!after.confrontation?.active) {
      ui.duelOpen = false;
    }
    renderAll();
    if (session.mode === 'ai' && aiDriver) scheduleAiPump();
    return res;
  } catch (err) {
    ui.toast = err.message || String(err);
    renderActionStrip();
    return null;
  }
}

function switchSeat(nextSeat) {
  if (!DEBUG_MODE) return;
  cancelDicePhysics();
  app.setRole(nextSeat);
  ui.seat = nextSeat;
  resetTransientUi();
  ui.toast = `调试视图切换至${nextSeat === 'octopus' ? '章鱼' : '鲨鱼'}视角。`;
  renderAll();
  debugController?.refresh?.();
}

initGame(currentSeed);

// ---------- 鲨鱼朝向与 SVG 路径 ----------
function spacePoint(spaceId) {
  const n = SPACE_NODE[spaceId];
  return n ? BOARD_RECTS[n] : null;
}

function sharkFacingAngleDeg(game, seat) {
  const pos = game.shark.position;
  if (!pos || pos.space === null || !pos.spaceId) return 0;
  let vx = 1, vy = 0;
  const ports = DAY_V15_PORTS[pos.spaceId] || [];
  if (pos.incoming) {
    const port = ports.find(p => p.id === pos.incoming);
    if (port?.vector) {
      vx = -port.vector.x;
      vy = -port.vector.y;
    }
  } else {
    const curPt = spacePoint(pos.spaceId);
    const centerPt = BOARD_RECTS[ZONE_BLOCK_NODE.center];
    if (curPt && centerPt) {
      vx = centerPt.x - curPt.x;
      vy = centerPt.y - curPt.y;
    }
  }
  let deg = Math.atan2(vy, vx) * 180 / Math.PI;
  if (pos.reversed) deg += 180;
  if (seat === 'octopus') deg += 180;
  return deg;
}

function buildMoveSvgPath(moveTarget, seat) {
  const segs = [];
  for (const portId of moveTarget.path || []) {
    const seg = BOARD_PORT_PATHS[portId];
    if (!seg || !seg.pts?.length) continue;
    const pts = seg.pts.map(p => seatPoint(p, seat));
    if (!segs.length) segs.push(`M ${pts[0].x} ${pts[0].y}`);
    if (seg.type === 'bezier' && pts.length === 4) {
      segs.push(`C ${pts[1].x} ${pts[1].y}, ${pts[2].x} ${pts[2].y}, ${pts[3].x} ${pts[3].y}`);
    } else {
      for (let i = 1; i < pts.length; i++) segs.push(`L ${pts[i].x} ${pts[i].y}`);
    }
  }
  return segs.join(' ');
}

function arrivalAngleDegFromTarget(moveTarget, seat) {
  const path = moveTarget.path || [];
  const lastPort = path[path.length - 1];
  const seg = lastPort ? BOARD_PORT_PATHS[lastPort] : null;
  if (seg && seg.pts?.length >= 2) {
    const n = seg.pts.length;
    const p1 = seatPoint(seg.pts[n - 2], seat);
    const p2 = seatPoint(seg.pts[n - 1], seat);
    return Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180 / Math.PI;
  }
  return 0;
}

// ---------- Card Inspector 浮层 ----------
const inspector = $('card-inspector');
function showInspector(anchorEl, info) {
  if (!info) return;
  inspector.className = `card-inspector visible ${info.theme === 'shark' ? 'theme-shark' : 'theme-octopus'}`;
  inspector.setAttribute('aria-hidden', 'false');
  inspector.innerHTML = `
    <div class="inspector-kicker">
      <span>${esc(info.kicker)}</span>
      <span>${esc(info.badge)}</span>
    </div>
    <h3 class="inspector-title">${esc(info.title)}</h3>
    <div class="inspector-divider"></div>
    <p class="inspector-text">${highlightKeywords(info.text)}</p>
    ${info.foot ? `<div class="inspector-foot">${info.foot}</div>` : ''}
  `;
  const r = anchorEl.getBoundingClientRect();
  const wing = $('table-wing').getBoundingClientRect();
  const iw = 248;
  const ih = inspector.offsetHeight || 190;
  let left = r.left + r.width / 2 - iw / 2;
  left = Math.max(wing.left + 8, Math.min(window.innerWidth - iw - 14, left));
  let top = r.bottom + 10;
  if (top + ih > window.innerHeight - 12) top = Math.max(12, r.top - ih - 10);
  inspector.style.left = `${Math.round(left)}px`;
  inspector.style.top = `${Math.round(top)}px`;
}
function hideInspector() {
  inspector.classList.remove('visible');
  inspector.setAttribute('aria-hidden', 'true');
}
function bindInspector(el, info) {
  el.addEventListener('mouseenter', () => showInspector(el, info));
  el.addEventListener('mouseleave', hideInspector);
  el.addEventListener('focus', () => showInspector(el, info));
  el.addEventListener('blur', hideInspector);
}

// ---------- 渲染：顶栏 HUD ----------
function renderHud(iv) {
  const g = iv.game;
  $('shell').dataset.seat = ui.seat;
  $('seed-badge').textContent = `Seed ${currentSeed}`;

  const phaseName = PHASE_LABEL[g.phase] || g.phase;
  const stepHint = g.phase === 'octopus'
    ? `剩 ${g.octopus.actionsRemaining} 步`
    : (g.decisionRoles?.length ? `${g.decisionRoles.map(r => r === 'octopus' ? '章鱼' : '鲨鱼').join('/')}决策` : phaseName);
  $('phase-badge').innerHTML = `<i class="dot"></i><span>R${g.turn} · ${phaseName}（${stepHint}）</span>`;

  const foodCount = g.foodTrack.length;
  const hungerCount = g.shark.hungerCount;
  $('race-meter').innerHTML = `
    <span class="meter-item" title="章鱼吃掉 4 个食物获胜">
      食 <span class="meter-pips food">${[0, 1, 2, 3].map(i => `<i class="${i < foodCount ? 'on' : ''}"></i>`).join('')}</span> ${foodCount}/4
    </span>
    <span class="hud-sep" style="height:11px"></span>
    <span class="meter-item" title="鲨鱼饥饿轨满 7 格进入终局">
      饥 <span class="meter-pips hunger">${[0, 1, 2, 3, 4, 5, 6].map(i => `<i class="${i < hungerCount ? 'on' : ''}"></i>`).join('')}</span> ${hungerCount}/7
    </span>
  `;

  const modeBadge = $('mode-badge');
  const openPeerBtn = $('btn-open-peer');
  const modeSwitchBtn = $('btn-mode-switch');
  if (DEBUG_MODE) {
    if (modeBadge) modeBadge.hidden = true;
    if (openPeerBtn) openPeerBtn.hidden = true;
    if (modeSwitchBtn) modeSwitchBtn.hidden = true;
  } else {
    if (modeSwitchBtn) modeSwitchBtn.hidden = false;
    if (session.mode === 'ai') {
      if (modeBadge) {
        modeBadge.hidden = false;
        modeBadge.textContent = `人机 · 执${ui.seat === 'octopus' ? '章鱼' : '鲨鱼'} · ${DIFF_LABEL[session.difficulty] || '标准'}`;
      }
      if (openPeerBtn) openPeerBtn.hidden = true;
    } else if (session.mode === 'dual') {
      if (modeBadge) {
        modeBadge.hidden = false;
        modeBadge.textContent = `双屏 · 执${ui.seat === 'octopus' ? '章鱼' : '鲨鱼'}`;
      }
      if (openPeerBtn) {
        openPeerBtn.hidden = false;
        openPeerBtn.textContent = `打开${otherRole(ui.seat) === 'octopus' ? '章鱼' : '鲨鱼'}窗`;
      }
    } else {
      if (modeBadge) modeBadge.hidden = true;
      if (openPeerBtn) openPeerBtn.hidden = true;
    }
  }
}

// ---------- 渲染：左栏实物版图与叠加层 ----------
function renderBoard(iv) {
  const g = iv.game;
  const snap = app.snapshot();
  const seat = ui.seat;
  const isOct = seat === 'octopus';
  const frame = $('board-frame');
  if (frame) frame.dataset.boardAtmo = ui.boardAtmo;
  document.body.dataset.atmo = ui.boardAtmo;
  document.querySelectorAll('[data-board-atmo-btn]').forEach(b =>
    b.classList.toggle('active', b.dataset.boardAtmoBtn === ui.boardAtmo)
  );

  const overlay = $('board-overlay');
  const pathsSvg = $('board-paths');
  overlay.innerHTML = '';
  pathsSvg.innerHTML = '';

  // 1. 57 号抽牌堆（与 53/54/55 完全等大）
  const deckTop = isOct ? 3577.3 : -579.5;
  const deckLeft = isOct ? 127 : 2232;
  const deckEl = document.createElement('div');
  deckEl.className = 'deck-57';
  deckEl.style.cssText = `--l:${(deckLeft / BW * 100).toFixed(3)}%;--t:${(deckTop / BH * 100).toFixed(3)}%;`;
  deckEl.innerHTML = `
    <svg viewBox="0 0 561 739" preserveAspectRatio="none" aria-hidden="true">
      <path d="${DECK_57_PATH}" fill="#3d334c" stroke="#d5c686" stroke-width="7"/>
      <path d="M 36,158 V 662 Q 36,684 58,684 H 503 Q 525,684 525,662 V 158" fill="none" stroke="#d5c686" stroke-width="3" opacity=".32"/>
      <path d="M46 702 H515 M52 718 H509" fill="none" stroke="#c3b4ba" stroke-width="4" opacity=".68"/>
    </svg>
    <div class="deck-57-copy">抽牌堆<b>${g.octopus.drawCount} 张</b></div>
  `;
  deckEl.title = `章鱼抽牌堆（余 ${g.octopus.drawCount} 张，回合结束由此补牌至上限 ${g.octopus.handSize}）`;
  overlay.appendChild(deckEl);

  // 2. 56 号手牌上限徽章
  const r56 = BOARD_RECTS['56'];
  const lim = document.createElement('div');
  lim.className = 'b-pt hand-limit-badge';
  lim.style.cssText = posStyle(r56, seat);
  lim.innerHTML = `上限<b>${g.octopus.handSize}</b>`;
  overlay.appendChild(lim);

  // 3. 53 弃牌堆 & 54/55 两个行动框（完整正常尺寸）
  cacheCardsFromOctopusView(g.octopus);
  const playedCards = (snap.octopus?.played || []).map(c => {
    const meta = cardMetaCache.get(c.uid) || cardMetaCache.get(c.cardId) || {};
    return {
      ...meta,
      name: meta.name || c.cardId,
      cost: meta.cost ?? null,
      category: meta.category || 'move',
      text: meta.text || '本回合打出的行动牌（回合结束移入弃牌堆）。',
    };
  });
  const slotDefs = [
    { id: '53', kind: 'discard', label: '弃牌堆', card: g.octopus.discard[g.octopus.discard.length - 1] || null, count: g.octopus.discardCount },
    { id: '54', kind: 'action', label: '第 2 行动', card: playedCards[1] || null, count: playedCards[1] ? 1 : 0 },
    { id: '55', kind: 'action', label: '第 1 行动', card: playedCards[0] || null, count: playedCards[0] ? 1 : 0 },
  ];
  for (const s of slotDefs) {
    const base = BOARD_RECTS[s.id];
    const c = s.card;
    if (c && c.name) {
      const cat = cardCat(c);
      const isEat = c.cost === null || c.cost === undefined || cat === 'eat';
      const cardEl = document.createElement('div');
      cardEl.className = `b-pt b-box board-slot-card cat-${cat} ${s.kind === 'discard' && s.count > 1 ? 'is-stack' : ''} ${s.kind === 'discard' ? 'board-slot-discard' : ''}`;
      cardEl.style.cssText = posStyle(base, seat, base.w, base.h);
      cardEl.innerHTML = `
        <div class="board-slot-card-top">
          <span>${s.label}</span>
          <span class="board-slot-cost ${isEat ? 'eat' : ''}">${isEat ? '进食' : c.cost}</span>
        </div>
        <div class="board-slot-card-name">${esc(c.name)}</div>
        <div class="board-slot-card-rule"></div>
        <div class="board-slot-card-body">${highlightKeywords(c.text || '已在本回合打出。')}</div>
        <div class="board-slot-card-foot">
          <span>${CAT_LABEL[cat] || '行动'}</span>
          <span>${s.kind === 'discard' ? `共 ${s.count} 张 · 点击查看` : '本回合打出'}</span>
        </div>
      `;
      if (s.kind === 'discard') {
        cardEl.dataset.pileModalTrigger = 'discard';
        cardEl.setAttribute('role', 'button');
        cardEl.tabIndex = 0;
        cardEl.setAttribute('aria-label', `点击查看公开弃牌堆（共 ${s.count} 张）`);
        const openDiscard = () => { ui.pileModal = 'discard'; renderPileModal(app.view()); };
        cardEl.addEventListener('click', openDiscard);
        bindKeyboardActivation(cardEl, openDiscard);
      }
      overlay.appendChild(cardEl);
    } else {
      const el = document.createElement('div');
      el.className = `b-pt b-box board-slot-empty ${s.kind === 'discard' ? 'board-slot-discard' : ''}`;
      el.style.cssText = posStyle(base, seat, base.w, base.h);
      el.innerHTML = `<b>${s.label}</b><span>${s.kind === 'discard' ? '空弃牌堆 · 点击查看' : '打出后置入'}</span>`;
      if (s.kind === 'discard') {
        el.dataset.pileModalTrigger = 'discard';
        el.setAttribute('role', 'button');
        el.tabIndex = 0;
        el.setAttribute('aria-label', '点击查看公开弃牌堆与废弃区');
        const openDiscard = () => { ui.pileModal = 'discard'; renderPileModal(app.view()); };
        el.addEventListener('click', openDiscard);
        bindKeyboardActivation(el, openDiscard);
      }
      overlay.appendChild(el);
    }
  }

  // 4. 成长轨（32–35：正方形骰槽，与水流格骰子 1:1 等大）
  const pendingGrowthList = [...(g.shark.pendingGrowth || [])];
  let pendingCursor = 0;
  g.shark.growth.forEach((tile, i) => {
    const r = BOARD_RECTS[String(32 + i)];
    const realDice = snap.shark?.growth?.[i]?.dice || [];
    const gp = document.createElement('div');
    gp.className = 'b-pt b-box growth-pips';
    gp.style.cssText = posStyle({ x: r.x, y: r.y + 34 }, seat, r.w, 96);
    gp.title = `成长 ${i + 1}（${tile.filled}/3）：${tile.text}${tile.active ? ' [已激活]' : ''}`;
    gp.innerHTML = [0, 1, 2].map(n => {
      if (n < tile.filled) {
        const d = realDice[n];
        const val = d?.value ?? '•';
        const color = d?.color || 'search';
        return `<i class="filled ${esc(color)}" title="${esc(DIE_LABEL[color] || '')} ${esc(val)} 点">${esc(val)}</i>`;
      }
      if (!tile.active && pendingCursor < pendingGrowthList.length) {
        const p = pendingGrowthList[pendingCursor++];
        const pColor = p?.die?.color || 'search';
        const pVal = p?.die?.value ?? '•';
        return `<i class="pending ${esc(pColor)}" title="本回合已使用（${esc(p?.source || '经验')}），回合末落入成长轨：${esc(DIE_LABEL[pColor] || '')} ${esc(pVal)} 点">${esc(pVal)}</i>`;
      }
      return '<i></i>';
    }).join('');
    overlay.appendChild(gp);
  });

  // 5. 饥饿轨实体骰（25–31）
  g.shark.hunger.forEach((die, i) => {
    const r = BOARD_RECTS[String(25 + i)];
    if (!r) return;
    const hd = document.createElement('div');
    hd.className = `b-pt board-mini-die hunger-die ${die.color || ''}`;
    hd.style.cssText = posStyle(r, seat);
    hd.title = `饥饿骰 ${i + 1}：${DIE_LABEL[die.color] || die.color} ${die.value} 点`;
    hd.textContent = String(die.value ?? '•');
    overlay.appendChild(hd);
  });

  // 6. 章鱼已吃食物轨（21–24）
  g.foodTrack.forEach((food, i) => {
    const r = BOARD_RECTS[String(21 + i)];
    if (!r) return;
    const fp = document.createElement('div');
    fp.className = 'b-pt board-food-pip';
    fp.style.cssText = posStyle(r, seat);
    fp.title = `已进食：${FOOD_NAME[food] || food}`;
    fp.textContent = '食';
    overlay.appendChild(fp);
  });

  // 7. 收集当前交互状态下对「区域方块 44-52」的合法可点目标
  const zoneHighlight = collectZoneHighlights(iv);

  for (const zone of g.board.zones) {
    const nodeLabel = ZONE_BLOCK_NODE[zone.id];
    const r = BOARD_RECTS[nodeLabel];
    const hiddenBySetupSeq = Boolean(ui.setupRevealMask && zone.block && !ui.setupRevealMask.has(zone.id));
    const b = hiddenBySetupSeq ? null : zone.block;
    const hl = zoneHighlight.get(zone.id) || null;
    if (!r || (!b && !hl && !hiddenBySetupSeq)) continue;
    if (hiddenBySetupSeq) {
      const pendingSlot = document.createElement('div');
      pendingSlot.dataset.zoneId = zone.id;
      pendingSlot.className = 'b-pt b-box wood-block board-block is-empty-setup-slot';
      pendingSlot.style.cssText = posStyle(r, seat, r.w, r.h);
      pendingSlot.innerHTML = `<div class="wood-block-inner"><div class="wood-face front" style="background:rgba(16,44,48,0.62);border:1.5px dashed rgba(247,220,148,0.45);color:rgba(255,245,207,0.72)">待摆</div></div>`;
      overlay.appendChild(pendingSlot);
      continue;
    }
    if (!b && hl) {
      const isSetupSlot = hl.emptyMode === 'setup';
      const slot = document.createElement('div');
      slot.dataset.zoneId = zone.id;
      slot.className = `b-pt b-box wood-block board-block is-target ${isSetupSlot ? 'is-empty-setup-slot' : 'is-empty-shuffle-slot'} ${ui.aiHighlightZones.has(zone.id) ? 'ai-pulse' : ''}`;
      slot.style.cssText = posStyle(r, seat, r.w, r.h);
      slot.setAttribute('role', 'button');
      slot.setAttribute('tabindex', '0');
      slot.setAttribute('aria-label', `${ZONE_META[zone.id]?.where || zone.name}（${isSetupSlot ? '空方块位）：点击盲摆放置方块' : '空混洗位）：点击放回方块'}`);
      slot.innerHTML = `<div class="wood-block-inner"><div class="wood-face front" style="background:rgba(16,44,48,0.82);border:2px dashed #f7dc94;color:#fff5cf">${isSetupSlot ? '盲摆' : '放回'}</div></div>`;
      const activate = () => onZoneBlockClick(iv, zone, hl);
      slot.addEventListener('click', activate);
      bindKeyboardActivation(slot, activate);
      overlay.appendChild(slot);
      continue;
    }

    const showFace = isOct || b.visibility === 'revealed';
    const isRevealed = b.visibility === 'revealed';
    const identity = b.type || 'hidden';
    const meta = ZONE_META[zone.id] || { where: zone.name, valueText: zone.valueText };
    const isAiPulseZone = ui.aiHighlightZones.has(zone.id);
    const setupOrder = ui.setupOrderMap?.get(zone.id);

    const el = document.createElement('div');
    el.dataset.zoneId = zone.id;
    el.className = [
      'b-pt b-box wood-block board-block',
      showFace ? `type-${identity}` : 'type-shell',
      showFace ? '' : 'is-hidden-face',
      isOct && !isRevealed ? 'oct-peeking' : '',
      isRevealed ? 'is-revealed' : '',
      hl?.kind === 'target' ? 'is-target' : '',
      hl?.kind === 'picked' ? 'is-picked' : '',
      hl?.kind === 'swap-first' ? 'is-swap-first' : '',
      hl?.kind === 'swap-cand' ? 'is-swap-candidate' : '',
      isAiPulseZone ? 'ai-pulse' : '',
    ].filter(Boolean).join(' ');
    el.style.cssText = posStyle(r, seat, r.w, r.h);
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.setAttribute('aria-label', `${meta.where}（${zone.valueText}）：${showFace ? b.label : '隐藏方块'}（${isRevealed ? '已揭示' : '暗置'}）`);

    const shortName = identity === 'octopus' ? '章鱼' : identity === 'food' ? '食物' : identity === 'trap' ? '陷阱' : identity === 'double-shell' ? '双壳' : '贝壳';
    const glyph = showFace ? (BLOCK_GLYPH[identity] ?? '块') : '？';
    el.innerHTML = `
      <div class="wood-block-inner">
        <div class="wood-face front">${isRevealed ? `<span>${shortName}</span>` : glyph}</div>
        <div class="wood-face back">●</div>
      </div>
      ${setupOrder ? `<span class="setup-order-badge" aria-label="第 ${setupOrder} 枚盲摆方块">${setupOrder}</span>` : ''}
    `;
    const activate = () => onZoneBlockClick(iv, zone, hl);
    el.addEventListener('click', activate);
    bindKeyboardActivation(el, activate);
    el.title = `${meta.where}（${zone.valueText}）· ${showFace ? b.label : '暗置方块'}${hl?.hint ? `：${hl.hint}` : ''}`;
    overlay.appendChild(el);
  }

  // 8. 58–66 红黄搜索/打击格（精准锚定在麻将旁的 2+/4+/5+ 格，由 legalCommands 严格驱动）
  const selDie = !isOct && ui.selectedDieId ? allSelectableSharkDice(g).find(x => x.id === ui.selectedDieId) : null;
  const searchCmds = g.legalCommands.filter(c => c.type === 'SEARCH' && (!selDie || c.dieId === selDie.id));
  const strikeCmds = g.legalCommands.filter(c => c.type === 'STRIKE' && (!selDie || c.dieId === selDie.id));
  const revealCmds = g.legalCommands.filter(c => c.type === 'REVEAL_ACTION');
  const stagedByZone = Object.fromEntries((g.shark.stagedActions || []).map(a => [a.zoneId, a]));

  for (const zone of g.board.zones) {
    const slotNode = ZONE_ACTION_SLOT[zone.id];
    const sr = BOARD_RECTS[slotNode];
    if (!sr) continue;
    const staged = stagedByZone[zone.id] || null;
    const sCmd = (!isOct && selDie?.color === 'search') ? searchCmds.find(c => c.zoneId === zone.id) : null;
    const kCmd = (!isOct && selDie?.color === 'strike') ? strikeCmds.find(c => c.zoneId === zone.id) : null;
    const revCmd = !isOct ? revealCmds.find(c => c.zoneId === zone.id) : null;

    if (!staged && !sCmd && !kCmd && !revCmd) continue;

    const slot = document.createElement('div');
    slot.dataset.zoneId = zone.id;
    slot.className = [
      'b-pt b-box action-die-slot',
      sCmd ? 'is-search' : '',
      kCmd ? 'is-strike' : '',
      staged ? 'is-staged' : '',
      revCmd ? 'is-revealable' : '',
    ].filter(Boolean).join(' ');
    slot.style.cssText = posStyle(sr, seat, sr.w, sr.h);
    slot.setAttribute('role', 'button');
    slot.setAttribute('tabindex', '0');

    if (staged) {
      const cls = staged.type === 'STRIKE' ? 'strike' : 'search';
      slot.innerHTML = `<span class="board-mini-die ${cls}" title="${staged.type === 'STRIKE' ? '已放置打击骰' : '已放置搜索骰'} ${staged.die.value} 点">${staged.die.value}</span>`;
      if (revCmd) {
        slot.title = `点击揭示此处行动骰（${staged.die.value} 点）`;
        const act = () => runCommand(revCmd);
        slot.addEventListener('click', act);
        bindKeyboardActivation(slot, act);
      }
    } else if (sCmd) {
      slot.title = sCmd.label;
      slot.innerHTML = `<span class="action-slot-tag search">搜索 ${zone.valueText}</span>`;
      const act = () => runCommand(sCmd);
      slot.addEventListener('click', act);
      bindKeyboardActivation(slot, act);
    } else if (kCmd) {
      slot.title = kCmd.label;
      slot.innerHTML = `<span class="action-slot-tag strike">打击 ${zone.valueText}</span>`;
      const act = () => runCommand(kCmd);
      slot.addEventListener('click', act);
      bindKeyboardActivation(slot, act);
    }
    overlay.appendChild(slot);
  }

  // 9. 1–20 水流格（已放水流骰 + 合法 PLACE_CURRENT + 合法 MOVE 终点 + RECYCLE_CURRENT / HUNGRY / TRAP / STRATEGY 空间）
  const placeCmds = !isOct && selDie?.color === 'current'
    ? g.legalCommands.filter(c => c.type === 'PLACE_CURRENT' && c.dieId === selDie.id)
    : [];
  const swiftFilterId = !isOct && g.phase === 'shark-move' && ui.pendingCardSkillId
    && (iv.moveTargets || []).some(mt => mt.swiftCardId === ui.pendingCardSkillId)
    ? ui.pendingCardSkillId
    : null;
  const moveTargetsBySpace = new Map();
  if (!isOct && g.phase === 'shark-move') {
    for (const mt of iv.moveTargets || []) {
      if (swiftFilterId && mt.swiftCardId !== swiftFilterId) continue;
      const sid = moveTargetSpaceId(mt);
      if (!sid) continue;
      if (!moveTargetsBySpace.has(sid)) moveTargetsBySpace.set(sid, []);
      moveTargetsBySpace.get(sid).push(mt);
    }
  }
  const spaceCmdMap = collectSpaceCommands(g);

  for (const space of g.board.currentSpaces) {
    const nodeLabel = SPACE_NODE[space.id];
    const r = BOARD_RECTS[nodeLabel];
    if (!r) continue;
    const pCmd = placeCmds.find(c => c.spaceId === space.id);
    const mts = moveTargetsBySpace.get(space.id) || [];
    const sCmd = spaceCmdMap.get(space.id) || null;
    const isPickedMulti = ui.multiPick.includes(space.id);
    const isAiPulseSpace = ui.aiHighlightSpaces.has(space.id);

    if (space.value === null && !pCmd && !mts.length && !sCmd && !isAiPulseSpace) continue;

    // 玩家明确从骰盘点选蓝色水流骰后，空位点击与高亮优先执行 PLACE_CURRENT，避免被移动终点吞没
    const showPlaceInvite = Boolean(pCmd);
    const showMoveDest = !showPlaceInvite && mts.length > 0;
    const isSwiftDest = showMoveDest && Boolean(swiftFilterId);

    const sp = document.createElement('div');
    sp.dataset.spaceId = space.id;
    sp.dataset.actionKind = sCmd ? 'space-cmd' : (showPlaceInvite ? 'place' : (showMoveDest ? 'move' : 'static'));
    sp.className = [
      'b-pt current-spot',
      showMoveDest ? 'move-dest' : '',
      isSwiftDest ? 'swift-dest' : '',
      showPlaceInvite ? 'empty-invite' : '',
      sCmd ? 'move-dest' : '',
      isPickedMulti ? 'is-picked' : '',
      isAiPulseSpace ? 'ai-pulse' : '',
    ].filter(Boolean).join(' ');
    sp.style.cssText = posStyle(r, seat, 118, 118);
    sp.style.width = (showMoveDest || sCmd || isAiPulseSpace) ? '38px' : '32px';
    sp.style.height = (showMoveDest || sCmd || isAiPulseSpace) ? '38px' : '32px';
    sp.setAttribute('tabindex', (showMoveDest || showPlaceInvite || sCmd) ? '0' : '-1');

    if (space.value !== null) {
      sp.innerHTML = `<span class="board-mini-die" title="水流骰 ${space.value} 点">${space.value}</span>`;
    }
    if (sCmd) {
      sp.title = humanizeUiText(sCmd.label || '点击选择此水流格', g);
      const act = () => onSpaceCommandClick(g, space.id, sCmd);
      sp.addEventListener('click', act);
      bindKeyboardActivation(sp, act);
    } else if (showPlaceInvite) {
      sp.title = `点击放置水流骰（${selDie.value} 点）至${spaceDisplayName(space.id, g)}（取消选骰后再点击可移动至此）`;
      const act = () => {
        runCommand(pCmd);
        spawnRipple(r, seat);
      };
      sp.addEventListener('click', act);
      bindKeyboardActivation(sp, act);
    } else if (showMoveDest) {
      sp.title = mts.length === 1
        ? `点击移动至此（${describeMoveTarget(mts[0], g)}）`
        : `点击选择移动路线至此（共 ${mts.length} 条合法路线）`;
      sp.addEventListener('mouseenter', () => renderSharkHoverPreview(mts[0]));
      sp.addEventListener('mouseleave', () => renderSharkHoverPreview(null));
      const act = () => {
        if (mts.length === 1) {
          runCommand({
            type: 'MOVE',
            path: [...mts[0].path],
            destination: space.id,
            ...(mts[0].swiftCardId ? { swiftCardId: mts[0].swiftCardId } : {}),
          });
          spawnRipple(r, seat);
        } else {
          ui.routePickerDestNodeId = space.id;
          renderActionStrip();
        }
      };
      sp.addEventListener('click', act);
      bindKeyboardActivation(sp, act);
    }
    overlay.appendChild(sp);
  }

  // 10. 雕塑感鲨鱼本体
  const sharkNode = g.shark.position.spaceId ? SPACE_NODE[g.shark.position.spaceId] : null;
  const sr = sharkNode ? BOARD_RECTS[sharkNode] : null;
  if (sr) {
    const sharkEl = document.createElement('div');
    sharkEl.className = 'b-pt shark-piece';
    sharkEl.style.cssText = posStyle(sr, seat);
    sharkEl.innerHTML = sharkSvg(sharkFacingAngleDeg(g, seat));
    overlay.appendChild(sharkEl);
  }

  // 11. 悬停路线虚影容器
  const ghostHost = document.createElement('div');
  ghostHost.id = 'shark-ghost-host';
  overlay.appendChild(ghostHost);
  if (!isOct && ui.hoveredMoveTarget) renderSharkHoverPreview(ui.hoveredMoveTarget);
}

function collectSpaceCommands(g) {
  const map = new Map();
  // 单步水流格命令：SETUP_SHARK_DEN / RECYCLE_CURRENT / SHARK_HUNGRY(spaceId) / CONFRONTATION_STRATEGY(spaceId) / RESOLVE_TRAP(spaceId)
  for (const c of g.legalCommands) {
    if (c.type === 'SETUP_SHARK_DEN' && c.spaceId) map.set(c.spaceId, c);
    if (c.type === 'RECYCLE_CURRENT' && c.spaceId) map.set(c.spaceId, c);
    if (c.type === 'SHARK_HUNGRY' && c.spaceId) map.set(c.spaceId, c);
    if (c.type === 'CONFRONTATION_STRATEGY' && c.spaceId) map.set(c.spaceId, c);
    if (c.type === 'RESOLVE_TRAP' && c.choice?.spaceId) map.set(c.choice.spaceId, c);
    if (c.type === 'RESOLVE_TRAP' && c.requires?.kind === 'discard-2-currents') {
      for (const s of c.requires.spaces || []) map.set(s.spaceId, c);
    }
  }
  return map;
}

function onSpaceCommandClick(g, spaceId, cmd) {
  if (ui.aiBusy || ui.modeModalOpen) return;
  if (cmd.type === 'RESOLVE_TRAP' && cmd.requires?.kind === 'discard-2-currents') {
    const idx = ui.multiPick.indexOf(spaceId);
    if (idx >= 0) ui.multiPick.splice(idx, 1);
    else if (ui.multiPick.length < 2) ui.multiPick.push(spaceId);
    renderAll();
    return;
  }
  runCommand(cmd);
}

// ---------- 版图方块（44-52）交互收集与点击 ----------
function commandTarget(tpl) {
  return tpl?.requires?.target || tpl?.requires?.gain || null;
}

function exchangeZonesForPendingGain(target, pendingGain) {
  const zones = target?.exchangeZones || [];
  if (!pendingGain) return [];
  const legal = target?.legalGains;
  if (!Array.isArray(legal) || !legal.length) return zones;
  const allowed = new Set(
    legal
      .filter((g) => {
        if (g.kind !== pendingGain.kind) return false;
        if (g.kind === 'card') {
          return g.pile === pendingGain.pile && (!pendingGain.physicalId || g.physicalId === pendingGain.physicalId);
        }
        return g.blockId === pendingGain.blockId;
      })
      .map((g) => g.exchangeZoneId)
      .filter(Boolean)
  );
  return allowed.size ? zones.filter((z) => allowed.has(z.zoneId)) : zones;
}

function collectZoneHighlights(iv) {
  const map = new Map();
  const g = iv.game;
  const sel = iv.selection;

  if (sel?.kind === 'command-choice') {
    const tpl = sel.template;
    const d = ui.draft || { step: 'reveal', reveal: [], hideZones: [], shuffleZones: [], swapPairs: [], swapFirst: null, pendingGain: null };

    if (d.step === 'reveal' && tpl.requires?.reveal) {
      for (const cand of tpl.requires.reveal.candidates || []) {
        const picked = d.reveal.includes(cand.zoneId);
        map.set(cand.zoneId, {
          kind: picked ? 'picked' : 'target',
          hint: picked ? '已选作费用，再次点击取消' : `点击揭示此方块支付费用（${cand.weight} 费）`,
        });
      }
      return map;
    }

    const target = commandTarget(tpl);
    if (d.step === 'target' && target) {
      if (target.kind === 'hide-zone' || target.kind === 'hide-zones') {
        for (const cand of target.candidates || []) {
          const picked = d.hideZones.includes(cand.zoneId);
          map.set(cand.zoneId, {
            kind: picked ? 'picked' : 'target',
            hint: picked ? '已选隐藏目标，点击取消' : '点击选择要隐藏的已揭示方块',
          });
        }
      } else if (target.kind === 'trap-zone' || target.kind === 'eat-zone') {
        for (const cand of target.candidates || []) {
          map.set(cand.zoneId, { kind: 'target', hint: `点击选择 ${cand.label || cand.zoneId}` });
        }
      } else if (target.kind === 'shuffle-zones' || target.kind === 'shuffle-others' || target.kind === 'shuffle-central') {
        for (const cand of target.candidates || []) {
          const picked = d.shuffleZones.includes(cand.zoneId);
          map.set(cand.zoneId, {
            kind: picked ? 'picked' : 'target',
            hint: picked ? '已选混洗目标，点击取消' : '点击选择要参与混洗的隐藏方块',
          });
        }
      } else if (target.kind === 'swap-pairs') {
        const pairs = target.candidates || [];
        if (!d.swapFirst) {
          const allowed = new Set(pairs.flatMap(p => [p.a, p.b]));
          for (const z of allowed) map.set(z, { kind: 'swap-cand', hint: '点击选为交换的第 1 个方块' });
        } else {
          map.set(d.swapFirst, { kind: 'swap-first', hint: '已选为交换起点（再次点击取消）' });
          for (const p of pairs) {
            const other = p.a === d.swapFirst ? p.b : (p.b === d.swapFirst ? p.a : null);
            if (other) map.set(other, { kind: 'swap-cand', hint: '点击与已选方块互换位置' });
          }
        }
      } else if (target.kind === 'learn-gains' && d.pendingGain) {
        // 学习食物牌或备用方块时，需要从版图选一个替换出场的非章鱼/非食物方块
        for (const ex of exchangeZonesForPendingGain(target, d.pendingGain)) {
          map.set(ex.zoneId, { kind: 'target', hint: `点击将此方块替换回备用池，放入新获得组件` });
        }
      }
    }
    return map;
  }

  if (ui.draft?.kind === 'discard-hide') {
    for (const cand of ui.draft.candidates || []) {
      map.set(cand.zoneId, { kind: 'target', hint: '点击隐藏此方块，或点上方「不隐藏直接弃牌」' });
    }
    return map;
  }

  // 直接的阶段版图命令（SETUP_PLACE_BLOCK / SHUFFLE_PLACE / RESOLVE_CARD_EFFECT / CONFRONTATION_STRATEGY / RESOLVE_TRAP hide-2）
  for (const c of g.legalCommands) {
    if (c.type === 'SETUP_PLACE_BLOCK' && c.zoneId) {
      map.set(c.zoneId, { kind: 'target', emptyMode: 'setup', hint: humanizeUiText(c.label || '点击盲摆方块至此', g) });
    } else if (c.type === 'SHUFFLE_PLACE' && c.zoneId) {
      map.set(c.zoneId, { kind: 'target', hint: c.label || '点击放回此处' });
    } else if (c.type === 'CONFRONTATION_STRATEGY' && c.zoneId) {
      map.set(c.zoneId, { kind: 'target', hint: c.label });
    } else if (c.type === 'RESOLVE_CARD_EFFECT') {
      if (c.zoneId) map.set(c.zoneId, { kind: 'target', hint: c.label });
      else if (c.blockId) {
        const z = g.board.zones.find(x => x.block && c.label?.includes(x.id));
        if (z) map.set(z.id, { kind: 'target', hint: c.label });
      }
    } else if (c.type === 'RESOLVE_TRAP' && c.requires?.kind === 'hide-2') {
      for (const z of c.requires.zoneIds || []) {
        const picked = ui.multiPick.includes(z.zoneId);
        map.set(z.zoneId, { kind: picked ? 'picked' : 'target', hint: picked ? '已选隐藏，点击取消' : '点击加入隐藏目标' });
      }
    }
  }

  return map;
}

function onZoneBlockClick(iv, zone, hl) {
  if (ui.aiBusy || ui.modeModalOpen) return;
  if (!hl) return;
  const g = iv.game;
  const sel = iv.selection;

  if (sel?.kind === 'command-choice') {
    const tpl = sel.template;
    const d = ui.draft;

    if (d.step === 'reveal' && tpl.requires?.reveal) {
      const cand = tpl.requires.reveal.candidates.find(c => c.zoneId === zone.id);
      if (!cand) return;
      const idx = d.reveal.indexOf(zone.id);
      if (idx >= 0) d.reveal.splice(idx, 1);
      else d.reveal.push(zone.id);
      try {
        app.updateCommandChoice('reveal', [...d.reveal]);
      } catch (err) {
        if (idx < 0) d.reveal.pop();
        ui.toast = err.message;
        renderActionStrip();
        return;
      }
      const weightSum = d.reveal.reduce((acc, zid) => acc + (tpl.requires.reveal.candidates.find(x => x.zoneId === zid)?.weight || 1), 0);
      const req = tpl.requires.reveal.required || 0;
      if (weightSum >= req) {
        advanceAfterReveal();
      } else {
        renderAll();
      }
      return;
    }

    const target = commandTarget(app.view().selection?.template);
    if (d.step === 'target' && target) {
      if (target.kind === 'hide-zone') {
        app.updateCommandChoice('target', { zoneId: zone.id });
        app.commitCommandChoice();
        commitAppSelection();
        return;
      }
      if (target.kind === 'hide-zones') {
        const max = target.count || 1;
        const idx = d.hideZones.indexOf(zone.id);
        if (idx >= 0) d.hideZones.splice(idx, 1);
        else if (d.hideZones.length < max) d.hideZones.push(zone.id);
        if (d.hideZones.length === max && (target.min === undefined || max === 1)) {
          app.updateCommandChoice('target', { zoneIds: [...d.hideZones] });
          app.commitCommandChoice();
          commitAppSelection();
        } else {
          renderAll();
        }
        return;
      }
      if (target.kind === 'trap-zone' || target.kind === 'eat-zone') {
        app.updateCommandChoice('target', { zoneId: zone.id });
        app.commitCommandChoice();
        commitAppSelection();
        return;
      }
      if (target.kind === 'shuffle-zones' || target.kind === 'shuffle-others' || target.kind === 'shuffle-central') {
        const count = target.count || 2;
        const idx = d.shuffleZones.indexOf(zone.id);
        if (idx >= 0) d.shuffleZones.splice(idx, 1);
        else if (d.shuffleZones.length < count) d.shuffleZones.push(zone.id);
        if (d.shuffleZones.length === count) {
          app.updateCommandChoice('target', { zoneIds: [...d.shuffleZones] });
          app.commitCommandChoice();
          commitAppSelection();
        } else {
          renderAll();
        }
        return;
      }
      if (target.kind === 'swap-pairs') {
        if (!d.swapFirst) {
          d.swapFirst = zone.id;
          renderAll();
          return;
        }
        if (d.swapFirst === zone.id) {
          d.swapFirst = null;
          renderAll();
          return;
        }
        d.swapPairs.push([d.swapFirst, zone.id]);
        d.swapFirst = null;
        if (d.swapPairs.length >= (target.count || 1)) {
          app.updateCommandChoice('target', { pairs: d.swapPairs });
          app.commitCommandChoice();
          commitAppSelection();
        } else {
          renderAll();
        }
        return;
      }
      if (target.kind === 'learn-gains' && d.pendingGain) {
        const gain = { ...d.pendingGain, exchangeZoneId: zone.id };
        submitGainChoice(gain);
        return;
      }
    }
    return;
  }

  if (ui.draft?.kind === 'discard-hide') {
    runCommand({ ...ui.draft.template, zoneId: zone.id });
    return;
  }

  // 直接版图命令
  const setupPlace = g.legalCommands.find(c => c.type === 'SETUP_PLACE_BLOCK' && c.zoneId === zone.id);
  if (setupPlace) { runCommand(setupPlace); return; }
  const shufflePlace = g.legalCommands.find(c => c.type === 'SHUFFLE_PLACE' && c.zoneId === zone.id);
  if (shufflePlace) { runCommand(shufflePlace); return; }
  const strat = g.legalCommands.find(c => c.type === 'CONFRONTATION_STRATEGY' && c.zoneId === zone.id);
  if (strat) { runCommand(strat); return; }
  const effZone = g.legalCommands.find(c => c.type === 'RESOLVE_CARD_EFFECT' && c.zoneId === zone.id);
  if (effZone) { runCommand(effZone); return; }
  const trapHide = g.legalCommands.find(c => c.type === 'RESOLVE_TRAP' && c.requires?.kind === 'hide-2');
  if (trapHide) {
    const idx = ui.multiPick.indexOf(zone.id);
    if (idx >= 0) ui.multiPick.splice(idx, 1);
    else if (ui.multiPick.length < 2) ui.multiPick.push(zone.id);
    renderAll();
  }
}

function advanceAfterReveal() {
  const iv = app.view();
  const tpl = iv.selection?.template;
  if (!tpl) return;
  const target = commandTarget(tpl);
  if (!target) {
    // 无需选目标（例如隐入海藻）：直接提交并执行
    app.updateCommandChoice('target', {});
    app.commitCommandChoice();
    commitAppSelection();
    return;
  }
  ui.draft.step = 'target';
  renderAll();
}

function submitGainChoice(gain) {
  const iv = app.view();
  const tpl = iv.selection?.template;
  if (!tpl) return;
  if (tpl.type === 'CONTINUE_LEARNING') {
    app.updateCommandChoice('gain', gain);
    app.commitCommandChoice();
    commitAppSelection();
  } else if (tpl.type === 'USE_FOOD_EFFECT') {
    app.updateCommandChoice('gains', [gain]);
    app.commitCommandChoice();
    commitAppSelection();
  } else {
    app.updateCommandChoice('target', { gains: [gain] });
    app.commitCommandChoice();
    commitAppSelection();
  }
}

function renderSharkHoverPreview(moveTarget) {
  ui.hoveredMoveTarget = moveTarget;
  const pathsSvg = $('board-paths');
  const ghostHost = $('shark-ghost-host');
  if (!pathsSvg || !ghostHost) return;
  pathsSvg.innerHTML = '';
  ghostHost.innerHTML = '';
  if (!moveTarget || ui.seat !== 'shark') return;

  const pathD = buildMoveSvgPath(moveTarget, ui.seat);
  if (pathD) {
    pathsSvg.innerHTML = `
      <path d="${pathD}" fill="none" stroke="rgba(230,191,114,0.38)" stroke-width="28" stroke-linecap="round"/>
      <path d="${pathD}" fill="none" stroke="#f7dc92" stroke-width="11" stroke-dasharray="28 18" stroke-linecap="round"/>
    `;
  }
  const destKey = moveTargetRectKey(moveTarget);
  const destR = destKey ? BOARD_RECTS[destKey] : null;
  if (destR) {
    const ghost = document.createElement('div');
    ghost.className = 'b-pt shark-piece ghost';
    ghost.style.cssText = posStyle(destR, ui.seat);
    ghost.innerHTML = sharkSvg(arrivalAngleDegFromTarget(moveTarget, ui.seat));
    ghostHost.appendChild(ghost);
  }
}

function sharkSvg(angleDeg) {
  return `<svg viewBox="0 0 68 68" style="transform:rotate(${Math.round(angleDeg)}deg)" aria-label="鲨鱼标记">
    <path d="M58 34 L42 22 L32 23 L24 10 L21 24 L11 27 L4 18 L9 34 L4 50 L11 41 L21 44 L24 58 L32 45 L42 46 Z"
          fill="#edf2dc" stroke="#183330" stroke-width="2.6" stroke-linejoin="round"/>
    <circle cx="46" cy="30" r="2.3" fill="#17302d"/>
    <path d="M56 34 L65 34" stroke="#f5d98e" stroke-width="3" stroke-linecap="round"/>
  </svg>`;
}

function spawnRipple(rect, seat) {
  const sp = seatPoint(rect, seat);
  const rip = document.createElement('div');
  rip.className = 'ripple-ring';
  rip.style.cssText = `--x:${(sp.x / BW * 100).toFixed(3)}%;--y:${(sp.y / BH * 100).toFixed(3)}%;`;
  $('board-overlay').appendChild(rip);
  setTimeout(() => rip.remove(), 550);
}

// ---------- 渲染：远近分层市场 & 公共状态带 ----------
function buildOctMarketCards(container, iv, activeLearnGains) {
  const g = iv.game;
  for (const key of ['move', 'hide', 'learn', 'eat']) {
    const pile = g.octopus.market[key];
    const top = pile?.top || null;
    const gainCand = activeLearnGains.find(x => x.kind === 'card' && x.pile === key) || null;

    const el = document.createElement('article');
    el.dataset.pileKey = key;
    if (!top && (pile?.count || 0) > 0) el.dataset.pileMasked = '1';
    el.className = `market-stack cat-${key} ${gainCand ? 'is-learnable' : ''}`;
    el.tabIndex = 0;

    if (top) {
      const isEat = top.cost === null || top.cost === undefined || key === 'eat';
      el.innerHTML = `
        <div class="market-stack-top">
          <span class="market-stack-cat">${CAT_LABEL[key]}</span>
          <span class="stack-count">余 ${pile.count}</span>
        </div>
        <div class="market-stack-name">${esc(top.name)}</div>
        <div class="market-stack-body">${highlightKeywords(top.text)}</div>
        <div class="market-stack-meta">
          <span class="cost-seal ${isEat ? 'eat-seal' : ''}">${isEat ? '食' : top.cost}</span>
          ${key === 'eat' ? `<span class="food-token-chip">${g.octopus.eatPileFoodId ? '● 含食物块' : '缺食物'}</span>` : ''}
          <span style="font-size:10.5px;color:#4f6158">${gainCand ? '点击学习' : '顶牌'}</span>
        </div>
      `;
      if (gainCand) {
        const pick = () => {
          if (ui.aiBusy || ui.modeModalOpen) return;
          if (key === 'eat') {
            ui.draft.pendingGain = { kind: 'card', pile: 'eat', physicalId: gainCand.physicalId };
            ui.toast = `已选「${top.name}」：请点击左侧版图任意发光方块将其替换回备用池。`;
            renderAll();
          } else {
            submitGainChoice({ kind: 'card', pile: key, physicalId: gainCand.physicalId });
          }
        };
        el.addEventListener('click', pick);
        bindKeyboardActivation(el, pick);
      }
    } else if ((pile?.count || 0) > 0) {
      el.innerHTML = `
        <div class="market-stack-top">
          <span class="market-stack-cat">${CAT_LABEL[key]}</span>
          <span class="stack-count">余 ${pile.count}</span>
        </div>
        <div class="market-stack-name" style="opacity:.75">暗置（待回合末翻开）</div>
        <div class="market-stack-body" style="opacity:.78">本回合已学过 1 张进食牌；下一张顶牌将在章鱼回合结束时翻开。</div>
      `;
    } else {
      el.innerHTML = `
        <div class="market-stack-top">
          <span class="market-stack-cat">${CAT_LABEL[key]}</span>
          <span class="stack-count">0</span>
        </div>
        <div class="market-stack-name" style="opacity:.45">已售罄</div>
        <div class="market-stack-body" style="opacity:.55">本类别牌堆已空。</div>
      `;
    }
    container.appendChild(el);
  }
}

function buildSharkMarketCards(container, iv) {
  const g = iv.game;
  const buyCmds = g.legalCommands.filter(c => c.type === 'SHARK_BUY_CARD');
  if (!g.shark.market.length) {
    const emptyEl = document.createElement('div');
    emptyEl.className = 'shark-market-empty';
    emptyEl.innerHTML = `<div><strong>鲨鱼市场已售罄</strong><span>牌库暗置余 ${g.shark.marketDeckCount} 张，当前没有可购买的鲨鱼牌。</span></div>`;
    container.appendChild(emptyEl);
    return;
  }
  for (const c of g.shark.market) {
    const buyCmd = buyCmds.find(cmd => cmd.marketCardId === c.id) || null;
    const diceHtml = (c.dice || []).map(dc => `<i class="mini-die ${dc}" title="${DIE_LABEL[dc]}骰"></i>`).join('');
    const el = document.createElement('article');
    el.dataset.marketCardId = c.id;
    el.className = `shark-card ${buyCmd ? 'is-buyable' : ''}`;
    el.tabIndex = 0;
    const timingText = sharkTimingText(c);
    el.innerHTML = `
      <div class="shark-card-top">
        <span class="shark-card-name">${esc(c.name)}</span>
        <span class="energy-badge">${c.cost}</span>
      </div>
      <div class="shark-card-timing">${esc(timingText)}</div>
      <div class="shark-card-body">${highlightKeywords(c.text)}</div>
      <div class="shark-card-dice">
        <span class="die-dots">${diceHtml || '<span style="font-size:10px;color:var(--ink-muted)">无附骰</span>'}</span>
        <span>${buyCmd ? '点击购买' : (c.dice?.length ? `+${c.dice.length} 骰` : '技能牌')}</span>
      </div>
    `;
    if (buyCmd) {
      const act = () => runCommand(buyCmd);
      el.addEventListener('click', act);
      bindKeyboardActivation(el, act);
    }
    container.appendChild(el);
  }
}

function renderMarketsAndStatus(iv) {
  const g = iv.game;
  const isOct = ui.seat === 'octopus';

  // 1. 远侧对手市场参考条
  const oppBar = $('opp-market-bar');
  oppBar.className = `opp-market-bar ${ui.oppMarketExpanded ? 'expanded' : ''}`;
  const oppHeadHtml = isOct
    ? `<span class="opp-market-label">对手·鲨鱼市场（牌库余 ${g.shark.marketDeckCount}）</span>`
    : `<span class="opp-market-label">对手·章鱼市场（4 堆顶牌公开）</span>`;

  if (!ui.oppMarketExpanded) {
    oppBar.innerHTML = `
      <div class="opp-market-head">${oppHeadHtml}</div>
      <div class="opp-market-pills" id="opp-pills"></div>
      <button id="btn-toggle-opp" class="k-btn k-btn-ghost" style="min-height:26px;padding:2px 9px;font-size:11.5px;flex:none">展开</button>
    `;
    const pills = $('opp-pills');
    if (isOct) {
      if (!g.shark.market.length) {
        pills.innerHTML = `<div class="opp-pill" style="opacity:.6">鲨鱼市场已售罄</div>`;
      } else {
        g.shark.market.forEach(c => {
          const p = document.createElement('div');
          p.className = 'opp-pill';
          p.tabIndex = 0;
          p.innerHTML = `<span class="pill-name">${esc(c.name)}</span><span class="pill-meta">${c.cost}能</span>`;
          bindInspector(p, {
            theme: 'shark', kicker: `对手鲨鱼市场 · ${sharkTimingText(c)}`, badge: `${c.cost} 能量`,
            title: c.name, text: c.text, foot: `<span>附带骰：${c.dice?.length ? c.dice.map(x => DIE_LABEL[x]).join(' + ') : '无'}</span>`,
          });
          pills.appendChild(p);
        });
      }
    } else {
      ['move', 'hide', 'learn', 'eat'].forEach(k => {
        const pile = g.octopus.market[k];
        const c = pile?.top;
        const p = document.createElement('div');
        p.dataset.oppPile = k;
        p.className = `opp-pill cat-${k}`;
        p.tabIndex = 0;
        const isEat = !c || c.cost === null || k === 'eat';
        const fallbackName = (pile?.count || 0) > 0 ? '暗置' : '空';
        p.innerHTML = `<span class="pill-name">${esc(c ? c.name : fallbackName)}</span><span class="pill-meta">${c ? (isEat ? '食' : `${c.cost}费`) : (pile?.count ? `余${pile.count}` : '-')}</span>`;
        if (c) {
          bindInspector(p, {
            theme: 'octopus', kicker: `对手章鱼市场 · ${CAT_LABEL[k]}`, badge: isEat ? '进食' : `${c.cost} 费`,
            title: c.name, text: c.text, foot: `<span>余 ${pile.count} 张</span>`,
          });
        }
        pills.appendChild(p);
      });
    }
  } else {
    oppBar.innerHTML = `
      <div class="opp-market-head">${oppHeadHtml}<button id="btn-toggle-opp" class="k-btn k-btn-ghost" style="min-height:26px;padding:2px 9px;font-size:11.5px">收起</button></div>
      <div class="market-4-grid" id="opp-expanded-grid"></div>
    `;
    const grid = $('opp-expanded-grid');
    if (isOct) buildSharkMarketCards(grid, iv);
    else buildOctMarketCards(grid, iv, []);
  }
  $('btn-toggle-opp').addEventListener('click', () => { ui.oppMarketExpanded = !ui.oppMarketExpanded; renderMarketsAndStatus(app.view()); });

  // 2. 公共状态带：鲨鱼已购技能 + 储能槽
  const totalEnergy = g.shark.energyRemaining ?? g.shark.storedEnergy.reduce((a, b) => a + b.value, 0);
  const allSharkCards = [...(g.shark.availableCards || []), ...(g.shark.cards || [])];
  $('shark-board-status').innerHTML = `
    <div class="zone-head">
      <span class="zone-title">鲨鱼已购技能 &amp; 储能槽</span>
      <span class="energy-slots" title="当前可用能量 ${totalEnergy} 点">
        <span style="font-size:11px;color:var(--ink-secondary);margin-right:3px">余能 ${totalEnergy}</span>
        ${[0, 1, 2].map(i => {
          const s = g.shark.storedEnergy[i];
          return s ? `<span class="energy-slot filled ${s.color}">${s.value}</span>` : `<span class="energy-slot">空</span>`;
        }).join('')}
      </span>
    </div>
    <div class="acquired-row" id="acquired-row"></div>
  `;
  const acqRow = $('acquired-row');
  if (!allSharkCards.length) {
    acqRow.innerHTML = `<div class="acquired-chip" style="opacity:.6;cursor:default"><div class="acquired-chip-top"><span>暂无已购技能</span></div><small>能量阶段购买后展示</small></div>`;
  } else {
    allSharkCards.forEach(c => {
      const cardCmds = g.legalCommands.filter(cmd => cmd.cardId === c.id);
      const swiftMoves = (iv.moveTargets || []).filter(m => m.swiftCardId === c.id);
      const isReady = !isOct && (cardCmds.length > 0 || swiftMoves.length > 0);
      const chip = document.createElement('div');
      chip.dataset.cardId = c.id;
      chip.dataset.cardReady = isReady ? '1' : '0';
      chip.className = `acquired-chip ${isReady ? 'ready is-activatable' : (c.used ? 'used' : '')} ${ui.pendingCardSkillId === c.id ? 'is-selected' : ''}`;
      chip.tabIndex = 0;
      const statusLabel = c.available && !c.used
        ? (isReady ? '待使用·可触发' : '待使用')
        : (isReady ? (swiftMoves.length ? '可疾行' : '可触发') : (c.used ? '已用' : '待机'));
      chip.innerHTML = `
        <div class="acquired-chip-top">
          <span>${esc(c.name)}</span>
          ${c.savedDie ? `<span class="energy-slot filled ${c.savedDie.color}" style="width:20px;height:20px;font-size:11px">${c.savedDie.value}</span>` : `<span style="font-size:10px;color:${isReady || (c.available && !c.used) ? 'var(--accent-gold)' : 'var(--ink-muted)'}">${statusLabel}</span>`}
        </div>
        <small>${esc(sharkTimingText(c))}</small>
      `;
      bindInspector(chip, {
        theme: 'shark', kicker: `鲨鱼已购 · ${sharkTimingText(c)}`, badge: statusLabel,
        title: c.name, text: c.text, foot: c.savedDie ? `<span>持有保留骰：${DIE_LABEL[c.savedDie.color]} ${c.savedDie.value}</span>` : '',
      });
      if (isReady) {
        const activate = () => {
          if (ui.aiBusy || ui.modeModalOpen) return;
          if (cardCmds.length === 1 && swiftMoves.length === 0) {
            runCommand(cardCmds[0], { rollAnim: ['SHARK_HUNGRY', 'SHARK_RELENTLESS'].includes(cardCmds[0].type) });
          } else {
            ui.selectedDieId = null;
            ui.pendingCardSkillId = ui.pendingCardSkillId === c.id ? null : c.id;
            renderAll();
          }
        };
        chip.addEventListener('click', activate);
        bindKeyboardActivation(chip, activate);
      }
      acqRow.appendChild(chip);
    });
  }

  // 3. 公共状态带：章鱼备用方块池 & 食物激活
  const activeLearnGains = activeLearnGainList(iv);
  const reserveBlocks = isOct ? (g.octopus.reserveBlocks || []) : [];
  const counts = { food: 0, trap: 0, shell: 0, 'double-shell': 0 };
  for (const b of reserveBlocks) counts[b.type] = (counts[b.type] || 0) + 1;
  const firstOfType = type => reserveBlocks.find(b => b.type === type);

  const foodTags = (g.foodEffectOptions || []).map(f => {
    const fCmd = g.legalCommands.find(c =>
      (c.type === 'USE_FOOD_EFFECT' && c.food === f.food) ||
      (f.food === 'sea-snail' && c.type === 'START_SNAIL_SEARCH')
    );
    return `<button class="food-active-tag ${fCmd ? 'is-learnable' : ''}" data-food-btn="${esc(f.food)}" title="${esc(f.text)}">★ ${esc(f.name)}${fCmd ? ' · 可用' : ''}</button>`;
  }).join('');

  $('oct-board-status').innerHTML = `
    <div class="zone-head">
      <span class="zone-title">备用方块池 &amp; 食物效果</span>
      <span class="zone-sub">${isOct ? (activeLearnGains.some(x => x.kind === 'block') ? '可点击方块学习替换' : `共 ${reserveBlocks.length} 枚`) : '章鱼私密备用'}</span>
    </div>
    <div class="reserve-grid" id="reserve-grid">
      ${isOct ? [
        { type: 'food', label: '食物', bg: '#cb7a4c' },
        { type: 'trap', label: '陷阱', bg: '#b44e3f' },
        { type: 'shell', label: '贝壳', bg: '#c8c0a8' },
        { type: 'double-shell', label: '双贝壳', bg: '#73b39f' },
      ].map(item => {
        const blk = firstOfType(item.type);
        const gainCand = blk ? activeLearnGains.find(x => x.kind === 'block' && x.blockId === blk.blockId) : null;
        const selected = blk && ui.draft?.pendingGain?.blockId === blk.blockId;
        return `<span class="reserve-chip ${gainCand ? 'is-learnable' : ''} ${selected ? 'is-selected' : ''}" data-reserve-type="${item.type}"><i class="reserve-swatch" style="background:${item.bg}"></i>${item.label} <b>×${counts[item.type]}</b></span>`;
      }).join('') : `<span class="reserve-chip">暗置备用池（章鱼视角可见）</span>`}
      ${foodTags}
    </div>
  `;
  if (isOct && activeLearnGains.some(x => x.kind === 'block')) {
    document.querySelectorAll('[data-reserve-type]').forEach(chip => {
      const type = chip.dataset.reserveType;
      const blk = firstOfType(type);
      const gainCand = blk ? activeLearnGains.find(x => x.kind === 'block' && x.blockId === blk.blockId) : null;
      if (!gainCand) return;
      chip.addEventListener('click', () => {
        if (ui.aiBusy || ui.modeModalOpen) return;
        ui.draft.pendingGain = { kind: 'block', blockId: blk.blockId };
        ui.toast = `已选备用「${blk.label}」：请点击左侧版图上任意发光的非章鱼/非食物方块将其替换出场。`;
        renderAll();
      });
    });
  }
  if (isOct) {
    document.querySelectorAll('[data-food-btn]').forEach(btn => {
      const food = btn.dataset.foodBtn;
      btn.addEventListener('click', () => onFoodEffectClick(iv, food));
    });
  }

  // 4. 近侧本方等大市场
  const activeBox = $('active-market-box');
  if (isOct) {
    activeBox.innerHTML = `
      <div class="zone-head">
        <span class="zone-title">本方·章鱼市场（4 类学习牌堆）</span>
        <span class="zone-sub">${activeLearnGains.length ? '点击高亮牌堆直接学习' : '靠近本方操作区 · 悬停查看完整牌效'}</span>
      </div>
      <div class="market-4-grid" id="active-market-grid"></div>
    `;
    buildOctMarketCards($('active-market-grid'), iv, activeLearnGains);
  } else {
    activeBox.innerHTML = `
      <div class="zone-head">
        <span class="zone-title">本方·鲨鱼市场（${g.shark.market.length ? `明置 ${g.shark.market.length} 牌` : '已售罄'} · 能量购买）</span>
        <span class="zone-sub">当前可用能量 ${totalEnergy} 点 · 牌库暗置余 ${g.shark.marketDeckCount} 张</span>
      </div>
      <div class="market-4-grid" id="active-market-grid"></div>
    `;
    buildSharkMarketCards($('active-market-grid'), iv);
  }
}

function activeLearnGainList(iv) {
  const sel = iv.selection;
  if (sel?.kind !== 'command-choice') return [];
  const d = ui.draft;
  if (!d || d.step !== 'target') return [];
  const target = commandTarget(sel.template);
  if (target?.kind !== 'learn-gains') return [];
  return target.legalGains || [];
}

function onFoodEffectClick(iv, food) {
  if (ui.aiBusy || ui.modeModalOpen) return;
  const g = iv.game;
  const snailCmds = g.legalCommands.filter(c => c.type === 'START_SNAIL_SEARCH');
  if (food === 'sea-snail' && snailCmds.length) {
    ui.draft = { kind: 'food-snail', cmds: snailCmds };
    renderActionStrip();
    return;
  }
  const cmd = g.legalCommands.find(c => c.type === 'USE_FOOD_EFFECT' && c.food === food);
  if (!cmd) return;
  if (commandTarget(cmd)?.kind === 'learn-gains') {
    app.beginCommandChoice(cmd);
    ui.draft = { step: 'target', reveal: [], hideZones: [], shuffleZones: [], swapPairs: [], swapFirst: null, pendingGain: null };
    renderAll();
  } else {
    runCommand(cmd);
  }
}

// ---------- 渲染：固定位置行动指引卡（始终居中于市场与手牌/骰盘之间） ----------
function renderActionStrip(ivArg) {
  const iv = ivArg || app.view();
  const g = iv.game;
  const sel = iv.selection;
  const strip = $('action-strip');
  const isOct = ui.seat === 'octopus';

  // 1. 终局横幅
  if (g.phase === 'gameover') {
    strip.className = 'action-strip gameover-banner';
    strip.innerHTML = `
      <div class="guide-body">
        <div class="guide-head">
          <span class="action-badge">对局结束</span>
          <span class="guide-title">${g.winner === 'octopus' ? '章鱼获胜！' : '鲨鱼获胜！'}（${esc(g.endReason || '')}）</span>
        </div>
        <div class="guide-detail">点击右侧「新开局」可用全新随机种子再开一局。</div>
      </div>
      <div class="action-btns"><button id="btn-strip-restart" class="k-btn k-btn-primary">再来一局</button></div>
    `;
    $('btn-strip-restart').addEventListener('click', () => startFreshSeed());
    return;
  }

  // 2. AI 演出队列锁定或待决策方为 AI / 另一窗口
  if (ui.aiBusy || (g.decisionRoles?.length && !g.decisionRoles.includes(ui.seat))) {
    const targetRole = g.decisionRoles?.[0] || otherRole(ui.seat);
    const targetLabel = targetRole === 'octopus' ? '章鱼玩家' : '鲨鱼玩家';
    strip.className = 'action-strip pending';
    if (debugController?.isActive()) {
      strip.innerHTML = `
        <div class="guide-body">
          <div class="guide-head">
            <span class="action-badge">双窗同步等待</span>
            <span class="guide-title">等待对侧标签页「${targetLabel}」操作（${esc(PHASE_LABEL[g.phase] || g.phase)}）</span>
          </div>
          <div class="guide-detail">${ui.toast ? esc(humanizeUiText(ui.toast, g)) : `房间 ${esc(debugController.room)} · rev ${debugController.rev} · 对侧操作完成后本窗口将自动同步（无隐私遮罩）。`}</div>
        </div>
        <div class="action-btns">
          <button id="btn-debug-open-peer" class="k-btn k-btn-primary">打开${targetLabel}标签页</button>
          <button id="btn-direct-seat" class="k-btn">临时切本页视角</button>
        </div>
      `;
      $('btn-debug-open-peer').addEventListener('click', () => debugController.openPeerTab(targetRole));
      $('btn-direct-seat').addEventListener('click', () => switchSeat(targetRole));
      return;
    }

    if (session.mode === 'ai') {
      const aiLabel = otherRole(ui.seat) === 'octopus' ? '章鱼 AI' : '鲨鱼 AI';
      strip.innerHTML = `
        <div class="guide-body">
          <div class="guide-head">
            <span class="action-badge">AI 行动中</span>
            <span class="guide-title">${aiLabel}正在执行操作（${esc(PHASE_LABEL[g.phase] || g.phase)}）</span>
          </div>
          <div class="guide-detail">${ui.toast ? esc(humanizeUiText(ui.toast, g)) : `${aiLabel}正在逐项行动并在左侧版图高亮展示目标区域。`}</div>
        </div>
      `;
      return;
    }

    const revNum = localSync ? localSync.getSnapshot().rev : 0;
    strip.innerHTML = `
      <div class="guide-body">
        <div class="guide-head">
          <span class="action-badge">双屏同步等待</span>
          <span class="guide-title">等待另一个窗口中的「${targetLabel}」操作（${esc(PHASE_LABEL[g.phase] || g.phase)}）</span>
        </div>
        <div class="guide-detail">${ui.toast ? esc(humanizeUiText(ui.toast, g)) : `已同步 ${revNum} 步 · 请在同一浏览器的普通窗口中由对侧玩家操作（不同浏览器或无痕窗口无法互通）。`}</div>
        ${session.peerBlockedUrl ? `<div class="guide-detail">若弹窗被拦截：<a id="peer-strip-fallback" href="${esc(session.peerBlockedUrl)}" target="_blank" rel="noopener" style="color:#9de0c2;text-decoration:underline">点击打开${targetLabel}窗口</a></div>` : ''}
      </div>
      <div class="action-btns">
        <button id="btn-open-peer-strip" class="k-btn k-btn-primary">打开${targetLabel}窗口</button>
      </div>
    `;
    $('btn-open-peer-strip').addEventListener('click', () => openPeerWindow(targetRole));
    return;
  }

  // 3. 多步选牌 / 学习 / 食物学习态（interaction.js command-choice）
  if (sel?.kind === 'command-choice') {
    const tpl = sel.template;
    const d = ui.draft || { step: 'reveal', reveal: [] };
    let badge = '多步确认';
    let title = tpl.label || '选择目标';
    let detail = '';
    let extraHtml = '';
    let canConfirm = false;

    if (d.step === 'reveal' && tpl.requires?.reveal) {
      const req = tpl.requires.reveal.required || 0;
      const sum = d.reveal.reduce((a, zid) => a + (tpl.requires.reveal.candidates.find(x => x.zoneId === zid)?.weight || 1), 0);
      badge = `付费用 ${sum}/${req}`;
      title = `请在左侧版图点击发光的暗置方块翻开支付费用（需 ${req} 费，已选 ${sum} 费）`;
      detail = '双壳方块计 2 费；点选凑满所需费用后会自动进入下一步，或按 <strong>Esc</strong> 取消。';
    } else if (d.step === 'target') {
      const t = commandTarget(tpl);
      if (t?.kind === 'learn-gains') {
        badge = '学习选择';
        if (d.pendingGain) {
          title = '请在左侧版图点击一个发光的方块作为替换出场的方块';
          detail = '仅可替换版图上「已揭示（翻倒）」的非章鱼/非食物方块；新组件放至该格，原方块返回备用池。';
        } else if (tpl.type === 'USE_FOOD_EFFECT') {
          title = `南非鲍鱼 · 选择第 1 项学习收益（至多 ${t.max || 3} 项，可随时结束或直接跳过）`;
          detail = '点击上方亮起的本方市场牌堆或备用方块池；每步选 1 项翻开新顶牌后再决定是否继续。';
          canConfirm = true;
        } else {
          title = '点击上方亮起的「本方市场牌堆」或「备用方块池」作为本次学习所得';
          detail = '学习 2 会在拿完第 1 项并翻开新堆顶后，再让你决定第 2 项。';
        }
      } else if (t?.kind === 'hide-zone') {
        badge = '隐藏目标';
        title = '请在左侧版图点击 1 个发光的已揭示方块使其立起隐藏';
        detail = '按 <strong>Esc</strong> 可取消本次出牌。';
      } else if (t?.kind === 'hide-zones') {
        badge = `隐藏 ${d.hideZones.length}/${t.count}`;
        title = `请在左侧版图点击 ${t.min ?? t.count}～${t.count} 个已揭示方块`;
        detail = d.hideZones.length >= (t.min ?? t.count) ? '已满足数量，可点击右侧确认，或继续点选。' : '点击发光的已揭示方块即可加入选择。';
        canConfirm = d.hideZones.length >= (t.min ?? t.count);
      } else if (t?.kind === 'trap-zone') {
        badge = '揭示陷阱';
        title = '请在左侧版图点击 1 个发光的暗置陷阱方块';
        detail = '揭示陷阱后下一步可与场上任意一个其他方块交换位置。';
      } else if (t?.kind === 'eat-zone') {
        badge = '进食目标';
        title = '请在左侧版图点击与章鱼相邻的对应食物方块';
        detail = '触发进食后将吃掉该食物并激活对应食物效果。';
      } else if (t?.kind?.startsWith('shuffle')) {
        badge = `混洗 ${d.shuffleZones.length}/${t.count || 2}`;
        title = `请在左侧版图选择 ${t.count || 2} 个发光的隐藏方块一起混洗`;
        detail = '选满数量后自动进入盲抽放回流程。';
      } else if (t?.kind === 'swap-pairs') {
        badge = `交换 ${d.swapPairs.length}/${t.count || 1}`;
        title = d.swapFirst ? '已选第 1 个方块，请点击与之相邻的发光方块完成互换' : '请在左侧版图点击要交换的第 1 个方块';
        detail = '支持正交与斜向相邻区域互换。';
      }
    }

    strip.className = 'action-strip pending';
    strip.innerHTML = `
      <div class="guide-body">
        <div class="guide-head">
          <span class="action-badge">${badge}</span>
          <span class="guide-title">${title}</span>
        </div>
        <div class="guide-detail">${detail}</div>
        ${extraHtml}
      </div>
      <div class="action-btns">
        ${canConfirm ? `<button id="btn-choice-confirm" class="k-btn k-btn-primary">${tpl.type === 'USE_FOOD_EFFECT' ? '跳过学习（0 项）' : '确认执行 ↵'}</button>` : ''}
        <button id="btn-choice-cancel" class="k-btn">取消 Esc</button>
      </div>
    `;
    const okBtn = $('btn-choice-confirm');
    if (okBtn) {
      okBtn.addEventListener('click', () => {
        if (tpl.type === 'USE_FOOD_EFFECT') {
          app.updateCommandChoice('gains', []);
        } else {
          app.updateCommandChoice('target', { zoneIds: [...ui.draft.hideZones] });
        }
        app.commitCommandChoice();
        commitAppSelection();
      });
    }
    $('btn-choice-cancel').addEventListener('click', () => {
      app.cancel();
      resetTransientUi();
      renderAll();
    });
    return;
  }

  // 4. 弃牌（可选隐藏）二步确认
  if (ui.draft?.kind === 'discard-hide') {
    strip.className = 'action-strip pending';
    strip.innerHTML = `
      <div class="guide-body">
        <div class="guide-head">
          <span class="action-badge">弃牌行动</span>
          <span class="guide-title">弃置「${esc(ui.draft.cardName)}」：可点左图发光方块隐藏 1 个，或直接弃牌</span>
        </div>
        <div class="guide-detail">弃牌本身必消耗 1 点行动；若场上已有已揭示方块，可顺手隐藏其中 1 个。</div>
      </div>
      <div class="action-btns">
        <button id="btn-discard-no-hide" class="k-btn k-btn-primary">直接弃牌（不隐藏）</button>
        <button id="btn-discard-cancel" class="k-btn">取消</button>
      </div>
    `;
    $('btn-discard-no-hide').addEventListener('click', () => runCommand(ui.draft.template));
    $('btn-discard-cancel').addEventListener('click', () => { resetTransientUi(); renderAll(); });
    return;
  }

  // 5. 海螺牌堆搜索来源选择
  if (ui.draft?.kind === 'food-snail') {
    strip.className = 'action-strip pending';
    strip.innerHTML = `
      <div class="guide-body">
        <div class="guide-head">
          <span class="action-badge">海螺效果</span>
          <span class="guide-title">选择要搜索取回卡牌的牌堆</span>
        </div>
        <div class="choice-chips">
          ${ui.draft.cmds.map((c, idx) => `<button class="choice-chip" data-snail-idx="${idx}">${esc(c.label)}</button>`).join('')}
        </div>
      </div>
      <div class="action-btns"><button id="btn-snail-cancel" class="k-btn">取消</button></div>
    `;
    strip.querySelectorAll('[data-snail-idx]').forEach(b => {
      b.addEventListener('click', () => runCommand(ui.draft.cmds[Number(b.dataset.snailIdx)]));
    });
    $('btn-snail-cancel').addEventListener('click', () => { resetTransientUi(); renderAll(); });
    return;
  }

  // 6. 多路线同终点消歧（鲨鱼移动）
  if (ui.routePickerDestNodeId) {
    const swiftFilterId = !isOct && g.phase === 'shark-move' && ui.pendingCardSkillId
      && (iv.moveTargets || []).some(m => m.swiftCardId === ui.pendingCardSkillId)
      ? ui.pendingCardSkillId
      : null;
    const mts = (iv.moveTargets || []).filter(m => moveTargetSpaceId(m) === ui.routePickerDestNodeId && (!swiftFilterId || m.swiftCardId === swiftFilterId));
    strip.className = 'action-strip pending';
    strip.innerHTML = `
      <div class="guide-body">
        <div class="guide-head">
          <span class="action-badge">选择路线</span>
          <span class="guide-title">共有 ${mts.length} 条合法路线可抵达同一格，请选择其中一条：</span>
        </div>
        <div class="choice-chips">
          ${mts.map((m, idx) => `<button class="choice-chip" data-route-idx="${idx}">${esc(describeMoveTarget(m, g))}</button>`).join('')}
        </div>
      </div>
      <div class="action-btns"><button id="btn-route-cancel" class="k-btn">取消</button></div>
    `;
    strip.querySelectorAll('[data-route-idx]').forEach(b => {
      const m = mts[Number(b.dataset.routeIdx)];
      b.addEventListener('mouseenter', () => renderSharkHoverPreview(m));
      b.addEventListener('mouseleave', () => renderSharkHoverPreview(null));
      b.addEventListener('click', () => runCommand({
        type: 'MOVE',
        path: [...m.path],
        destination: moveTargetSpaceId(m),
        ...(m.swiftCardId ? { swiftCardId: m.swiftCardId } : {}),
      }));
    });
    $('btn-route-cancel').addEventListener('click', () => { ui.routePickerDestNodeId = null; renderSharkHoverPreview(null); renderActionStrip(app.view()); });
    return;
  }

  // 7. 已选中某张鲨鱼已购技能牌的子命令列表 / 矫健双段疾行路线列表
  if (ui.pendingCardSkillId && !isOct) {
    const skillCard = [...(g.shark.availableCards || []), ...(g.shark.cards || [])].find(c => c.id === ui.pendingCardSkillId) || null;
    const swiftMoves = (iv.moveTargets || []).filter(m => m.swiftCardId === ui.pendingCardSkillId);
    const cardCmds = g.legalCommands.filter(c => c.cardId === ui.pendingCardSkillId);
    if (swiftMoves.length > 0) {
      strip.className = 'action-strip pending';
      strip.innerHTML = `
        <div class="guide-body">
          <div class="guide-head">
            <span class="action-badge">矫健疾行</span>
            <span class="guide-title">已选「${esc(skillCard?.name || '矫健')}」：点击下方路线或左侧版图亮起的疾行终点（${swiftMoves.length} 条）</span>
          </div>
          ${skillCard?.text ? `<div class="guide-detail">${esc(skillCard.text)}</div>` : ''}
          <div class="choice-chips">
            ${swiftMoves.map((m, i) => `<button class="choice-chip" data-swift-idx="${i}">${esc(describeMoveTarget(m, g))}</button>`).join('')}
          </div>
        </div>
        <div class="action-btns"><button id="btn-skill-cancel" class="k-btn">取消</button></div>
      `;
      strip.querySelectorAll('[data-swift-idx]').forEach(b => {
        const m = swiftMoves[Number(b.dataset.swiftIdx)];
        b.addEventListener('mouseenter', () => renderSharkHoverPreview(m));
        b.addEventListener('mouseleave', () => renderSharkHoverPreview(null));
        b.addEventListener('click', () => runCommand({
          type: 'MOVE',
          path: [...m.path],
          destination: moveTargetSpaceId(m),
          swiftCardId: m.swiftCardId,
        }));
      });
      $('btn-skill-cancel').addEventListener('click', () => { ui.pendingCardSkillId = null; renderSharkHoverPreview(null); renderAll(); });
      return;
    }
    if (cardCmds.length) {
      strip.className = 'action-strip pending';
      strip.innerHTML = `
        <div class="guide-body">
          <div class="guide-head">
            <span class="action-badge">激活鲨鱼技能</span>
            <span class="guide-title">已选「${esc(skillCard?.name || '技能牌')}」：选择要执行的技能效果</span>
          </div>
          ${skillCard?.text ? `<div class="guide-detail">${esc(skillCard.text)}</div>` : ''}
          <div class="choice-chips">
            ${cardCmds.map((c, i) => `<button class="choice-chip" data-skill-idx="${i}">${esc(c.label)}</button>`).join('')}
          </div>
        </div>
        <div class="action-btns"><button id="btn-skill-cancel" class="k-btn">取消</button></div>
      `;
      strip.querySelectorAll('[data-skill-idx]').forEach(b => {
        const c = cardCmds[Number(b.dataset.skillIdx)];
        b.addEventListener('click', () => runCommand(c, { rollAnim: ['SHARK_HUNGRY', 'SHARK_RELENTLESS'].includes(c.type) }));
      });
      $('btn-skill-cancel').addEventListener('click', () => { ui.pendingCardSkillId = null; renderAll(); });
      return;
    }
  }

  // 8. 各阶段主导航与快捷按钮
  const cmds = g.legalCommands;
  const readySkills = !isOct ? readySharkSkillNames(g, iv) : [];
  const skillHint = readySkills.length ? `当前可触发技能：${readySkills.join('、')}（点击上方亮起技能芯片使用）。` : '';
  let badge = PHASE_LABEL[g.phase] || g.phase;
  let title = '';
  let detail = ui.toast ? esc(humanizeUiText(ui.toast, g)) : '';
  let chipsHtml = '';
  let btnsHtml = '';
  let isPending = false;

  if (g.pendingShuffle) {
    isPending = true;
    badge = '混洗流程';
    if (g.pendingShuffle.stage === 'draw') {
      title = `混洗隐藏方块（余 ${g.pendingShuffle.remaining} 枚）：点击右侧盲抽 1 枚`;
      detail = detail || '盲抽后在左侧版图点击空位放回。';
      const drawCmd = cmds.find(c => c.type === 'SHUFFLE_DRAW');
      if (drawCmd) btnsHtml = `<button class="k-btn k-btn-primary" data-cmd-type="SHUFFLE_DRAW">${esc(drawCmd.label)}</button>`;
    } else {
      title = '请在左侧版图点击一个发光的空区域放回刚才盲抽的方块';
      detail = detail || '鲨鱼盲抽放回时不会看到方块图案。';
    }
  } else if (g.pendingCardEffect) {
    isPending = true;
    badge = '牌效结算';
    title = cmds[0]?.label ? '请完成当前卡牌效果的后续选择：' : '等待牌效结算';
    chipsHtml = `<div class="choice-chips">${cmds.map((c, i) => `<button class="choice-chip" data-eff-idx="${i}">${esc(humanizeUiText(c.label, g))}</button>`).join('')}</div>`;
  } else if (g.pendingLearning) {
    isPending = true;
    badge = '学习阶段';
    if (g.pendingLearning.stage === 'topdeck') {
      title = '「快速学习」：选择 1 张刚获得的卡牌放到抽牌堆顶，或跳过';
      chipsHtml = `<div class="choice-chips">${cmds.map((c, i) => `<button class="choice-chip" data-eff-idx="${i}">${esc(c.label)}</button>`).join('')}</div>`;
    } else {
      const cont = cmds.find(c => c.type === 'CONTINUE_LEARNING');
      const end = cmds.find(c => c.type === 'END_LEARNING');
      title = g.pendingLearning.optional
        ? `继续学习（还可再选至多 ${g.pendingLearning.remaining} 项）：点击右侧开始选择下一项学习目标，或结束学习`
        : `继续学习（还需选 ${g.pendingLearning.remaining} 项）：点击右侧开始选择下一项学习目标`;
      detail = detail || '点击「继续选择学习目标」后，在市场或备用池点击对应项目。';
      if (cont) btnsHtml += `<button id="btn-cont-learn" class="k-btn k-btn-primary">选择下一项学习</button>`;
      if (end) btnsHtml += `<button class="k-btn" data-cmd-type="END_LEARNING">${esc(end.label)}</button>`;
    }
  } else if (g.phase === 'setup') {
    isPending = true;
    badge = '开局并行布置';
    if (isOct) {
      const rem = g.pendingSetup?.remainingBlocks ?? 0;
      title = '章鱼开局选巢穴：请在左侧版图点击一个巢穴，或点击下方按钮放置鲨鱼';
      detail = detail || (rem > 0
        ? `鲨鱼玩家还需盲摆 ${rem} 枚方块（双方可并行布置，均完成后正式开始）。`
        : '鲨鱼已完成盲摆，选择巢穴后立即进入章鱼第 1 回合。');
      chipsHtml = `<div class="choice-chips">${cmds.map((c, i) => `<button class="choice-chip" data-eff-idx="${i}">${esc(humanizeUiText(c.label, g))}</button>`).join('')}</div>`;
    } else {
      const autoCmd = cmds.find(c => c.type === 'SETUP_AUTO_PLACE_BLOCKS');
      const rem = g.pendingSetup?.remainingBlocks ?? 0;
      title = `鲨鱼开局盲摆方块（余 ${rem} 枚）：点击左图发光空位逐格盲摆，或右侧一键盲摆`;
      detail = detail || (g.pendingSetup?.denChosen
        ? '章鱼已选定鲨鱼巢穴；摆完所有方块后立即进入章鱼第 1 回合。'
        : '章鱼选巢与鲨鱼盲摆无先后顺序；摆完后若章鱼尚未选巢，将交接章鱼继续。');
      if (autoCmd) btnsHtml = `<button class="k-btn k-btn-primary" data-cmd-type="SETUP_AUTO_PLACE_BLOCKS">${esc(autoCmd.label)}</button>`;
    }
  } else if (g.phase === 'setup-shark-den') {
    isPending = true;
    badge = '开局布置';
    title = '章鱼开局选巢穴：请在左侧版图点击一个巢穴，或点击下方按钮放置鲨鱼';
    detail = detail || '鲨鱼将面朝中央放在所选巢穴格，随后开始章鱼第 1 回合。';
    chipsHtml = `<div class="choice-chips">${cmds.map((c, i) => `<button class="choice-chip" data-eff-idx="${i}">${esc(c.label)}</button>`).join('')}</div>`;
  } else if (g.phase === 'octopus-search') {
    isPending = true;
    badge = '海螺取牌';
    title = `点击下方要加入手牌的卡牌（共 ${cmds.length} 张可选）：`;
    chipsHtml = `<div class="choice-chips">${cmds.map((c, i) => `<button class="choice-chip" data-eff-idx="${i}">${esc(c.from === 'draw' ? '抽牌堆' : '弃牌堆')} · ${esc(c.label)}</button>`).join('')}</div>`;
  } else if (g.phase === 'trap') {
    isPending = true;
    const obs = cmds.filter(c => c.type === 'SHARK_OBSERVANT' || c.type === 'SHARK_SKIP_OBSERVANT');
    if (obs.length) {
      badge = '敏锐反应';
      title = `触发陷阱「${esc(g.pendingTrap?.name || '')}」：鲨鱼可选择是否使用「敏锐」忽略陷阱`;
      chipsHtml = `<div class="choice-chips">${obs.map((c, i) => `<button class="choice-chip" data-eff-idx="${i}">${esc(humanizeUiText(c.label, g))}</button>`).join('')}</div>`;
    } else {
      badge = `陷阱 · ${g.pendingTrap?.name || ''}`;
      title = g.pendingTrap?.text || '请结算陷阱效果';
      const multiTrap = cmds.find(c => c.requires && (c.requires.kind === 'hide-2' || c.requires.kind === 'discard-2-currents'));
      if (multiTrap) {
        detail = `在左侧版图点选至多 2 个目标（已选 ${ui.multiPick.length} 个），再点击确认。`;
        btnsHtml = `<button id="btn-trap-multi-confirm" class="k-btn k-btn-primary">确认陷阱结算（已选 ${ui.multiPick.length}）</button>`;
      } else {
        detail = '请点击下方对应选项或直接点左图亮起的目标：';
        chipsHtml = `<div class="choice-chips">${cmds.map((c, i) => `<button class="choice-chip" data-eff-idx="${i}">${esc(humanizeUiText(c.label, g))}</button>`).join('')}</div>`;
      }
    }
  } else if (g.phase === 'fraud') {
    isPending = true;
    badge = '欺诈抉择';
    title = `搜索揭示章鱼（${ZONE_META[g.pendingFraud?.searchZoneId]?.where || ''}）：可选择使用「欺诈」与中央方块交换，或放弃`;
    detail = detail || '仅在黄骰搜索揭示不在中央的章鱼时提供此可选触发。';
    chipsHtml = `<div class="choice-chips">${cmds.map((c, i) => `<button class="choice-chip" data-eff-idx="${i}">${esc(humanizeUiText(c.label, g))}</button>`).join('')}</div>`;
  } else if (g.phase === 'confrontation') {
    isPending = true;
    badge = '秘密对峙';
    title = '双方进入秘密对峙！请点击右下角「秘密对峙牌」或打开对峙舞台暗选一张对峙牌';
    btnsHtml = `<button id="btn-open-duel-now" class="k-btn k-btn-primary">打开对峙舞台</button>`;
  } else if (g.phase === 'confrontation-strategy') {
    isPending = true;
    badge = '对峙生存策略';
    title = `${g.confrontation?.pendingStrategy?.card || ''}（${g.confrontation?.pendingStrategy?.name || ''}）：${g.confrontation?.pendingStrategy?.text || ''}`;
    detail = '点击左侧版图发光目标执行策略，或点击右侧跳过：';
    const skip = cmds.find(c => c.type === 'CONFRONTATION_SKIP_STRATEGY');
    const solo = cmds.find(c => c.type === 'CONFRONTATION_STRATEGY' && !c.zoneId && !c.spaceId);
    if (solo) btnsHtml += `<button id="btn-strat-solo" class="k-btn k-btn-primary">${esc(solo.label)}</button>`;
    if (skip) btnsHtml += `<button class="k-btn" data-cmd-type="CONFRONTATION_SKIP_STRATEGY">${esc(skip.label)}</button>`;
  } else if (g.phase === 'octopus') {
    const drawCmd = cmds.find(c => c.type === 'OCTOPUS_DRAW');
    const endCmd = cmds.find(c => c.type === 'END_OCTOPUS_TURN');
    if (drawCmd) {
      isPending = true;
      badge = '回合补牌';
      title = `手牌未满上限（${g.octopus.hand.length}/${g.octopus.handSize}）：先补牌再行动`;
      detail = detail || '点击右侧按钮抽牌至手牌上限。';
      btnsHtml = `<button class="k-btn k-btn-primary" data-cmd-type="OCTOPUS_DRAW">${esc(drawCmd.label)}</button>`;
    } else if (endCmd) {
      isPending = true;
      badge = '行动已用完';
      title = '章鱼本回合 2 点行动已全部执行：点击右侧结束章鱼回合';
      detail = detail || '结束回合后将打出牌移入弃牌堆，并轮到鲨鱼玩家。';
      btnsHtml = `<button class="k-btn k-btn-primary" data-cmd-type="END_OCTOPUS_TURN">${esc(endCmd.label)}</button>`;
    } else {
      badge = `章鱼回合 · 剩 ${g.octopus.actionsRemaining} 步`;
      title = '点击下方手牌打出（或点牌角「弃置」）';
      detail = detail || '点击手牌后按指引选费用木块与目标；也可点击右上「备用方块池」旁的可用食物效果。';
    }
  } else if (g.phase === 'shark-draw') {
    isPending = true;
    badge = '第 1 步 · 抽骰';
    title = `鲨鱼回合（袋余 ${g.shark.bagCount} 颗）：先从骰袋抽骰`;
    detail = detail || '点击下方「鲨鱼骰袋」或右侧按钮抽取可用骰子。';
    const drawCmds = cmds.filter(c => c.type === 'DRAW_AND_ROLL');
    btnsHtml = drawCmds.map((c, idx) => `<button class="k-btn k-btn-primary" data-draw-idx="${idx}">${esc(c.label)}</button>`).join('');
  } else if (g.phase === 'shark-draw-recycle') {
    isPending = true;
    badge = '回收水流';
    title = '骰袋不足！请在左侧版图点击任意蓝色水流骰回收到骰袋';
    detail = detail || '回收够两颗（或场上无水流可收）即可继续抽骰。';
  } else if (g.phase === 'shark-pre-roll') {
    isPending = true;
    badge = '第 2 步 · 掷骰';
    title = `已抽出 ${(g.shark.drawnDice || []).length} 颗骰子：点击掷骰查看点数`;
    detail = detail || skillHint || '点击下方「鲨鱼骰袋」或右侧「掷已抽骰子」触发物理抛落掷骰！';
    const rollCmd = cmds.find(c => c.type === 'ROLL_DRAWN_DICE');
    if (rollCmd) btnsHtml = `<button class="k-btn k-btn-primary" data-cmd-type="ROLL_DRAWN_DICE">${esc(rollCmd.label)}</button>`;
  } else if (g.phase === 'shark-move') {
    const selDie = ui.selectedDieId ? allSelectableSharkDice(g).find(x => x.id === ui.selectedDieId) : null;
    const hasMove = (iv.moveTargets || []).length > 0;
    badge = '移动 / 放水流';
    if (selDie) {
      isPending = true;
      title = selDie.color === 'current'
        ? `已选「蓝色水流骰 ${selDie.value} 点」：点击左侧蓝色虚线格放置水流（不消耗移动机会）`
        : `已选「${DIE_LABEL[selDie.color]}骰 ${selDie.value} 点」：请等待「进入放置行动阶段」后再用于搜索/打击`;
      detail = selDie.color === 'current'
        ? '已优先锁定放置水流；点击左侧蓝色虚线格放骰，或点右侧「取消选骰」后移动鲨鱼。'
        : '本阶段只进行「移动鲨鱼」与「放蓝骰」；先点击左图金色圆格移动鲨鱼。';
      btnsHtml += `<button id="btn-clear-die" class="k-btn">取消选骰</button>`;
    } else {
      title = hasMove
        ? '点击左图金色圆格移动鲨鱼（或先点下方蓝骰在版图放置水流）'
        : '当前无合法移动路线（请检查水流或使用技能）';
      detail = detail || (skillHint ? `${skillHint}悬停左图金色终点可预览精确路线。` : '悬停左图金色终点可预览精确路线与抵达朝向；若上方技能芯片亮「可触发」，可先点击使用。');
    }
    const rerolls = cmds.filter(c => c.type === 'REROLL');
    if (rerolls.length) chipsHtml += `<div class="choice-chips">${rerolls.map((c, idx) => `<button class="choice-chip" data-reroll-idx="${idx}">${esc(c.label)}</button>`).join('')}</div>`;
  } else if (g.phase === 'shark-actions') {
    const selDie = ui.selectedDieId ? allSelectableSharkDice(g).find(x => x.id === ui.selectedDieId) : null;
    const endPlace = cmds.find(c => c.type === 'END_ACTION_PLACEMENT');
    const endTurn = cmds.find(c => c.type === 'END_SHARK_TURN');
    badge = '放置搜索 / 打击骰';
    if (selDie) {
      isPending = true;
      if (selDie.color === 'search') {
        const cnt = cmds.filter(c => c.type === 'SEARCH' && c.dieId === selDie.id).length;
        title = cnt ? `已选「黄色搜索骰 ${selDie.value} 点」：点击麻将旁亮起的黄色数字格（${cnt} 处可用）` : `黄色搜索骰 ${selDie.value} 点无满足点数+相邻条件的隐藏方块`;
      } else if (selDie.color === 'strike') {
        const cnt = cmds.filter(c => c.type === 'STRIKE' && c.dieId === selDie.id).length;
        title = cnt ? `已选「红色打击骰 ${selDie.value} 点」：点击麻将旁亮起的红色数字格（${cnt} 处可用）` : `红色打击骰 ${selDie.value} 点无满足点数+相邻条件的打击目标`;
      } else {
        title = '蓝骰不能用于搜索或打击，可留作本回合结束时的储能骰';
      }
      btnsHtml += `<button id="btn-clear-die" class="k-btn">取消选骰</button>`;
    } else {
      title = g.shark.stagedActions.length
        ? `已放置 ${g.shark.stagedActions.length} 颗行动骰：继续选骰放置，或点击「结束放置并揭示」`
        : '点选下方黄骰/红骰放置到麻将旁数字格，或直接结束鲨鱼回合';
      detail = detail || skillHint || '多个行动骰可先全部放置，再统一按顺序揭示结算。';
    }
    if (endPlace) btnsHtml += `<button class="k-btn k-btn-primary" data-cmd-type="END_ACTION_PLACEMENT">${esc(endPlace.label)}</button>`;
    else if (endTurn) btnsHtml += `<button class="k-btn k-btn-primary" data-cmd-type="END_SHARK_TURN">${esc(endTurn.label)}</button>`;
  } else if (g.phase === 'shark-reveal') {
    isPending = true;
    badge = '揭示行动骰';
    const revealEntries = cmds.map((c, i) => ({ c, i })).filter(({ c }) => c.type === 'REVEAL_ACTION');
    title = `请在左侧版图点击亮起的黄/红行动骰逐一揭示（余 ${revealEntries.length} 个）`;
    detail = detail || '也可以直接点击下方快捷按钮按序揭示：';
    chipsHtml = `<div class="choice-chips">${revealEntries.map(({ c, i }) => `<button class="choice-chip" data-eff-idx="${i}">${esc(humanizeUiText(c.label, g))}</button>`).join('')}</div>`;
  } else if (g.phase === 'shark-energy-store-choice') {
    isPending = true;
    badge = '选择储能骰';
    const storeEntries = cmds.map((c, i) => ({ c, i })).filter(({ c }) => c.type === 'STORE_ENERGY_DICE');
    title = storeEntries[0]?.c.requires?.count ? `请选择要存入储能槽的 ${storeEntries[0].c.requires.count} 颗骰子组合：` : '选择存入储能槽的骰子：';
    chipsHtml = `<div class="choice-chips">${storeEntries.map(({ c, i }) => `<button class="choice-chip" data-eff-idx="${i}">${esc(c.label)}</button>`).join('')}</div>`;
  } else if (g.phase === 'shark-energy') {
    isPending = true;
    if (g.shark.pendingAdventure) {
      badge = '冒险抉择';
      title = `冒险抽到「${g.shark.pendingAdventure.card.name}」：选择拿骰或留牌`;
      chipsHtml = `<div class="choice-chips">${cmds.map((c, i) => `<button class="choice-chip" data-eff-idx="${i}" data-cmd-action="${esc(c.type)}">${esc(c.label)}</button>`).join('')}</div>`;
    } else {
      const buyCount = cmds.filter(c => c.type === 'SHARK_BUY_CARD').length;
      badge = `能量阶段 · 余 ${g.shark.energyRemaining} 点`;
      if (!g.shark.market.length) {
        title = '鲨鱼市场与牌库已空：请直接结束能量阶段';
        detail = g.shark.energyBlockedReason ? esc(g.shark.energyBlockedReason) : (detail || '当前没有可购买的鲨鱼牌；满 3 颗储能骰无牌可买时将全部回袋且不增加饥饿。');
      } else if (buyCount === 0 && g.shark.energyPurchased === 0) {
        title = '当前能量暂买不起市场牌，可减点换牌或结束能量阶段';
        detail = g.shark.energyBlockedReason ? esc(g.shark.energyBlockedReason) : (detail || skillHint || '也可先激活可用技能牌，或直接结束能量阶段。');
      } else if (g.shark.energyPurchased > 0 && g.shark.energySpent > 0) {
        title = '已购买鲨鱼牌：可继续购买，或在下方选 1 颗储能骰放入饥饿轨以结束能量';
        detail = g.shark.energyBlockedReason ? esc(g.shark.energyBlockedReason) : (detail || '同一回合多次购买收费牌仍只把 1 颗储能骰放上饥饿轨。');
      } else {
        title = '点击上方亮起的鲨鱼市场牌购买，或从下方换牌 / 结束能量阶段';
        detail = g.shark.energyBlockedReason ? esc(g.shark.energyBlockedReason) : (detail || skillHint || '购买后必须选择 1 颗已花费的储能骰放入饥饿轨。');
      }
      const nonBuy = cmds.filter(c => c.type !== 'SHARK_BUY_CARD');
      chipsHtml = `<div class="choice-chips">${nonBuy.map((c, i) => `<button class="choice-chip ${c.type === 'END_SHARK_ENERGY' ? 'is-primary' : ''}" data-energy-idx="${i}" data-cmd-action="${esc(c.type)}">${esc(c.label)}</button>`).join('')}</div>`;
    }
  }

  strip.className = `action-strip ${isPending ? 'pending' : ''}`;
  strip.innerHTML = `
    <div class="guide-body">
      <div class="guide-head">
        <span class="action-badge">${esc(badge)}</span>
        <span class="guide-title">${title}</span>
      </div>
      ${detail ? `<div class="guide-detail">${detail}</div>` : ''}
      ${chipsHtml}
    </div>
    ${btnsHtml ? `<div class="action-btns">${btnsHtml}</div>` : ''}
  `;

  strip.querySelectorAll('[data-cmd-type]').forEach(btn => {
    const t = btn.dataset.cmdType;
    const c = cmds.find(x => x.type === t);
    if (c) btn.addEventListener('click', () => runCommand(c, { rollAnim: t === 'ROLL_DRAWN_DICE' }));
  });
  strip.querySelectorAll('[data-draw-idx]').forEach(btn => {
    const drawCmds = cmds.filter(c => c.type === 'DRAW_AND_ROLL');
    const c = drawCmds[Number(btn.dataset.drawIdx)];
    if (c) btn.addEventListener('click', () => runCommand(c));
  });
  strip.querySelectorAll('[data-reroll-idx]').forEach(btn => {
    const rerolls = cmds.filter(c => c.type === 'REROLL');
    const c = rerolls[Number(btn.dataset.rerollIdx)];
    if (c) btn.addEventListener('click', () => runCommand(c, { rollAnim: true }));
  });
  strip.querySelectorAll('[data-eff-idx]').forEach(btn => {
    const c = cmds[Number(btn.dataset.effIdx)];
    if (c) btn.addEventListener('click', () => runCommand(c));
  });
  strip.querySelectorAll('[data-energy-idx]').forEach(btn => {
    const nonBuy = cmds.filter(c => c.type !== 'SHARK_BUY_CARD');
    const c = nonBuy[Number(btn.dataset.energyIdx)];
    if (c) btn.addEventListener('click', () => runCommand(c));
  });
  const contBtn = $('btn-cont-learn');
  if (contBtn) {
    contBtn.addEventListener('click', () => {
      const c = cmds.find(x => x.type === 'CONTINUE_LEARNING');
      if (!c) return;
      app.beginCommandChoice(c);
      ui.draft = { step: 'target', reveal: [], hideZones: [], shuffleZones: [], swapPairs: [], swapFirst: null, pendingGain: null };
      renderAll();
    });
  }
  const trapMultiBtn = $('btn-trap-multi-confirm');
  if (trapMultiBtn) {
    trapMultiBtn.addEventListener('click', () => {
      const trapCmd = cmds.find(c => c.type === 'RESOLVE_TRAP' && c.requires);
      if (!trapCmd) return;
      const choice = trapCmd.requires.kind === 'hide-2'
        ? { zoneIds: [...ui.multiPick] }
        : { spaceIds: [...ui.multiPick] };
      runCommand({ type: 'RESOLVE_TRAP', role: 'octopus', choice });
    });
  }
  const stratSolo = $('btn-strat-solo');
  if (stratSolo) {
    stratSolo.addEventListener('click', () => {
      const c = cmds.find(x => x.type === 'CONFRONTATION_STRATEGY');
      if (c) runCommand(c);
    });
  }
  const openDuelBtn = $('btn-open-duel-now');
  if (openDuelBtn) openDuelBtn.addEventListener('click', () => { ui.duelOpen = true; renderDuel(app.view()); });
  const clrDie = $('btn-clear-die');
  if (clrDie) clrDie.addEventListener('click', () => { ui.selectedDieId = null; renderAll(); });
}

// ---------- 多骰 2.5D 物理抛落引擎（完整保留） ----------
function cancelDicePhysics() {
  if (ui.rollRafId) {
    cancelAnimationFrame(ui.rollRafId);
    ui.rollRafId = null;
  }
  ui.rollPendingAnim = false;
}
function randRange(min, max) { return min + Math.random() * (max - min); }

const diePoseCache = new Map();
function ensureDiePose(die, idx, total) {
  if (diePoseCache.has(die.id)) return diePoseCache.get(die.id);
  const twoRows = total >= 5;
  const topCount = twoRows ? Math.ceil(total / 2) : total;
  const rowIdx = (twoRows && idx >= topCount) ? 1 : 0;
  const colIdx = rowIdx ? idx - topCount : idx;
  const rowLen = rowIdx ? (total - topCount) : topCount;
  const baseNx = (colIdx + 0.5) / Math.max(1, rowLen);
  const marginX = rowLen >= 4 ? 0.11 : 0.16;
  const clampedNx = marginX + baseNx * (1 - marginX * 2);
  const pose = {
    nx: Math.max(0.10, Math.min(0.90, clampedNx + randRange(-0.028, 0.028))),
    ny: Math.max(0.24, Math.min(0.72, (twoRows ? (rowIdx === 0 ? 0.28 : 0.68) : 0.48) + (twoRows ? randRange(-0.035, 0.035) : randRange(-0.09, 0.09)))),
    rot: randRange(-10, 10),
  };
  diePoseCache.set(die.id, pose);
  return pose;
}

function spawnDieImpact(poolEl, x, y, isFinal) {
  if (!poolEl || !poolEl.isConnected) return;
  const ring = document.createElement('div');
  ring.className = `die-impact-ring${isFinal ? ' final' : ''}`;
  ring.style.left = `${x.toFixed(1)}px`;
  ring.style.top = `${y.toFixed(1)}px`;
  poolEl.appendChild(ring);
  setTimeout(() => ring.remove(), 400);
}

function applyDieRestingVisual(actor, die, pose, trayW, trayH) {
  const tx = pose.nx * trayW;
  const ty = pose.ny * trayH;
  actor.wrap.classList.remove('is-rolling');
  actor.wrap.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0)`;
  actor.dieEl.style.transform = `rotate(${pose.rot.toFixed(1)}deg)`;
  actor.shadowEl.style.transform = 'scale(1)';
  actor.shadowEl.style.opacity = '0.78';
  actor.dieEl.innerHTML = dieSvg(die.value);
}

function startDicePhysicsRoll(poolEl, dice, poses, actors) {
  cancelDicePhysics();
  if (!dice.length || !actors.length) return;
  const rect = poolEl.getBoundingClientRect();
  const trayW = Math.max(240, rect.width || 360);
  const trayH = Math.max(96, rect.height || 130);

  if (ui.reduceMotion || document.body.classList.contains('reduce-motion')) {
    dice.forEach((die, i) => applyDieRestingVisual(actors[i], die, poses[i], trayW, trayH));
    return;
  }

  const bagWrap = document.querySelector('.dice-bag-box .bag-icon-wrap');
  if (bagWrap) {
    bagWrap.classList.remove('bag-shaking');
    void bagWrap.offsetWidth;
    bagWrap.classList.add('bag-shaking');
  }

  const archetypes = [0, 1, 2, 3];
  for (let i = archetypes.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [archetypes[i], archetypes[j]] = [archetypes[j], archetypes[i]];
  }

  const padX = dice.length >= 5 ? 28 : 34;
  const padY = 26;
  const g = 1850;
  const restitution = 0.48;

  const bodies = dice.map((die, idx) => {
    const pose = poses[idx];
    const tx = pose.nx * trayW;
    const ty = pose.ny * trayH;
    const kind = archetypes[idx % archetypes.length];
    const delay = idx * 0.068 + randRange(0, 0.025);
    const startX = randRange(-18, 6);
    const startY = trayH * randRange(0.28, 0.72);
    let vx = 0, vy = 0, vz = 0, duration = 0.72;
    if (kind === 0) { vx = randRange(520, 700); vy = randRange(-420, -240); vz = randRange(500, 620); duration = 0.72; }
    else if (kind === 1) { vx = randRange(480, 660); vy = randRange(250, 420); vz = randRange(460, 580); duration = 0.76; }
    else if (kind === 2) { vx = randRange(820, 1020); vy = randRange(-150, 150); vz = randRange(440, 560); duration = 0.80; }
    else { vx = randRange(360, 540); vy = randRange(-180, 180); vz = randRange(620, 740); duration = 0.86; }

    actors[idx].wrap.classList.add('is-rolling');
    actors[idx].wrap.style.opacity = '0';
    return {
      die, pose, actor: actors[idx], tx, ty,
      x: startX, y: startY, z: randRange(38, 62),
      vx, vy, vz,
      angle: randRange(-180, 180),
      omega: (Math.random() < 0.5 ? -1 : 1) * randRange(560, 920),
      delay, duration, launched: false, settled: false, lastPipAt: 0,
    };
  });

  const runSeq = ++ui.rollRunSeq;
  const startTime = performance.now();
  let lastTime = startTime;

  function step(now) {
    if (runSeq !== ui.rollRunSeq || !poolEl.isConnected) return;
    const dt = Math.min(0.032, Math.max(0.004, (now - lastTime) / 1000));
    const elapsed = (now - startTime) / 1000;
    lastTime = now;
    let allDone = true;
    for (const b of bodies) {
      if (b.settled) continue;
      if (elapsed < b.delay) { allDone = false; continue; }
      const localT = elapsed - b.delay;
      if (!b.launched) { b.launched = true; b.actor.wrap.style.opacity = '1'; }
      const progress = Math.min(1, localT / b.duration);
      b.x += b.vx * dt; b.y += b.vy * dt;
      if (b.x > trayW - padX) { b.x = trayW - padX; b.vx = -Math.abs(b.vx) * 0.62; spawnDieImpact(poolEl, b.x, b.y, false); }
      else if (b.x < padX && localT > 0.14) { b.x = padX; b.vx = Math.abs(b.vx) * 0.62; }
      if (b.y < padY) { b.y = padY; b.vy = Math.abs(b.vy) * 0.62; spawnDieImpact(poolEl, b.x, b.y, false); }
      else if (b.y > trayH - padY) { b.y = trayH - padY; b.vy = -Math.abs(b.vy) * 0.62; spawnDieImpact(poolEl, b.x, b.y, false); }
      b.vx *= Math.exp(-3.1 * dt); b.vy *= Math.exp(-3.1 * dt); b.omega *= Math.exp(-2.6 * dt);
      b.angle += b.omega * dt;
      if (progress > 0.62) {
        const pull = Math.min(1, dt * (6 + (progress - 0.62) * 26));
        b.x += (b.tx - b.x) * pull; b.y += (b.ty - b.y) * pull;
      }
      b.vz -= g * dt; b.z += b.vz * dt;
      if (b.z <= 0) {
        b.z = 0;
        if (Math.abs(b.vz) > 65 && progress < 0.90) {
          b.vz = -b.vz * restitution; b.omega *= 0.72;
          spawnDieImpact(poolEl, b.x, b.y, false);
          b.actor.dieEl.innerHTML = dieSvg(1 + Math.floor(Math.random() * 6));
        } else { b.vz = 0; }
      }
      if (b.z > 10 && now - b.lastPipAt > 95) {
        b.lastPipAt = now;
        b.actor.dieEl.innerHTML = dieSvg(1 + Math.floor(Math.random() * 6));
      }
      if (progress >= 1) {
        b.settled = true;
        applyDieRestingVisual(b.actor, b.die, b.pose, trayW, trayH);
        spawnDieImpact(poolEl, b.tx, b.ty, true);
      } else {
        allDone = false;
        const heightScale = 1 + b.z / 210;
        const tiltX = Math.sin(b.angle * 0.045) * Math.min(34, b.z * 0.45);
        const tiltY = Math.cos(b.angle * 0.038) * Math.min(28, b.z * 0.38);
        const curRot = b.angle * (1 - progress * 0.55) + b.pose.rot * (progress * 0.55);
        b.actor.wrap.style.transform = `translate3d(${b.x.toFixed(1)}px, ${(b.y - b.z * 0.72).toFixed(1)}px, 0)`;
        b.actor.dieEl.style.transform = `scale(${heightScale.toFixed(3)}) rotateX(${tiltX.toFixed(1)}deg) rotateY(${tiltY.toFixed(1)}deg) rotateZ(${curRot.toFixed(1)}deg)`;
        const shadowScale = 1 + b.z / 160;
        b.actor.shadowEl.style.transform = `translateY(${(b.z * 0.72).toFixed(1)}px) scale(${shadowScale.toFixed(2)})`;
        b.actor.shadowEl.style.opacity = Math.max(0.22, 0.78 - b.z / 130).toFixed(2);
      }
    }
    if (allDone) ui.rollRafId = null;
    else ui.rollRafId = requestAnimationFrame(step);
  }
  ui.rollRafId = requestAnimationFrame(step);
}

// ---------- 渲染：底部本方主操作台（章鱼真实手牌 / 鲨鱼真实骰盘） ----------
function renderCockpit(iv) {
  const g = iv.game;
  const main = $('cockpit-main');

  if (ui.seat === 'octopus') {
    const hand = g.octopus.hand || [];
    const crowded = hand.length >= 5;
    const playCmds = g.legalCommands.filter(c => c.type === 'OCTOPUS_PLAY_CARD');
    const discCmds = g.legalCommands.filter(c => c.type === 'OCTOPUS_DISCARD_HIDE');
    const selectedUid = iv.selection?.kind === 'command-choice' ? iv.selection.template.cardUid : null;

    main.innerHTML = `
      <div class="zone-head" style="margin-bottom:4px">
        <span class="zone-title">我的手牌 · 竖版实体卡</span>
        <span class="zone-sub">${hand.length}/${g.octopus.handSize} 张（${crowded ? '自动微叠 · 悬停展开' : '左键打出 · 点角标弃牌'}）</span>
      </div>
      <div class="hand-dock ${crowded ? 'crowded' : ''}" id="hand-dock"></div>
    `;
    const dock = $('hand-dock');
    if (!hand.length) {
      dock.innerHTML = `<div style="margin:auto;color:var(--ink-muted);font-size:13px">手牌为空</div>`;
      return;
    }

    hand.forEach(card => {
      const pCmd = playCmds.find(c => c.cardUid === card.uid) || null;
      const dCmd = discCmds.find(c => c.cardUid === card.uid) || null;
      const cat = cardCat(card);
      const isSelected = selectedUid === card.uid;
      const isEat = card.cost === null || card.cost === undefined || cat === 'eat';
      const canAct = Boolean(pCmd || dCmd);

      const el = document.createElement('article');
      el.className = [
        'oct-card',
        `cat-${cat}`,
        pCmd ? 'is-actionable' : (canAct ? '' : 'is-disabled'),
        isSelected ? 'is-selected' : '',
      ].filter(Boolean).join(' ');
      el.tabIndex = 0;

      const statusPill = pCmd
        ? '<span class="state-pill ok">● 点击打出</span>'
        : `<span class="state-pill blocked">× 暂不可打</span>`;

      el.innerHTML = `
        <div class="oct-card-head">
          <span class="oct-card-cat"><i></i>${CAT_LABEL[cat] || '行动'}</span>
          <span class="cost-seal ${isEat ? 'eat-seal' : ''}">${isEat ? '进食' : card.cost}</span>
        </div>
        <h3 class="oct-card-title">${esc(card.name)}</h3>
        <div class="oct-card-rule"></div>
        <p class="oct-card-body">${highlightKeywords(card.text)}</p>
        <div class="oct-card-foot">
          ${statusPill}
          ${dCmd ? '<button class="discard-mini-btn" type="button" title="弃置此牌并可选隐藏 1 个方块">弃置</button>' : ''}
        </div>
      `;

      const playCard = () => {
        if (ui.aiBusy || ui.modeModalOpen) return;
        if (!pCmd) {
          ui.toast = `「${card.name}」当前不可打出（可点击右下角「弃置」按钮弃牌）。`;
          renderActionStrip();
          return;
        }
        if (isSelected) {
          app.cancel();
          resetTransientUi();
          renderAll();
          return;
        }
        app.beginCommandChoice(pCmd);
        const needReveal = (pCmd.requires?.reveal?.required || 0) > 0;
        ui.draft = {
          step: needReveal ? 'reveal' : 'target',
          reveal: [],
          hideZones: [],
          shuffleZones: [],
          swapPairs: [],
          swapFirst: null,
          pendingGain: null,
        };
        if (!needReveal && !commandTarget(pCmd)) {
          app.updateCommandChoice('target', {});
          app.commitCommandChoice();
          commitAppSelection();
          return;
        }
        renderAll();
      };
      el.addEventListener('click', playCard);
      bindKeyboardActivation(el, playCard);

      const discBtn = el.querySelector('.discard-mini-btn');
      if (discBtn && dCmd) {
        discBtn.addEventListener('click', e => {
          e.stopPropagation();
          if (ui.aiBusy || ui.modeModalOpen) return;
          app.cancel();
          if (dCmd.hideCandidates?.length) {
            ui.draft = { kind: 'discard-hide', cardName: card.name, template: dCmd, candidates: dCmd.hideCandidates };
            renderAll();
          } else {
            runCommand(dCmd);
          }
        });
      }
      dock.appendChild(el);
    });
  } else {
    const isPreRoll = g.phase === 'shark-pre-roll';
    const dice = isPreRoll ? (g.shark.drawnDice || []) : allSelectableSharkDice(g);
    const bagCmd = g.legalCommands.find(c => c.type === 'DRAW_AND_ROLL' || c.type === 'ROLL_DRAWN_DICE');
    const poolSig = dice.map(d => `${d.id}:${d.value}`).join('|');
    const shouldAnimate = ui.rollPendingAnim && poolSig && poolSig !== ui.lastPoolSig;
    ui.lastPoolSig = poolSig;

    main.innerHTML = `
      <div class="zone-head" style="margin-bottom:6px">
        <span class="zone-title">我的实体骰盘 · 骰袋与供应</span>
        <span class="zone-sub">${dice.length} 颗${isPreRoll ? '待掷出' : '在盘'} · 点选骰子直接在左侧版图操作</span>
      </div>
      <div class="shark-cockpit-grid">
        <div class="dice-bag-box" id="dice-bag-box" role="button" tabindex="0" title="${bagCmd ? esc(bagCmd.label) : '鲨鱼骰袋'}">
          <span style="font-size:11.5px;color:var(--ink-secondary)">鲨鱼骰袋</span>
          <div class="bag-icon-wrap" aria-hidden="true">
            <svg width="32" height="32" viewBox="0 0 36 36" fill="none">
              <path d="M12 10 C10 15, 6 19, 7 26 C8 31, 13 33, 18 33 C23 33, 28 31, 29 26 C30 19, 26 15, 24 10 Z" fill="#3a6b6e" stroke="#d8c88c" stroke-width="1.8"/>
              <path d="M13 10 L11 5 L18 7 L25 5 L23 10" stroke="#d8c88c" stroke-width="1.8" stroke-linejoin="round"/>
              <path d="M11 12 H25" stroke="#f3dc9d" stroke-width="2" stroke-linecap="round"/>
            </svg>
          </div>
          <div><div class="bag-count-num">余 ${g.shark.bagCount} 颗</div></div>
        </div>

        <div class="dice-tray">
          <div class="dice-tray-pool" id="dice-tray-pool"></div>
          <div class="dice-tray-hint">${isPreRoll ? '已抽出骰子，点击左侧「鲨鱼骰袋」或上方按钮掷骰！' : '点选蓝色水流骰→放水流 · 点选黄/红骰→点麻将旁 2+/4+/5+ 格'}</div>
        </div>

        <div class="supply-rack">
          <div style="font-size:11.5px;color:var(--ink-muted);margin-bottom:2px">公共骰子托盘</div>
          <div class="supply-line"><span class="supply-line-l"><i class="mini-die current"></i>水流骰</span><b>${g.shark.supplyCounts.current}</b></div>
          <div class="supply-line"><span class="supply-line-l"><i class="mini-die search"></i>搜索骰</span><b>${g.shark.supplyCounts.search}</b></div>
          <div class="supply-line"><span class="supply-line-l"><i class="mini-die strike"></i>打击骰</span><b>${g.shark.supplyCounts.strike}</b></div>
        </div>
      </div>
    `;

    const bagBox = $('dice-bag-box');
    if (bagBox && bagCmd) {
      bagBox.style.cursor = 'pointer';
      const act = () => runCommand(bagCmd, { rollAnim: bagCmd.type === 'ROLL_DRAWN_DICE' });
      bagBox.addEventListener('click', act);
      bindKeyboardActivation(bagBox, act);
    }

    const poolEl = $('dice-tray-pool');
    if (!dice.length) {
      poolEl.innerHTML = `<div style="position:absolute;inset:0;display:grid;place-items:center;color:var(--ink-muted);font-size:12.5px">当前骰盘为空</div>`;
      return;
    }

    if (dice.length >= 5) poolEl.classList.add('many-dice');
    const rect = poolEl.getBoundingClientRect();
    const trayW = Math.max(240, rect.width || 360);
    const trayH = Math.max(96, rect.height || 130);
    const poses = dice.map((d, idx) => ensureDiePose(d, idx, dice.length));
    const actors = [];

    dice.forEach((die, idx) => {
      const selected = ui.selectedDieId === die.id;
      const w = document.createElement('div');
      w.dataset.dieId = die.id;
      w.dataset.dieColor = die.color;
      if (die.fromVigilant) w.dataset.fromVigilant = '1';
      w.className = `die-actor ${selected ? 'selected' : ''}`;
      w.tabIndex = 0;
      w.innerHTML = `
        <div class="die-body-stage">
          <div class="die-ground-shadow"></div>
          <div class="resin-die ${die.color}">${isPreRoll ? '' : dieSvg(die.value)}</div>
        </div>
        <span class="resin-die-label">${die.fromVigilant ? '警觉 · ' : ''}${DIE_LABEL[die.color]} · ${isPreRoll ? '待掷' : `${die.value} 点`}</span>
      `;
      const pickDie = () => {
        if (ui.aiBusy || ui.modeModalOpen || isPreRoll) return;
        ui.pendingCardSkillId = null;
        ui.selectedDieId = selected ? null : die.id;
        renderAll();
      };
      w.addEventListener('click', pickDie);
      bindKeyboardActivation(w, pickDie);
      poolEl.appendChild(w);
      actors.push({
        wrap: w,
        dieEl: w.querySelector('.resin-die'),
        shadowEl: w.querySelector('.die-ground-shadow'),
      });
    });

    if (shouldAnimate) {
      ui.rollPendingAnim = false;
      startDicePhysicsRoll(poolEl, dice, poses, actors);
    } else {
      ui.rollPendingAnim = false;
      dice.forEach((die, i) => {
        const pose = poses[i];
        actors[i].wrap.style.transform = `translate3d(${(pose.nx * trayW).toFixed(1)}px, ${(pose.ny * trayH).toFixed(1)}px, 0)`;
        actors[i].dieEl.style.transform = `rotate(${pose.rot.toFixed(1)}deg)`;
        actors[i].shadowEl.style.transform = 'scale(1)';
        actors[i].shadowEl.style.opacity = '0.78';
      });
    }
  }
}

// ---------- 渲染：秘密对峙叠扇 & 真实对峙舞台 ----------
const DUEL_INFO = {
  octopus: {
    yellow: { card: '脱逃', name: '墨汁遁逃', text: '隐藏章鱼，并可选与任意一个隐藏方块混洗。反制成功：击晕鲨鱼或摆脱。' },
    red: { card: '战斗', name: '扼制鲨鱼', text: '将鲨鱼移动至任意一个巢穴。' },
    turquoise: { card: '畏缩', name: '牺牲触手', text: '交换章鱼和任意相邻方块。' },
  },
  shark: {
    yellow: { card: '反制脱逃', name: '守住出口', text: '若章鱼选脱逃，阻止其隐藏并混洗。' },
    red: { card: '反制战斗', name: '死亡翻滚', text: '若章鱼选战斗，阻止其移动鲨鱼。' },
    turquoise: { card: '反制畏缩', name: '击晕肢解', text: '若章鱼选畏缩，阻止其交换方块。' },
  },
};

function renderDuel(ivArg) {
  const iv = ivArg || app.view();
  const g = iv.game;
  const conf = g.confrontation;
  const remaining = conf?.remaining?.[ui.seat] || ['yellow', 'red', 'turquoise'];
  const dock = $('duel-fan-dock');

  dock.innerHTML = `
    <div class="duel-fan-stage">
      ${remaining.map(c => {
        const meta = DUEL_INFO[ui.seat][c];
        return `<div class="duel-mini-card c-${c}">
          <span class="dot"></span>
          <strong>${meta.card}</strong>
          <small>${meta.name}</small>
        </div>`;
      }).join('')}
    </div>
    <div class="duel-fan-caption">
      <span>秘密对峙牌</span>
      <b>${conf?.active ? '对峙中 · 点击打开 →' : `余 ${remaining.length} 张`}</b>
    </div>
  `;

  const overlay = $('duel-overlay');
  const open = ui.duelOpen;
  overlay.className = `duel-overlay ${open ? 'open' : ''}`;
  if (!open) return;

  const choiceCmds = g.legalCommands.filter(c => c.type === 'CONFRONTATION_CHOICE');
  const last = conf?.lastResult;

  overlay.innerHTML = `
    <div class="zone-head">
      <div>
        <span class="zone-title" style="font-size:17px">秘密对峙舞台 · ${ui.seat === 'octopus' ? '章鱼生存策略' : '鲨鱼反制'}</span>
        <div class="zone-sub">${conf?.active ? '正在对峙中：同色即反制成功；不同色则章鱼生效！双方选完后各弃对应牌。' : '当前未处于对峙状态，仅预览剩余秘密对峙牌。'}</div>
      </div>
      <button id="btn-close-duel" class="k-btn">收起舞台</button>
    </div>

    <div class="duel-stage-cards">
      ${remaining.map(color => {
        const meta = DUEL_INFO[ui.seat][color];
        const cmd = choiceCmds.find(c => c.color === color);
        const chosen = conf?.selfChoice === color;
        return `<article class="duel-full-card c-${color} ${chosen ? 'chosen' : ''}" data-duel-color="${color}" tabindex="0">
          <span class="color-pill"><i></i>${COLOR_LABEL[color]}</span>
          <h3>${meta.card}</h3>
          <h4>${meta.name}</h4>
          <p>${meta.text}</p>
          <div style="margin-top:auto;padding-top:10px;font-size:12px;color:${cmd ? 'var(--accent-gold)' : 'var(--ink-muted)'}">
            ${chosen ? '● 已暗选此牌（等待对方）' : (cmd ? '点击暗选出牌' : '非对峙选择阶段')}
          </div>
        </article>`;
      }).join('')}
    </div>

    <div class="duel-reveal-banner">
      <div>
        ${last
          ? `<strong>上次对峙结果：</strong>章鱼出「${COLOR_LABEL[last.octopusColor] || last.octopusColor}」 vs 鲨鱼出「${COLOR_LABEL[last.sharkColor] || last.sharkColor}」 → <b>${last.countered ? '反制成功（章鱼未生效）' : '反制失败（章鱼生存策略生效）'}</b>`
          : (conf?.selfChoice ? (debugController?.isActive() ? `已暗选「${COLOR_LABEL[conf.selfChoice]}」，等待对侧标签页选择。` : `已暗选「${COLOR_LABEL[conf.selfChoice]}」，等待对手暗选对峙牌。`) : '点击上方任意一张对峙牌进行秘密选择。')}
      </div>
    </div>
  `;

  $('btn-close-duel').addEventListener('click', () => { ui.duelOpen = false; renderDuel(app.view()); });
  overlay.querySelectorAll('[data-duel-color]').forEach(el => {
    const color = el.dataset.duelColor;
    const cmd = choiceCmds.find(c => c.color === color);
    if (!cmd) return;
    const pick = () => runCommand(cmd);
    el.addEventListener('click', pick);
    bindKeyboardActivation(el, pick);
  });
}

function renderPileModal(ivArg) {
  const modal = $('pile-modal');
  if (!modal) return;
  if (!ui.pileModal) {
    modal.classList.remove('open');
    modal.innerHTML = '';
    return;
  }
  const iv = ivArg || app.view();
  const g = iv.game;
  const discardCards = [...(g.octopus.discard || [])].reverse();
  const trashCards = [...(g.octopus.trash || [])].reverse();
  const isDiscard = ui.pileModal === 'discard';
  const cards = isDiscard ? discardCards : trashCards;

  modal.classList.add('open');
  modal.innerHTML = `
    <div class="pile-modal-card">
      <div class="pile-modal-head">
        <div class="pile-modal-tabs">
          <button type="button" class="pile-modal-tab ${isDiscard ? 'active' : ''}" data-pile-tab="discard">公开弃牌堆（${discardCards.length}）</button>
          <button type="button" class="pile-modal-tab ${!isDiscard ? 'active' : ''}" data-pile-tab="trash">公开废弃区（${trashCards.length}）</button>
        </div>
        <button id="btn-close-pile-modal" type="button" class="k-btn">关闭 Esc</button>
      </div>
      <div class="pile-modal-sub">${isDiscard ? '按堆顶到堆底排序；双方随时公开可查，查看不会改变弃牌堆顺序。' : '已永久废弃（移除游戏）的卡牌；双方公开可查。'}</div>
      <div class="pile-modal-grid">
        ${cards.length ? cards.map((card, idx) => {
          const cat = cardCat(card);
          const isEat = card.cost === null || card.cost === undefined || cat === 'eat';
          const posLabel = isDiscard ? (idx === 0 ? '堆顶' : `第 ${idx + 1} 张`) : `废弃 #${cards.length - idx}`;
          return `
            <article class="pile-modal-item cat-${cat}">
              <div class="pile-modal-item-head">
                <span>${posLabel} · ${CAT_LABEL[cat] || '行动'}</span>
                <span class="board-slot-cost ${isEat ? 'eat' : ''}">${isEat ? '进食' : card.cost}</span>
              </div>
              <div class="pile-modal-item-title">${esc(card.name)}</div>
              <div class="pile-modal-item-body">${highlightKeywords(card.text || '')}</div>
            </article>
          `;
        }).join('') : `<div class="pile-modal-empty">${isDiscard ? '当前弃牌堆为空。' : '当前废弃区为空。'}</div>`}
      </div>
    </div>
  `;

  modal.onclick = (e) => {
    if (e.target === modal) {
      ui.pileModal = null;
      renderPileModal();
    }
  };
  $('btn-close-pile-modal').addEventListener('click', () => {
    ui.pileModal = null;
    renderPileModal();
  });
  modal.querySelectorAll('[data-pile-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.pileModal = btn.dataset.pileTab;
      renderPileModal(app.view());
    });
  });
}

function renderModeModal() {
  const modal = $('mode-modal');
  if (!modal) return;
  if (DEBUG_MODE || !ui.modeModalOpen) {
    modal.classList.remove('open');
    modal.innerHTML = '';
    return;
  }
  const peerRole = otherRole(ui.modalDualSeat);
  const peerLabel = peerRole === 'octopus' ? '章鱼玩家' : '鲨鱼玩家';
  modal.classList.add('open');
  modal.innerHTML = `
    <div class="mode-modal-card">
      <div class="mode-modal-head">
        <div>
          <p style="font-size:11.5px;letter-spacing:.16em;color:var(--accent-gold);margin:0 0 6px">藻影追猎 · 对战模式入口</p>
          <h2 class="mode-modal-title">选择本局对战方式</h2>
          <p class="mode-modal-sub">支持单人人机（3 档强度电脑对手）与同机浏览器双窗口实时对战。已全面取消单屏遮罩热座切换，保护各自秘密信息。</p>
        </div>
        ${session.mode ? `<button id="btn-mode-cancel" type="button" class="k-btn">返回当前对局</button>` : ''}
      </div>

      ${ui.lockedSaveReason ? `
        <div class="legacy-save-alert" id="legacy-save-alert">
          <div>
            <strong>检测到旧版或受保护存档（已锁定防误删）：</strong>
            <span>${esc(ui.lockedSaveReason)}</span>
          </div>
          <button id="btn-clear-locked-save" type="button" class="k-btn">清除旧档</button>
        </div>
      ` : ''}

      <div class="mode-grid">
        <section class="mode-panel" aria-label="单人人机对战">
          <h3>单人人机对战</h3>
          <p>与内建搜索推理 AI 对战，过程分步播报并高亮版图目标区域，支持中途刷新断点续玩。</p>
          <div>
            <div class="mode-option-label">我方阵营</div>
            <div class="mode-option-row">
              <button type="button" class="mode-chip ${ui.modalAiSeat === 'octopus' ? 'active' : ''}" data-modal-ai-seat="octopus">执章鱼（先手布巢）</button>
              <button type="button" class="mode-chip ${ui.modalAiSeat === 'shark' ? 'active' : ''}" data-modal-ai-seat="shark">执鲨鱼（盲摆猎手）</button>
            </div>
          </div>
          <div>
            <div class="mode-option-label">AI 对手难度</div>
            <div class="mode-option-row">
              <button type="button" class="mode-chip ${ui.modalAiDiff === 'easy' ? 'active' : ''}" data-modal-ai-diff="easy">入门</button>
              <button type="button" class="mode-chip ${ui.modalAiDiff === 'normal' ? 'active' : ''}" data-modal-ai-diff="normal">标准</button>
              <button type="button" class="mode-chip ${ui.modalAiDiff === 'hard' ? 'active' : ''}" data-modal-ai-diff="hard">困难</button>
            </div>
          </div>
          <div class="mode-panel-actions">
            <button id="btn-start-ai" type="button" class="k-btn k-btn-primary">开始人机对战</button>
          </div>
        </section>

        <section class="mode-panel" aria-label="本地双屏对战">
          <h3>本地双屏对战</h3>
          <p>双方各占一个独立浏览器窗口（如双屏或左右分屏），操作通过本地频道实时同步。</p>
          <div>
            <div class="mode-option-label">本窗口执掌阵营</div>
            <div class="mode-option-row">
              <button type="button" class="mode-chip ${ui.modalDualSeat === 'octopus' ? 'active' : ''}" data-modal-dual-seat="octopus">本窗执章鱼</button>
              <button type="button" class="mode-chip ${ui.modalDualSeat === 'shark' ? 'active' : ''}" data-modal-dual-seat="shark">本窗执鲨鱼</button>
            </div>
          </div>
          <div class="mode-warning">
            <strong>同浏览器同步提示：</strong>双屏同步仅限<strong>同一浏览器的普通窗口</strong>之间生效；跨不同浏览器或无痕/隐私模式窗口无法互通。
          </div>
          ${session.peerBlockedUrl ? `<div class="mode-warning">自动弹窗被拦截，可 <a id="peer-fallback-link" href="${esc(session.peerBlockedUrl)}" target="_blank" rel="noopener" style="color:#9de0c2;text-decoration:underline">点击此处打开${peerLabel}窗口</a>。</div>` : ''}
          <div class="mode-panel-actions">
            <button id="btn-start-dual" type="button" class="k-btn k-btn-primary">开启双屏并弹出${peerLabel}窗口</button>
          </div>
        </section>
      </div>
    </div>
  `;

  modal.querySelectorAll('[data-modal-ai-seat]').forEach(btn => {
    btn.addEventListener('click', () => {
      ui.modalAiSeat = btn.dataset.modalAiSeat;
      renderModeModal();
    });
  });
  modal.querySelectorAll('[data-modal-ai-diff]').forEach(btn => {
    btn.addEventListener('click', () => {
      ui.modalAiDiff = btn.dataset.modalAiDiff;
      renderModeModal();
    });
  });
  modal.querySelectorAll('[data-modal-dual-seat]').forEach(btn => {
    btn.addEventListener('click', () => {
      ui.modalDualSeat = btn.dataset.modalDualSeat;
      renderModeModal();
    });
  });

  const clearBtn = $('btn-clear-locked-save');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      saveStore?.clear?.();
      ui.lockedSaveReason = null;
      ui.toast = '已清除旧版存档并解锁当前种子槽位。';
      renderModeModal();
    });
  }

  const cancelBtn = $('btn-mode-cancel');
  if (cancelBtn) {
    cancelBtn.addEventListener('click', () => {
      ui.modeModalOpen = false;
      renderAll();
    });
  }

  $('btn-start-ai').addEventListener('click', () => {
    initGame(currentSeed, {
      forceFresh: true,
      mode: 'ai',
      seat: ui.modalAiSeat,
      difficulty: ui.modalAiDiff,
    });
    ui.toast = `已开启单人人机（我方${ui.modalAiSeat === 'octopus' ? '章鱼' : '鲨鱼'} · ${DIFF_LABEL[ui.modalAiDiff] || '标准'}AI）`;
    renderAll();
  });

  $('btn-start-dual').addEventListener('click', () => {
    const room = `kelp-local-s${currentSeed}-${Math.random().toString(36).slice(2, 7)}`;
    initGame(currentSeed, {
      forceFresh: true,
      mode: 'dual',
      seat: ui.modalDualSeat,
      room,
    });
    openPeerWindow(otherRole(ui.modalDualSeat));
    renderAll();
  });
}

// ---------- 总渲染 ----------
function renderAll() {
  hideInspector();
  const iv = app.view();
  renderHud(iv);
  renderBoard(iv);
  renderMarketsAndStatus(iv);
  renderActionStrip(iv);
  renderCockpit(iv);
  renderDuel(iv);
  renderPileModal(iv);
  renderModeModal();
}

// ---------- 顶栏事件与键盘快捷键 ----------
function startFreshSeed() {
  const nextSeed = Math.floor(Math.random() * 900000) + 1000;
  if (debugController?.isActive()) {
    debugController.resetSeed(nextSeed);
    return;
  }
  if (session.mode === 'dual' && localSync) {
    const syncRes = localSync.resetBase({ kind: 'seed', seed: nextSeed });
    if (syncRes?.ok) {
      replaceStateFromRemote(syncRes.state, { reason: 'reset', rev: syncRes.rev, room: session.room });
      ui.toast = `已使用 Seed ${nextSeed} 重置本地双屏对局！`;
      renderAll();
    }
    return;
  }
  if (session.mode === 'ai') {
    initGame(nextSeed, {
      forceFresh: true,
      mode: 'ai',
      seat: ui.seat,
      difficulty: session.difficulty || 'normal',
    });
    ui.toast = `已使用 Seed ${nextSeed} 开启全新人机对局！`;
    renderAll();
    return;
  }
  initGame(nextSeed, { openModal: true });
  renderAll();
}

$('btn-new-game').addEventListener('click', startFreshSeed);
$('btn-mode-switch')?.addEventListener('click', () => {
  if (DEBUG_MODE) return;
  ui.modeModalOpen = true;
  renderModeModal();
});
$('btn-open-peer')?.addEventListener('click', () => {
  if (session.mode === 'dual') openPeerWindow();
});
document.querySelectorAll('[data-board-atmo-btn]').forEach(btn => {
  btn.addEventListener('click', () => {
    ui.boardAtmo = btn.dataset.boardAtmoBtn;
    renderBoard(app.view());
  });
});
$('duel-fan-dock').addEventListener('click', () => {
  if (ui.modeModalOpen) return;
  ui.duelOpen = true;
  renderDuel(app.view());
});
bindKeyboardActivation($('duel-fan-dock'), () => {
  if (ui.modeModalOpen) return;
  ui.duelOpen = true;
  renderDuel(app.view());
});

$('btn-motion').addEventListener('click', e => {
  ui.reduceMotion = !ui.reduceMotion;
  document.body.classList.toggle('reduce-motion', ui.reduceMotion);
  e.currentTarget.setAttribute('aria-pressed', String(ui.reduceMotion));
  e.currentTarget.textContent = ui.reduceMotion ? '动效关' : '动效';
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (ui.modeModalOpen) {
      if (session.mode) {
        ui.modeModalOpen = false;
        renderAll();
      }
      return;
    }
    if (ui.pileModal) { ui.pileModal = null; renderPileModal(); return; }
    if (ui.duelOpen) { ui.duelOpen = false; renderDuel(app.view()); return; }
    if (ui.aiBusy) return;
    if (app.view().selection) { app.cancel(); resetTransientUi(); renderAll(); return; }
    if (ui.draft || ui.routePickerDestNodeId || ui.pendingCardSkillId || ui.selectedDieId) {
      resetTransientUi();
      renderAll();
    }
  }
});

renderAll();

if (DEBUG_MODE) {
  (async () => {
    try {
      const mod = await import('./debug-panel.js');
      debugController = mod.mountDebugPanel({
        getSeed: () => currentSeed,
        getSeat: () => ui.seat,
        getSnapshot: () => app.snapshot(),
        replaceState: replaceStateFromDebug,
        setToast: (msg) => { ui.toast = msg; },
      });
      renderAll();
    } catch (_) {
      // Option A 打包产物不含 debug-panel.js，访问 ?debug=1 时静默降级且零报错。
    }
  })();
}
