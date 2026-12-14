import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { applyCommand, createGame, getView } from '../engine/kelp-engine.js';
import { checkStateInvariants } from '../engine/invariants.js';
import { chooseAiCommand, createAiMemory, createAiRng } from '../ai/index.js';
import { createAiDriver, deriveAiSeed, summarizeAiAction } from './ai-driver.js';

const FORBIDDEN_SUMMARY_PATTERNS = [
  /棋盘/,
  /\bcur-\d+\b/,
  /\b(?:kelp|rock)-(?:n|e|s|w|nw|ne|se|sw)\b/,
  /\bcenter\b/,
  /\b(?:octopus|shark)-O?\d+-\d+\b/,
  /\b(?:current|search|strike)-\d+\b/,
];

function assertCleanSummary(summary, label = '') {
  assert.ok(summary && typeof summary.announcement === 'string', `${label} 缺少 announcement`);
  assert.ok(summary.announcement.length > 0, `${label} 播报文本不应为空`);
  for (const re of FORBIDDEN_SUMMARY_PATTERNS) {
    assert.equal(re.test(summary.announcement), false, `${label} 播报出现禁忌模式 ${re}: ${summary.announcement}`);
  }
}

test('AI-05 静态隔离审计：ai-driver.js 零 DOM、零存储、零 debug-*、零 card-catalog 与零 kelp-engine', async () => {
  const text = await readFile(new URL('./ai-driver.js', import.meta.url), 'utf8');
  const forbidden = [
    ['window', /\bwindow\b/],
    ['document', /\bdocument\b/],
    ['localStorage', /\blocalStorage\b/],
    ['sessionStorage', /\bsessionStorage\b/],
    ['BroadcastChannel', /\bBroadcastChannel\b/],
    ['Math.random', /Math\.random/],
    ['debug-', /debug-/],
    ['card-catalog', /card-catalog/],
    ['kelp-engine', /kelp-engine/],
  ];
  for (const [name, re] of forbidden) {
    assert.equal(re.test(text), false, `ai-driver.js 禁止出现 ${name}`);
  }
});

test('AI-05 开局并行盲摆：SETUP_AUTO_PLACE_BLOCKS 提取 9 个有序 zoneIds 且零秘密/零内部 ID 泄漏', () => {
  let state = createGame(17);
  const driver = createAiDriver({ aiRole: 'shark', difficulty: 'normal', baseSeed: 17 });
  const aiView = getView(state, 'shark');
  assert.equal(driver.isAiTurn(aiView), true);
  assert.equal(driver.isAiTurn(getView(state, 'octopus')), true);

  let autoEv = null;
  const out = driver.step({
    aiView,
    apply(cmd) {
      const res = applyCommand(state, cmd);
      state = res.state;
      autoEv = res.events.find((e) => e.type === 'SETUP_BLOCKS_AUTO_PLACED') || null;
      return { events: res.events, nextAiView: getView(state, 'shark') };
    },
  });

  assert.equal(out.command.type, 'SETUP_AUTO_PLACE_BLOCKS');
  assert.ok(autoEv && Array.isArray(autoEv.zoneIds) && autoEv.zoneIds.length === 9);
  assert.deepEqual(out.summary.setupSequence, autoEv.zoneIds);
  assert.deepEqual(out.summary.highlightZones, autoEv.zoneIds);
  assertCleanSummary(out.summary, '开局盲摆');

  // 完成鲨鱼盲摆后，只剩章鱼选巢穴，此时不再是鲨鱼 AI 回合
  assert.equal(driver.isAiTurn(getView(state, 'shark')), false);
  const humanDen = applyCommand(state, { type: 'SETUP_SHARK_DEN', role: 'octopus', spaceId: 'cur-0' });
  state = humanDen.state;
  assert.equal(state.phase, 'octopus');
  assert.equal(driver.isAiTurn(getView(state, 'shark')), false);
});

test('AI-05 秘密对峙与海螺暗抽绝不泄漏颜色或暗牌名', () => {
  const s1 = summarizeAiAction({
    command: { type: 'CONFRONTATION_CHOICE', role: 'octopus', color: 'turquoise' },
    aiRole: 'octopus',
  });
  assert.equal(s1.isConfrontationSecret, true);
  assert.deepEqual(s1.highlightZones, []);
  assert.deepEqual(s1.highlightSpaces, []);
  for (const forbiddenColor of ['turquoise', 'red', 'yellow', '青', '红', '黄']) {
    assert.equal(s1.announcement.includes(forbiddenColor), false, `对峙选择不得泄漏颜色: ${s1.announcement}`);
  }
  assertCleanSummary(s1, '秘密对峙选择');

  const prevView = {
    octopus: {
      hand: [],
      discard: [{ uid: 'c-pub', cardId: 'hide-1', name: '公开弃牌名' }],
      draw: [],
    },
  };
  const sDraw = summarizeAiAction({
    command: { type: 'SELECT_SNAIL_CARD', from: 'draw', cardUid: 'octopus-O1-99', cardId: 'octopus-O1-99' },
    aiRole: 'octopus',
    prevView,
  });
  assert.equal(sDraw.announcement.includes('99'), false);
  assertCleanSummary(sDraw, '海螺从抽牌堆秘密取牌');

  const sDiscard = summarizeAiAction({
    command: { type: 'SELECT_SNAIL_CARD', from: 'discard', cardUid: 'c-pub', cardId: 'hide-1' },
    aiRole: 'octopus',
    prevView,
  });
  assert.ok(sDiscard.announcement.includes('公开弃牌名'));
  assertCleanSummary(sDiscard, '海螺从弃牌堆取牌');
});

