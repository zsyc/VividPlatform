import { applyCommand, createGame, getView } from '../engine/kelp-engine.js';

// 本地单机/双屏续玩存档封装：严禁用于跨设备安全边界（完整 state 含双方秘密）。
export const SAVE_FORMAT = 'kelp-local-save-2';
export const SAVE_CONTRACT = 'graph-28-ai';
export const LEGACY_SAVE_FORMAT = 'kelp-local-save-1';
export const LEGACY_SAVE_CONTRACT = 'graph-27';

const VALID_ROLES = new Set(['octopus', 'shark']);
const VALID_MODES = new Set(['ai', 'dual']);
const VALID_DIFFICULTIES = new Set(['easy', 'normal', 'hard']);

const isPlainObject = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
const validRole = (role) => VALID_ROLES.has(role);
const otherRole = (role) => (role === 'octopus' ? 'shark' : 'octopus');

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function normalizeSaveMeta(role, meta = {}) {
  if (!validRole(role)) throw new Error(`存档视角角色无效：${role}`);
  if (meta !== undefined && !isPlainObject(meta)) {
    throw new Error('存档元数据必须为对象');
  }
  const mode = meta.mode ?? 'ai';
  if (!VALID_MODES.has(mode)) {
    throw new Error(`存档模式无效：${mode}（仅允许 ai / dual）`);
  }
  const seat = meta.seat ?? role;
  if (seat !== role) {
    throw new Error(`存档视角冲突：role=${role} 与 seat=${seat} 不一致`);
  }

  let difficulty = null;
  let room = null;
  let aiRngState = null;
  let aiMemory = null;

  if (mode === 'ai') {
    difficulty = meta.difficulty ?? 'normal';
    if (!VALID_DIFFICULTIES.has(difficulty)) {
      throw new Error(`人机存档难度无效：${difficulty}`);
    }
    if (meta.room !== undefined && meta.room !== null) {
      throw new Error('人机存档不得绑定双屏 room');
    }
    if (meta.aiRngState !== undefined && meta.aiRngState !== null) {
      if (!Number.isInteger(meta.aiRngState) || meta.aiRngState < 0 || meta.aiRngState > 0xffffffff) {
        throw new Error('存档 aiRngState 无效');
      }
      aiRngState = meta.aiRngState >>> 0;
    }
    if (meta.aiMemory !== undefined && meta.aiMemory !== null) {
      if (!isPlainObject(meta.aiMemory) || meta.aiMemory.role !== otherRole(seat)) {
        throw new Error('存档 aiMemory 视角不匹配或格式无效');
      }
      aiMemory = structuredClone(meta.aiMemory);
    }
  } else {
    difficulty = null;
    if (meta.room !== undefined && meta.room !== null) {
      if (typeof meta.room !== 'string' || !meta.room.trim()) {
        throw new Error('双屏存档 room 无效');
      }
      room = meta.room.trim();
    }
    if (meta.aiRngState !== undefined && meta.aiRngState !== null) {
      throw new Error('双屏存档不得携带 aiRngState');
    }
    if (meta.aiMemory !== undefined && meta.aiMemory !== null) {
      throw new Error('双屏存档不得携带 aiMemory');
    }
  }

  return { mode, seat, difficulty, room, aiRngState, aiMemory };
}

function replayAndVerifyState(rawState, seat) {
  if (!isPlainObject(rawState) || !Number.isInteger(rawState.seed) || !Array.isArray(rawState.history)) {
    throw new Error('存档状态缺少有效的 seed 或 history');
  }
  let cur = createGame(rawState.seed);
  if (rawState.version !== cur.version) {
    throw new Error(`旧版存档引擎版本不兼容（预期 ${cur.version}，收到 ${rawState.version}），请清除旧档并新开局`);
  }
  for (const step of rawState.history) {
    if (!isPlainObject(step) || !isPlainObject(step.command)) {
      throw new Error('存档历史记录损坏');
    }
    const { state: next, events } = applyCommand(cur, step.command);
    const rejected = events.find((e) => e.type === 'COMMAND_REJECTED');
    if (rejected) {
      throw new Error(`存档历史重放被拒绝：${rejected.reason || step.command.type}`);
    }
    cur = next;
  }
  if (canonical(cur) !== canonical(rawState)) {
    throw new Error('存档校验和与历史重放结果不一致，拒绝加载');
  }
  getView(cur, seat);
  return cur;
}

