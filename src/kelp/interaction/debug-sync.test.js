import test from 'node:test';
import assert from 'node:assert/strict';
import { getView } from '../engine/kelp-engine.js';
import { checkStateInvariants } from '../engine/invariants.js';
import {
  ALLOWED_ENVELOPE_KEYS,
  SYNC_CHANNEL_PREFIX,
  replaySyncPayload,
  createDebugSync,
} from './debug-sync.js';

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
    hold() {
      held = true;
    },
    flush() {
      held = false;
      while (pendingQueue.length > 0) {
        const batch = pendingQueue.splice(0);
        for (const item of batch) {
          dispatchEnvelope(item.name, item.source, item.msg);
        }
      }
    },
  };
}

function assertCleanWireLogs(wireLog) {
  const forbiddenRecursiveKeys = new Set([
    'state',
    'rng',
    'blocks',
    'reserve',
    'bag',
    'deck',
    'draw',
    'supply',
    'secret',
    'requires',
  ]);
  function walk(node, path) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach((child, i) => walk(child, `${path}[${i}]`));
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      assert.equal(forbiddenRecursiveKeys.has(k), false, `禁止在线路上泄漏字段: ${path}.${k}`);
      walk(v, `${path}.${k}`);
    }
  }
  for (const item of wireLog) {
    const keys = Object.keys(item.envelope);
    assert.deepEqual(
      keys.sort(),
      [...ALLOWED_ENVELOPE_KEYS].sort(),
      `信封字段超出白名单: ${keys.join(',')}`,
    );
    walk(item.envelope.base, 'base');
    walk(item.envelope.history, 'history');
  }
}

test('双标签页同步 trap-keen-prompt：鲨鱼跳过敏锐 -> 章鱼结算陷阱，零隐私泄漏', () => {
  const hub = createMockBroadcastHub();
  const base = { kind: 'fixture', fixtureId: 'trap-keen-prompt', seed: 17 };
  let octSyncs = 0;
  let sharkSyncs = 0;

  const oct = createDebugSync({
    room: 'trap-room',
    senderId: 'tab-octopus',
    base,
    Channel: hub.Channel,
    onSync() { octSyncs += 1; },
  });
  const shark = createDebugSync({
    room: 'trap-room',
    senderId: 'tab-shark',
    base,
    Channel: hub.Channel,
    onSync() { sharkSyncs += 1; },
  });

  assert.equal(oct.channelName, `${SYNC_CHANNEL_PREFIX}trap-room`);
  oct.start();
  shark.start();

  const skipCmd = getView(shark.getSnapshot().state, 'shark').legalCommands.find(
    (c) => c.type === 'SHARK_SKIP_OBSERVANT',
  );
  assert.ok(skipCmd);
  const res1 = shark.commitCommand(skipCmd);
  assert.equal(res1.ok, true);
  assert.equal(octSyncs, 1);

  const trapCmd = getView(oct.getSnapshot().state, 'octopus').legalCommands.find(
    (c) => c.type === 'RESOLVE_TRAP',
  );
  assert.ok(trapCmd);
  const res2 = oct.commitCommand(trapCmd);
  assert.equal(res2.ok, true);
  assert.equal(sharkSyncs, 1);

  assert.deepEqual(shark.getSnapshot().state, oct.getSnapshot().state);
  assert.equal(shark.getSnapshot().rev, 2);
  assert.equal(checkStateInvariants(shark.getSnapshot().state).ok, true);
  assertCleanWireLogs(hub.wireLog);
});

test('双标签页同步 empty-market-energy：鲨鱼结束能量后储能清空、饥饿不变且切章鱼回合', () => {
  const hub = createMockBroadcastHub();
  const base = { kind: 'fixture', fixtureId: 'empty-market-energy', seed: 17 };
  const oct = createDebugSync({ room: 'empty-room', senderId: 'tab-oct', base, Channel: hub.Channel });
  const shark = createDebugSync({ room: 'empty-room', senderId: 'tab-shk', base, Channel: hub.Channel });
  oct.start();
  shark.start();

  const endCmd = getView(shark.getSnapshot().state, 'shark').legalCommands.find(
    (c) => c.type === 'END_SHARK_ENERGY',
  );
  const res = shark.commitCommand(endCmd);
  assert.equal(res.ok, true);

  const octSnap = oct.getSnapshot();
  assert.equal(octSnap.rev, 1);
  assert.equal(octSnap.state.phase, 'octopus');
  assert.equal(octSnap.state.shark.storedEnergy.length, 0);
  assert.equal(octSnap.state.shark.hunger.length, 0);
  assertCleanWireLogs(hub.wireLog);
});

test('HELLO 后入补追：后打开的标签页自动同步领先端的场景切换与累积历史', () => {
  const hub = createMockBroadcastHub();
  const host = createDebugSync({
    room: 'late-join',
    senderId: 'tab-host',
    base: { kind: 'seed', seed: 17 },
    Channel: hub.Channel,
  });
  host.start();
  host.resetBase({ kind: 'fixture', fixtureId: 'fresh-setup', seed: 17 });
  const denCmd = getView(host.getSnapshot().state, 'octopus').legalCommands.find(
    (c) => c.type === 'SETUP_SHARK_DEN',
  );
  const autoBlockCmd = getView(host.getSnapshot().state, 'shark').legalCommands.find(
    (c) => c.type === 'SETUP_AUTO_PLACE_BLOCKS',
  );
  assert.equal(host.commitCommand(denCmd).ok, true);
  assert.equal(host.commitCommand(autoBlockCmd).ok, true);
  assert.equal(host.commitCommand({ type: 'OCTOPUS_DISCARD_HIDE', role: 'octopus', cardUid: host.getSnapshot().state.octopus.hand[0].uid }).ok, true);

  const late = createDebugSync({
    room: 'late-join',
    senderId: 'tab-late',
    base: { kind: 'seed', seed: 99 },
    Channel: hub.Channel,
  });
  late.start();

  assert.equal(late.getSnapshot().epochSeq, 1);
  assert.equal(late.getSnapshot().rev, 3);
  assert.deepEqual(late.getSnapshot().base, host.getSnapshot().base);
  assert.deepEqual(late.getSnapshot().state, host.getSnapshot().state);
  assertCleanWireLogs(hub.wireLog);
});

