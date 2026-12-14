import {
  VALID_DIFFICULTIES,
  VALID_ROLES,
  chooseAiCommand,
  createAiMemory,
  createAiRng,
  updateBelief,
} from '../ai/index.js';

const ROLE_LABELS = Object.freeze({
  octopus: '章鱼 AI',
  shark: '鲨鱼 AI',
});

const ZONE_LABELS = Object.freeze({
  center: '中区',
  'kelp-n': '北昆布林',
  'kelp-e': '东昆布林',
  'kelp-s': '南昆布林',
  'kelp-w': '西昆布林',
  'rock-nw': '西北岩穴',
  'rock-ne': '东北岩穴',
  'rock-se': '东南岩穴',
  'rock-sw': '西南岩穴',
});

const DEN_SPACE_LABELS = Object.freeze({
  'cur-0': '西北巢穴',
  'cur-4': '东北巢穴',
  'cur-8': '东南巢穴',
  'cur-12': '西南巢穴',
});

const FALLBACK_FOOD_LABELS = Object.freeze({
  crab: '螃蟹',
  clam: '蛤蜊',
  mussel: '贻贝',
  snail: '海螺',
});

const BLOCK_TYPE_LABELS = Object.freeze({
  crab: '螃蟹食物',
  clam: '蛤蜊食物',
  mussel: '贻贝食物',
  snail: '海螺食物',
  shell: '空贝壳',
  'double-shell': '双壳',
  trap: '陷阱',
  octopus: '章鱼',
  food: '食物',
});

function assertRoleAndDifficulty(aiRole, difficulty) {
  if (!VALID_ROLES.has(aiRole)) {
    throw new TypeError(`ai-driver 需要有效的 aiRole（octopus/shark），收到：${aiRole}`);
  }
  if (!VALID_DIFFICULTIES.has(difficulty)) {
    throw new TypeError(`ai-driver 需要有效的 difficulty（easy/normal/hard），收到：${difficulty}`);
  }
}

export function deriveAiSeed(baseSeed, aiRole, difficulty = 'normal') {
  assertRoleAndDifficulty(aiRole, difficulty);
  const normalizedBase = Number.isInteger(baseSeed) && baseSeed >= 0 ? baseSeed >>> 0 : 1;
  const text = `${normalizedBase}:${aiRole}:${difficulty}`;
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h >>> 0) || 1;
}

export function humanizeZoneId(zoneId) {
  return ZONE_LABELS[zoneId] || '版图区域';
}

export function humanizeSpaceId(spaceId) {
  if (typeof spaceId !== 'string') return '水域格';
  if (DEN_SPACE_LABELS[spaceId]) return DEN_SPACE_LABELS[spaceId];
  const m = /^cur-(\d+)$/.exec(spaceId);
  if (m) return `${Number(m[1]) + 1}号水流格`;
  return '水域格';
}

export function sanitizeAnnouncement(text) {
  if (typeof text !== 'string') return '';
  let out = text.replace(/棋盘/g, '版图');
  for (const [id, label] of Object.entries(ZONE_LABELS)) {
    if (id === 'center') continue;
    out = out.replaceAll(id, label);
  }
  out = out.replace(/\bcenter\b/g, '中区');
  out = out.replace(/\bcur-(\d+)\b/g, (_, idx) => `${Number(idx) + 1}号水流格`);
  out = out.replace(/\b(?:octopus|shark)-O?\d+-\d+\b/g, '目标卡牌');
  out = out.replace(/\b(?:card|die|blk)-[A-Za-z0-9_-]+\b/g, '目标组件');
  out = out.replace(/\b(?:current|search|strike)-\d+\b/g, '行动骰');
  return out.trim();
}

function uniq(list) {
  return [...new Set((list || []).filter((item) => typeof item === 'string' && item.length > 0))];
}

