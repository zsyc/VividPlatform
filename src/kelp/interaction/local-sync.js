import { applyCommand, createGame, PUBLIC_COMMAND_TYPES } from '../engine/kelp-engine.js';
import { checkStateInvariants } from '../engine/invariants.js';

export const LOCAL_SYNC_CHANNEL_PREFIX = 'kelp-local-sync-v1:';
export const ALLOWED_ENVELOPE_KEYS = Object.freeze([
  'type',
  'senderId',
  'epochSeq',
  'epochSender',
  'base',
  'history',
  'rev',
]);

const ALLOWED_MESSAGE_TYPES = new Set(['HELLO', 'SYNC_STATE']);
const FORBIDDEN_COMMAND_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'state',
  'rng',
  'blocks',
  'reserve',
  'bag',
  'deck',
  'draw',
  'supply',
  'secret',
]);
const ALLOWED_SEED_BASE_KEYS = new Set(['kind', 'seed']);

export function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isUint32(value) {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

function assertSafeObjectTree(node, path = 'root', depth = 0) {
  if (depth > 24) throw new Error(`${path} 嵌套过深`);
  if (node === null || typeof node === 'string' || typeof node === 'boolean') return;
  if (typeof node === 'number') {
    if (!Number.isFinite(node)) throw new Error(`${path} 包含非法数字`);
    return;
  }
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      assertSafeObjectTree(node[i], `${path}[${i}]`, depth + 1);
    }
    return;
  }
  if (!isPlainObject(node)) throw new Error(`${path} 包含非纯对象值`);
  for (const key of Object.keys(node)) {
    if (FORBIDDEN_COMMAND_KEYS.has(key)) {
      throw new Error(`${path} 包含禁止通过同步通道传输的字段：${key}`);
    }
    assertSafeObjectTree(node[key], `${path}.${key}`, depth + 1);
  }
}

export function normalizeSeedBase(base) {
  if (!isPlainObject(base)) throw new TypeError('同步 base 必须是纯对象');
  for (const key of Object.keys(base)) {
    if (!ALLOWED_SEED_BASE_KEYS.has(key)) {
      throw new Error(`生产同步 base 包含非法字段：${key}`);
    }
  }
  if (!isUint32(base.seed)) {
    throw new TypeError(`同步 base.seed 必须为 uint32：${base.seed}`);
  }
  if (base.kind !== 'seed') {
    throw new Error(`生产同步只允许 kind=seed，收到：${base.kind}`);
  }
  return { kind: 'seed', seed: base.seed >>> 0 };
}

export function buildSeedInitialState(base) {
  const normalized = normalizeSeedBase(base);
  return {
    base: normalized,
    state: createGame(normalized.seed),
  };
}

export function normalizeCommand(cmd, { stripUiMeta = true } = {}) {
  if (!isPlainObject(cmd)) throw new TypeError('历史命令必须是纯对象');
  if (typeof cmd.type !== 'string' || !PUBLIC_COMMAND_TYPES.has(cmd.type)) {
    throw new Error(`历史命令类型非法：${cmd?.type}`);
  }
  const cleaned = {};
  for (const key of Object.keys(cmd)) {
    if (stripUiMeta && (key === 'requires' || key === 'label')) continue;
    if (!stripUiMeta && key === 'requires') {
      throw new Error('同步通道命令不得携带 UI 模板字段：requires');
    }
    cleaned[key] = cmd[key];
  }
  assertSafeObjectTree(cleaned, 'command', 0);
  return JSON.parse(JSON.stringify(cleaned));
}

