import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createGame, applyCommand, getView } from '../engine/kelp-engine.js';
import { checkStateInvariants } from '../engine/invariants.js';
import { listDebugFixtures, buildDebugFixture } from '../engine/debug-fixtures.js';
import {
  createAiMemory,
  createAiRng,
  chooseAiCommand,
  expandLegalCandidates,
  VALID_DIFFICULTIES,
} from './index.js';

function setupReadyGame(seed, denSpace = 'cur-0') {
  let state = applyCommand(createGame(seed), { type: 'SETUP_SHARK_DEN', role: 'octopus', spaceId: denSpace }).state;
  state = applyCommand(state, { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
  return state;
}

function runAiStep(state, memoryByRole, difficultyByRole, rngByRole) {
  const probe = getView(state, 'octopus');
  const decisionRoles = probe.decisionRoles || [];
  assert.ok(decisionRoles.length > 0, `非终局缺少 decisionRoles：phase=${probe.phase}`);
  const role = decisionRoles[0];
  const view = getView(state, role);
  const diff = difficultyByRole[role] || 'normal';
  const mem = memoryByRole[role];
  const rng = rngByRole[role];

  const { command, nextMemory } = chooseAiCommand({
    view,
    legalCommands: view.legalCommands,
    memory: mem,
    difficulty: diff,
    rng,
  });
  assert.ok(command, `AI 在 phase=${view.phase}, role=${role} 下应返回合法命令`);
  const res = applyCommand(state, command);
  const rejected = res.events.find((e) => e.type === 'COMMAND_REJECTED');
  assert.equal(rejected, undefined, `AI 输出命令被拒 (${role}/${diff}/${command.type}): ${rejected?.reason}`);
  const inv = checkStateInvariants(res.state);
  assert.equal(inv.ok, true, `AI 执行后守恒失败：${inv.violations.map((v) => v.message).join('; ')}`);
  memoryByRole[role] = nextMemory;
  return res.state;
}

test('AI-01 静态架构隔离审计：src/kelp/ai/ 零 DOM、零 card-catalog、零 kelp-engine 与零 Math.random', async () => {
  const aiDir = new URL('./', import.meta.url);
  const files = await readdir(aiDir);
  const runtimeFiles = files.filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'));
  assert.deepEqual(
    runtimeFiles.sort(),
    ['belief.js', 'heuristics-octopus.js', 'heuristics-shark.js', 'index.js', 'search.js'],
  );

  const forbiddenPatterns = [
    ['card-catalog', /card-catalog/],
    ['kelp-engine', /kelp-engine/],
    ['window', /\bwindow\b/],
    ['document', /\bdocument\b/],
    ['localStorage', /\blocalStorage\b/],
    ['sessionStorage', /\bsessionStorage\b/],
    ['BroadcastChannel', /\bBroadcastChannel\b/],
    ['Math.random', /Math\.random/],
  ];

  for (const file of runtimeFiles) {
    const text = await readFile(new URL(`./${file}`, import.meta.url), 'utf8');
    for (const [label, regex] of forbiddenPatterns) {
      assert.equal(regex.test(text), false, `src/kelp/ai/${file} 禁止出现 ${label}`);
    }
  }
});

test('AI-01 零偷看证明：篡改底层隐藏信息不改变双侧三档 AI 的决策与记忆', () => {
  // 1) 鲨鱼视角：在保留相同 getView(state, 'shark') 前提下替换底层暗方块身份与暗牌库
  const sharkBase = setupReadyGame(17, 'cur-0');
  let stateA = applyCommand(sharkBase, { type: 'END_OCTOPUS_TURN' }).state; // 切到 shark-draw
  stateA = applyCommand(stateA, { type: 'DRAW_AND_ROLL' }).state;
  stateA = applyCommand(stateA, { type: 'ROLL_DRAWN_DICE' }).state;

  const stateB = structuredClone(stateA);
  // 对调两个隐藏方块的区位（章鱼 vs 贝壳）
  const octZone = stateB.zones.find((z) => stateB.blocks[z.blockId]?.type === 'octopus');
  const shellZone = stateB.zones.find((z) => stateB.blocks[z.blockId]?.type === 'shell' && stateB.blocks[z.blockId].visibility === 'hidden');
  assert.ok(octZone && shellZone && stateB.blocks[octZone.blockId].visibility === 'hidden');
  const tmpId = octZone.blockId;
  octZone.blockId = shellZone.blockId;
  shellZone.blockId = tmpId;
  stateB.blocks[octZone.blockId].zoneId = octZone.id;
  stateB.blocks[shellZone.blockId].zoneId = shellZone.id;
  // 打乱隐藏的章鱼抽牌堆、进食牌库非顶牌、鲨鱼暗牌库与骰袋顺序
  stateB.octopus.draw.reverse();
  if (stateB.octopus.market.eat.length > 2) {
    const rest = stateB.octopus.market.eat.slice(1).reverse();
    stateB.octopus.market.eat = [stateB.octopus.market.eat[0], ...rest];
  }
  stateB.shark.deck.reverse();
  stateB.shark.bag.reverse();

  const viewSharkA = getView(stateA, 'shark');
  const viewSharkB = getView(stateB, 'shark');
  assert.deepEqual(viewSharkA, viewSharkB, '测试构造的前提：鲨鱼脱敏视图必须完全相等');

  for (const difficulty of VALID_DIFFICULTIES) {
    const outA = chooseAiCommand({
      view: viewSharkA,
      legalCommands: viewSharkA.legalCommands,
      memory: createAiMemory('shark'),
      difficulty,
      rng: createAiRng(2026),
    });
    const outB = chooseAiCommand({
      view: viewSharkB,
      legalCommands: viewSharkB.legalCommands,
      memory: createAiMemory('shark'),
      difficulty,
      rng: createAiRng(2026),
    });
    assert.deepEqual(outA, outB, `鲨鱼 ${difficulty} 篡改隐藏信息后输出必须完全一致`);
  }

  // 2) 章鱼视角：篡改鲨鱼暗骰袋、暗牌库与假想待掷骰池，保持章鱼视图相同
  const octA = setupReadyGame(23, 'cur-4');
  const octB = structuredClone(octA);
  octB.shark.bag.reverse();
  octB.shark.deck.reverse();
  const viewOctA = getView(octA, 'octopus');
  const viewOctB = getView(octB, 'octopus');
  assert.deepEqual(viewOctA, viewOctB, '测试构造的前提：章鱼脱敏视图必须完全相等');

  for (const difficulty of VALID_DIFFICULTIES) {
    const outA = chooseAiCommand({
      view: viewOctA,
      legalCommands: viewOctA.legalCommands,
      memory: createAiMemory('octopus'),
      difficulty,
      rng: createAiRng(888),
    });
    const outB = chooseAiCommand({
      view: viewOctB,
      legalCommands: viewOctB.legalCommands,
      memory: createAiMemory('octopus'),
      difficulty,
      rng: createAiRng(888),
    });
    assert.deepEqual(outA, outB, `章鱼 ${difficulty} 篡改隐藏信息后输出必须完全一致`);
  }
});

test('AI-01 不可变性与 JSON 往返及确定性 rng 复现', () => {
  const s = setupReadyGame(31, 'cur-8');
  const view = getView(s, 'octopus');
  const mem = createAiMemory('octopus');
  const viewSnap = JSON.stringify(view);
  const memSnap = JSON.stringify(mem);

  const r1 = chooseAiCommand({
    view,
    legalCommands: view.legalCommands,
    memory: mem,
    difficulty: 'hard',
    rng: createAiRng(77),
  });
  assert.equal(JSON.stringify(view), viewSnap, 'chooseAiCommand 不得修改输入 view');
  assert.equal(JSON.stringify(mem), memSnap, 'chooseAiCommand 不得修改输入 memory');
  assert.deepEqual(JSON.parse(JSON.stringify(r1.nextMemory)), r1.nextMemory, 'nextMemory 必须是纯 JSON 对象');

  const r2 = chooseAiCommand({
    view,
    legalCommands: view.legalCommands,
    memory: mem,
    difficulty: 'hard',
    rng: createAiRng(77),
  });
  assert.deepEqual(r1, r2, '相同入参与确定性 rng 必须 100% 复现');
});

test('AI-02 信念推理：标准/困难记住已翻开再隐藏的非章鱼方块，并随混洗与 O3-3 精确更新', () => {
  const s0 = setupReadyGame(5, 'cur-0');
  // 让一个非章鱼贝壳揭示后再隐藏，检查普通/困难鲨鱼是否压低该区概率，而入门档保持均分
  const shellZone = s0.zones.find((z) => s0.blocks[z.blockId]?.type === 'shell').id;
  const trapZone = s0.zones.find((z) => s0.blocks[z.blockId]?.type === 'trap').id;

  const sRevealed = structuredClone(s0);
  sRevealed.blocks[sRevealed.zones.find((z) => z.id === shellZone).blockId].visibility = 'revealed';
  sRevealed.blocks[sRevealed.zones.find((z) => z.id === trapZone).blockId].visibility = 'revealed';

  let memNormal = createAiMemory('shark');
  let memEasy = createAiMemory('shark');
  memNormal = chooseAiCommand({ view: getView(sRevealed, 'shark'), memory: memNormal, difficulty: 'normal', rng: createAiRng(1) }).nextMemory;
  memEasy = chooseAiCommand({ view: getView(sRevealed, 'shark'), memory: memEasy, difficulty: 'easy', rng: createAiRng(1) }).nextMemory;
  assert.equal(memNormal.sharkBelief.octopusProb[shellZone], 0);
  assert.ok(memNormal.sharkBelief.knownTrapRisk[trapZone] > 0.8);

  const sRehidden = structuredClone(s0); // 全部恢复隐藏
  memNormal = chooseAiCommand({ view: getView(sRehidden, 'shark'), memory: memNormal, difficulty: 'normal', rng: createAiRng(2) }).nextMemory;
  memEasy = chooseAiCommand({ view: getView(sRehidden, 'shark'), memory: memEasy, difficulty: 'easy', rng: createAiRng(2) }).nextMemory;

  const otherHiddenZone = s0.zones.find((z) => z.id !== shellZone && z.id !== trapZone).id;
  assert.ok(
    memNormal.sharkBelief.octopusProb[shellZone] < memNormal.sharkBelief.octopusProb[otherHiddenZone],
    '标准/困难档应在再隐藏后继续压低已知贝壳区嫌疑度',
  );
  assert.ok(memNormal.sharkBelief.knownTrapRisk[trapZone] >= 0.7, '标准/困难档应记住隐藏陷阱风险');
  assert.ok(
    Math.abs(memEasy.sharkBelief.octopusProb[shellZone] - memEasy.sharkBelief.octopusProb[otherHiddenZone]) < 1e-6,
    '入门档不应跨回合记住已翻开再隐藏的非章鱼方块',
  );

  // 混洗空位扩散 + 困难档 O3-3 精确定位
  const shuffleFix = buildDebugFixture('shuffle-dual-role', 17);
  const empty = shuffleFix.pendingShuffle.emptyZones;
  let memHard = createAiMemory('shark');
  memHard = chooseAiCommand({ view: getView(shuffleFix, 'shark'), memory: memHard, difficulty: 'hard', rng: createAiRng(3) }).nextMemory;
  assert.ok(Math.abs(memHard.sharkBelief.octopusProb[empty[0]] - memHard.sharkBelief.octopusProb[empty[1]]) < 1e-6);

  // 模拟 O3-3（3 个空位入弃牌堆）
  const o33State = structuredClone(shuffleFix);
  const thirdZone = o33State.zones.find((z) => !empty.includes(z.id) && z.blockId)?.id;
  const thirdEmpty = [empty[0], empty[1], thirdZone];
  o33State.pendingShuffle.emptyZones = thirdEmpty;
  o33State.octopus.discard.push({ uid: 'octopus-O3-3', physicalId: 'octopus-O3-3', cardId: 'octopus-O3-3', name: '墨汁云雾' });
  let memO33 = createAiMemory('shark');
  memO33 = chooseAiCommand({ view: getView(o33State, 'shark'), memory: memO33, difficulty: 'hard', rng: createAiRng(4) }).nextMemory;
  for (const z of thirdEmpty) {
    assert.ok(Math.abs(memO33.sharkBelief.octopusProb[z] - 1 / 3) < 1e-4, `O3-3 空位 ${z} 嫌疑应精确收敛到 1/3`);
  }
  const nonEmpty = o33State.zones.find((z) => !thirdEmpty.includes(z.id)).id;
  assert.equal(memO33.sharkBelief.octopusProb[nonEmpty], 0, 'O3-3 非空位嫌疑应精确为 0');
});

test('AI-02 关键战术与反自杀约束：饥饿6禁自杀购牌/勇猛、并行开局自动盲摆、章鱼第4食直胜与无反制必逃色', () => {
  // 1) setup 阶段鲨鱼优先选 SETUP_AUTO_PLACE_BLOCKS 一次性完成 9 枚盲摆
  const fresh = createGame(17);
  const shkSetupView = getView(fresh, 'shark');
  for (const diff of VALID_DIFFICULTIES) {
    const { command } = chooseAiCommand({ view: shkSetupView, memory: createAiMemory('shark'), difficulty: diff, rng: createAiRng(1) });
    assert.equal(command.type, 'SETUP_AUTO_PLACE_BLOCKS', `${diff} 鲨鱼开局应选一键盲摆 9 枚方块`);
  }

  // 2) 饥饿 5/6 时鲨鱼在能量阶段不得主动购置收费牌；在移动阶段不得使用 Daring 自杀
  const brink = buildDebugFixture('shark-no-strike-hopeless-brink', 17);
  brink.phase = 'shark-energy';
  brink.shark.storedEnergy = [{ id: 'die-99', color: 'current', value: 6 }];
  brink.shark.market = [
    { id: 'shark-S1-1', physicalId: 'shark-S1-1', cardId: 'reactive', name: '反应', cost: 4, dice: ['search', 'strike'], timing: { text: '掷骰前' }, used: false },
  ];
  const brinkView5 = getView(brink, 'shark');
  for (const diff of ['normal', 'hard']) {
    const { command } = chooseAiCommand({ view: brinkView5, memory: createAiMemory('shark'), difficulty: diff, rng: createAiRng(5) });
    assert.equal(command.type, 'END_SHARK_ENERGY', `${diff} 饥饿 5 单储能时应保留体力而非盲买收费牌`);
  }
  const brink6 = structuredClone(brink);
  const extraH = brink6.shark.supply.pop();
  extraH.value = 2;
  brink6.shark.hunger.push(extraH);
  const brinkView6 = getView(brink6, 'shark');
  for (const diff of VALID_DIFFICULTIES) {
    const { command } = chooseAiCommand({ view: brinkView6, memory: createAiMemory('shark'), difficulty: diff, rng: createAiRng(5) });
    assert.equal(command.type, 'END_SHARK_ENERGY', `${diff} 饥饿 6 时不得主动购买收费牌自杀`);
  }

  const daringFix = buildDebugFixture('card-shark-S1-3', 17);
  while (daringFix.shark.hunger.length < 6) {
    const d = daringFix.shark.supply.find((x) => x.color === 'current') || daringFix.shark.bag.pop();
    if (!d) break;
    daringFix.shark.supply = daringFix.shark.supply.filter((x) => x.id !== d.id);
    d.value = 1;
    daringFix.shark.hunger.push(d);
  }
  const daringView = getView(daringFix, 'shark');
  for (const diff of ['normal', 'hard']) {
    const { command } = chooseAiCommand({ view: daringView, memory: createAiMemory('shark'), difficulty: diff, rng: createAiRng(6) });
    assert.notEqual(command.type, 'SHARK_DARING', `${diff} 饥饿 6 时绝不能用 Daring 自杀`);
  }

  // 3) 章鱼在持有第 4 张进食牌且邻近对应食物时立即进食获胜
  const sEat = setupReadyGame(9, 'cur-0');
  sEat.foodTrack = ['cape-rock-lobster', 'sea-snail', 'south-african-abalone'];
  const octZ = sEat.zones.find((z) => sEat.blocks[z.blockId]?.type === 'octopus').id;
  const nb = { center: 'kelp-n', 'kelp-n': 'center', 'kelp-e': 'center', 'kelp-s': 'center', 'kelp-w': 'center', 'rock-nw': 'kelp-n', 'rock-ne': 'kelp-n', 'rock-se': 'kelp-e', 'rock-sw': 'kelp-s' }[octZ];
  const nbZone = sEat.zones.find((z) => z.id === nb);
  const crabBlk = Object.values(sEat.blocks).find((b) => b.type === 'food' && b.subtype === 'red-rock-crab');
  const prevZone = sEat.zones.find((z) => z.id === crabBlk.zoneId);
  if (prevZone) prevZone.blockId = nbZone.blockId;
  else {
    sEat.reserve = sEat.reserve.filter((id) => id !== crabBlk.id);
    sEat.reserve.push(nbZone.blockId);
    sEat.blocks[nbZone.blockId].location = 'reserve';
    sEat.blocks[nbZone.blockId].zoneId = null;
  }
  if (prevZone) {
    sEat.blocks[nbZone.blockId].zoneId = prevZone.id;
  }
  nbZone.blockId = crabBlk.id;
  crabBlk.location = 'zone';
  crabBlk.zoneId = nb;
  crabBlk.visibility = 'revealed';
  const crabCard = sEat.octopus.market.eat.find((c) => c.physicalId === 'octopus-O3-8')
    || { uid: 'octopus-O3-8', physicalId: 'octopus-O3-8', cardId: 'eat-red-rock-crab' };
  sEat.octopus.market.eat = sEat.octopus.market.eat.filter((c) => c.physicalId !== 'octopus-O3-8');
  sEat.octopus.hand.push(crabCard);
  const eatView = getView(sEat, 'octopus');
  for (const diff of VALID_DIFFICULTIES) {
    const { command } = chooseAiCommand({ view: eatView, memory: createAiMemory('octopus'), difficulty: diff, rng: createAiRng(7) });
    assert.equal(command.type, 'OCTOPUS_PLAY_CARD');
    assert.equal(command.cardUid, crabCard.uid, `${diff} 章鱼第4食物应立即打出吃掉获胜`);
  }

  // 4) 对峙剩余不对称颜色时，标准/困难章鱼必选鲨鱼已无反制的颜色
  const duel = buildDebugFixture('confrontation-duel', 17);
  duel.confrontation.remaining.shark = ['red'];
  duel.confrontation.remaining.octopus = ['yellow', 'red'];
  const duelView = getView(duel, 'octopus');
  for (const diff of ['normal', 'hard']) {
    const { command } = chooseAiCommand({ view: duelView, memory: createAiMemory('octopus'), difficulty: diff, rng: createAiRng(12) });
    assert.equal(command.type, 'CONFRONTATION_CHOICE');
    assert.equal(command.color, 'yellow', `${diff} 章鱼应必选鲨鱼无法反制的黄色安全逃脱`);
  }
});

test('AI-02 全 35 项调试夹具（12 边界 + 23 鲨鱼牌）在三档 AI 下均可产出合法不报错命令', () => {
  const fixtures = listDebugFixtures();
  assert.equal(fixtures.length, 35);

  for (const entry of fixtures) {
    for (const difficulty of VALID_DIFFICULTIES) {
      const state = buildDebugFixture(entry.id, 17);
      const probe = getView(state, 'octopus');
      if (probe.phase === 'gameover') continue;
      for (const role of probe.decisionRoles) {
        const view = getView(state, role);
        const candidates = expandLegalCandidates(view, view.legalCommands, role);
        assert.ok(candidates.length > 0, `${entry.id} (${role}) 应至少展开 1 条合法命令`);

        const { command } = chooseAiCommand({
          view,
          legalCommands: view.legalCommands,
          memory: createAiMemory(role),
          difficulty,
          rng: createAiRng(101),
        });
        assert.ok(command, `${entry.id} (${role}/${difficulty}) 返回了空命令`);
        const res = applyCommand(state, command);
        const rej = res.events.find((e) => e.type === 'COMMAND_REJECTED');
        assert.equal(rej, undefined, `${entry.id} (${role}/${difficulty}) 命令被引擎拒收 (${command.type}): ${rej?.reason}`);
        const inv = checkStateInvariants(res.state);
        assert.equal(inv.ok, true, `${entry.id} (${role}/${difficulty}) 守恒失败`);
      }
    }
  }
});

test('AI-02 无头整局烟雾测试（三档双侧互打 9 局全部零崩溃、零死锁、零违例完赛）', () => {
  const pairs = [
    ['easy', 'easy', 1],
    ['easy', 'normal', 2],
    ['normal', 'easy', 3],
    ['normal', 'normal', 4],
    ['normal', 'hard', 5],
    ['hard', 'normal', 6],
    ['hard', 'hard', 7],
    ['hard', 'easy', 8],
    ['easy', 'hard', 9],
  ];

  for (const [octDiff, shkDiff, seed] of pairs) {
    let state = createGame(seed);
    const memories = { octopus: createAiMemory('octopus'), shark: createAiMemory('shark') };
    const diffs = { octopus: octDiff, shark: shkDiff };
    const rngs = { octopus: createAiRng(seed * 97 + 1), shark: createAiRng(seed * 97 + 2) };

    let steps = 0;
    while (state.phase !== 'gameover' && steps < 900) {
      state = runAiStep(state, memories, diffs, rngs);
      steps += 1;
    }
    assert.equal(state.phase, 'gameover', `seed=${seed} (${octDiff} vs ${shkDiff}) 应在 900 步内正常终局，当前 ${state.phase}`);
    assert.ok(['octopus', 'shark'].includes(state.winner));
  }
});

test('AI-03 困难档混合对峙与有限预算（P95 <= 120ms, Max <= 300ms）及极紧 budgetMs 截断保护', () => {
  // 1) 困难档面对全部 3 对等价值颜色时不退化成 100% 单一固定颜色（防止被稳定抓色）
  const duel = buildDebugFixture('confrontation-duel', 17);
  const duelView = getView(duel, 'octopus');
  const seenColors = new Set();
  for (let i = 1; i <= 25; i += 1) {
    const { command } = chooseAiCommand({
      view: duelView,
      memory: createAiMemory('octopus'),
      difficulty: 'hard',
      rng: createAiRng(i * 13),
    });
    seenColors.add(command.color);
  }
  assert.ok(seenColors.size >= 2, `困难档秘密对峙应具备混合概率博弈分布，实际颜色：${[...seenColors]}`);

  // 2) 多场景 + 完整对局困难档耗时采样
  const timings = [];
  for (const fixtureId of ['shark-swift-two-segments', 'empty-market-energy', 'octopus-learn-eat-hidden', 'shuffle-dual-role']) {
    const st = buildDebugFixture(fixtureId, 17);
    for (const role of getView(st, 'octopus').decisionRoles) {
      const v = getView(st, role);
      const t0 = performance.now();
      chooseAiCommand({ view: v, memory: createAiMemory(role), difficulty: 'hard', rng: createAiRng(99) });
      timings.push(performance.now() - t0);
    }
  }
  let s = createGame(42);
  const mem = { octopus: createAiMemory('octopus'), shark: createAiMemory('shark') };
  const rngs = { octopus: createAiRng(4201), shark: createAiRng(4202) };
  for (let i = 0; i < 80 && s.phase !== 'gameover'; i += 1) {
    const role = getView(s, 'octopus').decisionRoles[0];
    const v = getView(s, role);
    const t0 = performance.now();
    const { command, nextMemory } = chooseAiCommand({ view: v, memory: mem[role], difficulty: 'hard', rng: rngs[role] });
    timings.push(performance.now() - t0);
    mem[role] = nextMemory;
    s = applyCommand(s, command).state;
  }

  timings.sort((a, b) => a - b);
  const p95 = timings[Math.min(timings.length - 1, Math.floor(timings.length * 0.95))];
  const max = timings[timings.length - 1];
  assert.ok(p95 <= 120, `困难档 P95 耗时超限: ${p95.toFixed(2)}ms`);
  assert.ok(max <= 300, `困难档最大耗时超限: ${max.toFixed(2)}ms`);

  // 3) 极紧 budgetMs = 1 仍能快速安全返回合法命令
  const heavy = setupReadyGame(17, 'cur-0');
  const heavyView = getView(heavy, 'octopus');
  const t0 = performance.now();
  const tightRes = chooseAiCommand({
    view: heavyView,
    memory: createAiMemory('octopus'),
    difficulty: 'hard',
    rng: createAiRng(7),
    budgetMs: 1,
  });
  const elapsed = performance.now() - t0;
  assert.ok(tightRes.command, '极紧预算下仍须返回合法命令');
  assert.ok(elapsed < 100, `budgetMs=1 保护应快速退出，实际耗时 ${elapsed.toFixed(2)}ms`);
  const checkRes = applyCommand(heavy, tightRes.command);
  assert.equal(checkRes.events.some((e) => e.type === 'COMMAND_REJECTED'), false);
});
