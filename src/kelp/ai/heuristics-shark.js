import {
  CURRENT_ADJACENCY,
  ZONE_IDS,
  ZONE_VALUE,
  arrivalIncomingForPath,
  buildSpaceDistances,
  enumerateProjectedMoves,
} from './belief.js';

const SHARK_CARD_QUALITY = {
  hostile: 52,
  daring: 32,
  agile: 30,
  swift: 29,
  ruthless: 28,
  observant: 28,
  cunning: 24,
  hungry: 24,
  fraud: 22,
  reactive: 20,
  relentless: 18,
  vigilant: 17,
  adventure: 16,
  none: 2,
};

function currentMapFromView(view) {
  const map = {};
  for (const sp of view?.board?.currentSpaces || []) {
    map[sp.id] = sp.value;
  }
  return map;
}

function zoneInfoMap(view) {
  const map = {};
  for (const z of view?.board?.zones || []) {
    map[z.id] = z;
  }
  return map;
}

function allAvailablePoolDice(view) {
  const dice = [...(view?.shark?.pool || [])];
  for (const c of view?.shark?.cards || []) {
    if (c?.savedDie && Number.isInteger(c.savedTurn) && view.turn > c.savedTurn) {
      dice.push(c.savedDie);
    }
  }
  return dice;
}

function bestZoneTargetAtSpace(spaceId, poolDice, view, memory, difficulty) {
  const adj = CURRENT_ADJACENCY[spaceId] || [];
  const zones = zoneInfoMap(view);
  const prob = memory?.sharkBelief?.octopusProb || {};
  const trapRisk = memory?.sharkBelief?.knownTrapRisk || {};
  const hasObservant = (view?.shark?.cards || []).some((c) => c.cardId === 'observant' && !c.used)
    || (view?.shark?.availableCards || []).some((c) => c.cardId === 'observant' && !c.used);
  const hungerCount = view?.shark?.hungerCount ?? 0;

  let bestStrikeScore = 0;
  let bestSearchScore = 0;
  let hasExactOctopusStrike = false;

  for (const zId of adj) {
    const z = zones[zId];
    if (!z?.block) continue;
    const zVal = ZONE_VALUE[zId] ?? z.value ?? 4;
    const pOct = prob[zId] ?? 0;
    const tRisk = hasObservant ? 0 : (trapRisk[zId] ?? 0);
    const isRevealedOctopus = z.block.visibility === 'revealed' && z.block.type === 'octopus';
    const isHidden = z.block.visibility === 'hidden';

    if (isRevealedOctopus || isHidden) {
      const canStrike = poolDice.some((d) => d.color === 'strike' && d.value >= zVal);
      if (canStrike) {
        let score = 0;
        if (isRevealedOctopus) score = 460;
        else if (difficulty === 'easy') score = 85;
        else if (hungerCount <= 4) score = pOct * 290;
        else if (hungerCount === 5) score = pOct >= 0.35 ? pOct * 240 : 0;
        else score = pOct >= 0.72 ? pOct * 200 : 0;
        if (score > bestStrikeScore) bestStrikeScore = score;
        if (isRevealedOctopus) hasExactOctopusStrike = true;
      }
    }
    if (isHidden) {
      const canSearch = poolDice.some((d) => d.color === 'search' && d.value >= zVal);
      if (canSearch) {
        const score = difficulty === 'easy'
          ? 70
          : pOct * 185 + (1 - tRisk) * 18 - tRisk * 45;
        if (score > bestSearchScore) bestSearchScore = score;
      }
    }
  }
  return { bestStrikeScore, bestSearchScore, hasExactOctopusStrike };
}

function cardValueScore(card, view) {
  if (!card) return 0;
  const hungerCount = view?.shark?.hungerCount ?? 0;
  const supply = view?.shark?.supplyCounts || {};
  const baseSkill = SHARK_CARD_QUALITY[card.cardId] ?? 10;
  let diceScore = 0;
  const tempSupply = { ...supply };
  for (const color of card.dice || []) {
    if ((tempSupply[color] ?? 0) <= 0) continue;
    tempSupply[color] -= 1;
    if (color === 'strike') diceScore += hungerCount >= 3 ? 68 : 48;
    else if (color === 'search') diceScore += 18;
    else diceScore += 12;
  }
  return baseSkill + diceScore;
}

function topSuspectZones(memory, zones) {
  const prob = memory?.sharkBelief?.octopusProb || {};
  const list = [];
  for (const zId of ZONE_IDS) {
    const blk = zones[zId]?.block;
    if (!blk) continue;
    if (blk.visibility === 'revealed' && blk.type === 'octopus') {
      return [{ zoneId: zId, prob: 1.0 }];
    }
    if (blk.visibility === 'hidden') {
      list.push({ zoneId: zId, prob: prob[zId] ?? 0 });
    }
  }
  list.sort((a, b) => b.prob - a.prob);
  return list;
}