export function replaySyncPayloadWith(buildInitialStateFn, base, history = []) {
  if (!Array.isArray(history)) throw new TypeError('同步 history 必须是数组');
  const { base: normalizedBase, state: initialState } = buildInitialStateFn(base);
  const normalizedHistory = history.map((cmd) => normalizeCommand(cmd, { stripUiMeta: true }));
  let state = initialState;
  for (let i = 0; i < normalizedHistory.length; i += 1) {
    const cmd = normalizedHistory[i];
    const result = applyCommand(state, cmd);
    const rejected = result.events?.find((e) => e.type === 'COMMAND_REJECTED');
    if (rejected) {
      throw new Error(`重放第 ${i + 1} 条命令 (${cmd.type}) 被拒：${rejected.reason ?? ''}`);
    }
    state = result.state;
  }
  const inv = checkStateInvariants(state);
  if (!inv.ok) {
    const summary = inv.violations.map((v) => `[${v.code}] ${v.message}`).join('; ');
    throw new Error(`重放后状态守恒失败：${summary}`);
  }
  return {
    ok: true,
    base: normalizedBase,
    history: normalizedHistory,
    state,
  };
}

export function replayLocalSyncPayload(base, history = []) {
  return replaySyncPayloadWith(buildSeedInitialState, base, history);
}

export function validateSyncEnvelopeWith(raw, normalizeBaseFn = normalizeSeedBase) {
  if (!isPlainObject(raw)) {
    throw new Error('同步信封必须是纯对象');
  }
  const keys = Object.keys(raw);
  for (const key of keys) {
    if (!ALLOWED_ENVELOPE_KEYS.includes(key)) {
      throw new Error(`同步信封包含未允许字段：${key}`);
    }
  }
  if (keys.length !== ALLOWED_ENVELOPE_KEYS.length) {
    throw new Error('同步信封缺少必填字段');
  }
  if (!ALLOWED_MESSAGE_TYPES.has(raw.type)) {
    throw new Error(`未知同步消息类型：${raw.type}`);
  }
  if (typeof raw.senderId !== 'string' || !raw.senderId || raw.senderId.length > 128) {
    throw new Error('同步信封 senderId 非法');
  }
  if (!Number.isInteger(raw.epochSeq) || raw.epochSeq < 0) {
    throw new Error(`同步信封 epochSeq 非法：${raw.epochSeq}`);
  }
  if (typeof raw.epochSender !== 'string' || !raw.epochSender || raw.epochSender.length > 128) {
    throw new Error('同步信封 epochSender 非法');
  }
  if (!Number.isInteger(raw.rev) || raw.rev < 0) {
    throw new Error(`同步信封 rev 非法：${raw.rev}`);
  }
  const base = normalizeBaseFn(raw.base);
  if (!Array.isArray(raw.history)) {
    throw new Error('同步信封 history 必须是数组');
  }
  if (raw.history.length !== raw.rev) {
    throw new Error(`同步信封 rev (${raw.rev}) 与 history 长度 (${raw.history.length}) 不一致`);
  }
  const history = raw.history.map((cmd) => normalizeCommand(cmd, { stripUiMeta: false }));
  return {
    type: raw.type,
    senderId: raw.senderId,
    epochSeq: raw.epochSeq,
    epochSender: raw.epochSender,
    base,
    history,
    rev: raw.rev,
  };
}

export function validateLocalSyncEnvelope(raw) {
  return validateSyncEnvelopeWith(raw, normalizeSeedBase);
}

function defaultBaseKey(base) {
  return base.kind === 'seed'
    ? `seed:${base.seed}`
    : `fixture:${base.fixtureId}:${base.seed}`;
}

function stableHistoryKey(history) {
  return JSON.stringify(history);
}

/**
 * 比较本地与远端同步优先级：
 *  > 0：本地领先/胜出
 *  < 0：远端领先/胜出
 *  === 0：状态与历史完全一致
 */
export function compareSyncRecords(local, remote, baseKeyFn = defaultBaseKey) {
  if (local.epochSeq !== remote.epochSeq) {
    return local.epochSeq > remote.epochSeq ? 1 : -1;
  }
  if (local.epochSeq > 0 && local.epochSender !== remote.epochSender) {
    return local.epochSender < remote.epochSender ? 1 : -1;
  }
  const localBaseKey = baseKeyFn(local.base);
  const remoteBaseKey = baseKeyFn(remote.base);
  if (localBaseKey !== remoteBaseKey) {
    if (local.rev !== remote.rev) {
      return local.rev > remote.rev ? 1 : -1;
    }
    if (local.senderId !== remote.senderId) {
      return local.senderId < remote.senderId ? 1 : -1;
    }
    return 0;
  }
  if (local.rev !== remote.rev) {
    return local.rev > remote.rev ? 1 : -1;
  }
  if (stableHistoryKey(local.history) === stableHistoryKey(remote.history)) {
    return 0;
  }
  if (local.senderId !== remote.senderId) {
    return local.senderId < remote.senderId ? 1 : -1;
  }
  return 0;
}

