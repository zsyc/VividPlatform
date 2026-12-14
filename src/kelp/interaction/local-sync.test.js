import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getView } from '../engine/kelp-engine.js';
import { checkStateInvariants } from '../engine/invariants.js';
import {
  ALLOWED_ENVELOPE_KEYS,
  LOCAL_SYNC_CHANNEL_PREFIX,
  replayLocalSyncPayload,
  validateLocalSyncEnvelope,
  createLocalSync,
} from './local-sync.js';

function createMockBroadcastHub() {
  const channels = new Map();
  const wireLog = [];
  let held = false;
  let pendingQueue = [];

  function dispatchEnvelope(name, source, msg) {
    const cloned = JSON.parse(JSON.stringify(msg));
    wireLog.push({ channelName: name, envelope: cloned });
    const peers = [...(channels.get(name) || [])];
    for (const target of peers) {
      if (target === source || target._closed) continue;
      target._deliver({ data: JSON.parse(JSON.stringify(cloned)) });
    }
  }

  class MockBroadcastChannel {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      this._listeners = new Set();
      this._closed = false;
      if (!channels.has(name)) channels.set(name, new Set());
      channels.get(name).add(this);
    }

    addEventListener(type, fn) {
      if (type === 'message') this._listeners.add(fn);
    }

    removeEventListener(type, fn) {
      if (type === 'message') this._listeners.delete(fn);
    }

    _deliver(ev) {
      this.onmessage?.(ev);
      for (const fn of [...this._listeners]) fn(ev);
    }

    postMessage(msg) {
      if (this._closed) throw new Error('MockBroadcastChannel closed');
      if (held) {
        pendingQueue.push({ name: this.name, source: this, msg: JSON.parse(JSON.stringify(msg)) });
        return;
      }
      dispatchEnvelope(this.name, this, msg);
    }

    close() {
      this._closed = true;
      channels.get(this.name)?.delete(this);
    }
  }

  return {
    Channel: MockBroadcastChannel,
    wireLog,
    hold() { held = true; },
    flush() {
      held = false;
      while (pendingQueue.length > 0) {
        const batch = pendingQueue.splice(0);
        for (const item of batch) dispatchEnvelope(item.name, item.source, item.msg);
      }
    },
  };
}

function assertCleanWireLogs(wireLog) {
  const forbidden = new Set(['state', 'rng', 'blocks', 'reserve', 'bag', 'deck', 'draw', 'supply', 'secret', 'requires', 'fixtureId']);
  function walk(node, path) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach((child, i) => walk(child, `${path}[${i}]`));
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      assert.equal(forbidden.has(k), false, `禁止在线路上泄漏字段: ${path}.${k}`);
      walk(v, `${path}.${k}`);
    }
  }
  for (const item of wireLog) {
    assert.deepEqual(Object.keys(item.envelope).sort(), [...ALLOWED_ENVELOPE_KEYS].sort());
    walk(item.envelope.base, 'base');
    walk(item.envelope.history, 'history');
  }
}

test('AI-05 纯净架构审计：local-sync.js 零 debug-* 与零 card-catalog 依赖', () => {
  const src = readFileSync(new URL('./local-sync.js', import.meta.url), 'utf8');
  assert.equal(/debug-/.test(src), false, 'local-sync.js 不得包含 debug-* 引用或标识');
  assert.equal(/card-catalog/.test(src), false, 'local-sync.js 不得引用 card-catalog');
});

test('AI-05 生产双屏同步：标准 seed 开局、并行布置与首回合操作零泄漏收敛', () => {
  const hub = createMockBroadcastHub();
  let octSyncs = 0;
  let shkSyncs = 0;

  const oct = createLocalSync({
    room: 'prod-room-1',
    senderId: 'win-oct',
    base: { kind: 'seed', seed: 17 },
    Channel: hub.Channel,
    onSync() { octSyncs += 1; },
  });
  const shk = createLocalSync({
    room: 'prod-room-1',
    senderId: 'win-shk',
    base: { kind: 'seed', seed: 17 },
    Channel: hub.Channel,
    onSync() { shkSyncs += 1; },
  });

  assert.equal(oct.channelName, `${LOCAL_SYNC_CHANNEL_PREFIX}prod-room-1`);
  oct.start();
  shk.start();

  const denCmd = getView(oct.getSnapshot().state, 'octopus').legalCommands.find((c) => c.type === 'SETUP_SHARK_DEN');
  assert.equal(oct.commitCommand(denCmd).ok, true);
  assert.equal(shkSyncs, 1);

  const placeCmd = getView(shk.getSnapshot().state, 'shark').legalCommands.find((c) => c.type === 'SETUP_AUTO_PLACE_BLOCKS');
  assert.equal(shk.commitCommand(placeCmd).ok, true);
  assert.equal(octSyncs, 1);

  assert.deepEqual(oct.getSnapshot().state, shk.getSnapshot().state);
  assert.equal(oct.getSnapshot().rev, 2);
  assert.equal(oct.getSnapshot().state.phase, 'octopus');
  assert.equal(checkStateInvariants(oct.getSnapshot().state).ok, true);
  assertCleanWireLogs(hub.wireLog);
});

