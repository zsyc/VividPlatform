import { DAY_V15_PORTS, DAY_V15_TURNS } from '../geometry/day-v15-ports.js';

export const VALID_ROLES = new Set(['shark', 'octopus']);
export const VALID_DIFFICULTIES = new Set(['easy', 'normal', 'hard']);

export const ZONE_IDS = Object.freeze([
  'center',
  'kelp-n',
  'kelp-e',
  'kelp-s',
  'kelp-w',
  'rock-nw',
  'rock-ne',
  'rock-se',
  'rock-sw',
]);

export const ZONE_NEIGHBORS = Object.freeze({
  center: ['kelp-n', 'kelp-e', 'kelp-s', 'kelp-w'],
  'kelp-n': ['center', 'rock-ne', 'rock-nw'],
  'kelp-e': ['center', 'rock-ne', 'rock-se'],
  'kelp-s': ['center', 'rock-se', 'rock-sw'],
  'kelp-w': ['center', 'rock-sw', 'rock-nw'],
  'rock-nw': ['kelp-w', 'kelp-n'],
  'rock-ne': ['kelp-n', 'kelp-e'],
  'rock-se': ['kelp-e', 'kelp-s'],
  'rock-sw': ['kelp-s', 'kelp-w'],
});

export const ZONE_VALUE = Object.freeze({
  center: 2,
  'kelp-n': 4,
  'kelp-e': 4,
  'kelp-s': 4,
  'kelp-w': 4,
  'rock-nw': 5,
  'rock-ne': 5,
  'rock-se': 5,
  'rock-sw': 5,
});

export const DEN_SPACES = Object.freeze(['cur-0', 'cur-4', 'cur-8', 'cur-12']);

export const DEN_ZONE_BY_SPACE = Object.freeze({
  'cur-0': 'rock-nw',
  'cur-4': 'rock-ne',
  'cur-8': 'rock-se',
  'cur-12': 'rock-sw',
});

export const SPACE_IDS = Object.freeze(Array.from({ length: 20 }, (_, i) => `cur-${i}`));

export const CURRENT_ADJACENCY = Object.freeze({
  'cur-0': ['rock-nw'],
  'cur-1': ['rock-nw', 'kelp-n'],
  'cur-2': ['kelp-n', 'center'],
  'cur-3': ['kelp-n', 'rock-ne'],
  'cur-4': ['rock-ne'],
  'cur-5': ['rock-ne', 'kelp-e'],
  'cur-6': ['kelp-e', 'center'],
  'cur-7': ['kelp-e', 'rock-se'],
  'cur-8': ['rock-se'],
  'cur-9': ['rock-se', 'kelp-s'],
  'cur-10': ['kelp-s', 'center'],
  'cur-11': ['kelp-s', 'rock-sw'],
  'cur-12': ['rock-sw'],
  'cur-13': ['rock-sw', 'kelp-w'],
  'cur-14': ['kelp-w', 'center'],
  'cur-15': ['kelp-w', 'rock-nw'],
  'cur-16': ['kelp-n'],
  'cur-17': ['kelp-e'],
  'cur-18': ['kelp-s'],
  'cur-19': ['kelp-w'],
});

const SPACE_SET = new Set(SPACE_IDS);

let cachedPortGraph = null;

function getPortGraph() {
  if (cachedPortGraph) return cachedPortGraph;
  const lookup = new Map();
  for (const [vertex, ports] of Object.entries(DAY_V15_PORTS)) {
    for (const port of ports) {
      lookup.set(port.id, { ...port, vertex });
    }
  }
  const spaceNeighbors = Object.fromEntries(SPACE_IDS.map((s) => [s, new Set()]));
  function collectDirectTargets(vertex, incoming, visitedJunctions, outSet) {
    const allowed = incoming === null
      ? (DAY_V15_PORTS[vertex] || []).map((p) => p.id)
      : (DAY_V15_TURNS[vertex]?.[incoming] ?? []);
    for (const id of allowed) {
      const port = lookup.get(id);
      if (!port) continue;
      if (SPACE_SET.has(port.to)) {
        outSet.add(port.to);
      } else if (!visitedJunctions.has(port.to)) {
        const nextVisited = new Set(visitedJunctions);
        nextVisited.add(port.to);
        collectDirectTargets(port.to, port.opposite, nextVisited, outSet);
      }
    }
  }
  for (const spaceId of SPACE_IDS) {
    collectDirectTargets(spaceId, null, new Set(), spaceNeighbors[spaceId]);
  }
  cachedPortGraph = {
    lookup,
    spaceNeighbors: Object.fromEntries(
      Object.entries(spaceNeighbors).map(([k, set]) => [k, [...set]]),
    ),
  };
  return cachedPortGraph;
}

