import {
  CURRENT_ADJACENCY,
  ZONE_IDS,
  ZONE_VALUE,
  arrivalIncomingForPath,
  buildSpaceDistances,
  enumerateProjectedMoves,
} from './belief.js';
import { scoreSharkCandidates } from './heuristics-shark.js';
import { evaluateOctopusPosition, scoreOctopusCandidates } from './heuristics-octopus.js';

export const DEFAULT_HARD_BUDGET_MS = 85;
export const DEFAULT_HARD_NODE_LIMIT = 180;

function cloneZonesShallow(zones) {
  const out = {};
  for (const zId of ZONE_IDS) {
    const z = zones[zId];
    if (!z) continue;
    out[zId] = z.block ? { ...z, block: { ...z.block } } : { ...z, block: null };
  }
  return out;
}

function pickWeightedIndex(weights, rng) {
  let sum = 0;
  for (const w of weights) sum += Math.max(0, w);
  if (sum <= 0) return 0;
  let r = rng.next() * sum;
  for (let i = 0; i < weights.length; i += 1) {
    r -= Math.max(0, weights[i]);
    if (r <= 0) return i;
  }
  return weights.length - 1;
}

export function sampleSoftmax(scored, temperature, topK, rng) {
  if (!scored.length) return null;
  const sorted = [...scored].sort((a, b) => b.score - a.score);
  const nonFatal = sorted.filter((x) => x.score > -2000);
  const pool = (nonFatal.length ? nonFatal : sorted).slice(0, Math.max(1, topK));
  if (pool.length === 1 || temperature <= 0) return pool[0].candidate;
  const maxScore = pool[0].score;
  const weights = pool.map((item) => Math.exp(Math.max(-20, (item.score - maxScore) / temperature)));
  const idx = pickWeightedIndex(weights, rng);
  return pool[idx].candidate;
}

function selectConfrontationCommand(candidates, view, memory, difficulty, rng) {
  if (candidates.length === 1) return candidates[0];
  const role = view.role;
  const remOct = view?.confrontation?.remaining?.octopus || [];
  const remShk = view?.confrontation?.remaining?.shark || [];

  if (difficulty === 'easy') {
    return candidates[rng.int(candidates.length)];
  }

  const zones = Object.fromEntries((view?.board?.zones || []).map((z) => [z.id, z]));
  const octZoneId = view?.octopus?.octopusZoneId || memory?.sharkBelief?.lastKnownOctopusZone || null;
  const octRevealed = octZoneId ? zones[octZoneId]?.block?.visibility === 'revealed' : false;
  const sharkAdj = new Set(CURRENT_ADJACENCY[view?.shark?.position?.spaceId] || []);

  const strategyUtility = {
    yellow: octRevealed ? 1.55 : 1.15,
    red: octZoneId && sharkAdj.has(octZoneId) ? 1.45 : 1.1,
    turquoise: octZoneId === 'center' ? 1.35 : 1.05,
  };

  if (role === 'octopus') {
    const safeChoices = candidates.filter((c) => !remShk.includes(c.command.color));
    if (safeChoices.length > 0) {
      safeChoices.sort((a, b) => (strategyUtility[b.command.color] ?? 1) - (strategyUtility[a.command.color] ?? 1));
      return safeChoices[0];
    }
    if (difficulty === 'normal') {
      const weights = candidates.map(() => 1);
      return candidates[pickWeightedIndex(weights, rng)];
    }
    const weights = candidates.map((c) => 1 / Math.pow(strategyUtility[c.command.color] ?? 1, 1.8));
    return candidates[pickWeightedIndex(weights, rng)];
  }

  const live = candidates.filter((c) => remOct.includes(c.command.color));
  const pool = live.length ? live : candidates;
  if (pool.length === 1) return pool[0];

  if (difficulty === 'normal') {
    const weights = pool.map((c) => strategyUtility[c.command.color] ?? 1);
    return pool[pickWeightedIndex(weights, rng)];
  }
  const weights = pool.map((c) => Math.pow(strategyUtility[c.command.color] ?? 1, 1.5));
  return pool[pickWeightedIndex(weights, rng)];
}