for (const [humanRole, aiRole, difficulty, seed] of [
  ['octopus', 'shark', 'normal', 17],
  ['shark', 'octopus', 'hard', 23],
]) {
  test(`AI-05 整局协同驱动（人类=${humanRole} / AI=${aiRole}-${difficulty}）与中途跨回合断点等价恢复`, () => {
    let state = createGame(seed);
    const driver = createAiDriver({ aiRole, difficulty, baseSeed: seed });
    const humanDriver = chooseAiCommand;
    let humanMem = createAiMemory(humanRole);
    const humanRng = createAiRng(seed + 100);

    let aiSteps = 0;
    let midSnap = null;
    let driverSnap = null;
    let humanSnapMem = null;
    let humanSnapRngState = null;

    for (let ply = 0; ply < 220; ply += 1) {
      const probe = getView(state, aiRole);
      if (probe.phase === 'gameover') break;

      if (driver.isAiTurn(probe)) {
        const res = driver.step({
          aiView: probe,
          apply(cmd) {
            const out = applyCommand(state, cmd);
            state = out.state;
            return { events: out.events, nextAiView: getView(state, aiRole) };
          },
        });
        assert.ok(res && res.command);
        assertCleanSummary(res.summary, `${aiRole} ply=${ply} ${res.command.type}`);
        aiSteps += 1;
      } else {
        const hView = getView(state, humanRole);
        assert.ok((hView.decisionRoles || []).includes(humanRole), `预期轮到人类 ${humanRole}, phase=${hView.phase}`);
        const picked = humanDriver({
          view: hView,
          legalCommands: hView.legalCommands,
          memory: humanMem,
          difficulty: 'normal',
          rng: humanRng,
        });
        assert.ok(picked.command, `模拟人类应有合法命令 phase=${hView.phase}`);
        humanMem = picked.nextMemory;
        const out = applyCommand(state, picked.command);
        assert.equal(out.events.find((e) => e.type === 'COMMAND_REJECTED'), undefined);
        state = out.state;
        driver.observeState(getView(state, aiRole));
      }

      assert.equal(checkStateInvariants(state).ok, true);

      if (!midSnap && aiSteps === 5) {
        midSnap = structuredClone(state);
        driverSnap = JSON.parse(JSON.stringify(driver.getSerializableState()));
        humanSnapMem = JSON.parse(JSON.stringify(humanMem));
        humanSnapRngState = humanRng.getState();
      }
    }

    assert.ok(aiSteps >= 6, `AI 应执行多步动作（实测 ${aiSteps}）`);
    assert.ok(midSnap && driverSnap, '应在中途拍下 AI 断点快照');

    // 从第 5 个 AI 动作之后恢复，验证接下来 4 步决策 100% 一致
    let replayStateA = structuredClone(midSnap);
    const driverA = createAiDriver({
      aiRole,
      difficulty,
      baseSeed: seed,
      rngState: driverSnap.aiRngState,
      memory: driverSnap.aiMemory,
    });
    let hMemA = structuredClone(humanSnapMem);
    const hRngA = createAiRng(humanSnapRngState);

    let replayStateB = structuredClone(midSnap);
    const driverB = createAiDriver({ aiRole, difficulty, baseSeed: seed });
    driverB.restoreSerializableState(driverSnap);
    let hMemB = structuredClone(humanSnapMem);
    const hRngB = createAiRng(humanSnapRngState);

    const seqA = [];
    const seqB = [];
    for (let k = 0; k < 10; k += 1) {
      if (getView(replayStateA, aiRole).phase === 'gameover') break;
      for (const [stRef, drv, hM, hR, seq, setState] of [
        [replayStateA, driverA, hMemA, hRngA, seqA, (s, nm) => { replayStateA = s; hMemA = nm; }],
        [replayStateB, driverB, hMemB, hRngB, seqB, (s, nm) => { replayStateB = s; hMemB = nm; }],
      ]) {
        const av = getView(stRef, aiRole);
        if (drv.isAiTurn(av)) {
          const r = drv.step({
            aiView: av,
            apply(cmd) {
              const out = applyCommand(stRef, cmd);
              setState(out.state, hM);
              return { events: out.events, nextAiView: getView(out.state, aiRole) };
            },
          });
          seq.push(r.command);
        } else {
          const hv = getView(stRef, humanRole);
          const p = humanDriver({
            view: hv,
            legalCommands: hv.legalCommands,
            memory: hM,
            difficulty: 'normal',
            rng: hR,
          });
          const out = applyCommand(stRef, p.command);
          drv.observeState(getView(out.state, aiRole));
          setState(out.state, p.nextMemory);
        }
      }
    }
    assert.deepEqual(seqA, seqB);
    assert.equal(deriveAiSeed(seed, aiRole, difficulty) > 0, true);
  });
}
