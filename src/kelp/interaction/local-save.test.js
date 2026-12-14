import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, createGame, getView } from '../engine/kelp-engine.js';
import { createAiDriver } from './ai-driver.js';
import {
  LEGACY_SAVE_CONTRACT,
  LEGACY_SAVE_FORMAT,
  SAVE_CONTRACT,
  SAVE_FORMAT,
  createSaveStore,
  decodeSave,
  encodeSave,
} from './local-save.js';

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function advanceSampleGame(seed = 17) {
  let state = applyCommand(createGame(seed), { type: 'SETUP_SHARK_DEN', role: 'octopus', spaceId: 'cur-0' }).state;
  state = applyCommand(state, { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
  const view = getView(state, 'octopus');
  const firstCardCmd = view.legalCommands.find((c) => c.type === 'OCTOPUS_DISCARD_HIDE');
  if (firstCardCmd) {
    state = applyCommand(state, { type: 'OCTOPUS_DISCARD_HIDE', cardUid: firstCardCmd.cardUid }).state;
  }
  return state;
}

test('AI-06 兼容双参 encodeSave(state, role) 并升级封装契约到 kelp-local-save-2 / graph-28-ai', () => {
  const state = advanceSampleGame(17);
  const raw = encodeSave(state, 'octopus');
  const parsed = JSON.parse(raw);
  assert.equal(parsed.format, SAVE_FORMAT);
  assert.equal(parsed.contract, SAVE_CONTRACT);
  assert.equal(parsed.mode, 'ai');
  assert.equal(parsed.seat, 'octopus');
  assert.equal(parsed.difficulty, 'normal');
  assert.equal(state.version, 'kelp-day-v15-graph-27-parallel-setup'); // 严格冻结 engine

  const decoded = decodeSave(raw);
  assert.equal(decoded.format, SAVE_FORMAT);
  assert.equal(decoded.contract, SAVE_CONTRACT);
  assert.equal(decoded.role, 'octopus');
  assert.equal(decoded.mode, 'ai');
  assert.equal(decoded.seat, 'octopus');
  assert.equal(decoded.difficulty, 'normal');
  assert.deepEqual(decoded.state, state);
});

test('AI-06 人机断点存档往返：携带 aiRngState / aiMemory 且恢复后完全等价', () => {
  let state = applyCommand(createGame(31), { type: 'SETUP_SHARK_DEN', role: 'octopus', spaceId: 'cur-4' }).state;
  const driver = createAiDriver({ aiRole: 'shark', difficulty: 'hard', baseSeed: 31 });
  driver.step({
    aiView: getView(state, 'shark'),
    apply(cmd) {
      const out = applyCommand(state, cmd);
      state = out.state;
      return { events: out.events, nextAiView: getView(state, 'shark') };
    },
  });
  const aiMeta = driver.getSerializableState();

  const storage = makeMemoryStorage();
  const store = createSaveStore(storage, 31);
  assert.equal(store.key, 'kelp-local-save-1-seed-31');
  assert.equal(store.load(), null);
  assert.equal(store.isLocked(), false);

  store.save(state, 'octopus', {
    mode: 'ai',
    difficulty: 'hard',
    aiRngState: aiMeta.aiRngState,
    aiMemory: aiMeta.aiMemory,
  });

  const storeReloaded = createSaveStore(storage, 31);
  const loaded = storeReloaded.load();
  assert.equal(loaded.mode, 'ai');
  assert.equal(loaded.seat, 'octopus');
  assert.equal(loaded.difficulty, 'hard');
  assert.equal(loaded.aiRngState, aiMeta.aiRngState);
  assert.deepEqual(loaded.aiMemory, aiMeta.aiMemory);
  assert.deepEqual(loaded.state, state);
});

test('AI-06 双屏存档往返与元数据隔离检查', () => {
  const state = advanceSampleGame(41);
  const encoded = encodeSave(state, 'shark', { mode: 'dual', room: 'kelp-room-9' });
  const decoded = decodeSave(encoded);
  assert.equal(decoded.mode, 'dual');
  assert.equal(decoded.seat, 'shark');
  assert.equal(decoded.room, 'kelp-room-9');
  assert.equal(decoded.difficulty, null);
  assert.equal(decoded.aiRngState, null);
  assert.equal(decoded.aiMemory, null);

  assert.throws(
    () => encodeSave(state, 'shark', { mode: 'dual', room: 'r1', aiRngState: 12 }),
    /不得携带 aiRngState/,
  );
  assert.throws(
    () => encodeSave(state, 'octopus', { mode: 'ai', difficulty: 'normal', room: 'r1' }),
    /不得绑定双屏/,
  );
});

test('AI-06 显式拒收并锁定旧版 kelp-local-save-1 / graph-27 存档，保留原始槽位且禁写直至 clear()', () => {
  const state = advanceSampleGame(17);
  const legacyPayload = JSON.stringify({
    format: LEGACY_SAVE_FORMAT,
    role: 'octopus',
    state,
  });
  const legacyKey = 'kelp-local-save-1-seed-17';
  const storage = makeMemoryStorage({ [legacyKey]: legacyPayload });
  const store = createSaveStore(storage, 17);

  assert.throws(() => store.load(), /旧版存档/);
  assert.equal(store.isLocked(), true);
  assert.match(store.getLockReason() || '', /旧版存档/);
  // 旧数据未被静默清除或覆盖
  assert.equal(storage.getItem(legacyKey), legacyPayload);
  assert.throws(() => store.save(state, 'octopus'), /已锁定/);
  assert.throws(() => store.import(encodeSave(state, 'octopus')), /已锁定/);

  // 未先调 load() 时直接 save() 也必须拒绝，防止跳过检验覆盖未校验槽位
  const storeUnloaded = createSaveStore(storage, 17);
  assert.throws(() => storeUnloaded.save(state, 'octopus'), /未验证|已锁定/);

  // 显式 clear() 后才能解除锁定并重新写入新版存档
  store.clear();
  assert.equal(store.isLocked(), false);
  assert.equal(storage.getItem(legacyKey), null);
  store.save(state, 'octopus', { mode: 'ai', difficulty: 'normal' });
  assert.equal(decodeSave(storage.getItem(legacyKey)).format, SAVE_FORMAT);

  // 其他页面修改槽位后自动锁定，避免无声覆盖
  storage.setItem(legacyKey, encodeSave(state, 'octopus', { mode: 'ai', difficulty: 'hard' }));
  assert.throws(() => store.save(state, 'octopus'), /已被其他页面修改|已锁定/);
  assert.equal(store.isLocked(), true);

  // graph-27 旧契约也同样被拒收
  const oldContractPayload = JSON.stringify({
    format: SAVE_FORMAT,
    contract: LEGACY_SAVE_CONTRACT,
    role: 'octopus',
    mode: 'ai',
    seat: 'octopus',
    difficulty: 'normal',
    state,
  });
  assert.throws(() => decodeSave(oldContractPayload), /旧版存档/);
});

test('AI-06 Fail-closed 防篡改：拦截畸形历史、状态篡改与跨 seed 写入', () => {
  const state = advanceSampleGame(19);
  const rawObj = JSON.parse(encodeSave(state, 'octopus'));
  rawObj.state.shark.hunger.push({ id: 'tampered', color: 'strike', value: 6 });
  assert.throws(() => decodeSave(JSON.stringify(rawObj)), /不一致/);

  const wrongVer = JSON.parse(encodeSave(state, 'octopus'));
  wrongVer.state.version = 'graph-24';
  assert.throws(() => decodeSave(JSON.stringify(wrongVer)), /旧版存档/);

  const storage = makeMemoryStorage();
  const store = createSaveStore(storage, 19);
  store.load();
  assert.throws(() => store.save(advanceSampleGame(20), 'octopus'), /seed 不匹配/);
});