function sampleOctopusWorlds(view, memory, rng, count) {
  const zones = Object.fromEntries((view?.board?.zones || []).map((z) => [z.id, z]));
  for (const zId of ZONE_IDS) {
    if (zones[zId]?.block?.visibility === 'revealed' && zones[zId]?.block?.type === 'octopus') {
      return [{ octopusZone: zId, weight: 1 }];
    }
  }
  const prob = memory?.sharkBelief?.octopusProb || {};
  const entries = [];
  for (const zId of ZONE_IDS) {
    if (zones[zId]?.block?.visibility === 'hidden') {
      entries.push({ zId, p: Math.max(0.01, prob[zId] ?? 0.05) });
    }
  }
  if (!entries.length) return [];
  const worlds = [];
  const weights = entries.map((e) => e.p);
  for (let i = 0; i < count; i += 1) {
    const idx = pickWeightedIndex(weights, rng);
    worlds.push({ octopusZone: entries[idx].zId, weight: 1 / count });
  }
  return worlds;
}

function evaluateSharkEndPosition(spaceId, poolDice, worldOctZone, view, memory, arrivalIncoming = null, currents = null) {
  const adj = CURRENT_ADJACENCY[spaceId] || [];
  const zones = Object.fromEntries((view?.board?.zones || []).map((z) => [z.id, z]));
  const hungerCount = view?.shark?.hungerCount ?? 0;
  const trapRisk = memory?.sharkBelief?.knownTrapRisk || {};
  const hasObservant = (view?.shark?.cards || []).some((c) => c.cardId === 'observant' && !c.used);

  let bestPayoff = 0;
  for (const zId of adj) {
    const z = zones[zId];
    if (!z?.block) continue;
    const zVal = ZONE_VALUE[zId] ?? 4;
    const isOct = zId === worldOctZone;
    const isHidden = z.block.visibility === 'hidden';
    const isRevealedOct = z.block.visibility === 'revealed' && z.block.type === 'octopus';

    if ((isRevealedOct || isHidden) && poolDice.some((d) => d.color === 'strike' && d.value >= zVal)) {
      if (isOct) bestPayoff = Math.max(bestPayoff, 540);
      else if (hungerCount >= 6) bestPayoff = Math.max(bestPayoff, -220);
      else bestPayoff = Math.max(bestPayoff, -40);
    }
    if (isHidden && poolDice.some((d) => d.color === 'search' && d.value >= zVal)) {
      const tRisk = hasObservant ? 0 : (trapRisk[zId] ?? 0);
      bestPayoff = Math.max(bestPayoff, isOct ? 210 : (28 - tRisk * 60));
    }
  }
  const dist = buildSpaceDistances(spaceId, view?.board?.currentSpaces);
  const dOct = dist.zoneDist[worldOctZone] ?? 4;
  let nextHopBonus = 0;
  if (arrivalIncoming && currents) {
    const nextProj = enumerateProjectedMoves({ spaceId, incoming: arrivalIncoming, reversed: false }, currents);
    const nextDests = nextProj.moves.length ? nextProj.moves : nextProj.fallback;
    let bestNextDist = dOct;
    for (const nm of nextDests.slice(0, 6)) {
      const nd = buildSpaceDistances(nm.destination, view?.board?.currentSpaces).zoneDist[worldOctZone] ?? 4;
      if (nd < bestNextDist) bestNextDist = nd;
    }
    nextHopBonus = (dOct - bestNextDist) * 14;
  }
  return bestPayoff + (5 - dOct) * 20 + nextHopBonus;
}

