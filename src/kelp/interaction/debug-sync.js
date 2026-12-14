import { createGame } from '../engine/kelp-engine.js';
import { buildDebugFixture, resolveDebugFixtureId } from '../engine/debug-fixtures.js';
import {
  ALLOWED_ENVELOPE_KEYS,
  isPlainObject,
  isUint32,
  normalizeCommand,
  replaySyncPayloadWith,
  validateSyncEnvelopeWith,
  compareSyncRecords,
  createSyncCore,
} from './local-sync.js';

export const SYNC_CHANNEL_PREFIX = 'kelp-debug-sync-v1:';
export { ALLOWED_ENVELOPE_KEYS, normalizeCommand, compareSyncRecords };

const ALLOWED_BASE_KEYS = new Set(['kind', 'seed', 'fixtureId']);

export function normalizeBase(base) {
  if (!isPlainObject(base)) throw new TypeError('同步 base 必须是纯对象');
  for (const key of Object.keys(base)) {
    if (!ALLOWED_BASE_KEYS.has(key)) {
      throw new Error(`同步 base 包含非法字段：${key}`);
    }
  }
  if (!isUint32(base.seed)) {
    throw new TypeError(`同步 base.seed 必须为 uint32：${base.seed}`);
  }
  if (base.kind === 'seed') {
    if (base.fixtureId !== undefined) {
      throw new Error('kind=seed 时不得附加 fixtureId');
    }
    return { kind: 'seed', seed: base.seed >>> 0 };
  }
  if (base.kind === 'fixture') {
    const resolved = resolveDebugFixtureId(base.fixtureId);
    if (!resolved) {
      throw new Error(`未知的同步 fixtureId：${base.fixtureId}`);
    }
    return { kind: 'fixture', fixtureId: resolved, seed: base.seed >>> 0 };
  }
  throw new Error(`未知的同步 base.kind：${base.kind}`);
}

export function buildInitialStateFromBase(base) {
  const normalized = normalizeBase(base);
  const state = normalized.kind === 'seed'
    ? createGame(normalized.seed)
    : buildDebugFixture(normalized.fixtureId, normalized.seed);
  return { base: normalized, state };
}

export function replaySyncPayload(base, history = []) {
  return replaySyncPayloadWith(buildInitialStateFromBase, base, history);
}

export function validateSyncEnvelope(raw) {
  return validateSyncEnvelopeWith(raw, normalizeBase);
}

export function createDebugSync(options = {}) {
  return createSyncCore({
    ...options,
    channelPrefix: SYNC_CHANNEL_PREFIX,
    normalizeBase,
    buildInitialState: buildInitialStateFromBase,
  });
}
