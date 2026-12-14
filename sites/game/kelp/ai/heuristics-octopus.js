import {
  CURRENT_ADJACENCY,
  DEN_ZONE_BY_SPACE,
  ZONE_IDS,
  ZONE_NEIGHBORS,
  ZONE_VALUE,
  buildSpaceDistances,
  enumerateProjectedMoves,
} from './belief.js';

function cloneZonesShallow(zones) {
  const out = {};
  for (const zId of ZONE_IDS) {
    const z = zones[zId];
    if (!z) continue;
    out[zId] = z.block ? { ...z, block: { ...z.block } } : { ...z, block: null };
  }
  return out;
}

function zoneMapFromView(view) {
  const map = {};
  for (const z of view?.board?.zones || []) {
    map[z.id] = z;
  }
  return map;
}

function findOctopusZone(view, zones) {
  if (view?.octopus?.octopusZoneId) return view.octopus.octopusZoneId;
  for (const zId of ZONE_IDS) {
    if (zones[zId]?.block?.type === 'octopus') return zId;
  }
  return null;
}

function findBoardFoods(zones) {
  const foods = [];
  for (const zId of ZONE_IDS) {
    const blk = zones[zId]?.block;
    if (blk?.type === 'food') {
      foods.push({ zoneId: zId, subtype: blk.subtype, visibility: blk.visibility });
    }
  }
  return foods;
}

function cardKeepUtility(card, boardFoodSubtypes) {
  if (!card) return 0;
  if (card.category === 'eat' || card.effect?.type === 'eat') {
    return boardFoodSubtypes.has(card.food) ? 95 : 70;
  }
  const pid = card.physicalId || '';
  if (pid === 'octopus-O2-1') return 45;
  if (pid === 'octopus-O2-2' || pid === 'octopus-O2-4') return 44;
  if (pid === 'octopus-O2-3') return 42;
  if (pid === 'octopus-O1-2' || pid === 'octopus-O1-7') return 40;
  if (card.effect?.type === 'shuffle' || card.effect?.type === 'reveal-octopus-if-hidden') return 38;
  if (card.effect?.type === 'learn') return (card.effect.amount || 1) >= 2 ? 34 : 20;
  if (card.effect?.type === 'swap') return 26;
  return 22;
}

function computeSharkDangerZones(view) {
  const danger = new Set();
  const pos = view?.shark?.position;
  if (!pos?.spaceId) return danger;
  const currents = {};
  for (const sp of view?.board?.currentSpaces || []) currents[sp.id] = sp.value;
  const proj = enumerateProjectedMoves(pos, currents);
  const spaces = (proj.moves.length ? proj.moves : proj.fallback).map((m) => m.destination);
  spaces.push(pos.spaceId);
  for (const sid of spaces) {
    for (const zId of CURRENT_ADJACENCY[sid] || []) danger.add(zId);
  }
  return danger;
}

/**
 * 评估章鱼盘面静态安全与食物推进势能（同时供启发式和困难档前瞻复用）。
 */