function lookaheadShark(scored, view, memory, rng, startMs, budgetMs, nodeLimit) {
  const top = [...scored].sort((a, b) => b.score - a.score).slice(0, 10);
  const worlds = sampleOctopusWorlds(view, memory, rng, 5);
  if (!worlds.length) return scored;

  const currents = Object.fromEntries((view?.board?.currentSpaces || []).map((sp) => [sp.id, sp.value]));
  const pos = view?.shark?.position;
  const poolDice = [
    ...(view?.shark?.pool || []),
    ...(view?.shark?.cards || []).filter((c) => c?.savedDie && Number.isInteger(c.savedTurn) && view.turn > c.savedTurn).map((c) => c.savedDie),
  ];

  let nodes = 0;
  const out = [...scored];
  const scoreMap = new Map();

  for (const item of top) {
    if (nodes >= nodeLimit || Date.now() - startMs >= budgetMs) break;
    const cmd = item.candidate.command;
    const type = cmd.type;
    let delta = 0;

    if (view.phase === 'shark-move' && (type === 'MOVE' || type === 'PLACE_CURRENT')) {
      if (type === 'PLACE_CURRENT' && pos?.spaceId) {
        const die = poolDice.find((d) => d.id === cmd.dieId);
        const remDice = poolDice.filter((d) => d.id !== cmd.dieId);
        const projCurrents = { ...currents, [cmd.spaceId]: die?.value ?? 3 };
        const proj = enumerateProjectedMoves(pos, projCurrents);
        const dests = proj.moves.length ? proj.moves : proj.fallback;
        let expectedGain = 0;
        for (const w of worlds) {
          nodes += 1;
          if (nodes >= nodeLimit || Date.now() - startMs >= budgetMs) break;
          const stayVal = evaluateSharkEndPosition(pos.spaceId, poolDice, w.octopusZone, view, memory, pos.incoming, currents);
          let bestDestVal = -100;
          for (const m of dests.slice(0, 6)) {
            const val = evaluateSharkEndPosition(m.destination, remDice, w.octopusZone, view, memory, m.incoming, projCurrents)
              + (m.skipped?.length ? 30 : 0);
            if (val > bestDestVal) bestDestVal = val;
          }
          expectedGain += w.weight * (bestDestVal - stayVal);
        }
        delta = expectedGain * 0.22;
      } else if (type === 'MOVE') {
        const arrInc = arrivalIncomingForPath(cmd.path);
        let expectedGain = 0;
        for (const w of worlds) {
          nodes += 1;
          if (nodes >= nodeLimit || Date.now() - startMs >= budgetMs) break;
          const stayVal = pos?.spaceId
            ? evaluateSharkEndPosition(pos.spaceId, poolDice, w.octopusZone, view, memory, pos.incoming, currents)
            : 0;
          const moveVal = evaluateSharkEndPosition(cmd.destination, poolDice, w.octopusZone, view, memory, arrInc, currents);
          expectedGain += w.weight * (moveVal - stayVal);
        }
        delta = expectedGain * 0.22;
      }
    } else if (view.phase === 'shark-actions' && (type === 'STRIKE' || type === 'SEARCH')) {
      let expected = 0;
      for (const w of worlds) {
        nodes += 1;
        if (nodes >= nodeLimit || Date.now() - startMs >= budgetMs) break;
        const hitOct = cmd.zoneId === w.octopusZone;
        if (type === 'STRIKE') {
          expected += w.weight * (hitOct ? 420 : ((view?.shark?.hungerCount ?? 0) >= 6 ? -480 : -20));
        } else {
          expected += w.weight * (hitOct ? 195 : 15);
        }
      }
      delta = expected * 0.22;
    } else if (view.phase === 'shark-energy' && type === 'SHARK_BUY_CARD' && item.score >= 30) {
      nodes += 1;
      const card = (view?.shark?.market || []).find((c) => c.id === cmd.marketCardId);
      const remEnergy = (view?.shark?.energyRemaining ?? 0) - (card?.cost ?? 0);
      const canFollowup = (view?.shark?.market || []).some((c) => c.id !== cmd.marketCardId && c.cost <= remEnergy);
      delta = canFollowup ? 35 : 0;
    }

    scoreMap.set(item.candidate, item.score + delta);
  }

  for (let i = 0; i < out.length; i += 1) {
    if (scoreMap.has(out[i].candidate)) {
      out[i] = { ...out[i], score: scoreMap.get(out[i].candidate) };
    }
  }
  return out;
}

function sampleSharkThreatSpaces(view, memory, rng, count) {
  const currents = Object.fromEntries((view?.board?.currentSpaces || []).map((sp) => [sp.id, sp.value]));
  const pos = view?.shark?.position;
  if (!pos?.spaceId) return [];
  const proj = enumerateProjectedMoves(pos, currents);
  const direct = (proj.moves.length ? proj.moves : proj.fallback).map((m) => m.destination);
  if (!direct.includes(pos.spaceId)) direct.push(pos.spaceId);

  const bag = memory?.octopusBelief?.estimatedBagDice || { current: 4, search: 2, strike: 1 };
  const totalBag = Math.max(1, bag.current + bag.search + bag.strike);
  const redProb = bag.strike / totalBag;
  const samples = [];
  for (let i = 0; i < count; i += 1) {
    const spaceId = direct[rng.int(direct.length)];
    const rolledMax = 3 + rng.int(4);
    samples.push({ spaceId, rolledMax, hasRed: rng.next() < redProb + 0.25 });
  }
  return samples;
}