function makeDefaultSenderId() {
  if (globalThis.crypto?.randomUUID) {
    return `tab-${globalThis.crypto.randomUUID().slice(0, 8)}`;
  }
  return `tab-${Math.random().toString(36).slice(2, 10)}`;
}

export function createSyncCore(options = {}) {
  const channelPrefix = options.channelPrefix ?? LOCAL_SYNC_CHANNEL_PREFIX;
  const normalizeBaseFn = options.normalizeBase ?? normalizeSeedBase;
  const buildInitialStateFn = options.buildInitialState ?? buildSeedInitialState;
  const baseKeyFn = options.baseKey ?? defaultBaseKey;

  const room = String(options.room ?? 'default').trim() || 'default';
  const senderId = String(options.senderId ?? makeDefaultSenderId());
  const channelName = `${channelPrefix}${room}`;
  const ChannelCtor = options.Channel ?? globalThis.BroadcastChannel ?? null;

  const initial = replaySyncPayloadWith(
    buildInitialStateFn,
    options.base ?? { kind: 'seed', seed: 17 },
    options.history ?? [],
  );
  let current = {
    senderId,
    epochSeq: Number.isInteger(options.epochSeq) && options.epochSeq >= 0 ? options.epochSeq : 0,
    epochSender: String(options.epochSender ?? senderId),
    base: initial.base,
    history: initial.history,
    rev: initial.history.length,
    state: initial.state,
  };

  let channel = null;
  let closed = false;
  let sentCount = 0;
  let receivedCount = 0;
  let adoptedCount = 0;
  let rejectedCount = 0;
  const knownPeers = new Set();
  const replyDedup = new Map();

  function buildEnvelope(type) {
    return {
      type,
      senderId,
      epochSeq: current.epochSeq,
      epochSender: current.epochSender,
      base: current.base,
      history: current.history,
      rev: current.rev,
    };
  }

  function post(type) {
    if (closed || !channel) return false;
    channel.postMessage(buildEnvelope(type));
    sentCount += 1;
    return true;
  }

  function sendBoundedSyncReply(peerId, reasonKey) {
    const localDigest = `${current.epochSeq}:${current.epochSender}:${baseKeyFn(current.base)}:${current.rev}:${stableHistoryKey(current.history)}`;
    const dedupKey = `${peerId}|${reasonKey}`;
    if (replyDedup.get(dedupKey) === localDigest) return false;
    replyDedup.set(dedupKey, localDigest);
    if (replyDedup.size > 256) {
      const oldest = replyDedup.keys().next().value;
      if (oldest !== undefined) replyDedup.delete(oldest);
    }
    return post('SYNC_STATE');
  }

  function handleMessage(event) {
    if (closed) return;
    const raw = event?.data ?? event;
    let msg;
    try {
      msg = validateSyncEnvelopeWith(raw, normalizeBaseFn);
    } catch (err) {
      rejectedCount += 1;
      options.onRejected?.(err, raw);
      return;
    }
    if (msg.senderId === senderId) return;
    receivedCount += 1;
    knownPeers.add(msg.senderId);

    const cmp = compareSyncRecords(current, msg, baseKeyFn);
    if (cmp < 0) {
      let replayed;
      try {
        replayed = replaySyncPayloadWith(buildInitialStateFn, msg.base, msg.history);
      } catch (err) {
        rejectedCount += 1;
        options.onRejected?.(err, msg);
        return;
      }
      current = {
        senderId,
        epochSeq: msg.epochSeq,
        epochSender: msg.epochSender,
        base: replayed.base,
        history: replayed.history,
        rev: msg.rev,
        state: replayed.state,
      };
      replyDedup.clear();
      adoptedCount += 1;
      options.onSync?.({
        source: 'remote',
        remoteSenderId: msg.senderId,
        state: current.state,
        base: current.base,
        history: current.history,
        rev: current.rev,
        epochSeq: current.epochSeq,
        epochSender: current.epochSender,
      });
      return;
    }

    if (cmp > 0) {
      const remoteDigest = `${msg.epochSeq}:${msg.epochSender}:${baseKeyFn(msg.base)}:${msg.rev}:${stableHistoryKey(msg.history)}`;
      sendBoundedSyncReply(msg.senderId, `${msg.type}:${remoteDigest}`);
    }
  }

  function start() {
    if (closed) throw new Error('同步实例已关闭，无法重启');
    if (channel) return;
    if (!ChannelCtor) {
      throw new Error('当前运行环境不支持 BroadcastChannel');
    }
    channel = new ChannelCtor(channelName);
    channel.addEventListener?.('message', handleMessage);
    if (!channel.addEventListener) {
      channel.onmessage = handleMessage;
    }
    post('HELLO');
  }

  function close() {
    if (closed) return;
    closed = true;
    if (channel) {
      channel.removeEventListener?.('message', handleMessage);
      if (channel.onmessage === handleMessage) channel.onmessage = null;
      channel.close?.();
      channel = null;
    }
  }

  function commitCommand(cmd) {
    let cleanCmd;
    try {
      cleanCmd = normalizeCommand(cmd);
    } catch (err) {
      return { ok: false, error: err, state: current.state };
    }
    const result = applyCommand(current.state, cleanCmd);
    const rejected = result.events?.find((e) => e.type === 'COMMAND_REJECTED');
    if (rejected) {
      return { ok: false, error: new Error(rejected.reason ?? '命令被拒绝'), events: result.events, state: current.state };
    }
    const inv = checkStateInvariants(result.state);
    if (!inv.ok) {
      const summary = inv.violations.map((v) => `[${v.code}] ${v.message}`).join('; ');
      return { ok: false, error: new Error(`命令执行后违反状态守恒：${summary}`), state: current.state };
    }
    current = {
      ...current,
      history: [...current.history, cleanCmd],
      rev: current.rev + 1,
      state: result.state,
    };
    replyDedup.clear();
    post('SYNC_STATE');
    return {
      ok: true,
      state: current.state,
      base: current.base,
      history: current.history,
      rev: current.rev,
      epochSeq: current.epochSeq,
      events: result.events,
    };
  }

  function resetBase(nextBase) {
    const built = buildInitialStateFn(nextBase);
    current = {
      senderId,
      epochSeq: current.epochSeq + 1,
      epochSender: senderId,
      base: built.base,
      history: [],
      rev: 0,
      state: built.state,
    };
    replyDedup.clear();
    post('SYNC_STATE');
    return {
      ok: true,
      state: current.state,
      base: current.base,
      history: current.history,
      rev: current.rev,
      epochSeq: current.epochSeq,
      epochSender: current.epochSender,
    };
  }

  function getSnapshot() {
    return {
      room,
      channelName,
      senderId,
      epochSeq: current.epochSeq,
      epochSender: current.epochSender,
      base: JSON.parse(JSON.stringify(current.base)),
      history: JSON.parse(JSON.stringify(current.history)),
      rev: current.rev,
      state: current.state,
    };
  }

  return {
    room,
    channelName,
    senderId,
    start,
    close,
    destroy: close,
    sendHello: () => post('HELLO'),
    commitCommand,
    resetBase,
    getSnapshot,
    stats: () => ({
      sentCount,
      receivedCount,
      adoptedCount,
      rejectedCount,
      peerIds: [...knownPeers],
      rev: current.rev,
      epochSeq: current.epochSeq,
      epochSender: current.epochSender,
    }),
  };
}

export function createLocalSync(options = {}) {
  return createSyncCore({
    ...options,
    channelPrefix: LOCAL_SYNC_CHANNEL_PREFIX,
    normalizeBase: normalizeSeedBase,
    buildInitialState: buildSeedInitialState,
  });
}