export function evaluateOctopusPosition({
  zones,
  octopusZoneId,
  sharkSpaceId,
  currentSpaces,
  exposureMap,
  hand,
  foodTrackLen,
  hungerCount,
  sharkDangerZones,
}) {
  let score = foodTrackLen * 165 + hungerCount * 24;
  if (!octopusZoneId) return score;

  const octBlock = zones[octopusZoneId]?.block;
  const sharkAdj = new Set(CURRENT_ADJACENCY[sharkSpaceId] || []);
  const distInfo = sharkSpaceId ? buildSpaceDistances(sharkSpaceId, currentSpaces) : null;
  const octDist = distInfo ? (distInfo.zoneDist[octopusZoneId] ?? 3) : 2;
  const octZoneVal = ZONE_VALUE[octopusZoneId] ?? 4;

  if (octBlock?.visibility === 'revealed') {
    score -= 195;
    if (sharkAdj.has(octopusZoneId)) score -= 185;
    else if (sharkDangerZones?.has(octopusZoneId)) score -= 95;
    score -= (6 - octZoneVal) * 28;
  } else {
    score += octZoneVal * 16;
    if (octopusZoneId === 'center') score -= 35;
    const exp = exposureMap?.[octopusZoneId] ?? 0.25;
    score -= exp * 55;
    if (sharkDangerZones?.has(octopusZoneId) && exp > 0.45) score -= 28;
  }

  score += Math.min(octDist, 4) * 18;
  if (sharkAdj.has(octopusZoneId)) score -= 35;

  const handFoods = new Set((hand || []).filter((c) => c.food).map((c) => c.food));
  for (const zId of ZONE_IDS) {
    const blk = zones[zId]?.block;
    if (!blk) continue;
    if (blk.type === 'food') {
      const isAdj = (ZONE_NEIGHBORS[octopusZoneId] || []).includes(zId);
      if (isAdj && handFoods.has(blk.subtype)) score += 96;
      else if (isAdj) score += 32;
    }
    if (blk.visibility === 'revealed' && blk.type !== 'octopus') {
      score -= blk.type === 'food' ? 18 : 6;
    }
  }
  return score;
}

function scoreLearnGain(gain, zones, octopusZoneId, eatLearnedThisTurn, isEasy) {
  if (!gain) return -80;
  if (gain.kind === 'card') {
    if (gain.pile === 'eat') {
      if (eatLearnedThisTurn > 0) return -120;
      if (isEasy) return 95;
      let s = 140;
      if (octopusZoneId && (ZONE_NEIGHBORS[octopusZoneId] || []).includes(gain.exchangeZoneId)) {
        s += 70;
      }
      const replaced = zones[gain.exchangeZoneId]?.block;
      if (replaced?.type === 'shell') s += 18;
      else if (replaced?.type === 'trap') s -= 26;
      else if (replaced?.type === 'double-shell') s -= 34;
      return s;
    }
    if (gain.pile === 'hide') return isEasy ? 55 : 74;
    if (gain.pile === 'move') return isEasy ? 50 : 60;
    if (gain.pile === 'learn') return isEasy ? 48 : 54;
    return 45;
  }
  if (gain.kind === 'block') {
    const isDouble = String(gain.blockId || '').includes('double-shell');
    const isTrap = String(gain.blockId || '').includes('trap');
    if (isEasy) return isDouble ? 45 : 38;
    const replaced = zones[gain.exchangeZoneId]?.block;
    let s = isDouble ? 70 : (isTrap ? 64 : 34);
    if (replaced?.type === 'shell') s += 14;
    else if (replaced?.type === 'double-shell') s -= 48;
    else if (replaced?.type === 'trap') s -= 38;
    return s;
  }
  return 0;
}

function revealCostPenalty(revealZones, zones, octopusZoneId, isEasy) {
  let pen = 0;
  for (const zId of revealZones || []) {
    if (zId === octopusZoneId) pen += isEasy ? 105 : 350;
    else {
      const blk = zones[zId]?.block;
      if (isEasy) pen += 12;
      else if (blk?.type === 'food') pen += 98;
      else if (blk?.type === 'trap') pen += 44;
      else if (blk?.type === 'double-shell') pen += 12;
      else pen += 6;
    }
  }
  return pen;
}

/**
 * 为章鱼角色在任意阶段的展开合法候选打分。
 */