function lookaheadOctopus(scored, view, memory, rng, startMs, budgetMs, nodeLimit) {
  if (view.phase !== 'octopus') return scored;
  const top = [...scored].sort((a, b) => b.score - a.score).slice(0, 10);
  const threats = sampleSharkThreatSpaces(view, memory, rng, 4);
  if (!threats.length) return scored;

  const baseZones = Object.fromEntries((view?.board?.zones || []).map((z) => [z.id, z]));
  const octZoneId = view?.octopus?.octopusZoneId;
  const currentSpaces = view?.board?.currentSpaces || [];
  const exposure = memory?.octopusBelief?.zoneExposure || {};
  const hand = view?.octopus?.hand || [];
  const foodTrackLen = (view?.foodTrack || []).length;
  const hungerCount = view?.shark?.hungerCount ?? 0;
  const actionsRem = view?.octopus?.actionsRemaining ?? 1;
  const hasFreeSave = scored.some(
    (x) => x.candidate.command.type === 'USE_FOOD_EFFECT'
      && (x.candidate.command.food === 'cape-rock-lobster' || x.candidate.command.food === 'red-rock-crab'),
  );

  const basePosScore = evaluateOctopusPosition({
    zones: baseZones,
    octopusZoneId: octZoneId,
    sharkSpaceId: view?.shark?.position?.spaceId,
    currentSpaces,
    exposureMap: exposure,
    hand,
    foodTrackLen,
    hungerCount,
  });

  let nodes = 0;
  const scoreMap = new Map();

  for (const item of top) {
    if (nodes >= nodeLimit || Date.now() - startMs >= budgetMs) break;
    const cmd = item.candidate.command;
    const meta = item.candidate.meta || {};
    if (
      cmd.type !== 'OCTOPUS_PLAY_CARD'
      && cmd.type !== 'OCTOPUS_DISCARD_HIDE'
      && cmd.type !== 'OCTOPUS_DRAW'
      && cmd.type !== 'END_OCTOPUS_TURN'
      && !(cmd.type === 'USE_FOOD_EFFECT' && cmd.food === 'cape-rock-lobster')
    ) {
      continue;
    }

    const simZones = cloneZonesShallow(baseZones);
    let nextOctZone = octZoneId;
    let simFoodTrackLen = foodTrackLen;
    let simExposure = exposure;
    let extraDelta = 0;
    let eatsSaveFood = false;

    for (const zId of cmd.reveal || []) {
      if (simZones[zId]?.block) simZones[zId].block.visibility = 'revealed';
    }
    if (cmd.type === 'USE_FOOD_EFFECT' && cmd.food === 'cape-rock-lobster') {
      for (const zId of ZONE_IDS) {
        if (simZones[zId]?.block) simZones[zId].block.visibility = 'hidden';
      }
    } else if (cmd.type === 'OCTOPUS_DISCARD_HIDE' && cmd.zoneId && simZones[cmd.zoneId]?.block) {
      simZones[cmd.zoneId].block.visibility = 'hidden';
    } else if (cmd.type === 'OCTOPUS_PLAY_CARD') {
      const eff = meta.effect || {};
      if (eff.type === 'eat') {
        if (foodTrackLen >= 3) {
          scoreMap.set(item.candidate, item.score + 5000);
          continue;
        }
        simFoodTrackLen = foodTrackLen + 1;
        if (nextOctZone && simZones[nextOctZone]?.block) {
          simZones[nextOctZone].block.visibility = 'revealed';
        }
        if (cmd.target?.zoneId && simZones[cmd.target.zoneId]?.block) {
          simZones[cmd.target.zoneId].block = { type: 'shell', subtype: null, visibility: 'revealed' };
        }
        const eatenCard = hand.find((c) => c.uid === cmd.cardUid);
        eatsSaveFood = eatenCard?.food === 'cape-rock-lobster' || eatenCard?.food === 'red-rock-crab';
      } else if (eff.type === 'hide') {
        if (meta.hideAllKelp) {
          for (const zId of ZONE_IDS) {
            if (zId.startsWith('kelp-') && simZones[zId]?.block) simZones[zId].block.visibility = 'hidden';
          }
        } else {
          for (const zId of meta.hideZones || []) {
            if (simZones[zId]?.block) simZones[zId].block.visibility = 'hidden';
          }
        }
      } else if (eff.type === 'swap') {
        for (const [a, b] of cmd.target?.pairs || []) {
          const blkA = simZones[a]?.block || null;
          const blkB = simZones[b]?.block || null;
          simZones[a].block = blkB ? { ...blkB, zoneId: a } : null;
          simZones[b].block = blkA ? { ...blkA, zoneId: b } : null;
          if (nextOctZone === a) nextOctZone = b;
          else if (nextOctZone === b) nextOctZone = a;
        }
      } else if (eff.type === 'shuffle' || eff.type === 'reveal-octopus-if-hidden') {
        simExposure = { ...exposure };
        const tZones = meta.shuffleTargetZones || [];
        const newExp = 1 / Math.max(2, tZones.length);
        for (const zId of tZones) {
          if (simZones[zId]?.block) simZones[zId].block.visibility = 'hidden';
          simExposure[zId] = Math.min(simExposure[zId] ?? 0.3, newExp);
        }
        if (eff.type === 'reveal-octopus-if-hidden' && nextOctZone) {
          if (simZones[nextOctZone]?.block) simZones[nextOctZone].block.visibility = 'hidden';
          simExposure[nextOctZone] = Math.min(simExposure[nextOctZone] ?? 0.3, 0.34);
        }
      } else if (eff.type === 'learn') {
        extraDelta += meta.gain?.pile === 'eat' ? 115 : 50;
      }
    }

    const effDangerScale = (actionsRem <= 1 && !hasFreeSave && !eatsSaveFood) ? 1.2 : 0.18;
    let threatPenalty = 0;
    for (const t of threats) {
      nodes += 1;
      if (nodes >= nodeLimit || Date.now() - startMs >= budgetMs) break;
      const adj = CURRENT_ADJACENCY[t.spaceId] || [];
      if (nextOctZone && adj.includes(nextOctZone)) {
        const octVis = simZones[nextOctZone]?.block?.visibility;
        const zVal = ZONE_VALUE[nextOctZone] ?? 4;
        if (octVis === 'revealed' && t.hasRed && t.rolledMax >= zVal) {
          threatPenalty += 120 * effDangerScale;
        } else if (octVis === 'hidden' && (simExposure[nextOctZone] ?? 0.2) > 0.5 && t.rolledMax >= zVal) {
          threatPenalty += 45 * effDangerScale;
        }
      }
    }

    const posScore = evaluateOctopusPosition({
      zones: simZones,
      octopusZoneId: nextOctZone,
      sharkSpaceId: view?.shark?.position?.spaceId,
      currentSpaces,
      exposureMap: simExposure,
      hand,
      foodTrackLen: simFoodTrackLen,
      hungerCount,
    });
    scoreMap.set(item.candidate, item.score + ((posScore - basePosScore) + extraDelta - threatPenalty) * 0.16);
  }

  return scored.map((item) => (scoreMap.has(item.candidate) ? { ...item, score: scoreMap.get(item.candidate) } : item));
}