function collectPublicCardPools(view) {
  return [
    ...(view?.octopus?.hand || []),
    ...(view?.octopus?.played || []),
    ...(view?.octopus?.discard || []),
    ...(view?.shark?.market || []),
    ...(view?.shark?.cards || []),
    ...(view?.shark?.availableCards || []),
    ...(view?.shark?.discard || []),
    ...(view?.shark?.pendingAdventure?.card ? [view.shark.pendingAdventure.card] : []),
  ];
}

function lookupCardName(cmd, prevView, nextView) {
  const pool = [...collectPublicCardPools(prevView), ...collectPublicCardPools(nextView)];
  const match = pool.find((c) => {
    if (!c) return false;
    if (cmd.cardUid && c.uid === cmd.cardUid) return true;
    if (cmd.marketCardId && c.id === cmd.marketCardId) return true;
    if (cmd.cardId && (c.id === cmd.cardId || c.cardId === cmd.cardId)) return true;
    if (cmd.physicalId && c.physicalId === cmd.physicalId) return true;
    return false;
  });
  return match?.name || null;
}

function lookupFoodLabel(foodId, view) {
  const opt = (view?.foodEffectOptions || []).find((f) => f.food === foodId);
  return opt?.name || FALLBACK_FOOD_LABELS[foodId] || '食物';
}

function formatGainSummary(gain, view) {
  if (!gain || typeof gain !== 'object') return '新组件';
  if (gain.kind === 'card') {
    if (gain.pile === 'move') return '移动牌';
    if (gain.pile === 'hide') return '隐藏牌';
    if (gain.pile === 'eat') return '进食牌';
    return '学习新牌';
  }
  if (gain.kind === 'block') {
    const typeLabel = BLOCK_TYPE_LABELS[gain.blockType] || '备用方块';
    const ex = gain.exchangeZoneId ? `（替换${humanizeZoneId(gain.exchangeZoneId)}）` : '';
    return `${typeLabel}${ex}`;
  }
  return '新组件';
}

function viewSignature(view) {
  if (!view) return '';
  const zones = (view.board?.zones || [])
    .map((z) => `${z.id}:${z.block?.visibility || 'empty'}:${z.block?.type || ''}`)
    .join('|');
  const spaces = (view.board?.currentSpaces || [])
    .map((s) => `${s.id}:${s.value ?? ''}`)
    .join(',');
  return [
    view.turn,
    view.phase,
    view.activeRole,
    (view.decisionRoles || []).join('+'),
    view.shark?.position?.spaceId || '',
    view.shark?.hungerCount ?? 0,
    view.octopus?.discardCount ?? 0,
    view.octopus?.handCount ?? 0,
    (view.foodTrack || []).join(','),
    zones,
    spaces,
  ].join('#');
}