function expectedOctopusDistance(spaceId, suspects, distInfo) {
  if (!suspects.length) return 3;
  let total = 0;
  let weightSum = 0;
  for (const item of suspects.slice(0, 4)) {
    const w = Math.max(item.prob, 0.05);
    const d = distInfo.zoneDist[item.zoneId] ?? 6;
    total += w * d;
    weightSum += w;
  }
  return weightSum > 0 ? total / weightSum : 3;
}

function evaluateMoveStepMetrics({
  step,
  poolDice,
  view,
  memory,
  difficulty,
  suspects,
  currents,
  bestNonSwiftScore,
  isEasy,
  isHard,
}) {
  const ev = bestZoneTargetAtSpace(step.destination, poolDice, view, memory, difficulty);
  const dist = buildSpaceDistances(step.destination, view?.board?.currentSpaces);
  const dOct = expectedOctopusDistance(step.destination, suspects, dist);
  const skipped = step?.skipped?.length || 0;
  const isFallback = Boolean(step?.fallback);

  if (isEasy) {
    const score = ev.bestStrikeScore * 0.65 + ev.bestSearchScore * 0.65 + (ev.hasExactOctopusStrike ? 180 : 0) + (skipped > 0 ? 15 : 0) + (6 - dOct) * 10 - (step.swiftCardId ? 15 : 0);
    return { score, baseNoMobility: score };
  }

  const growthBonus = skipped > 0 ? 36 : 0;
  const fallbackPenalty = isFallback ? -22 : 0;
  const swiftPenalty = step.swiftCardId
    ? ((ev.bestStrikeScore + ev.bestSearchScore > bestNonSwiftScore + 80) ? -8 : -90)
    : 0;
  const centerBonus = ['cur-2', 'cur-6', 'cur-10', 'cur-14'].includes(step.destination) ? 8 : 0;
  let nextTurnMobility = 0;
  if (isHard) {
    const arrInc = arrivalIncomingForPath(step.path);
    if (arrInc) {
      const nextProj = enumerateProjectedMoves({ spaceId: step.destination, incoming: arrInc, reversed: false }, currents);
      const nextDests = nextProj.moves.length ? nextProj.moves : nextProj.fallback;
      let minNextDist = 6;
      for (const nm of nextDests.slice(0, 8)) {
        const nd = buildSpaceDistances(nm.destination, view?.board?.currentSpaces);
        const d = expectedOctopusDistance(nm.destination, suspects, nd);
        if (d < minNextDist) minNextDist = d;
      }
      nextTurnMobility = Math.min(nextDests.length, 5) * 4 + (5 - minNextDist) * 12;
    }
  }
  const baseNoMobility = ev.bestStrikeScore + ev.bestSearchScore + growthBonus + (6 - dOct) * 20;
  const score = baseNoMobility + fallbackPenalty + swiftPenalty + centerBonus + nextTurnMobility;
  return { score, baseNoMobility };
}

/**
 * 为鲨鱼角色在任意阶段的展开合法候选打分。
 */