export function runHardLookahead(scored, view, memory, rng, opts = {}) {
  const budgetMs = opts.budgetMs ?? DEFAULT_HARD_BUDGET_MS;
  const nodeLimit = opts.nodeLimit ?? DEFAULT_HARD_NODE_LIMIT;
  const startMs = Date.now();
  if (budgetMs <= 0 || scored.length <= 1) return scored;

  if (view.role === 'shark') {
    return lookaheadShark(scored, view, memory, rng, startMs, budgetMs, nodeLimit);
  }
  return lookaheadOctopus(scored, view, memory, rng, startMs, budgetMs, nodeLimit);
}

export function selectBestCandidate({
  candidates,
  view,
  memory,
  difficulty = 'normal',
  rng,
  budgetMs,
}) {
  if (!candidates.length) return null;
  if (candidates.length === 1) return candidates[0];

  if (view.phase === 'confrontation' && candidates.every((c) => c.command.type === 'CONFRONTATION_CHOICE')) {
    return selectConfrontationCommand(candidates, view, memory, difficulty, rng);
  }

  let scored = view.role === 'shark'
    ? scoreSharkCandidates(candidates, view, memory, difficulty)
    : scoreOctopusCandidates(candidates, view, memory, difficulty);

  if (difficulty === 'easy') {
    const sorted = [...scored].sort((a, b) => b.score - a.score);
    if (sorted[0].score >= 840) return sorted[0].candidate;
    return sampleSoftmax(
      scored,
      view.role === 'octopus' ? 80 : 60,
      view.role === 'octopus' ? 8 : 5,
      rng,
    );
  }

  if (difficulty === 'normal') {
    const sorted = [...scored].sort((a, b) => b.score - a.score);
    const best = sorted[0].score;
    if (best >= 800) return sorted[0].candidate;
    const tight = sorted.filter((x) => x.score >= best - 16);
    return sampleSoftmax(tight, 8, 2, rng);
  }

  scored = runHardLookahead(scored, view, memory, rng, { budgetMs });
  let bestScore = -Infinity;
  for (const item of scored) {
    if (item.score > bestScore) bestScore = item.score;
  }
  const tied = scored.filter((item) => item.score >= bestScore - 1e-6);
  if (tied.length === 1) return tied[0].candidate;
  return tied[rng.int(tied.length)].candidate;
}