export function scoreOctopusCandidates(candidates, view, memory, difficulty = 'normal') {
  const isEasy = difficulty === 'easy';
  const isHard = difficulty === 'hard';
  const zones = zoneMapFromView(view);
  const octopusZoneId = findOctopusZone(view, zones);
  const sharkSpaceId = view?.shark?.position?.spaceId;
  const sharkAdj = new Set(CURRENT_ADJACENCY[sharkSpaceId] || []);
  const currentSpaces = view?.board?.currentSpaces || [];
  const distInfo = sharkSpaceId ? buildSpaceDistances(sharkSpaceId, currentSpaces) : null;
  const exposure = memory?.octopusBelief?.zoneExposure || {};
  const hand = view?.octopus?.hand || [];
  const discard = view?.octopus?.discard || [];
  const boardFoods = findBoardFoods(zones);
  const boardFoodSubtypes = new Set(boardFoods.map((f) => f.subtype));
  const handFoodSet = new Set(hand.filter((c) => c.food).map((c) => c.food));
  const foodTrackLen = (view?.foodTrack || []).length;
  const hungerCount = view?.shark?.hungerCount ?? 0;
  const eatLearnedThisTurn = view?.octopus?.eatLearnedThisTurn ?? 0;
  const remOct = view?.confrontation?.remaining?.octopus || [];
  const remShk = view?.confrontation?.remaining?.shark || [];
  const octRevealed = octopusZoneId && zones[octopusZoneId]?.block?.visibility === 'revealed';
  const actionsRem = view?.octopus?.actionsRemaining ?? 0;
  const revealedCount = ZONE_IDS.filter((z) => zones[z]?.block?.visibility === 'revealed').length;
  const sharkDangerZones = isHard ? computeSharkDangerZones(view) : null;
  const hasUnusedLobster = candidates.some(
    (c) => c.command.type === 'USE_FOOD_EFFECT' && c.command.food === 'cape-rock-lobster',
  );
  const hasUnusedCrab = candidates.some(
    (c) => c.command.type === 'USE_FOOD_EFFECT' && c.command.food === 'red-rock-crab',
  );
  const hasZeroCostHideInHand = hand.some((c) => (c.cost ?? 0) === 0 && c.effect?.type === 'hide');
  const exposedEndRisk = isHard && octRevealed && actionsRem === 1 && !hasUnusedLobster && !hasUnusedCrab;

  const baseEval = evaluateOctopusPosition({
    zones,
    octopusZoneId,
    sharkSpaceId,
    currentSpaces,
    exposureMap: exposure,
    hand,
    foodTrackLen,
    hungerCount,
    sharkDangerZones,
  });

  return candidates.map((candidate) => {
    const cmd = candidate.command;
    const meta = candidate.meta || {};
    const type = cmd.type;
    let score = 0;
    const detail = type;

    if (type === 'SETUP_SHARK_DEN') {
      const denZone = DEN_ZONE_BY_SPACE[cmd.spaceId];
      if (octopusZoneId) {
        const d = buildSpaceDistances(cmd.spaceId, currentSpaces).zoneDist[octopusZoneId] ?? 2;
        score = d * 25 + (denZone === octopusZoneId ? -100 : 0);
      } else {
        score = 20;
      }
    } else if (type === 'OCTOPUS_PLAY_CARD') {
      const effect = meta.effect || {};
      const reveal = cmd.reveal || [];
      const revealPen = revealCostPenalty(reveal, zones, octopusZoneId, isEasy);

      if (effect.type === 'eat') {
        if (foodTrackLen >= 3) {
          score = 10000;
        } else if (isEasy) {
          score = 155;
        } else if (!isHard) {
          const dangerOnePair = remOct.length === 1 && remShk.length === 1 && remOct[0] === remShk[0]
            && actionsRem <= 1 && sharkAdj.has(octopusZoneId);
          score = dangerOnePair ? 35 : 325;
        } else {
          const cardObj = hand.find((c) => c.uid === cmd.cardUid);
          const eatingSelfSave = cardObj?.food === 'cape-rock-lobster' || cardObj?.food === 'red-rock-crab';
          const safeEatNow = actionsRem >= 2 || hasUnusedLobster || hasUnusedCrab || eatingSelfSave;
          if (safeEatNow) {
            score = (foodTrackLen === 2 ? 415 : 385) + (hasZeroCostHideInHand || hasUnusedLobster || eatingSelfSave ? 35 : 0);
          } else {
            const dangerOnePair = remOct.length === 1 && remShk.length === 1 && remOct[0] === remShk[0]
              && (sharkAdj.has(octopusZoneId) || sharkDangerZones?.has(octopusZoneId));
            if (dangerOnePair) score = 25;
            else if (sharkAdj.has(octopusZoneId)) score = foodTrackLen === 2 ? 175 : 95;
            else if (sharkDangerZones?.has(octopusZoneId)) score = foodTrackLen === 2 ? 295 : 235;
            else score = 365;
          }
        }
      } else if (effect.type === 'hide') {
        if (meta.hideAllKelp) {
          const kelpRevealed = ZONE_IDS.filter((z) => z.startsWith('kelp-') && (zones[z]?.block?.visibility === 'revealed' || reveal.includes(z)));
          const includesOct = octopusZoneId && kelpRevealed.includes(octopusZoneId);
          const dangerBonus = !isHard || !includesOct
            ? 0
            : (exposedEndRisk ? (sharkDangerZones?.has(octopusZoneId) ? 310 : 240) : (sharkDangerZones?.has(octopusZoneId) ? 85 : 0));
          score = (includesOct ? (isEasy ? 115 : (isHard ? 285 : 275)) : (isEasy ? 45 : 55))
            + kelpRevealed.length * 24 + dangerBonus - revealPen;
        } else {
          const hideZones = meta.hideZones || [];
          let val = 0;
          for (const zId of hideZones) {
            const blk = zones[zId]?.block;
            if (zId === octopusZoneId) {
              const adjBonus = isEasy
                ? 0
                : (isHard
                    ? (exposedEndRisk
                        ? (sharkDangerZones?.has(octopusZoneId) ? 300 : 230)
                        : (sharkAdj.has(octopusZoneId) ? 95 : (sharkDangerZones?.has(octopusZoneId) ? 70 : 0)))
                    : (sharkAdj.has(octopusZoneId) ? (actionsRem === 1 ? 140 : 95) : 0));
              val += (isEasy ? 110 : (isHard ? 245 : 240)) + adjBonus;
            } else if (blk?.type === 'food') val += isEasy ? 30 : 60;
            else if (blk?.type === 'double-shell') val += isEasy ? 20 : 38;
            else if (blk?.type === 'trap') val += isEasy ? 18 : 32;
            else val += 14;
          }
          const isShuffleAfter = effect.after?.type === 'shuffle';
          const isTrashAfter = effect.after?.type === 'trash';
          const isDrawAfter = effect.after?.type === 'draw';
          if (isDrawAfter) val += 28;
          if (isTrashAfter && hand.length + discard.length >= 6) val += 14;
          if (isShuffleAfter && hideZones.includes(octopusZoneId)) val += isEasy ? 10 : 30;
          score = val - revealPen + (meta.cost === 0 ? 18 : 0);
        }
      } else if (effect.type === 'learn') {
        const gain = meta.gain;
        const gainScore = scoreLearnGain(gain, zones, octopusZoneId, eatLearnedThisTurn, isEasy);
        const isTrapCostBonus = !isEasy && effect.ifRevealCostIncludedTrap && reveal.some((zId) => zones[zId]?.block?.type === 'trap');
        const trapBonus = isTrapCostBonus ? 148 : 0;
        const multiLearnBonus = isEasy ? 12 : ((meta.learnAmount ?? effect.amount ?? 1) - 1) * 38;
        const lockdownPenalty = exposedEndRisk ? -160 : 0;
        const needFoodBonus = (isHard && !exposedEndRisk && gain?.pile === 'eat' && foodTrackLen <= 2 && handFoodSet.size === 0) ? 35 : 0;
        score = gainScore + trapBonus + multiLearnBonus + lockdownPenalty + needFoodBonus - revealPen;
      } else if (effect.type === 'swap') {
        const pairs = cmd.target?.pairs || [];
        const simZones = cloneZonesShallow(zones);
        for (const zId of reveal) {
          if (simZones[zId]?.block) simZones[zId].block.visibility = 'revealed';
        }
        let nextOctZone = octopusZoneId;
        for (const [a, b] of pairs) {
          const blkA = simZones[a]?.block || null;
          const blkB = simZones[b]?.block || null;
          simZones[a].block = blkB ? { ...blkB, zoneId: a } : null;
          simZones[b].block = blkA ? { ...blkA, zoneId: b } : null;
          if (nextOctZone === a) nextOctZone = b;
          else if (nextOctZone === b) nextOctZone = a;
        }
        const afterEval = evaluateOctopusPosition({
          zones: simZones,
          octopusZoneId: nextOctZone,
          sharkSpaceId,
          currentSpaces,
          exposureMap: exposure,
          hand,
          foodTrackLen,
          hungerCount,
          sharkDangerZones,
        });
        const deceptionBonus = (!isEasy && !octRevealed && nextOctZone !== octopusZoneId && (exposure[octopusZoneId] ?? 0) > 0.45) ? 52 : 0;
        const wasAdjMatchingFood = octopusZoneId ? (ZONE_NEIGHBORS[octopusZoneId] || []).some((nz) => {
          const fb = zones[nz]?.block;
          return fb?.type === 'food' && handFoodSet.has(fb.subtype);
        }) : false;
        let setupEatCombo = 0;
        if (isHard && actionsRem >= 2 && nextOctZone && !octRevealed && !wasAdjMatchingFood
          && !sharkAdj.has(nextOctZone) && (hasUnusedLobster || hasZeroCostHideInHand || foodTrackLen >= 2)) {
          const hasImmediateEat = (ZONE_NEIGHBORS[nextOctZone] || []).some((nz) => {
            const fb = simZones[nz]?.block;
            return fb?.type === 'food' && handFoodSet.has(fb.subtype);
          });
          if (hasImmediateEat) setupEatCombo = 38;
        }
        const endSwapPen = exposedEndRisk ? -130 : 0;
        score = (afterEval - baseEval) * (isEasy ? 0.45 : 1.0) + deceptionBonus + setupEatCombo + endSwapPen - revealPen - (meta.cost ?? 1) * 6;
      } else if (effect.type === 'shuffle' || effect.type === 'reveal-octopus-if-hidden') {
        const targetZones = meta.shuffleTargetZones || [];
        const includesOct = effect.type === 'reveal-octopus-if-hidden' || targetZones.includes(octopusZoneId);
        const expOct = octopusZoneId ? (exposure[octopusZoneId] ?? 0.2) : 0.2;
        const avgZoneVal = targetZones.reduce((a, z) => a + (ZONE_VALUE[z] ?? 4), 0) / Math.max(1, targetZones.length);
        const avgDist = distInfo
          ? targetZones.reduce((a, z) => a + (distInfo.zoneDist[z] ?? 2), 0) / Math.max(1, targetZones.length)
          : 2;
        if (isEasy) {
          score = 50 - revealPen;
        } else if (includesOct && (octRevealed || expOct >= 0.48 || sharkAdj.has(octopusZoneId) || (isHard && sharkDangerZones?.has(octopusZoneId)))) {
          score = 140 + expOct * 100 + avgZoneVal * 8 + avgDist * 12 + (exposedEndRisk ? 190 : 0) - revealPen;
        } else if (includesOct) {
          score = 22 + avgZoneVal * 4 - revealPen;
        } else {
          score = 5 - revealPen;
        }
      } else if (effect.type === 'reveal-trap') {
        const tz = meta.trapZoneId;
        const dTrap = distInfo ? (distInfo.zoneDist[tz] ?? 2) : 2;
        score = isEasy ? 35 : (42 + dTrap * 6 - revealPen);
      }
    } else if (type === 'OCTOPUS_DISCARD_HIDE') {
      const card = hand.find((c) => c.uid === cmd.cardUid);
      const keepVal = cardKeepUtility(card, boardFoodSubtypes);
      if (cmd.zoneId) {
        const blk = zones[cmd.zoneId]?.block;
        if (isEasy) {
          const hideVal = cmd.zoneId === octopusZoneId ? 45 : 15;
          score = hideVal - keepVal * 0.72;
        } else if (isHard) {
          if (cmd.zoneId === octopusZoneId) {
            const inDanger = sharkAdj.has(octopusZoneId) || sharkDangerZones?.has(octopusZoneId);
            const hideVal = exposedEndRisk ? (inDanger ? 490 : 395) : (inDanger ? 280 : 215);
            score = hideVal - keepVal * (exposedEndRisk ? 0.65 : 0.8);
          } else {
            const hideVal = blk?.type === 'food' ? 45 : (blk?.type === 'double-shell' ? 28 : 14);
            score = hideVal - keepVal * 0.8;
          }
        } else {
          const hideVal = cmd.zoneId === octopusZoneId
            ? (sharkAdj.has(octopusZoneId) ? 255 : 195)
            : (blk?.type === 'food' ? 45 : (blk?.type === 'double-shell' ? 28 : 14));
          score = hideVal - keepVal * 0.85;
        }
      } else {
        score = -keepVal;
      }
    } else if (type === 'OCTOPUS_DRAW') {
      const hasEatPlayable = hand.some((c) => c.category === 'eat' && boardFoods.some((f) => f.subtype === c.food && (ZONE_NEIGHBORS[octopusZoneId] || []).includes(f.zoneId)));
      const missing = Math.max(0, (view?.octopus?.handSize ?? 4) - hand.length);
      if (hasEatPlayable && foodTrackLen >= 3) score = -200;
      else if (hand.length <= 1) score = (isEasy ? 85 : 158) - (exposedEndRisk ? 160 : 0);
      else score = (isEasy ? 55 : missing * 24 + (octRevealed ? -45 : 14)) - (exposedEndRisk ? 160 : 0);
    } else if (type === 'END_OCTOPUS_TURN') {
      score = 10;
    } else if (type === 'USE_FOOD_EFFECT') {
      if (cmd.food === 'red-rock-crab') {
        score = isEasy ? 95 : 320;
      } else if (cmd.food === 'cape-rock-lobster') {
        score = isEasy
          ? (octRevealed ? 160 : 40)
          : (isHard
              ? (octRevealed ? (actionsRem === 0 ? 540 : (actionsRem === 1 ? 450 : 340)) : (revealedCount >= 4 ? 110 : -160))
              : (octRevealed ? 355 : (revealedCount >= 3 ? 215 : (revealedCount === 0 ? -160 : 25))));
      } else if (cmd.food === 'south-african-abalone') {
        if (!cmd.gains || cmd.gains.length === 0) {
          score = -120;
        } else {
          const gScore = scoreLearnGain(cmd.gains[0], zones, octopusZoneId, eatLearnedThisTurn, isEasy);
          score = (isEasy ? 60 : 185) + gScore;
        }
      }
    } else if (type === 'START_SNAIL_SEARCH') {
      if (isEasy) {
        score = 80;
      } else {
        const discardHasEat = discard.some((c) => c.category === 'eat' && (boardFoodSubtypes.has(c.food) || foodTrackLen >= 2));
        const discardHasHide = discard.some((c) => c.cost === 0 && c.effect?.type === 'hide');
        if (cmd.from === 'discard' || cmd.from === 'both') {
          score = discardHasEat ? 300 : (discardHasHide && octRevealed ? 230 : 140);
        } else {
          score = 150;
        }
      }
    } else if (type === 'SELECT_SNAIL_CARD') {
      const allKnown = [...(view?.octopus?.discard || [])];
      const match = allKnown.find((c) => c.uid === cmd.cardUid);
      const util = match ? cardKeepUtility(match, boardFoodSubtypes) : 45;
      score = isEasy ? 45 : (util + (cmd.from === 'discard' ? 10 : 0));
    } else if (type === 'CONTINUE_LEARNING') {
      score = scoreLearnGain(cmd.gain, zones, octopusZoneId, eatLearnedThisTurn, isEasy);
    } else if (type === 'END_LEARNING') {
      score = 12;
    } else if (type === 'RESOLVE_LEARNING_TOPDECK') {
      if (cmd.skip) {
        score = 5;
      } else {
        const gainedCard = discard.find((c) => (c.physicalId ?? c.uid) === cmd.physicalId);
        score = gainedCard ? cardKeepUtility(gainedCard, boardFoodSubtypes) + (isEasy ? 10 : 45) : 60;
      }
    } else if (type === 'RESOLVE_CARD_EFFECT') {
      if (cmd.draw === true) {
        score = 90;
      } else if (cmd.skip === true) {
        score = 8;
      } else if (cmd.blockId) {
        score = isEasy ? 40 : 88;
      } else if (cmd.physicalId && cmd.from) {
        const pool = cmd.from === 'hand' ? hand : discard;
        const card = pool.find((c) => c.physicalId === cmd.physicalId);
        const util = cardKeepUtility(card, boardFoodSubtypes);
        const totalCards = hand.length + discard.length + (view?.octopus?.drawCount ?? 0);
        if (totalCards <= 5) score = -100;
        else score = 60 - util + (cmd.from === 'discard' ? 12 : 0);
      } else if (cmd.physicalId && !cmd.from) {
        const card = discard.find((c) => (c.physicalId ?? c.uid) === cmd.physicalId);
        score = 70 + cardKeepUtility(card, boardFoodSubtypes);
      } else if (cmd.pairs?.length === 1) {
        const [a, b] = cmd.pairs[0];
        const simZones = cloneZonesShallow(zones);
        const blkA = simZones[a]?.block || null;
        const blkB = simZones[b]?.block || null;
        simZones[a].block = blkB ? { ...blkB, zoneId: a } : null;
        simZones[b].block = blkA ? { ...blkA, zoneId: b } : null;
        const nextOct = octopusZoneId === a ? b : (octopusZoneId === b ? a : octopusZoneId);
        const afterEval = evaluateOctopusPosition({
          zones: simZones,
          octopusZoneId: nextOct,
          sharkSpaceId,
          currentSpaces,
          exposureMap: exposure,
          hand,
          foodTrackLen,
          hungerCount,
          sharkDangerZones,
        });
        score = (afterEval - baseEval) + 20;
      } else if (cmd.zoneId) {
        const pendingEff = view?.pendingCardEffect;
        const fromZone = pendingEff?.hiddenZoneId || pendingEff?.trapZoneId;
        if (fromZone && zones[fromZone] && zones[cmd.zoneId]) {
          const simZones = cloneZonesShallow(zones);
          const blkA = simZones[fromZone].block;
          const blkB = simZones[cmd.zoneId].block;
          simZones[fromZone].block = blkB ? { ...blkB, zoneId: fromZone } : null;
          simZones[cmd.zoneId].block = blkA ? { ...blkA, zoneId: cmd.zoneId } : null;
          const nextOct = octopusZoneId === fromZone ? cmd.zoneId : (octopusZoneId === cmd.zoneId ? fromZone : octopusZoneId);
          const afterEval = evaluateOctopusPosition({
            zones: simZones,
            octopusZoneId: nextOct,
            sharkSpaceId,
            currentSpaces,
            exposureMap: exposure,
            hand,
            foodTrackLen,
            hungerCount,
            sharkDangerZones,
          });
          score = (afterEval - baseEval) + 18;
        } else {
          score = 15;
        }
      }
    } else if (type === 'RESOLVE_TRAP') {
      const choice = cmd.choice || {};
      if (choice.spaceId) {
        const isDen = DEN_ZONE_BY_SPACE[choice.spaceId];
        if (isDen && octopusZoneId) {
          const d = buildSpaceDistances(choice.spaceId, currentSpaces).zoneDist[octopusZoneId] ?? 2;
          score = d * (isEasy ? 15 : 38);
        } else {
          const d = octopusZoneId ? (buildSpaceDistances(choice.spaceId, currentSpaces).zoneDist[octopusZoneId] ?? 3) : 2;
          const sp = currentSpaces.find((s) => s.id === choice.spaceId);
          score = (5 - d) * 18 + (sp?.value ?? 3) * 5;
        }
      } else if (Array.isArray(choice.spaceIds)) {
        let total = 0;
        for (const sid of choice.spaceIds) {
          const d = octopusZoneId ? (buildSpaceDistances(sid, currentSpaces).zoneDist[octopusZoneId] ?? 3) : 2;
          const sp = currentSpaces.find((s) => s.id === sid);
          total += (5 - d) * 18 + (sp?.value ?? 3) * 5 + 10;
        }
        score = total;
      } else if (Array.isArray(choice.zoneIds)) {
        let total = choice.zoneIds.length === 0 ? -40 : 0;
        for (const zId of choice.zoneIds) {
          const blk = zones[zId]?.block;
          if (zId === octopusZoneId) total += 260;
          else if (blk?.type === 'food') total += 75;
          else if (blk?.type === 'double-shell') total += 48;
          else total += 24;
        }
        score = total;
      }
    } else if (type === 'SHUFFLE_DRAW') {
      score = 100;
    } else if (type === 'CONFRONTATION_CHOICE') {
      const guaranteedSafe = !remShk.includes(cmd.color);
      if (guaranteedSafe && !isEasy) score = 900;
      else if (cmd.color === 'yellow') score = 60;
      else if (cmd.color === 'red') score = 52;
      else score = 45;
    } else if (type === 'CONFRONTATION_STRATEGY') {
      if (isEasy) {
        score = 50;
      } else if (cmd.spaceId) {
        const d = octopusZoneId ? (buildSpaceDistances(cmd.spaceId, currentSpaces).zoneDist[octopusZoneId] ?? 2) : 2;
        score = 120 + d * 38;
      } else if (cmd.zoneId) {
        const stratColor = view?.confrontation?.pendingStrategy?.color;
        if (stratColor === 'turquoise' && octopusZoneId) {
          const simZones = cloneZonesShallow(zones);
          const blkA = simZones[octopusZoneId]?.block;
          const blkB = simZones[cmd.zoneId]?.block;
          simZones[octopusZoneId].block = blkB ? { ...blkB, zoneId: octopusZoneId } : null;
          simZones[cmd.zoneId].block = blkA ? { ...blkA, zoneId: cmd.zoneId } : null;
          const afterEval = evaluateOctopusPosition({
            zones: simZones,
            octopusZoneId: cmd.zoneId,
            sharkSpaceId,
            currentSpaces,
            exposureMap: exposure,
            hand,
            foodTrackLen,
            hungerCount,
            sharkDangerZones,
          });
          score = (afterEval - baseEval) + 35;
        } else {
          const d = distInfo ? (distInfo.zoneDist[cmd.zoneId] ?? 2) : 2;
          score = 80 + d * 18 + (ZONE_VALUE[cmd.zoneId] ?? 4) * 6;
        }
      } else {
        score = 220;
      }
    } else if (type === 'CONFRONTATION_SKIP_STRATEGY') {
      score = 12;
    }

    return { candidate, score, detail };
  });
}