/**
 * 根据移动 path 尾端口查出抵达目标水流格时的 incoming 端口 ID（纯几何查表）。
 */
export function arrivalIncomingForPath(path) {
  if (!Array.isArray(path) || path.length === 0) return null;
  const { lookup } = getPortGraph();
  const lastPort = lookup.get(path[path.length - 1]);
  return lastPort?.opposite ?? null;
}

/**
 * 在只读取几何常量的前提下枚举合法鲨鱼移动终点（支持 currents 投影和 reversed 180° 状态）。
 */
export function enumerateProjectedMoves(position, currents) {
  if (!position?.spaceId || !SPACE_SET.has(position.spaceId)) {
    return { moves: [], fallback: [] };
  }
  const { lookup } = getPortGraph();
  let turns = DAY_V15_TURNS;
  if (position.reversed && position.incoming !== null) {
    const incomingPort = DAY_V15_PORTS[position.spaceId]?.find((p) => p.id === position.incoming);
    if (!incomingPort) return { moves: [], fallback: [] };
    turns = {
      ...DAY_V15_TURNS,
      [position.spaceId]: {
        ...DAY_V15_TURNS[position.spaceId],
        [position.incoming]: [incomingPort.id],
      },
    };
  }
  const moves = [];
  const firstSpaces = [];
  function visit(vertex, incoming, passed, lastValue, visited) {
    const allowed = incoming === null
      ? (DAY_V15_PORTS[vertex] || []).map((p) => p.id)
      : (turns[vertex]?.[incoming] ?? []);
    for (const id of allowed) {
      const port = lookup.get(id);
      if (!port || port.vertex !== vertex) continue;
      const next = port.to;
      if (visited.has(next)) continue;
      const seen = new Set(visited);
      seen.add(next);
      if (!SPACE_SET.has(next)) {
        visit(next, port.opposite, passed, lastValue, seen);
        continue;
      }
      const value = currents[next] ?? null;
      const passedNext = [...passed, next];
      if (passed.length === 0) {
        firstSpaces.push({ destination: next, incoming: port.opposite });
      }
      if (value === null) {
        moves.push({
          destination: next,
          spaces: passedNext,
          incoming: port.opposite,
          skipped: passedNext.slice(0, -1),
        });
      } else if (value < lastValue) {
        visit(next, port.opposite, passedNext, value, seen);
      }
    }
  }
  visit(position.spaceId, position.incoming ?? null, [], Infinity, new Set([position.spaceId]));
  const fallback = moves.length
    ? []
    : firstSpaces
        .filter((m) => (currents[m.destination] ?? null) !== null)
        .map((m) => ({ destination: m.destination, incoming: m.incoming, skipped: [], removeToBag: m.destination }));
  return { moves, fallback };
}

/**
 * 基于几何邻接计算从某水流格到所有水流格和所有版图区域的最短步数（BFS）。
 */
export function buildSpaceDistances(fromSpaceId, currentSpaces = null) {
  const { spaceNeighbors } = getPortGraph();
  const spaceDist = Object.fromEntries(SPACE_IDS.map((s) => [s, 99]));
  if (fromSpaceId && SPACE_SET.has(fromSpaceId)) {
    spaceDist[fromSpaceId] = 0;
    const queue = [fromSpaceId];
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      const d = spaceDist[cur];
      for (const nb of spaceNeighbors[cur] || []) {
        if (spaceDist[nb] > d + 1) {
          spaceDist[nb] = d + 1;
          queue.push(nb);
        }
      }
    }
  }
  const zoneDist = Object.fromEntries(ZONE_IDS.map((z) => [z, 99]));
  const adjMap = new Map();
  if (Array.isArray(currentSpaces)) {
    for (const sp of currentSpaces) {
      adjMap.set(sp.id, sp.adjacentZones || CURRENT_ADJACENCY[sp.id] || []);
    }
  }
  for (const spaceId of SPACE_IDS) {
    const d = spaceDist[spaceId];
    const adj = adjMap.get(spaceId) || CURRENT_ADJACENCY[spaceId] || [];
    for (const z of adj) {
      if (d < zoneDist[z]) zoneDist[z] = d;
    }
  }
  return { spaceDist, zoneDist };
}

let cachedAllDistances = null;
export function getStaticSpaceDistance(fromSpaceId, toSpaceId) {
  if (!cachedAllDistances) {
    cachedAllDistances = Object.fromEntries(
      SPACE_IDS.map((s) => [s, buildSpaceDistances(s).spaceDist]),
    );
  }
  return cachedAllDistances[fromSpaceId]?.[toSpaceId] ?? 99;
}