test('并发同 rev 冲突仲裁：字典序较小 senderId 胜出、败方回滚收敛且零死循环回弹', () => {
  const hub = createMockBroadcastHub();
  const base = { kind: 'fixture', fixtureId: 'confrontation-duel', seed: 17 };
  const tabA = createDebugSync({ room: 'conflict', senderId: 'tab-a', base, Channel: hub.Channel });
  const tabB = createDebugSync({ room: 'conflict', senderId: 'tab-b', base, Channel: hub.Channel });
  tabA.start();
  tabB.start();

  const wireBefore = hub.wireLog.length;
  hub.hold();
  assert.equal(tabA.commitCommand({ type: 'CONFRONTATION_CHOICE', role: 'octopus', color: 'yellow' }).ok, true);
  assert.equal(tabB.commitCommand({ type: 'CONFRONTATION_CHOICE', role: 'shark', color: 'red' }).ok, true);
  hub.flush();

  const msgsDuringConflict = hub.wireLog.length - wireBefore;
  assert.ok(msgsDuringConflict <= 6, `冲突收敛消息数必须受控有界，实际 ${msgsDuringConflict}`);
  assert.deepEqual(tabB.getSnapshot().history, [{ type: 'CONFRONTATION_CHOICE', role: 'octopus', color: 'yellow' }]);
  assert.deepEqual(tabA.getSnapshot().state, tabB.getSnapshot().state);
  assert.equal(tabA.getSnapshot().rev, 1);
  assert.equal(tabB.getSnapshot().rev, 1);
  assertCleanWireLogs(hub.wireLog);
});

test('Fail-closed 防篡改：拦截越界字段、requires 模板注入、状态泄漏键、非法命令与畸形 base', () => {
  const hub = createMockBroadcastHub();
  const base = { kind: 'fixture', fixtureId: 'fresh-setup', seed: 17 };
  const errors = [];
  const victim = createDebugSync({
    room: 'tamper',
    senderId: 'tab-z-victim',
    base,
    Channel: hub.Channel,
    onRejected(err) {
      errors.push(err?.message || String(err));
    },
  });
  victim.start();
  const beforeState = victim.getSnapshot().state;

  const evil = new hub.Channel(`${SYNC_CHANNEL_PREFIX}tamper`);
  const badPackets = [
    // (a) 额外顶层 state 字段
    {
      type: 'SYNC_STATE', senderId: 'tab-a-evil', epochSeq: 9, epochSender: 'tab-a-evil',
      base, history: [], rev: 0, state: { forged: true },
    },
    // (b) 命令中混入 requires 模板
    {
      type: 'SYNC_STATE', senderId: 'tab-a-evil', epochSeq: 9, epochSender: 'tab-a-evil',
      base,
      history: [{ type: 'SETUP_SHARK_DEN', spaceId: 'cur-0', requires: { cheat: true } }],
      rev: 1,
    },
    // (c) 嵌套禁用状态键 blocks / rng
    {
      type: 'SYNC_STATE', senderId: 'tab-a-evil', epochSeq: 9, epochSender: 'tab-a-evil',
      base,
      history: [{ type: 'SETUP_SHARK_DEN', spaceId: 'cur-0', blocks: {} }],
      rev: 1,
    },
    // (d) 未知命令类型
    {
      type: 'SYNC_STATE', senderId: 'tab-a-evil', epochSeq: 9, epochSender: 'tab-a-evil',
      base,
      history: [{ type: 'HACK_WIN' }],
      rev: 1,
    },
    // (e) 被引擎拒绝的非法步骤
    {
      type: 'SYNC_STATE', senderId: 'tab-a-evil', epochSeq: 9, epochSender: 'tab-a-evil',
      base,
      history: [{ type: 'SETUP_SHARK_DEN', spaceId: 'cur-2' }],
      rev: 1,
    },
    // (f) rev 与 history 长度不匹配
    {
      type: 'SYNC_STATE', senderId: 'tab-a-evil', epochSeq: 9, epochSender: 'tab-a-evil',
      base, history: [], rev: 2,
    },
    // (g) 未知 fixtureId
    {
      type: 'SYNC_STATE', senderId: 'tab-a-evil', epochSeq: 9, epochSender: 'tab-a-evil',
      base: { kind: 'fixture', fixtureId: 'forged-fixture', seed: 17 }, history: [], rev: 0,
    },
  ];

  for (const pkt of badPackets) {
    evil.postMessage(pkt);
  }

  assert.equal(errors.length, badPackets.length);
  assert.equal(victim.stats().rejectedCount, badPackets.length);
  assert.equal(victim.getSnapshot().rev, 0);
  assert.equal(victim.getSnapshot().epochSeq, 0);
  assert.deepEqual(victim.getSnapshot().state, beforeState);

  assert.throws(() => replaySyncPayload({ kind: 'fixture', fixtureId: 'unknown', seed: 17 }, []));
  assert.throws(() => replaySyncPayload(base, [{ type: 'SETUP_SHARK_DEN', spaceId: 'cur-2' }]));
});