export function scoreSharkCandidates(candidates, view, memory, difficulty = 'normal') {
  const isEasy = difficulty === 'easy';
  const isHard = difficulty === 'hard';
  const zones = zoneInfoMap(view);
  const currents = currentMapFromView(view);
  const poolDice = allAvailablePoolDice(view);
  const suspects = topSuspectZones(memory, zones);
  const hiddenZoneCount = ZONE_IDS.filter((z) => zones[z]?.block?.visibility === 'hidden').length;
  const uniformProb = hiddenZoneCount > 0 ? 1 / hiddenZoneCount : 0.2;
  const hungerCount = view?.shark?.hungerCount ?? 0;
  const energyRemaining = view?.shark?.energyRemaining ?? 0;
  const storedEnergy = view?.shark?.storedEnergy || [];
  const hasObservant = (view?.shark?.cards || []).some((c) => c.cardId === 'observant' && !c.used)
    || (view?.shark?.availableCards || []).some((c) => c.cardId === 'observant' && !c.used);
  const remOct = view?.confrontation?.remaining?.octopus || [];
  const remShk = view?.confrontation?.remaining?.shark || [];
  const isLastPair = remOct.length === 1 && remShk.length === 1 && remOct[0] === remShk[0];
  const revealedOctAnywhere = Object.values(zones).some((z) => z?.block?.visibility === 'revealed' && z?.block?.type === 'octopus');

  const curSpaceId = view?.shark?.position?.spaceId;
  const curTargetEval = curSpaceId
    ? bestZoneTargetAtSpace(curSpaceId, poolDice, view, memory, difficulty)
    : { bestStrikeScore: 0, bestSearchScore: 0, hasExactOctopusStrike: false };

  const moveSteps = view?.options?.moveSteps || [];
  let maxMovePayoff = 0;
  for (const ms of moveSteps) {
    const evalDest = bestZoneTargetAtSpace(ms.destination, poolDice, view, memory, difficulty);
    const payoff = evalDest.bestStrikeScore + evalDest.bestSearchScore;
    if (payoff > maxMovePayoff) maxMovePayoff = payoff;
  }

  const bestNonSwiftScore = moveSteps
    .filter((m) => !m.swiftCardId)
    .reduce((acc, m) => {
      const mev = bestZoneTargetAtSpace(m.destination, poolDice, view, memory, difficulty);
      return Math.max(acc, mev.bestStrikeScore + mev.bestSearchScore);
    }, 0);

  let bestMoveScore = 0;
  let bestMoveBaseWithoutMobility = 0;
  if (view?.phase === 'shark-move' && moveSteps.length > 0) {
    bestMoveScore = -Infinity;
    bestMoveBaseWithoutMobility = -Infinity;
    for (const ms of moveSteps) {
      const metrics = evaluateMoveStepMetrics({
        step: ms,
        poolDice,
        view,
        memory,
        difficulty,
        suspects,
        currents,
        bestNonSwiftScore,
        isEasy,
        isHard,
      });
      if (metrics.score > bestMoveScore) bestMoveScore = metrics.score;
      if (!ms.swiftCardId && metrics.baseNoMobility > bestMoveBaseWithoutMobility) {
        bestMoveBaseWithoutMobility = metrics.baseNoMobility;
      }
    }
    if (!Number.isFinite(bestMoveScore)) bestMoveScore = 0;
    if (!Number.isFinite(bestMoveBaseWithoutMobility)) bestMoveBaseWithoutMobility = 0;
  }

  const drawWindowOpen = Boolean(view?.shark?.drawWindow);
  const hasUsefulDrawWindowAction = drawWindowOpen && candidates.some((c) => (
    c.command.type === 'REROLL'
    || c.command.type === 'SHARK_RELENTLESS'
    || c.command.type === 'SHARK_RUTHLESS'
    || c.command.type === 'SHARK_CUNNING'
    || c.command.type === 'SHARK_HUNGRY'
    || c.command.type === 'SHARK_DARING'
  ));

  return candidates.map((candidate) => {
    const cmd = candidate.command;
    const type = cmd.type;
    let score = 0;
    const detail = type;

    if (type === 'SETUP_AUTO_PLACE_BLOCKS') {
      score = 1000;
    } else if (type === 'SETUP_PLACE_BLOCK') {
      score = 10;
    } else if (type === 'DRAW_AND_ROLL') {
      score = cmd.drawExtra === true ? (isEasy ? 45 : 95) : 30;
    } else if (type === 'RECYCLE_CURRENT') {
      const sp = (view?.board?.currentSpaces || []).find((x) => x.id === cmd.spaceId);
      const val = sp?.value ?? 3;
      const dist = buildSpaceDistances(cmd.spaceId, view?.board?.currentSpaces);
      const dOct = expectedOctopusDistance(cmd.spaceId, suspects, dist);
      score = isEasy ? (7 - val) * 3 : (7 - val) * 6 + dOct * 5;
    } else if (type === 'SHARK_REACTIVE') {
      const drawn = view?.shark?.drawnDice || [];
      const hasStrikeDrawn = drawn.some((d) => d.color === 'strike');
      const wantsStrike = !hasStrikeDrawn && (hungerCount >= 3 || curTargetEval.hasExactOctopusStrike || suspects[0]?.prob >= 0.5);
      const returningStrike = (cmd.returnDieIds || []).some((id) => drawn.find((d) => d.id === id)?.color === 'strike');
      const returnedSame = (cmd.returnDieIds || []).includes(cmd.replacementDieId);
      const pickedFromDrawn = drawn.some((d) => d.id === cmd.replacementDieId);
      if (!wantsStrike || returningStrike || returnedSame || pickedFromDrawn) {
        score = -40;
      } else {
        score = isEasy ? 30 : 62;
      }
    } else if (type === 'ROLL_DRAWN_DICE') {
      score = 35;
    } else if (type === 'SHARK_HOSTILE') {
      if (isLastPair) score = -500;
      else if (isEasy) score = 120;
      else {
        const baseHostile = remOct.length === 2 ? 420 : 340;
        score = Math.max(baseHostile, bestMoveScore + (isHard ? 200 : 160));
      }
    } else if (type === 'SHARK_DARING') {
      if (hungerCount >= 6) {
        score = -5000;
      } else if (isEasy) {
        score = hungerCount <= 3 ? 40 : -80;
      } else {
        const sac = poolDice.find((d) => d.id === cmd.hungerDieId);
        const strike = poolDice.find((d) => d.id === cmd.strikeDieId);
        const sacPenalty = sac?.color === 'strike' ? 110 : (sac?.color === 'search' ? 28 : 14);
        const needBoost = strike && strike.value < 5;
        const hasHotTarget = revealedOctAnywhere || suspects[0]?.prob >= 0.42;
        const nextDiceWith6 = poolDice
          .filter((d) => d.id !== cmd.hungerDieId)
          .map((d) => (d.id === cmd.strikeDieId ? { ...d, value: 6 } : d));
        let bestWith6 = curSpaceId ? bestZoneTargetAtSpace(curSpaceId, nextDiceWith6, view, memory, difficulty).bestStrikeScore : 0;
        for (const ms of moveSteps) {
          const ev = bestZoneTargetAtSpace(ms.destination, nextDiceWith6, view, memory, difficulty);
          if (ev.bestStrikeScore > bestWith6) bestWith6 = ev.bestStrikeScore;
        }
        if (hungerCount >= 5 && !revealedOctAnywhere && (suspects[0]?.prob ?? 0) < 0.65) {
          score = -160;
        } else if (isHard) {
          score = (needBoost && hasHotTarget && bestWith6 > maxMovePayoff + 40 && hungerCount <= 4)
            ? bestMoveScore + (bestWith6 - maxMovePayoff) * 0.55 - sacPenalty
            : -120;
        } else {
          score = (needBoost && hasHotTarget ? bestWith6 * 0.68 : -40) - sacPenalty;
        }
      }
    } else if (type === 'SHARK_RUTHLESS') {
      const die = poolDice.find((d) => d.id === cmd.dieId);
      if (!die) {
        score = -10;
      } else if (isEasy) {
        score = die.color === 'strike' ? 45 : 20;
      } else {
        const nextDice = poolDice.map((d) => (d.id === cmd.dieId ? { ...d, value: d.value + cmd.increase } : d));
        let bestAfter = curSpaceId ? bestZoneTargetAtSpace(curSpaceId, nextDice, view, memory, difficulty) : { bestStrikeScore: 0, bestSearchScore: 0 };
        let afterPayoff = bestAfter.bestStrikeScore + bestAfter.bestSearchScore;
        for (const ms of moveSteps) {
          const ev = bestZoneTargetAtSpace(ms.destination, nextDice, view, memory, difficulty);
          afterPayoff = Math.max(afterPayoff, ev.bestStrikeScore + ev.bestSearchScore);
        }
        const gain = afterPayoff - Math.max(maxMovePayoff, curTargetEval.bestStrikeScore + curTargetEval.bestSearchScore);
        if (isHard) {
          if (gain > 15) score = bestMoveScore + 75 + gain * 0.45;
          else if (die.color === 'strike' && die.value < 5) score = bestMoveScore + 35;
          else score = -15;
        } else {
          if (gain > 25) score = bestMoveScore + 30 + gain * 0.3;
          else score = gain > 15 ? 78 + gain * 0.5 : (die.color === 'strike' && die.value < 5 ? 24 : -15);
        }
      }
    } else if (type === 'SHARK_CUNNING') {
      const d1 = poolDice.find((d) => d.id === cmd.dieIds?.[0]);
      const d2 = poolDice.find((d) => d.id === cmd.dieIds?.[1]);
      if (!d1 || !d2 || d1.value === d2.value) {
        score = -40;
      } else if (isEasy) {
        score = 25;
      } else {
        const nextDice = poolDice.map((d) => {
          if (d.id === d1.id) return { ...d, value: d2.value };
          if (d.id === d2.id) return { ...d, value: d1.value };
          return d;
        });
        let afterPayoff = curSpaceId ? (() => {
          const ev = bestZoneTargetAtSpace(curSpaceId, nextDice, view, memory, difficulty);
          return ev.bestStrikeScore + ev.bestSearchScore;
        })() : 0;
        for (const ms of moveSteps) {
          const ev = bestZoneTargetAtSpace(ms.destination, nextDice, view, memory, difficulty);
          afterPayoff = Math.max(afterPayoff, ev.bestStrikeScore + ev.bestSearchScore);
        }
        const gain = afterPayoff - Math.max(maxMovePayoff, curTargetEval.bestStrikeScore + curTargetEval.bestSearchScore);
        if (isHard) {
          score = gain > 12 ? bestMoveScore + 65 + gain * 0.45 : -20;
        } else {
          score = gain > 12 ? 72 + gain * 0.5 : -20;
        }
      }
    } else if (type === 'REROLL' || type === 'SHARK_RELENTLESS') {
      const dice = (cmd.dieIds || []).map((id) => poolDice.find((d) => d.id === id)).filter(Boolean);
      const anyHighStrike = dice.some((d) => d.color === 'strike' && d.value >= 5);
      const anyHighSearch = dice.some((d) => d.color === 'search' && d.value >= 5);
      if (anyHighStrike || anyHighSearch) {
        score = -180;
      } else {
        const avgVal = dice.reduce((a, d) => a + d.value, 0) / Math.max(1, dice.length);
        const hasLowStrike = dice.some((d) => d.color === 'strike' && d.value <= 3);
        if (isEasy) {
          score = avgVal <= 3 ? 38 : 10;
        } else if (isHard) {
          if (hasLowStrike) score = bestMoveScore + 70 + (4 - avgVal) * 14;
          else if (avgVal <= 2.5) score = bestMoveScore + 42 + (3 - avgVal) * 10;
          else score = -15;
        } else {
          score = hasLowStrike
            ? bestMoveScore + 30
            : (avgVal <= 2.5 ? 40 + (3 - avgVal) * 10 : -15);
        }
      }
    } else if (type === 'SHARK_HUNGRY') {
      const hasLethal = maxMovePayoff >= 140;
      if (isEasy) {
        score = 38;
        if (cmd.spaceId) {
          const sp = (view?.board?.currentSpaces || []).find((x) => x.id === cmd.spaceId);
          score += (6 - (sp?.value ?? 3)) * 2;
        }
      } else if (isHard) {
        if (!hasLethal && maxMovePayoff < 140) {
          score = bestMoveScore + 60;
          if (cmd.spaceId) {
            const sp = (view?.board?.currentSpaces || []).find((x) => x.id === cmd.spaceId);
            score += (6 - (sp?.value ?? 3)) * 2;
          }
        } else {
          score = -15;
        }
      } else {
        score = hasLethal ? 14 : 74;
        if (cmd.spaceId) {
          const sp = (view?.board?.currentSpaces || []).find((x) => x.id === cmd.spaceId);
          score += (6 - (sp?.value ?? 3)) * 2;
        }
      }
    } else if (type === 'SHARK_AGILE') {
      if (isEasy || !isHard) {
        const pos = view?.shark?.position;
        if (!isEasy && pos?.spaceId) {
          const revRoutes = enumerateProjectedMoves({ ...pos, reversed: !pos.reversed }, currents);
          score = revRoutes.moves.length > moveSteps.length + 1 ? 35 : -25;
        } else {
          score = isEasy ? 22 : -25;
        }
      } else {
        const pos = view?.shark?.position;
        if (pos?.spaceId) {
          const revRoutes = enumerateProjectedMoves({ ...pos, reversed: !pos.reversed }, currents);
          const revDests = [...revRoutes.moves, ...revRoutes.fallback];
          let bestRev = 0;
          for (const r of revDests) {
            const ev = bestZoneTargetAtSpace(r.destination, poolDice, view, memory, difficulty);
            const dist = buildSpaceDistances(r.destination, view?.board?.currentSpaces);
            const dOct = expectedOctopusDistance(r.destination, suspects, dist);
            bestRev = Math.max(bestRev, ev.bestStrikeScore + ev.bestSearchScore + (5 - dOct) * 14);
          }
          let bestNow = 0;
          for (const ms of moveSteps) {
            const ev = bestZoneTargetAtSpace(ms.destination, poolDice, view, memory, difficulty);
            const dist = buildSpaceDistances(ms.destination, view?.board?.currentSpaces);
            const dOct = expectedOctopusDistance(ms.destination, suspects, dist);
            bestNow = Math.max(bestNow, ev.bestStrikeScore + ev.bestSearchScore + (5 - dOct) * 14);
          }
          score = bestRev > bestNow + 18 ? bestMoveScore + 45 + (bestRev - bestNow) * 0.5 : -25;
        } else {
          score = -10;
        }
      }
    } else if (type === 'SHARK_VIGILANT') {
      const die = poolDice.find((d) => d.id === cmd.dieId);
      if (!die) {
        score = -50;
      } else if (isEasy) {
        score = die.value >= 5 ? 35 : 10;
      } else if (isHard) {
        score = (maxMovePayoff < 140 && die.color === 'strike' && die.value >= 5 && !revealedOctAnywhere)
          ? bestMoveScore + 35 + die.value * 3
          : -35;
      } else if (maxMovePayoff >= 165 && die.value >= 4) {
        score = -80;
      } else if (die.color === 'strike' && die.value >= 5) {
        score = 68 + die.value * 4;
      } else if (die.color === 'search' && die.value >= 5) {
        score = 38 + die.value * 3;
      } else {
        score = -25;
      }
    } else if (type === 'PLACE_CURRENT') {
      const die = poolDice.find((d) => d.id === cmd.dieId);
      const dieVal = die?.value ?? 3;
      if (isEasy) {
        const dist = buildSpaceDistances(cmd.spaceId, view?.board?.currentSpaces);
        const dOct = expectedOctopusDistance(cmd.spaceId, suspects, dist);
        score = 32 + (5 - dOct) * 4;
      } else if (!isHard) {
        const dist = buildSpaceDistances(cmd.spaceId, view?.board?.currentSpaces);
        const dOct = expectedOctopusDistance(cmd.spaceId, suspects, dist);
        const clogNudge = storedEnergy.length >= 2 && hungerCount >= 3 ? 25 : 0;
        score = (maxMovePayoff >= 140 ? -15 : 42) + (5 - dOct) * 12 + clogNudge;
      } else {
        const projCurrents = { ...currents, [cmd.spaceId]: dieVal };
        const pos = view?.shark?.position;
        const beforeDests = new Set(moveSteps.filter((m) => !m.swiftCardId).map((m) => m.destination));
        const afterProj = pos?.spaceId ? enumerateProjectedMoves(pos, projCurrents) : { moves: [], fallback: [] };
        const afterMoves = afterProj.moves.length ? afterProj.moves : afterProj.fallback;
        let bestAfterPlace = 0;
        let unlocksNewDest = false;
        let unlocksGrowth = false;
        const remainingDice = poolDice.filter((d) => d.id !== cmd.dieId);
        for (const m of afterMoves) {
          if (!beforeDests.has(m.destination)) unlocksNewDest = true;
          if ((m.skipped || []).includes(cmd.spaceId)) unlocksGrowth = true;
          const ev = bestZoneTargetAtSpace(m.destination, remainingDice, view, memory, difficulty);
          const dist = buildSpaceDistances(m.destination, view?.board?.currentSpaces);
          const dOct = expectedOctopusDistance(m.destination, suspects, dist);
          const growthVal = m.skipped?.length ? 36 : 0;
          const val = ev.bestStrikeScore + ev.bestSearchScore + growthVal + (6 - dOct) * 20;
          if (val > bestAfterPlace) bestAfterPlace = val;
        }
        const routeDelta = bestAfterPlace - bestMoveBaseWithoutMobility;
        if ((view?.turn ?? 0) >= 65) {
          score = bestMoveScore - 80;
        } else {
          let energyClogAvoid = 14;
          if (storedEnergy.length >= 2) energyClogAvoid = hungerCount >= 4 ? 75 : 42;
          else if (storedEnergy.length === 1 && poolDice.length >= 2) energyClogAvoid = hungerCount >= 4 ? 50 : 28;
          else if (hungerCount >= 4) energyClogAvoid = 32;
          const earlyHighDieKeep = (hungerCount <= 2 && dieVal >= 5 && storedEnergy.length <= 1) ? -25 : 0;
          const placeBonus = unlocksGrowth ? 36 : (unlocksNewDest ? 16 : -6);
          const drawWindowOffset = (drawWindowOpen && hasUsefulDrawWindowAction) ? -35 : 0;
          if (routeDelta < -35) {
            score = bestMoveScore + routeDelta - 60;
          } else {
            score = bestMoveScore + Math.min(routeDelta, 120) * 0.55 + placeBonus + energyClogAvoid + earlyHighDieKeep + drawWindowOffset;
          }
        }
      }
    } else if (type === 'MOVE') {
      const step = moveSteps.find((m) => m.destination === cmd.destination && JSON.stringify(m.path) === JSON.stringify(cmd.path) && (m.swiftCardId ?? undefined) === (cmd.swiftCardId ?? undefined));
      const metrics = evaluateMoveStepMetrics({
        step: step || { destination: cmd.destination, path: cmd.path, skipped: [], fallback: false, swiftCardId: cmd.swiftCardId },
        poolDice,
        view,
        memory,
        difficulty,
        suspects,
        currents,
        bestNonSwiftScore,
        isEasy,
        isHard,
      });
      score = metrics.score;
    } else if (type === 'STRIKE') {
      const z = zones[cmd.zoneId];
      const die = poolDice.find((d) => d.id === cmd.dieId);
      const pOct = memory?.sharkBelief?.octopusProb?.[cmd.zoneId] ?? 0;
      const isRevealedOctopus = z?.block?.visibility === 'revealed' && z?.block?.type === 'octopus';
      if (isRevealedOctopus) {
        score = isLastPair ? 1500 : 850 + (remOct.length === 1 ? 260 : 0);
      } else if (isEasy) {
        score = hungerCount >= 6 ? -400 : 65;
      } else if (hungerCount >= 6) {
        score = pOct >= 0.72 ? pOct * 360 : -450;
      } else if (hungerCount === 5) {
        score = pOct >= 0.48 ? pOct * 340 : -140;
      } else if (pOct >= Math.max(0.22, uniformProb * 1.05)) {
        score = 80 + pOct * 340 - (die?.value ?? 4) * 1.5;
      } else if (hungerCount <= 2 && pOct >= 0.14) {
        score = 45 + pOct * 200;
      } else {
        score = -180;
      }
    } else if (type === 'SEARCH') {
      const pOct = memory?.sharkBelief?.octopusProb?.[cmd.zoneId] ?? 0;
      const tRisk = hasObservant ? 0 : (memory?.sharkBelief?.knownTrapRisk?.[cmd.zoneId] ?? 0);
      const die = poolDice.find((d) => d.id === cmd.dieId);
      if (revealedOctAnywhere) {
        score = -85;
      } else if (isEasy) {
        score = 60;
      } else {
        score = 105 + pOct * 210 - tRisk * 95 + (ZONE_VALUE[cmd.zoneId] === 5 ? 10 : 0) - (die?.value ?? 4) * 1.5;
      }
    } else if (type === 'END_ACTION_PLACEMENT') {
      const stagedCount = (view?.shark?.stagedActions || []).length;
      score = stagedCount > 0 ? 55 : -100;
    } else if (type === 'SHARK_VIGILANT_STORE_ENERGY') {
      const savedCard = (view?.shark?.cards || []).find((c) => c.id === cmd.cardId);
      const die = savedCard?.savedDie;
      if (isEasy) {
        score = 20;
      } else if (view?.phase === 'shark-actions') {
        const canUseHere = curTargetEval.bestStrikeScore >= 110 || curTargetEval.bestSearchScore >= 90;
        score = canUseHere && die?.value >= 4 ? -70 : (die?.color === 'strike' && die?.value >= 5 ? -40 : 28);
      } else {
        score = storedEnergy.length < 3 ? 25 : -50;
      }
    } else if (type === 'END_SHARK_TURN') {
      score = 18;
    } else if (type === 'REVEAL_ACTION') {
      const staged = view?.shark?.stagedActions || [];
      const item = staged.find((a) => a.zoneId === cmd.zoneId && a.die?.id === cmd.dieId);
      const tRisk = memory?.sharkBelief?.knownTrapRisk?.[cmd.zoneId] ?? 0;
      score = isEasy ? 50 : (item?.type === 'SEARCH' ? 95 - tRisk * 30 : 45);
    } else if (type === 'STORE_ENERGY_DICE') {
      const chosen = (cmd.dieIds || []).map((id) => (view?.shark?.pool || []).find((d) => d.id === id)).filter(Boolean);
      const existingSum = storedEnergy.reduce((s, d) => s + d.value, 0);
      const chosenSum = chosen.reduce((s, d) => s + d.value, 0);
      const totalSlots = storedEnergy.length + chosen.length;
      const totalSum = existingSum + chosenSum;
      const redCount = chosen.filter((d) => d.color === 'strike').length;
      if (isEasy) {
        score = totalSum * 3 - redCount * 10;
      } else {
        const growth2Active = isHard && Boolean(view?.shark?.growth?.[1]?.active);
        const bonus = growth2Active && totalSlots >= 1 && totalSum >= 1 && totalSum <= 5 ? 5 : 0;
        const effectiveEnergy = totalSum + bonus;
        const positiveCosts = (view?.shark?.market || [])
          .map((c) => c.cost)
          .filter((c) => Number.isInteger(c) && c > 0);
        const minPositiveCost = positiveCosts.length ? Math.min(...positiveCosts) : Infinity;

        if (isHard && hungerCount >= 5 && totalSlots >= 3) {
          if (effectiveEnergy < minPositiveCost) {
            score = (hungerCount >= 6 ? 520 : 340) - redCount * 120;
          } else if (hungerCount >= 6) {
            score = -effectiveEnergy * 12 - redCount * 240;
          } else {
            const marketBestAffordable = (view?.shark?.market || [])
              .filter((c) => c.cost <= effectiveEnergy)
              .reduce((mx, c) => Math.max(mx, cardValueScore(c, view)), 0);
            score = effectiveEnergy * 4 + marketBestAffordable * 0.7 - redCount * 140 + (bonus > 0 ? 42 : 0);
          }
        } else {
          const marketBestAffordable = (view?.shark?.market || [])
            .filter((c) => c.cost <= effectiveEnergy)
            .reduce((mx, c) => Math.max(mx, cardValueScore(c, view)), 0);
          score = effectiveEnergy * 4 + marketBestAffordable * 0.7 - redCount * (hungerCount >= 3 ? 95 : 35);
          if (bonus > 0) score += 42;
        }
      }
    } else if (type === 'SHARK_BUY_CARD') {
      const card = (view?.shark?.market || []).find((c) => c.id === cmd.marketCardId);
      const val = cardValueScore(card, view);
      const cost = card?.cost ?? 0;
      const grantsStrike = (card?.dice || []).includes('strike') && (view?.shark?.supplyCounts?.strike ?? 0) > 0;
      const isSecondPaid = (view?.shark?.energyPurchased ?? 0) > 0 && (view?.shark?.energySpent ?? 0) > 0;
      const hasNonStrikeStored = storedEnergy.some((d) => d.color !== 'strike');
      const lateStallBreak = (view?.turn ?? 0) >= 65 && hungerCount <= 5 && storedEnergy.length >= 2 && hasNonStrikeStored;

      if (cost === 0) {
        score = 135 + val;
      } else if (isEasy) {
        score = hungerCount >= 6 ? -5000 : 52 + val * 0.4;
      } else if (hungerCount >= 6) {
        score = -5000;
      } else if (hungerCount >= 5) {
        // 饥饿 5 时仅剩最后安全余量：除非本回合已花费过储能（免额外饥饿）、极端长局破僵，或满3骰被迫购牌，否则不主动迈入饥饿6
        if (isSecondPaid) score = val + 85;
        else if (lateStallBreak) score = val + 95 - cost * 1.5;
        else if (storedEnergy.length >= 3) score = grantsStrike || card?.cardId === 'hostile' ? val + 40 : val - 10;
        else score = -220;
      } else if (storedEnergy.length < 3 && !isSecondPaid) {
        // 未满 3 骰不轻易单买，留能量下回合凑 2-3 骰联动或购买顶级红骰/敌视牌
        if (lateStallBreak) {
          score = val + 95 - cost * 1.5;
        } else {
          const elite = (grantsStrike && hungerCount <= 3) || (card?.cardId === 'hostile' && hungerCount <= 4) || (hungerCount <= 1 && val >= 72);
          score = elite ? val + 15 - cost * 1.5 : -75;
        }
      } else {
        score = val + (isSecondPaid ? 85 : 18) - cost * 1.5;
      }
    } else if (type === 'SHARK_REFRESH_CARD') {
      const card = (view?.shark?.market || []).find((c) => c.id === cmd.marketCardId);
      if (isEasy) {
        score = -20;
      } else if (hungerCount >= 6 && storedEnergy.length >= 3) {
        score = (card?.cost ?? 99) <= energyRemaining ? 280 : -50;
      } else {
        const curVal = cardValueScore(card, view);
        const remainingAfter = energyRemaining - 1;
        const otherAffordable = (view?.shark?.market || []).filter((c) => c.id !== cmd.marketCardId && c.cost <= remainingAfter);
        score = (otherAffordable.length === 0 && energyRemaining >= 4 && curVal < 40) ? 45 : -35;
      }
    } else if (type === 'END_SHARK_ENERGY') {
      if (cmd.hungerDieId) {
        const die = storedEnergy.find((d) => d.id === cmd.hungerDieId);
        const colorPenalty = isEasy ? 10 : (die?.color === 'strike' ? 260 : (die?.color === 'search' ? 45 : 10));
        score = 30 - colorPenalty - (die?.value ?? 0) * 1.5;
      } else {
        score = isEasy ? 15 : (hungerCount >= 4 ? 105 : 42);
      }
    } else if (type === 'SHARK_ADVENTURE') {
      score = (view?.shark?.marketDeckCount ?? 0) > 0 ? (isEasy ? 45 : 85) : -50;
    } else if (type === 'SHARK_ADVENTURE_GAIN' || type === 'SHARK_ADVENTURE_KEEP') {
      const card = view?.shark?.pendingAdventure?.card;
      const hasStrike = (card?.dice || []).includes('strike') && (view?.shark?.supplyCounts?.strike ?? 0) > 0;
      const isNoTiming = !card?.cardId || card.cardId === 'none' || card.cardId === 'hostile';
      if (type === 'SHARK_ADVENTURE_GAIN') {
        score = (hasStrike || isNoTiming) ? 95 : 40;
      } else {
        score = (!isNoTiming && !hasStrike) ? 80 : 20;
      }
    } else if (type === 'SHARK_OBSERVANT') {
      if (isEasy) {
        score = 40;
      } else {
        const trap = view?.pendingTrap;
        const hasStaged = (view?.shark?.stagedActions || []).length > 0;
        const currentsOnBoard = (view?.board?.currentSpaces || []).filter((sp) => sp.value !== null).length;
        if (trap?.type === 'move-shark-to-den') score = hasStaged || suspects[0]?.prob >= 0.4 ? 125 : 35;
        else if (trap?.type === 'hide-2') score = revealedOctAnywhere ? 145 : 10;
        else if (trap?.type === 'discard-2-currents') score = currentsOnBoard >= 2 ? 95 : 15;
        else score = currentsOnBoard >= 1 ? 55 : -30;
      }
    } else if (type === 'SHARK_SKIP_OBSERVANT') {
      score = 25;
    } else if (type === 'SHARK_FRAUD') {
      if (isEasy) {
        score = 45;
      } else {
        const searchZ = view?.pendingFraud?.searchZoneId;
        const stagedHere = (view?.shark?.stagedActions || []).some((a) => a.zoneId === searchZ && a.type === 'STRIKE');
        score = stagedHere ? -60 : ((ZONE_VALUE[searchZ] ?? 4) >= 4 ? 120 : 20);
      }
    } else if (type === 'SHARK_SKIP_FRAUD') {
      score = 35;
    } else if (type === 'SHUFFLE_PLACE') {
      if (isEasy) {
        score = 20;
      } else {
        const dist = buildSpaceDistances(curSpaceId, view?.board?.currentSpaces);
        const zDist = dist.zoneDist[cmd.zoneId] ?? 4;
        score = (5 - zDist) * 12 - (ZONE_VALUE[cmd.zoneId] ?? 4) * 3;
      }
    } else if (type === 'CONFRONTATION_CHOICE') {
      const inOct = remOct.includes(cmd.color);
      score = inOct ? 80 : -200;
    }

    return { candidate, score, detail };
  });
}