function emptyZoneMap(fillValue = 0) {
  return Object.fromEntries(ZONE_IDS.map((id) => [id, fillValue]));
}

export function createAiMemory(role) {
  if (!VALID_ROLES.has(role)) {
    throw new TypeError(`createAiMemory(role) 的 role 必须是 'shark' 或 'octopus'，实际收到：${role}`);
  }
  const uniformProb = 1 / ZONE_IDS.length;
  return {
    version: 1,
    role,
    stepCount: 0,
    lastTurn: -1,
    lastPhase: null,
    prevZones: {},
    prevSharkSpace: null,
    prevOctopusDiscardCount: 0,
    prevOctopusTrashCount: 0,
    prevFoodTrackLen: 0,
    prevShuffleEmptyZones: [],
    lastShuffleZones: [],
    lastShuffleTurn: -1,
    sharkBelief: {
      octopusProb: emptyZoneMap(uniformProb),
      knownLastType: emptyZoneMap(null),
      knownTrapRisk: emptyZoneMap(0),
      lastKnownOctopusZone: null,
    },
    octopusBelief: {
      zoneExposure: emptyZoneMap(0),
      sharkSawOctopusAt: null,
      sharkSawOctopusTurn: -1,
      estimatedBagDice: { current: 7, search: 3, strike: 1 },
    },
  };
}

function snapshotZonesFromView(view) {
  const out = {};
  for (const z of view?.board?.zones || []) {
    out[z.id] = z.block
      ? {
          visibility: z.block.visibility,
          type: z.block.type ?? null,
          subtype: z.block.subtype ?? null,
          used: Boolean(z.block.used),
        }
      : null;
  }
  return out;
}

function normalizeProbs(probMap, hiddenSet) {
  let sum = 0;
  for (const id of ZONE_IDS) {
    if (!hiddenSet.has(id)) {
      probMap[id] = 0;
    } else {
      probMap[id] = Math.max(0, Number.isFinite(probMap[id]) ? probMap[id] : 0);
      sum += probMap[id];
    }
  }
  if (sum <= 1e-9) {
    const count = hiddenSet.size;
    if (count > 0) {
      const uniform = 1 / count;
      for (const id of hiddenSet) probMap[id] = uniform;
    }
    return;
  }
  for (const id of hiddenSet) {
    probMap[id] /= sum;
  }
}

function diffuseNeighborMass(probMap, factor = 0.25) {
  const next = emptyZoneMap(0);
  for (const z of ZONE_IDS) {
    const nbs = ZONE_NEIGHBORS[z] || [];
    const stay = 1 - factor;
    next[z] += (probMap[z] ?? 0) * stay;
    if (nbs.length > 0) {
      const share = ((probMap[z] ?? 0) * factor) / nbs.length;
      for (const nb of nbs) next[nb] += share;
    }
  }
  for (const z of ZONE_IDS) probMap[z] = next[z];
}

function estimateSharkBagDice(view) {
  const total = { current: 7, search: 3, strike: 1 };
  const owned = [
    ...(view?.shark?.cards || []),
    ...(view?.shark?.availableCards || []),
  ];
  for (const card of owned) {
    if (card?.available && card?.diceGranted === false) continue;
    for (const color of card?.dice || []) {
      if (total[color] !== undefined) total[color] += 1;
    }
  }
  for (const die of view?.shark?.hunger || []) {
    if (total[die.color] !== undefined) total[die.color] -= 1;
  }
  for (const die of view?.shark?.storedEnergy || []) {
    if (total[die.color] !== undefined) total[die.color] -= 1;
  }
  for (const sp of view?.board?.currentSpaces || []) {
    if (sp.value !== null) total.current -= 1;
  }
  const growthDiceEstimate = (view?.shark?.growth || []).reduce((acc, g) => acc + (g.filled || 0), 0)
    + (view?.shark?.pendingGrowth?.length || 0);
  // 成长轨主要吸收水流/搜索骰，按比例温和扣除以防负数
  let remGrowth = growthDiceEstimate;
  for (const c of ['current', 'search']) {
    const take = Math.min(total[c], Math.ceil(remGrowth / 2));
    total[c] -= take;
    remGrowth -= take;
  }
  return {
    current: Math.max(0, total.current),
    search: Math.max(0, total.search),
    strike: Math.max(0, total.strike),
  };
}

/**
 * 纯函数更新 AI 信念记忆：严格只读 view，绝不修改入参 memory 或 view。
 */
