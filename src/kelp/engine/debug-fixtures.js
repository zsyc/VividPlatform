import { applyCommand, createGame } from './kelp-engine.js';
import { CARD_CATALOG } from './card-catalog.js';
import { assertStateInvariants } from './invariants.js';

const SHARK_CATALOG = CARD_CATALOG.filter((c) => c.faction === 'shark');

function isUint32(value) {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

function swapZoneBlocks(state, zoneIdA, zoneIdB) {
  if (zoneIdA === zoneIdB) return;
  const zoneA = state.zones.find((z) => z.id === zoneIdA);
  const zoneB = state.zones.find((z) => z.id === zoneIdB);
  if (!zoneA || !zoneB) throw new Error(`无效区域交换：${zoneIdA} <-> ${zoneIdB}`);
  const blockA = zoneA.blockId ? state.blocks[zoneA.blockId] : null;
  const blockB = zoneB.blockId ? state.blocks[zoneB.blockId] : null;
  zoneA.blockId = blockB ? blockB.id : null;
  zoneB.blockId = blockA ? blockA.id : null;
  if (blockA) blockA.zoneId = zoneB.id;
  if (blockB) blockB.zoneId = zoneA.id;
}

function findZoneWithBlock(state, predicate) {
  return state.zones.find((z) => z.blockId && predicate(state.blocks[z.blockId], z)) || null;
}

function placeBlockTypeAtZone(state, targetZoneId, predicate, visibility = null) {
  const existingZone = findZoneWithBlock(state, predicate);
  if (!existingZone) throw new Error(`版图上未找到目标方块以置于 ${targetZoneId}`);
  swapZoneBlocks(state, existingZone.id, targetZoneId);
  const block = state.blocks[state.zones.find((z) => z.id === targetZoneId).blockId];
  if (visibility) block.visibility = visibility;
  return block;
}

function pullDie(state, predicate = () => true, assignedValue = null) {
  for (const container of [state.shark.bag, state.shark.supply, state.shark.pool]) {
    const idx = container.findIndex(predicate);
    if (idx >= 0) {
      const [die] = container.splice(idx, 1);
      die.value = assignedValue;
      return die;
    }
  }
  throw new Error('调试夹具构造失败：找不到满足条件的可用骰子');
}

function takeSharkCard(state, physicalId) {
  for (const container of [state.shark.deck, state.shark.market, state.shark.discard, state.shark.cards]) {
    const idx = container.findIndex((c) => (c.physicalId || c.id) === physicalId);
    if (idx >= 0) return container.splice(idx, 1)[0];
  }
  throw new Error(`调试夹具构造失败：找不到鲨鱼实体牌 ${physicalId}`);
}

function ensureSharkMarketSize(state) {
  while (state.shark.market.length < 4 && state.shark.deck.length > 0) {
    state.shark.market.push(state.shark.deck.shift());
  }
}

function setupSharkReady(seed, spaceId = 'cur-0') {
  let state = applyCommand(createGame(seed), { type: 'SETUP_SHARK_DEN', role: 'octopus', spaceId }).state;
  state = applyCommand(state, { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
  return state;
}

function findAgileCandidateState(seed, physicalId) {
  const s = setupSharkReady(seed, 'cur-0');
  const card = takeSharkCard(s, physicalId);
  ensureSharkMarketSize(s);
  s.activeRole = 'shark';
  s.phase = 'shark-move';
  s.shark.drawWindow = false;
  s.shark.cards = [card];
  // 找一步不越过空水流且落点带 incoming 的移动，进入后恢复 shark-move 窗口测试敏捷 180° 转向
  const res = applyCommand(s, {
    type: 'MOVE',
    role: 'shark',
    path: ['edge-911d5c6e-298b-4b1a-8878-8bb8cc96617a:0:a', 'edge-911d5c6e-298b-4b1a-8878-8bb8cc96617a:1:a'],
    destination: 'cur-16',
  });
  if (res.events.some((e) => e.type === 'COMMAND_REJECTED')) {
    throw new Error(`Agile 夹具初始移动构造失败：${res.events[0]?.reason ?? ''}`);
  }
  const moved = res.state;
  moved.phase = 'shark-move';
  moved.shark.drawWindow = true;
  return moved;
}

const EDGE_FIXTURES = [
  {
    id: 'fresh-setup',
    group: 'edge',
    label: '开局并行布置 (setup)',
    description: 'createGame(seed) 初始态：turn 0，章鱼选鲨鱼巢穴与鲨鱼盲摆 9 枚方块并行进行，均完成后开局。',
    build(seed) {
      return createGame(seed);
    },
  },
  {
    id: 'trap-keen-prompt',
    group: 'edge',
    label: '陷阱触发 + 敏锐优先决策 (trap / Observant)',
    description: '陷阱被触发且鲨鱼持有未用的敏锐（Observant）：先由鲨鱼决定忽略或跳过，跳过后切到章鱼结算陷阱。',
    build(seed) {
      const s = setupSharkReady(seed, 'cur-0');
      const observant = takeSharkCard(s, 'shark-S1-5');
      ensureSharkMarketSize(s);
      s.shark.cards = [observant];
      s.turn = 2;
      s.activeRole = 'shark';
      s.phase = 'trap';
      const trapBlock = placeBlockTypeAtZone(s, 'rock-nw', (b) => b.type === 'trap', 'revealed');
      // 保障各种陷阱分支（隐藏 2 个 / 弃水流）都有合法可选目标
      const shellZone = findZoneWithBlock(s, (b, z) => b.type === 'shell' && z.id !== 'rock-nw');
      if (shellZone) s.blocks[shellZone.blockId].visibility = 'revealed';
      const currentDie = pullDie(s, (d) => d.color === 'current', 4);
      s.currentSpaces[2].die = currentDie;
      s.currentSpaces[2].value = 4;
      const strikeDie = pullDie(s, (d) => d.color === 'strike', 5);
      s.shark.hunger.push(strikeDie);
      s.pendingTrap = {
        type: trapBlock.subtype,
        zoneId: trapBlock.zoneId,
        observantDeclined: false,
      };
      return s;
    },
  },
  {
    id: 'empty-market-energy',
    group: 'edge',
    label: '空牌列 3 颗储能结束能量回袋 (empty-market-energy)',
    description: '鲨鱼市场与牌库均空且储能区满 3 颗骰，执行 END_SHARK_ENERGY 将全部储能骰无饥饿回袋并进入章鱼回合。',
    build(seed) {
      const s = setupSharkReady(seed, 'cur-0');
      s.turn = 2;
      s.activeRole = 'shark';
      s.phase = 'shark-energy';
      s.shark.discard.push(...s.shark.market.splice(0), ...s.shark.deck.splice(0));
      for (let i = 0; i < 3; i += 1) {
        s.shark.storedEnergy.push(pullDie(s, (d) => d.color !== 'strike', 2 + i));
      }
      s.shark.energySpent = 0;
      s.shark.energyPurchased = 0;
      s.shark.marketRefreshUsed = false;
      s.shark.marketRefreshMustBuy = false;
      s.shark.energyBonus = 0;
      return s;
    },
  },
  {
    id: 'confrontation-duel',
    group: 'edge',
    label: '对峙双盲秘密选牌 (confrontation)',
    description: '章鱼在岩礁揭示后与鲨鱼进入同时决策（decisionRoles=[octopus,shark]），各自盲选对峙颜色。',
    build(seed) {
      const s = setupSharkReady(seed, 'cur-0');
      placeBlockTypeAtZone(s, 'rock-nw', (b) => b.type === 'octopus', 'revealed');
      const strikeDie = pullDie(s, (d) => d.color === 'strike', 5);
      s.turn = 2;
      s.activeRole = 'shark';
      s.phase = 'confrontation';
      s.confrontation = {
        active: true,
        round: 1,
        remaining: { octopus: ['yellow', 'red', 'turquoise'], shark: ['yellow', 'red', 'turquoise'] },
        chosen: { octopus: null, shark: null },
        die: strikeDie,
        lastResult: null,
        pendingStrategy: null,
      };
      return s;
    },
  },
  {
    id: 'confrontation-last-pair',
    group: 'edge',
    label: '对峙最后 1 对同色牌禁用敌意与自动匹配 (last-pair)',
    description: '双方各仅剩最后 1 张同色对峙牌且鲨鱼持有敌意：敌意被保护禁用，直接打击已揭示章鱼将自动匹配判鲨鱼胜。',
    build(seed) {
      const s = setupSharkReady(seed, 'cur-0');
      placeBlockTypeAtZone(s, 'rock-nw', (b) => b.type === 'octopus', 'revealed');
      const hostile = takeSharkCard(s, 'shark-S3-3');
      ensureSharkMarketSize(s);
      s.shark.cards = [hostile];
      s.shark.pool = [pullDie(s, (d) => d.color === 'strike', 6)];
      s.turn = 4;
      s.activeRole = 'shark';
      s.phase = 'shark-actions';
      s.confrontation = {
        active: false,
        round: 3,
        remaining: { octopus: ['red'], shark: ['red'] },
        chosen: { octopus: null, shark: null },
        die: null,
        lastResult: null,
        pendingStrategy: null,
      };
      return s;
    },
  },
  {
    id: 'fraud-prompt',
    group: 'edge',
    label: '欺诈 (Fraud)：非中央搜到章鱼触发可选交换中央',
    description: '鲨鱼持有欺诈且刚在 rock-nw 搜索揭示章鱼，进入 fraud 窗口可选择与 center 交换或放弃。',
    build(seed) {
      const s = setupSharkReady(seed, 'cur-0');
      const octZone = findZoneWithBlock(s, (b) => b.type === 'octopus');
      if (octZone.id === 'center') {
        const swapTarget = s.zones.find((z) => z.id === 'rock-nw');
        swapZoneBlocks(s, 'center', swapTarget.id);
      }
      placeBlockTypeAtZone(s, 'rock-nw', (b) => b.type === 'octopus', 'revealed');
      const fraud = takeSharkCard(s, 'shark-S2-2');
      ensureSharkMarketSize(s);
      s.shark.cards = [fraud];
      s.turn = 2;
      s.activeRole = 'shark';
      s.phase = 'fraud';
      // 严格不把 blk-octopus 内部 ID 挂进 pendingFraud，守住鲨鱼视图隐私黑名单
      s.pendingFraud = { searchZoneId: 'rock-nw' };
      return s;
    },
  },
  {
    id: 'shuffle-dual-role',
    group: 'edge',
    label: '跨角色秘密混洗 (pendingShuffle)',
    description: '两处区域移入暗袋：章鱼负责盲抽（SHUFFLE_DRAW），随后轮到鲨鱼指定空位放回（SHUFFLE_PLACE）。',
    build(seed) {
      const s = setupSharkReady(seed, 'cur-0');
      s.turn = 1;
      s.activeRole = 'octopus';
      s.phase = 'octopus';
      s.octopus.actionsRemaining = 1;
      const emptyZones = ['rock-nw', 'kelp-n'];
      const bag = [];
      for (const zId of emptyZones) {
        const zone = s.zones.find((z) => z.id === zId);
        const block = s.blocks[zone.blockId];
        zone.blockId = null;
        block.zoneId = null;
        block.location = 'shuffle-bag';
        bag.push(block.id);
      }
      for (const pile of [s.octopus.draw, s.octopus.hand, s.octopus.discard]) {
        const idx = pile.findIndex((c) => c.physicalId === 'octopus-O1-6');
        if (idx >= 0) {
          s.octopus.played.push(pile.splice(idx, 1)[0]);
          break;
        }
      }
      s.pendingShuffle = {
        source: 'octopus-O1-6',
        stage: 'draw',
        decisionRole: 'octopus',
        bag,
        drawn: null,
        emptyZones,
        returnPhase: 'octopus',
        paidCost: 0,
        revealedZoneIds: [],
        step: 1,
      };
      return s;
    },
  },
  {
    id: 'octopus-learn-eat-hidden',
    group: 'edge',
    label: '进食暗堆同回合遮罩与回合末翻开 (eatLearnedThisTurn)',
    description: '本回合已学过 1 张 Eat 牌：eat.top 与待食食物在回合内遮罩且禁学第二张 Eat；结束章鱼回合时自动翻开下一张。',
    build(seed) {
      const s = setupSharkReady(seed, 'cur-0');
      s.turn = 1;
      s.activeRole = 'octopus';
      s.phase = 'octopus';
      s.octopus.actionsRemaining = 0;
      const eatenCard = s.octopus.market.eat.shift();
      s.octopus.discard.push(eatenCard);
      s.octopus.eatLearnedThisTurn = 1;
      const foodId = s.octopus.eatPileFoodId;
      if (foodId) {
        const food = s.blocks[foodId];
        const targetZone = findZoneWithBlock(s, (b) => b.type !== 'octopus');
        const oldBlock = s.blocks[targetZone.blockId];
        oldBlock.location = 'reserve';
        oldBlock.zoneId = null;
        oldBlock.visibility = 'revealed';
        s.reserve.push(oldBlock.id);
        food.location = 'zone';
        food.zoneId = targetZone.id;
        food.visibility = 'revealed';
        targetZone.blockId = food.id;
        s.octopus.eatPileFoodId = null;
      }
      return s;
    },
  },
  {
    id: 'shark-no-strike-hopeless-brink',
    group: 'edge',
    label: '无红骰绝境边缘 (NO_STRIKE_DIE_HOPELESS)',
    description: '饥饿 5/7，储能区持最后一颗红骰(6)与一颗黄骰(5)，购买非红骰牌 shark-S3-1 后再将红骰置入第 6 饥饿格，立即触发无红骰绝境判负。',
    build(seed) {
      const s = setupSharkReady(seed, 'cur-0');
      s.turn = 6;
      s.activeRole = 'shark';
      s.phase = 'shark-energy';
      for (const g of s.shark.growth) {
        g.active = false;
        g.filled = 0;
        g.dice = [];
      }
      for (let i = 0; i < 5; i += 1) {
        s.shark.hunger.push(pullDie(s, (d) => d.color !== 'strike', 4));
      }
      const lastStrike = pullDie(s, (d) => d.color === 'strike', 6);
      const searchEnergy = pullDie(s, (d) => d.color === 'search', 5);
      s.shark.storedEnergy = [lastStrike, searchEnergy];
      // 将其余所有红骰移回供应（bag=0 红骰）
      for (let i = s.shark.bag.length - 1; i >= 0; i -= 1) {
        if (s.shark.bag[i].color === 'strike') {
          const [die] = s.shark.bag.splice(i, 1);
          die.value = null;
          s.shark.supply.push(die);
        }
      }
      // 市场仅保留非红骰非冒险牌（含 cost=4 的 shark-S3-1），牌库清空至弃牌堆，防止买红骰或冒险救场
      const allSharkCards = [
        ...s.shark.market.splice(0),
        ...s.shark.deck.splice(0),
        ...s.shark.cards.splice(0),
        ...s.shark.discard.splice(0),
      ];
      const marketKeepIds = ['shark-S3-1', 'shark-S4-3', 'shark-S1-5', 'shark-S2-4'];
      for (const card of allSharkCards) {
        if (marketKeepIds.includes(card.physicalId)) {
          s.shark.market.push(card);
        } else {
          s.shark.discard.push(card);
        }
      }
      s.shark.energySpent = 0;
      s.shark.energyPurchased = 0;
      s.shark.energyBonus = 0;
      s.shark.marketRefreshUsed = false;
      s.shark.marketRefreshMustBuy = false;
      return s;
    },
  },
  {
    id: 'shark-vigilant-store-energy',
    group: 'edge',
    label: '警觉跨回合保存骰延后入储能 (SHARK_VIGILANT_STORE_ENERGY)',
    description: '前回合由警觉保存的骰子在本回合 shark-actions 无暂存时可移入储能区。',
    build(seed) {
      const s = setupSharkReady(seed, 'cur-0');
      const vigilant = takeSharkCard(s, 'shark-S1-2');
      ensureSharkMarketSize(s);
      vigilant.used = true;
      vigilant.savedTurn = 2;
      vigilant.savedDie = pullDie(s, (d) => d.color === 'current', 5);
      s.shark.cards = [vigilant];
      s.shark.pool = [pullDie(s, (d) => d.color === 'search', 5)];
      s.turn = 4;
      s.activeRole = 'shark';
      s.phase = 'shark-actions';
      s.stagedActions = [];
      return s;
    },
  },
  {
    id: 'shark-swift-two-segments',
    group: 'edge',
    label: '矫健 (Swift) 跨空水流格两段各自递减路线',
    description: 'cur-16(2) 与 cur-17(3) 跨过中间空水流格：Swift 允许两段各自严格递减并仅收首段越过水流进成长待决。',
    build(seed) {
      const s = setupSharkReady(seed, 'cur-0');
      const swift = takeSharkCard(s, 'shark-S2-4');
      ensureSharkMarketSize(s);
      s.shark.cards = [swift];
      const d16 = pullDie(s, (d) => d.color === 'current', 2);
      const d17 = pullDie(s, (d) => d.color === 'current', 3);
      s.currentSpaces[16].die = d16;
      s.currentSpaces[16].value = 2;
      s.currentSpaces[17].die = d17;
      s.currentSpaces[17].value = 3;
      s.turn = 2;
      s.activeRole = 'shark';
      s.phase = 'shark-move';
      s.shark.drawWindow = false;
      return s;
    },
  },
  {
    id: 'shark-growth-reroll-window',
    group: 'edge',
    label: '成长板 1+3 重掷窗口 (drawWindow REROLL)',
    description: '成长板 1 与 3 均已解锁（rerollsLeft=2），位于 shark-move drawWindow=true 窗口，可连续重掷后移动即关闭窗口。',
    build(seed) {
      const s = setupSharkReady(seed, 'cur-0');
      s.shark.growth[0].active = true;
      s.shark.growth[2].active = true;
      s.shark.rerollsUsed = 0;
      s.shark.pool = [
        pullDie(s, (d) => d.color === 'current', 1),
        pullDie(s, (d) => d.color === 'search', 2),
      ];
      s.turn = 2;
      s.activeRole = 'shark';
      s.phase = 'shark-move';
      s.shark.drawWindow = true;
      return s;
    },
  },
];

function buildSharkCardFixture(face, seed) {
  const s = setupSharkReady(seed, 'cur-0');
  s.turn = 2;
  s.activeRole = 'shark';
  const mech = face.mechanismId ?? {
    'shark-S1-4': 'none',
    'shark-S1-6': 'ruthless',
    'shark-S2-2': 'fraud',
    'shark-S3-3': 'hostile',
    'shark-S3-4': 'cunning',
    'shark-S3-5': 'adventure',
    'shark-S4-1': 'ruthless',
  }[face.physicalId] ?? 'none';

  const card = takeSharkCard(s, face.physicalId);
  ensureSharkMarketSize(s);

  switch (mech) {
    case 'none': {
      // 凶狠 (shark-S1-4, cost=10)：置于市场首格，储能备足 11 点以立即买入并获骰
      if (!s.shark.market.some((c) => c.id === card.id)) {
        if (s.shark.market.length >= 4) {
          s.shark.deck.unshift(s.shark.market.pop());
        }
        s.shark.market.unshift(card);
      }
      s.phase = 'shark-energy';
      s.shark.storedEnergy = [
        pullDie(s, (d) => d.color === 'current', 6),
        pullDie(s, (d) => d.color === 'search', 5),
      ];
      s.shark.energySpent = 0;
      s.shark.energyPurchased = 0;
      s.shark.energyBonus = 0;
      return s;
    }
    case 'reactive': {
      s.shark.cards = [card];
      s.phase = 'shark-pre-roll';
      s.shark.drawnDice = [
        pullDie(s, () => true, null),
        pullDie(s, () => true, null),
      ];
      s.shark.drawTarget = 2;
      return s;
    }
    case 'vigilant': {
      s.shark.cards = [card];
      s.phase = 'shark-move';
      s.shark.drawWindow = true;
      s.shark.pool = [pullDie(s, (d) => d.color === 'current', 4)];
      return s;
    }
    case 'daring': {
      s.shark.cards = [card];
      s.phase = 'shark-move';
      s.shark.drawWindow = true;
      s.shark.pool = [
        pullDie(s, (d) => d.color === 'strike', 2),
        pullDie(s, (d) => d.color === 'current', 3),
      ];
      return s;
    }
    case 'observant': {
      s.shark.cards = [card];
      s.phase = 'trap';
      const trapBlock = placeBlockTypeAtZone(s, 'rock-nw', (b) => b.type === 'trap', 'revealed');
      const d2 = pullDie(s, (d) => d.color === 'current', 4);
      s.currentSpaces[2].die = d2;
      s.currentSpaces[2].value = 4;
      s.shark.hunger.push(pullDie(s, (d) => d.color === 'strike', 5));
      s.pendingTrap = {
        type: trapBlock.subtype,
        zoneId: trapBlock.zoneId,
        observantDeclined: false,
      };
      return s;
    }
    case 'ruthless': {
      s.shark.cards = [card];
      s.phase = 'shark-move';
      s.shark.drawWindow = true;
      s.shark.pool = [pullDie(s, (d) => d.color === 'search', 2)];
      return s;
    }
    case 'relentless': {
      s.shark.cards = [card];
      s.phase = 'shark-move';
      s.shark.drawWindow = true;
      s.shark.pool = [
        pullDie(s, (d) => d.color === 'current', 2),
        pullDie(s, (d) => d.color === 'search', 3),
      ];
      return s;
    }
    case 'fraud': {
      s.shark.cards = [card];
      s.phase = 'fraud';
      placeBlockTypeAtZone(s, 'rock-nw', (b) => b.type === 'octopus', 'revealed');
      s.pendingFraud = { searchZoneId: 'rock-nw' };
      return s;
    }
    case 'swift': {
      s.shark.cards = [card];
      s.phase = 'shark-move';
      s.shark.drawWindow = false;
      return s;
    }
    case 'hungry': {
      s.shark.cards = [card];
      s.phase = 'shark-move';
      s.shark.drawWindow = true;
      return s;
    }
    case 'agile': {
      // 将已拿出的真实 card 经由一次真实 MOVE 送入带 incoming 端口的水流格，并保留全 23 牌守恒
      return findAgileCandidateState(seed, face.physicalId);
    }
    case 'hostile': {
      s.shark.cards = [card];
      s.phase = 'shark-move';
      s.shark.drawWindow = true;
      return s;
    }
    case 'cunning': {
      s.shark.cards = [card];
      s.phase = 'shark-move';
      s.shark.drawWindow = true;
      s.shark.pool = [
        pullDie(s, (d) => d.color === 'current', 1),
        pullDie(s, (d) => d.color === 'strike', 6),
      ];
      return s;
    }
    case 'adventure': {
      s.shark.cards = [card];
      s.phase = 'shark-energy';
      s.shark.energySpent = 0;
      s.shark.energyPurchased = 0;
      s.shark.energyBonus = 0;
      return s;
    }
    default:
      throw new Error(`未实现的鲨鱼牌夹具机制：${face.physicalId} (${mech})`);
  }
}

const SHARK_CARD_FIXTURES = SHARK_CATALOG.map((face) => ({
  id: `card-${face.physicalId}`,
  group: 'shark-card',
  physicalId: face.physicalId,
  label: `${face.photoPosition} ${face.name}（${face.energyCost.value}费 · ${face.physicalId}）`,
  description: `鲨鱼实体牌 ${face.physicalId}（${face.name}）即时可执行窗口：${face.text}`,
  build(seed) {
    return buildSharkCardFixture(face, seed);
  },
}));

export const DEBUG_FIXTURES = [...EDGE_FIXTURES, ...SHARK_CARD_FIXTURES];

const FIXTURE_MAP = new Map(DEBUG_FIXTURES.map((entry) => [entry.id, entry]));

export function listDebugFixtures() {
  return DEBUG_FIXTURES.map(({ id, group, physicalId, label, description }) => ({
    id,
    group,
    physicalId: physicalId ?? null,
    label,
    description,
  }));
}

export function resolveDebugFixtureId(id) {
  if (typeof id !== 'string') return null;
  return FIXTURE_MAP.has(id) ? id : null;
}

export function buildDebugFixture(id, seed = 17) {
  if (!isUint32(seed)) {
    throw new TypeError(`buildDebugFixture(id, seed) 需要 uint32 seed，实际为 ${seed}`);
  }
  const entry = FIXTURE_MAP.get(id);
  if (!entry) {
    throw new Error(`未知的调试 Scenario Fixture：${id}`);
  }
  const state = entry.build(seed);
  state.history = [];
  assertStateInvariants(state);
  return state;
}