export function summarizeAiAction({
  command,
  aiRole,
  prevView = null,
  nextView = null,
  events = [],
} = {}) {
  if (!command || typeof command.type !== 'string') {
    return {
      type: 'NONE',
      aiRole,
      announcement: '',
      highlightZones: [],
      highlightSpaces: [],
      setupSequence: [],
      isConfrontationSecret: false,
      rollAnim: false,
    };
  }

  const roleLabel = ROLE_LABELS[aiRole] || 'AI';
  const type = command.type;
  const highlightZones = [];
  const highlightSpaces = [];
  let setupSequence = [];
  let isConfrontationSecret = false;
  let rollAnim = false;
  let announcement = '';

  switch (type) {
    case 'SETUP_SHARK_DEN': {
      if (command.spaceId) highlightSpaces.push(command.spaceId);
      announcement = `${roleLabel}将鲨鱼放置在${humanizeSpaceId(command.spaceId)}`;
      break;
    }
    case 'SETUP_PLACE_BLOCK': {
      if (command.zoneId) {
        highlightZones.push(command.zoneId);
        setupSequence = [command.zoneId];
      }
      announcement = `${roleLabel}在${humanizeZoneId(command.zoneId)}盲摆了一枚方块`;
      break;
    }
    case 'SETUP_AUTO_PLACE_BLOCKS': {
      const ev = (events || []).find((e) => e?.type === 'SETUP_BLOCKS_AUTO_PLACED');
      setupSequence = Array.isArray(ev?.zoneIds)
        ? ev.zoneIds.filter((z) => typeof z === 'string')
        : [];
      highlightZones.push(...setupSequence);
      const count = setupSequence.length || 9;
      announcement = `${roleLabel}开始按顺序盲摆 ${count} 枚起始方块`;
      break;
    }
    case 'CONFRONTATION_CHOICE': {
      isConfrontationSecret = true;
      announcement = `${roleLabel}已暗选一张秘密对峙牌`;
      break;
    }
    case 'CONFRONTATION_STRATEGY': {
      if (command.zoneId) highlightZones.push(command.zoneId);
      if (command.spaceId) highlightSpaces.push(command.spaceId);
      if (command.zoneId) {
        const isShuffleStage = prevView?.confrontation?.pendingStrategy?.stage === 'shuffle';
        announcement = isShuffleStage
          ? `${roleLabel}发动墨汁遁逃：与${humanizeZoneId(command.zoneId)}混洗`
          : `${roleLabel}执行生存策略：与${humanizeZoneId(command.zoneId)}交换或互动`;
      } else if (command.spaceId) {
        announcement = `${roleLabel}执行生存策略：将鲨鱼迁至${humanizeSpaceId(command.spaceId)}`;
      } else {
        announcement = `${roleLabel}发动墨汁遁逃：将章鱼重新隐藏`;
      }
      break;
    }
    case 'CONFRONTATION_SKIP_STRATEGY': {
      announcement = `${roleLabel}跳过了对峙生存策略`;
      break;
    }
    case 'OCTOPUS_DRAW': {
      announcement = `${roleLabel}抽牌补满手牌上限`;
      break;
    }
    case 'END_OCTOPUS_TURN': {
      announcement = `${roleLabel}结束了章鱼回合`;
      break;
    }
    case 'OCTOPUS_PLAY_CARD': {
      const cardName = lookupCardName(command, prevView, nextView) || '手牌';
      const revealZones = Array.isArray(command.reveal) ? command.reveal : [];
      highlightZones.push(...revealZones);
      const tgt = command.target || {};
      if (tgt.zoneId) highlightZones.push(tgt.zoneId);
      if (Array.isArray(tgt.zoneIds)) highlightZones.push(...tgt.zoneIds);
      if (Array.isArray(tgt.pairs)) {
        for (const pair of tgt.pairs) {
          if (Array.isArray(pair)) highlightZones.push(...pair);
        }
      }
      if (Array.isArray(tgt.gains)) {
        for (const g of tgt.gains) {
          if (g?.exchangeZoneId) highlightZones.push(g.exchangeZoneId);
        }
      }
      const revealText = revealZones.length
        ? `（揭示${revealZones.map(humanizeZoneId).join('、')}支付费用）`
        : '';
      let targetText = '';
      if (tgt.zoneId) targetText = `，目标${humanizeZoneId(tgt.zoneId)}`;
      else if (Array.isArray(tgt.zoneIds) && tgt.zoneIds.length) {
        targetText = `，作用于${tgt.zoneIds.map(humanizeZoneId).join('、')}`;
      } else if (Array.isArray(tgt.pairs) && tgt.pairs.length) {
        targetText = `，交换${tgt.pairs.map((p) => `${humanizeZoneId(p[0])}↔${humanizeZoneId(p[1])}`).join('、')}`;
      } else if (Array.isArray(tgt.gains) && tgt.gains.length) {
        targetText = `，学习${tgt.gains.map((g) => formatGainSummary(g, prevView)).join('、')}`;
      }
      announcement = `${roleLabel}打出了「${cardName}」${revealText}${targetText}`;
      break;
    }
    case 'OCTOPUS_DISCARD_HIDE': {
      const cardName = lookupCardName(command, prevView, nextView) || '手牌';
      if (command.zoneId) highlightZones.push(command.zoneId);
      announcement = command.zoneId
        ? `${roleLabel}弃置「${cardName}」并隐藏了${humanizeZoneId(command.zoneId)}`
        : `${roleLabel}弃置了「${cardName}」`;
      break;
    }
    case 'USE_FOOD_EFFECT': {
      const foodName = lookupFoodLabel(command.food, prevView || nextView);
      const gains = Array.isArray(command.gains) ? command.gains : [];
      for (const g of gains) {
        if (g?.exchangeZoneId) highlightZones.push(g.exchangeZoneId);
      }
      if (command.food === 'mussel') {
        announcement = gains.length
          ? `${roleLabel}使用了「${foodName}」效果并学习了${formatGainSummary(gains[0], prevView)}`
          : `${roleLabel}激活了「${foodName}」效果（本次未学习新项）`;
      } else {
        announcement = `${roleLabel}使用了「${foodName}」效果`;
      }
      break;
    }
    case 'CONTINUE_LEARNING': {
      if (command.gain?.exchangeZoneId) highlightZones.push(command.gain.exchangeZoneId);
      announcement = `${roleLabel}继续学习并获得了${formatGainSummary(command.gain, prevView)}`;
      break;
    }
    case 'END_LEARNING': {
      announcement = `${roleLabel}结束了学习阶段`;
      break;
    }
    case 'RESOLVE_LEARNING_TOPDECK': {
      if (command.skip) {
        announcement = `${roleLabel}选择跳过置顶，刚学的牌留在弃牌堆`;
      } else {
        const cardName = lookupCardName(command, prevView, nextView) || '新获得的牌';
        announcement = `${roleLabel}将「${cardName}」置顶放回抽牌堆`;
      }
      break;
    }
    case 'START_SNAIL_SEARCH': {
      const fromText = command.from === 'draw' ? '抽牌堆' : command.from === 'discard' ? '弃牌堆' : '全部牌堆';
      announcement = `${roleLabel}使用「海螺」效果检索${fromText}`;
      break;
    }
    case 'SELECT_SNAIL_CARD': {
      if (command.from === 'discard') {
        const cardName = lookupCardName(command, prevView, nextView) || '目标卡牌';
        announcement = `${roleLabel}通过海螺从弃牌堆取回了「${cardName}」`;
      } else {
        announcement = `${roleLabel}通过海螺从抽牌堆秘密取回 1 张手牌`;
      }
      break;
    }
    case 'RESOLVE_CARD_EFFECT': {
      if (command.zoneId) highlightZones.push(command.zoneId);
      if (Array.isArray(command.zoneIds)) highlightZones.push(...command.zoneIds);
      if (command.zoneId) {
        announcement = `${roleLabel}选择了${humanizeZoneId(command.zoneId)}完成卡牌后续效果`;
      } else if (Array.isArray(command.zoneIds) && command.zoneIds.length) {
        announcement = `${roleLabel}选择了${command.zoneIds.map(humanizeZoneId).join('、')}完成卡牌后续效果`;
      } else {
        announcement = `${roleLabel}完成了当前卡牌后续效果`;
      }
      break;
    }
    case 'SHUFFLE_DRAW': {
      announcement = `${roleLabel}在混洗中盲抽了 1 枚隐藏方块`;
      break;
    }
    case 'SHUFFLE_PLACE': {
      if (command.zoneId) highlightZones.push(command.zoneId);
      announcement = `${roleLabel}将盲抽的方块放回${humanizeZoneId(command.zoneId)}`;
      break;
    }
    case 'RESOLVE_TRAP': {
      const ch = command.choice || {};
      if (ch.spaceId) highlightSpaces.push(ch.spaceId);
      if (Array.isArray(ch.spaceIds)) highlightSpaces.push(...ch.spaceIds);
      if (Array.isArray(ch.zoneIds)) highlightZones.push(...ch.zoneIds);
      if (ch.spaceId) {
        announcement = `${roleLabel}结算陷阱：作用于${humanizeSpaceId(ch.spaceId)}`;
      } else if (Array.isArray(ch.spaceIds) && ch.spaceIds.length) {
        announcement = `${roleLabel}结算陷阱：弃除了${ch.spaceIds.map(humanizeSpaceId).join('、')}的水流骰`;
      } else if (Array.isArray(ch.zoneIds) && ch.zoneIds.length) {
        announcement = `${roleLabel}结算陷阱：隐藏了${ch.zoneIds.map(humanizeZoneId).join('、')}`;
      } else {
        announcement = `${roleLabel}完成了陷阱结算`;
      }
      break;
    }
    case 'DRAW_AND_ROLL': {
      announcement = `${roleLabel}从骰袋抽取了本回合行动骰`;
      break;
    }
    case 'RECYCLE_CURRENT': {
      if (command.spaceId) highlightSpaces.push(command.spaceId);
      announcement = `${roleLabel}回收了${humanizeSpaceId(command.spaceId)}的水流骰入袋`;
      break;
    }
    case 'ROLL_DRAWN_DICE': {
      rollAnim = true;
      announcement = `${roleLabel}掷出了本回合行动骰`;
      break;
    }
    case 'REROLL': {
      rollAnim = true;
      announcement = `${roleLabel}使用重掷重新投掷了部分骰子`;
      break;
    }
    case 'PLACE_CURRENT': {
      if (command.spaceId) highlightSpaces.push(command.spaceId);
      const die = (prevView?.shark?.pool || []).find((d) => d.id === command.dieId);
      const valText = die?.value ? `（${die.value} 点）` : '';
      announcement = `${roleLabel}在${humanizeSpaceId(command.spaceId)}放置了水流骰${valText}`;
      break;
    }
    case 'MOVE': {
      if (command.destination) highlightSpaces.push(command.destination);
      announcement = command.swiftCardId
        ? `${roleLabel}发动「矫健」高速游向${humanizeSpaceId(command.destination)}`
        : `${roleLabel}沿着水流游到了${humanizeSpaceId(command.destination)}`;
      break;
    }
    case 'SEARCH': {
      if (command.zoneId) highlightZones.push(command.zoneId);
      announcement = `${roleLabel}在${humanizeZoneId(command.zoneId)}布置了黄色搜索骰`;
      break;
    }
    case 'STRIKE': {
      if (command.zoneId) highlightZones.push(command.zoneId);
      announcement = `${roleLabel}在${humanizeZoneId(command.zoneId)}布置了红色打击骰`;
      break;
    }
    case 'END_ACTION_PLACEMENT': {
      announcement = `${roleLabel}结束布置，准备依次揭示行动骰`;
      break;
    }
    case 'REVEAL_ACTION': {
      if (command.zoneId) highlightZones.push(command.zoneId);
      announcement = `${roleLabel}揭示了位于${humanizeZoneId(command.zoneId)}的行动骰`;
      break;
    }
    case 'STORE_ENERGY_DICE': {
      announcement = `${roleLabel}将选定骰子存入储能区`;
      break;
    }
    case 'SHARK_VIGILANT_STORE_ENERGY': {
      announcement = `${roleLabel}将「警惕」暂存的骰子转入储能区`;
      break;
    }
    case 'SHARK_BUY_CARD': {
      const cardName = lookupCardName(command, prevView, nextView) || '鲨鱼技能牌';
      announcement = `${roleLabel}购买了「${cardName}」`;
      break;
    }
    case 'SHARK_REFRESH_CARD': {
      const cardName = lookupCardName(command, prevView, nextView) || '市场牌';
      announcement = `${roleLabel}消耗 1 点能量替换了「${cardName}」`;
      break;
    }
    case 'SHARK_ADVENTURE': {
      announcement = `${roleLabel}发动「冒险」翻看牌库顶牌`;
      break;
    }
    case 'SHARK_ADVENTURE_GAIN': {
      announcement = `${roleLabel}通过「冒险」获取了额外行动骰`;
      break;
    }
    case 'SHARK_ADVENTURE_KEEP': {
      const cardName = prevView?.shark?.pendingAdventure?.card?.name || '冒险技能牌';
      announcement = `${roleLabel}选择保留「${cardName}」到待使用区`;
      break;
    }
    case 'END_SHARK_ENERGY': {
      announcement = command.hungerDieId
        ? `${roleLabel}将 1 颗已花费的储能骰置于饥饿轨，结束能量阶段`
        : `${roleLabel}结束了能量阶段`;
      break;
    }
    case 'END_SHARK_TURN': {
      announcement = `${roleLabel}结束了鲨鱼回合`;
      break;
    }
    case 'SHARK_OBSERVANT': {
      announcement = `${roleLabel}发动「敏锐」忽略了陷阱效果`;
      break;
    }
    case 'SHARK_SKIP_OBSERVANT': {
      announcement = `${roleLabel}未使用「敏锐」，准备结算陷阱`;
      break;
    }
    case 'SHARK_FRAUD': {
      const targetZone = prevView?.pendingFraud?.searchZoneId;
      if (targetZone) highlightZones.push(targetZone);
      highlightZones.push('center');
      announcement = targetZone
        ? `${roleLabel}发动「欺诈」将${humanizeZoneId(targetZone)}与中区交换`
        : `${roleLabel}发动了「欺诈」`;
      break;
    }
    case 'SHARK_SKIP_FRAUD': {
      announcement = `${roleLabel}放弃使用「欺诈」`;
      break;
    }
    case 'SHARK_HOSTILE': {
      announcement = `${roleLabel}发动「敌视」随机废弃双方 1 张同色对峙牌`;
      break;
    }
    case 'SHARK_REACTIVE': {
      announcement = `${roleLabel}发动「敏锐反应」微调了待掷行动骰`;
      break;
    }
    case 'SHARK_AGILE': {
      announcement = `${roleLabel}发动「矫健」调转游动朝向 180°`;
      break;
    }
    case 'SHARK_CUNNING': {
      announcement = `${roleLabel}发动「狡诈」互换了两颗行动骰的点数`;
      break;
    }
    case 'SHARK_RUTHLESS': {
      announcement = `${roleLabel}发动「狠辣」提升了行动骰点数`;
      break;
    }
    case 'SHARK_HUNGRY': {
      rollAnim = true;
      if (command.spaceId) highlightSpaces.push(command.spaceId);
      announcement = command.spaceId
        ? `${roleLabel}发动「饥饿」回收${humanizeSpaceId(command.spaceId)}并额外抽掷 1 颗骰`
        : `${roleLabel}发动「饥饿」额外抽掷了 1 颗骰`;
      break;
    }
    case 'SHARK_RELENTLESS': {
      rollAnim = true;
      announcement = `${roleLabel}发动「残酷」重掷了行动骰`;
      break;
    }
    case 'SHARK_VIGILANT': {
      announcement = `${roleLabel}发动「警惕」保存了 1 颗行动骰备用`;
      break;
    }
    case 'SHARK_DARING': {
      announcement = `${roleLabel}发动「无畏」将 1 颗打击骰直接设为 6 点`;
      break;
    }
    default: {
      announcement = `${roleLabel}执行了一步行动`;
      break;
    }
  }

  return {
    type,
    aiRole,
    announcement: sanitizeAnnouncement(announcement),
    highlightZones: uniq(highlightZones),
    highlightSpaces: uniq(highlightSpaces),
    setupSequence,
    isConfrontationSecret,
    rollAnim,
  };
}