test('AI-05 后入补追与重开同步：HELLO 追赶与并发冲突确定性收敛', () => {
  const hub = createMockBroadcastHub();
  const host = createLocalSync({
    room: 'late-prod',
    senderId: 'win-a',
    base: { kind: 'seed', seed: 17 },
    Channel: hub.Channel,
  });
  host.start();
  host.resetBase({ kind: 'seed', seed: 42 });
  const denCmd = getView(host.getSnapshot().state, 'octopus').legalCommands.find((c) => c.type === 'SETUP_SHARK_DEN');
  assert.equal(host.commitCommand(denCmd).ok, true);

  const peer = createLocalSync({
    room: 'late-prod',
    senderId: 'win-b',
    base: { kind: 'seed', seed: 9 },
    Channel: hub.Channel,
  });
  peer.start();

  assert.equal(peer.getSnapshot().epochSeq, 1);
  assert.equal(peer.getSnapshot().base.seed, 42);
  assert.equal(peer.getSnapshot().rev, 1);
  assert.deepEqual(peer.getSnapshot().state, host.getSnapshot().state);

  hub.hold();
  const autoCmd = getView(peer.getSnapshot().state, 'shark').legalCommands.find((c) => c.type === 'SETUP_AUTO_PLACE_BLOCKS');
  assert.equal(peer.commitCommand(autoCmd).ok, true);
  const denCmd2 = getView(host.getSnapshot().state, 'octopus').legalCommands.find((c) => c.type === 'SETUP_SHARK_DEN');
  assert.ok(!denCmd2);
  hub.flush();
  assert.deepEqual(host.getSnapshot().state, peer.getSnapshot().state);
  assertCleanWireLogs(hub.wireLog);
});

test('AI-05 生产通道 Fail-closed 防护：拒绝 fixture、state 注入、requires 与非法命令', () => {
  const hub = createMockBroadcastHub();
  const errors = [];
  const victim = createLocalSync({
    room: 'prod-tamper',
    senderId: 'win-victim',
    base: { kind: 'seed', seed: 17 },
    Channel: hub.Channel,
    onRejected(err) { errors.push(err?.message || String(err)); },
  });
  victim.start();
  const before = victim.getSnapshot().state;

  const evil = new hub.Channel(`${LOCAL_SYNC_CHANNEL_PREFIX}prod-tamper`);
  const badPackets = [
    {
      type: 'SYNC_STATE', senderId: 'win-evil', epochSeq: 5, epochSender: 'win-evil',
      base: { kind: 'fixture', fixtureId: 'fresh-setup', seed: 17 }, history: [], rev: 0,
    },
    {
      type: 'SYNC_STATE', senderId: 'win-evil', epochSeq: 5, epochSender: 'win-evil',
      base: { kind: 'seed', seed: 17 }, history: [], rev: 0, state: {},
    },
    {
      type: 'SYNC_STATE', senderId: 'win-evil', epochSeq: 5, epochSender: 'win-evil',
      base: { kind: 'seed', seed: 17 },
      history: [{ type: 'SETUP_SHARK_DEN', spaceId: 'cur-0', requires: {} }],
      rev: 1,
    },
    {
      type: 'SYNC_STATE', senderId: 'win-evil', epochSeq: 5, epochSender: 'win-evil',
      base: { kind: 'seed', seed: 17 },
      history: [{ type: 'SETUP_SHARK_DEN', spaceId: 'cur-2' }],
      rev: 1,
    },
  ];
  for (const pkt of badPackets) evil.postMessage(pkt);

  assert.equal(errors.length, badPackets.length);
  assert.equal(victim.stats().rejectedCount, badPackets.length);
  assert.deepEqual(victim.getSnapshot().state, before);
  assert.throws(() => validateLocalSyncEnvelope(badPackets[0]));
  assert.throws(() => replayLocalSyncPayload({ kind: 'fixture', fixtureId: 'fresh-setup', seed: 17 }, []));
});