export function updateBelief(memory, view, difficulty = 'normal') {
  if (!view || !VALID_ROLES.has(view.role)) {
    throw new TypeError('updateBelief 需要有效的 view.role');
  }
  const base = memory ? structuredClone(memory) : createAiMemory(view.role);
  const currentZones = snapshotZonesFromView(view);
  const hiddenSet = new Set();
  const revealedOctopusZones = [];
  for (const z of ZONE_IDS) {
    const blk = currentZones[z];
    if (!blk) continue;
    if (blk.visibility === 'hidden') hiddenSet.add(z);
    if (blk.visibility === 'revealed' && blk.type === 'octopus') revealedOctopusZones.push(z);
  }

  const prevZones = base.prevZones || {};
  const discard = view.octopus?.discard || [];
  const trash = view.octopus?.trash || [];
  const prevDiscard = base.prevOctopusDiscardCount || 0;
  const newDiscards = discard.length >= prevDiscard ? discard.slice(prevDiscard) : discard;
  const newTrashes = trash.slice(base.prevOctopusTrashCount || 0);
  const newPublicCards = [...newDiscards, ...newTrashes];
  const shuffleZonesNow = view.pendingShuffle?.emptyZones || [];
  const plausibleSet = new Set(hiddenSet);
  for (const ez of shuffleZonesNow) {
    if (ZONE_IDS.includes(ez)) plausibleSet.add(ez);
  }
  const foodAdded = (view.foodTrack?.length || 0) > (base.prevFoodTrackLen || 0);

  if (difficulty === 'easy') {
    const prob = emptyZoneMap(0);
    if (revealedOctopusZones.length > 0) {
      prob[revealedOctopusZones[0]] = 1;
    } else {
      normalizeProbs(prob, plausibleSet);
    }
    base.sharkBelief = {
      octopusProb: prob,
      knownLastType: emptyZoneMap(null),
      knownTrapRisk: emptyZoneMap(0),
      lastKnownOctopusZone: revealedOctopusZones[0] ?? null,
    };
  } else {
    const sb = base.sharkBelief;
    const prob = { ...sb.octopusProb };
    const knownLastType = { ...sb.knownLastType };
    const knownTrapRisk = { ...sb.knownTrapRisk };

    // 1. 检测翻面状态跃迁（上一步公开过的块被再次隐藏，或由隐藏变为公开）
    for (const z of ZONE_IDS) {
      const prev = prevZones[z];
      const cur = currentZones[z];
      if (!cur) continue;
      if (cur.visibility === 'revealed') {
        knownLastType[z] = cur.type;
        knownTrapRisk[z] = cur.type === 'trap' && !cur.used ? 0.92 : 0;
        if (cur.type === 'octopus') {
          sb.lastKnownOctopusZone = z;
        }
      } else if (prev && prev.visibility === 'revealed' && cur.visibility === 'hidden') {
        if (prev.type === 'octopus') {
          prob[z] = Math.max(prob[z] || 0, 0.85);
          sb.lastKnownOctopusZone = z;
          knownLastType[z] = 'octopus';
          knownTrapRisk[z] = 0;
        } else {
          knownLastType[z] = prev.type;
          if (prev.type === 'trap' && !prev.used) {
            knownTrapRisk[z] = Math.max(knownTrapRisk[z] || 0, 0.78);
          } else {
            knownTrapRisk[z] = 0;
          }
          prob[z] = Math.min(prob[z] || 0.02, 0.025);
        }
      }
    }

    // 2. 食物被吃后，新出现的 shell 周围必曾站有章鱼（困难档贝叶斯邻域加权）
    if (difficulty === 'hard' && foodAdded) {
      for (const z of ZONE_IDS) {
        if (prevZones[z]?.type === 'food' && currentZones[z]?.type === 'shell') {
          for (const nb of ZONE_NEIGHBORS[z] || []) {
            if (plausibleSet.has(nb)) {
              prob[nb] = Math.max(prob[nb] || 0, 0.28) + 0.14;
            }
          }
        }
      }
    }

    // 3. 混洗空位扩散：新进入 pendingShuffle 时记录 emptyZones 并均匀重分配质量
    const prevShuffleKey = (base.prevShuffleEmptyZones || []).join('|');
    const nowShuffleKey = shuffleZonesNow.join('|');
    if (shuffleZonesNow.length >= 2 && nowShuffleKey !== prevShuffleKey && (base.prevShuffleEmptyZones || []).length === 0) {
      base.lastShuffleZones = [...shuffleZonesNow];
      base.lastShuffleTurn = view.turn;
      const hadKnownOctopusInside = shuffleZonesNow.some(
        (z) => prevZones[z]?.type === 'octopus' || (sb.lastKnownOctopusZone === z && (prob[z] || 0) >= 0.7),
      );
      if (hadKnownOctopusInside) {
        const share = 1 / shuffleZonesNow.length;
        for (const z of ZONE_IDS) {
          prob[z] = shuffleZonesNow.includes(z) ? share : 0;
        }
      } else {
        let mass = 0;
        let trapSum = 0;
        for (const z of shuffleZonesNow) {
          mass += Math.max(prob[z] || 0, 0.05);
          trapSum += knownTrapRisk[z] || 0;
        }
        const share = mass / shuffleZonesNow.length;
        const trapShare = trapSum / shuffleZonesNow.length;
        for (const z of shuffleZonesNow) {
          prob[z] = share;
          knownTrapRisk[z] = trapShare;
          knownLastType[z] = null;
        }
      }
    }

    // 4. 根据章鱼公开弃牌/废弃牌反演位移与 Ink Cloud (O3-3) 精确定位
    let swapSteps = 0;
    let hadGlobalTrapSwap = false;
    for (const card of newPublicCards) {
      const pid = card?.physicalId;
      if (pid === 'octopus-O3-3') {
        const recentShuffle = base.lastShuffleZones.length === 3 && (view.turn - base.lastShuffleTurn <= 1);
        if (difficulty === 'hard' && recentShuffle) {
          const validO33 = base.lastShuffleZones.filter((z) => plausibleSet.has(z));
          if (validO33.length > 0) {
            for (const z of ZONE_IDS) {
              prob[z] = validO33.includes(z) ? 1 / validO33.length : 0;
            }
          }
        } else {
          diffuseNeighborMass(prob, 0.35);
        }
      } else if (pid === 'octopus-O3-2') {
        swapSteps += 2;
      } else if (card?.cardId === 'nimble-dodge' || pid === 'octopus-O1-7') {
        swapSteps += 1;
      } else if (pid === 'octopus-O3-1') {
        hadGlobalTrapSwap = true;
      }
    }
    if (view.confrontation?.lastResult?.octopusStrategy === '牺牲触手'
      && view.confrontation?.lastResult?.round !== base._lastSeenConfrontationRound) {
      swapSteps += 1;
      base._lastSeenConfrontationRound = view.confrontation.lastResult.round;
    }
    for (let i = 0; i < Math.min(swapSteps, 3); i += 1) {
      diffuseNeighborMass(prob, 0.32);
      for (const z of ZONE_IDS) {
        knownTrapRisk[z] = (knownTrapRisk[z] || 0) * 0.72;
      }
    }
    if (hadGlobalTrapSwap) {
      diffuseNeighborMass(prob, 0.25);
    }

    // 5. 与当前帧公开方块硬对齐
    if (revealedOctopusZones.length > 0) {
      const octZ = revealedOctopusZones[0];
      for (const z of ZONE_IDS) prob[z] = z === octZ ? 1 : 0;
      sb.lastKnownOctopusZone = octZ;
    } else {
      for (const z of ZONE_IDS) {
        if (currentZones[z]?.visibility === 'revealed') {
          prob[z] = 0;
        }
      }
      normalizeProbs(prob, plausibleSet);
    }

    sb.octopusProb = prob;
    sb.knownLastType = knownLastType;
    sb.knownTrapRisk = knownTrapRisk;
  }

  // 更新章鱼侧暴露度与骰袋估计
  const ob = base.octopusBelief;
  const exposure = { ...ob.zoneExposure };
  for (const z of ZONE_IDS) {
    const cur = currentZones[z];
    if (!cur) continue;
    if (cur.visibility === 'revealed') {
      exposure[z] = 1.0;
      if (cur.type === 'octopus') {
        ob.sharkSawOctopusAt = z;
        ob.sharkSawOctopusTurn = view.turn;
      }
    } else {
      if (shuffleZonesNow.includes(z)) {
        exposure[z] = Math.min(exposure[z] || 0.35, 0.35);
      } else {
        exposure[z] = Math.max(0.05, (exposure[z] || 0.15) * 0.94);
      }
    }
  }
  ob.zoneExposure = exposure;
  ob.estimatedBagDice = estimateSharkBagDice(view);

  base.lastTurn = view.turn;
  base.lastPhase = view.phase;
  base.prevZones = currentZones;
  base.prevSharkSpace = view.shark?.position?.spaceId ?? null;
  base.prevOctopusDiscardCount = discard.length;
  base.prevOctopusTrashCount = trash.length;
  base.prevFoodTrackLen = view.foodTrack?.length || 0;
  base.prevShuffleEmptyZones = [...shuffleZonesNow];

  return base;
}