export function createAiDriver({
  aiRole,
  difficulty = 'normal',
  baseSeed = 1,
  rngState = null,
  memory = null,
  budgetMs,
} = {}) {
  assertRoleAndDifficulty(aiRole, difficulty);

  let rng = createAiRng(
    Number.isInteger(rngState) && rngState >= 0
      ? rngState
      : deriveAiSeed(baseSeed, aiRole, difficulty),
  );
  let aiMemory = memory && memory.role === aiRole
    ? structuredClone(memory)
    : createAiMemory(aiRole);
  let lastObservedSig = '';

  function isAiTurn(view) {
    if (!view || view.phase === 'gameover' || view.phase === 'confrontation-resolved') {
      return false;
    }
    if (!Array.isArray(view.decisionRoles) || !view.decisionRoles.includes(aiRole)) {
      return false;
    }
    if (view.role === aiRole) {
      return Array.isArray(view.legalCommands)
        && view.legalCommands.some((c) => c && (c.role === undefined || c.role === aiRole));
    }
    return true;
  }

  function observeState(aiView) {
    if (!aiView || aiView.role !== aiRole) return;
    const sig = viewSignature(aiView);
    if (sig && sig === lastObservedSig) return;
    aiMemory = updateBelief(aiMemory, aiView, difficulty);
    lastObservedSig = sig;
  }

  function decide(aiView) {
    if (!isAiTurn(aiView)) return null;
    if (aiView.role !== aiRole) {
      throw new TypeError(`ai-driver.decide 需要 ${aiRole} 视角脱敏 view，收到 ${aiView.role}`);
    }
    const { command, nextMemory } = chooseAiCommand({
      view: aiView,
      legalCommands: aiView.legalCommands,
      memory: aiMemory,
      difficulty,
      rng,
      budgetMs,
    });
    aiMemory = nextMemory;
    lastObservedSig = '';
    return command ? { command } : null;
  }

  function step({ aiView, apply } = {}) {
    if (typeof apply !== 'function') {
      throw new TypeError('ai-driver.step 需要传入 apply(command) 回调');
    }
    if (!isAiTurn(aiView)) return null;
    const decision = decide(aiView);
    if (!decision?.command) return null;

    const result = apply(decision.command) || {};
    const events = Array.isArray(result.events) ? result.events : [];
    const rejected = events.find((e) => e?.type === 'COMMAND_REJECTED');
    if (rejected) {
      throw new Error(`AI 指令被引擎拒绝 (${aiRole}/${difficulty}/${decision.command.type}): ${rejected.reason || ''}`);
    }
    const nextAiView = result.nextAiView || (result.nextView?.role === aiRole ? result.nextView : null);
    if (nextAiView) {
      lastObservedSig = viewSignature(nextAiView);
    }
    const summary = summarizeAiAction({
      command: decision.command,
      aiRole,
      prevView: aiView,
      nextView: nextAiView || result.nextView || null,
      events,
    });
    return {
      command: decision.command,
      events,
      summary,
      nextView: result.nextView || nextAiView || null,
      nextAiView,
    };
  }

  function getSerializableState() {
    return {
      aiRngState: rng.getState() >>> 0,
      aiMemory: structuredClone(aiMemory),
    };
  }

  function restoreSerializableState({ aiRngState: nextRngState = null, aiMemory: nextMem = null } = {}) {
    rng = createAiRng(
      Number.isInteger(nextRngState) && nextRngState >= 0
        ? nextRngState
        : deriveAiSeed(baseSeed, aiRole, difficulty),
    );
    aiMemory = nextMem && nextMem.role === aiRole
      ? structuredClone(nextMem)
      : createAiMemory(aiRole);
    lastObservedSig = '';
  }

  return {
    getAiRole: () => aiRole,
    getDifficulty: () => difficulty,
    isAiTurn,
    observeState,
    decide,
    step,
    getSerializableState,
    restoreSerializableState,
  };
}