export function encodeSave(state, role, meta = {}) {
  const normalized = normalizeSaveMeta(role, meta);
  if (!isPlainObject(state) || !Number.isInteger(state.seed) || !Array.isArray(state.history)) {
    throw new Error('无法编码无效的游戏状态');
  }
  return JSON.stringify({
    format: SAVE_FORMAT,
    contract: SAVE_CONTRACT,
    role: normalized.seat,
    mode: normalized.mode,
    seat: normalized.seat,
    difficulty: normalized.difficulty,
    room: normalized.room,
    aiRngState: normalized.aiRngState,
    aiMemory: normalized.aiMemory,
    state,
  });
}

export function decodeSave(text) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('存档内容为空或非文本');
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`存档 JSON 解析失败：${err.message}`);
  }
  if (!isPlainObject(parsed)) {
    throw new Error('存档根节点必须为对象');
  }
  if (parsed.format === LEGACY_SAVE_FORMAT) {
    throw new Error('旧版存档格式（kelp-local-save-1 / graph-27 热座存档）已停止兼容，请新开局');
  }
  if (parsed.format !== SAVE_FORMAT) {
    throw new Error(`未知存档格式：${parsed.format}`);
  }
  if (parsed.contract === LEGACY_SAVE_CONTRACT || parsed.contract === 'graph-24') {
    throw new Error(`旧版存档契约（${parsed.contract}）已停止兼容，请新开局`);
  }
  if (parsed.contract !== SAVE_CONTRACT) {
    throw new Error(`不支持的存档契约：${parsed.contract}`);
  }

  const normalized = normalizeSaveMeta(parsed.seat ?? parsed.role, {
    mode: parsed.mode,
    seat: parsed.seat ?? parsed.role,
    difficulty: parsed.difficulty,
    room: parsed.room,
    aiRngState: parsed.aiRngState,
    aiMemory: parsed.aiMemory,
  });

  const verifiedState = replayAndVerifyState(parsed.state, normalized.seat);
  return {
    format: SAVE_FORMAT,
    contract: SAVE_CONTRACT,
    role: normalized.seat,
    mode: normalized.mode,
    seat: normalized.seat,
    difficulty: normalized.difficulty,
    room: normalized.room,
    aiRngState: normalized.aiRngState,
    aiMemory: normalized.aiMemory,
    state: verifiedState,
  };
}

export function createSaveStore(storage, seed) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error('存档 seed 无效');
  }
  const key = `kelp-local-save-1-seed-${seed}`;
  let loaded = false;
  let locked = false;
  let lockReason = null;
  let last = null;

  function lockWith(message) {
    locked = true;
    loaded = true;
    lockReason = message;
  }

  function verify() {
    if (locked) {
      throw new Error(`存档已锁定（${lockReason || '原档未覆盖'}）`);
    }
    if (!loaded) {
      throw new Error('存档未验证或已锁定，原档未覆盖');
    }
    const currentRaw = storage?.getItem?.(key) ?? null;
    if (currentRaw !== last) {
      lockWith('存档已被其他页面修改，原档未覆盖');
      throw new Error('存档已被其他页面修改，已锁定且原档未覆盖');
    }
  }

  function load() {
    const raw = storage?.getItem?.(key) ?? null;
    loaded = true;
    last = raw;
    if (raw === null) return null;
    try {
      const decoded = decodeSave(raw);
      if (decoded.state.seed !== seed) {
        throw new Error(`存档 seed=${decoded.state.seed} 与当前种子 ${seed} 不匹配`);
      }
      return decoded;
    } catch (err) {
      lockWith(err.message);
      throw err;
    }
  }

  function save(state, role, meta = {}) {
    verify();
    if (!isPlainObject(state) || state.seed !== seed) {
      throw new Error(`无法保存到 seed=${seed} 槽位：状态 seed 不匹配`);
    }
    const text = encodeSave(state, role, meta);
    if (text === last) return text;
    storage?.setItem?.(key, text);
    last = text;
    return text;
  }

  function importSave(raw) {
    verify();
    const decoded = decodeSave(raw);
    if (decoded.state.seed !== seed) {
      throw new Error(`无法导入到 seed=${seed} 槽位：存档 seed 不匹配`);
    }
    storage?.setItem?.(key, raw);
    last = raw;
    return decoded;
  }

  function clear() {
    storage?.removeItem?.(key);
    loaded = true;
    locked = false;
    lockReason = null;
    last = null;
  }

  return {
    key,
    load,
    save,
    import: importSave,
    clear,
    isLocked: () => locked,
    getLockReason: () => lockReason,
  };
}
