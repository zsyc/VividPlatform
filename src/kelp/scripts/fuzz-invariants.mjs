#!/usr/bin/env node
/**
 * 阶段 3：纯 Node 随机对撞（Fuzzing）+ 守恒断言 + 中文白话战报导出。
 *
 * 用法：
 *   node scripts/fuzz-invariants.mjs [--start-seed 1] [--games 1000] [--max-steps 1200] [--workers 2]
 *   node scripts/fuzz-invariants.mjs --seed=17 --report [--max-steps 1200]
 */

import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createGame, applyCommand, getView } from '../engine/kelp-engine.js';
import {
  checkStateInvariants,
  checkApplyCommandNoSideEffects,
  checkReplayDeterminism,
} from '../engine/invariants.js';

function createPrng(seed) {
  let state = (seed ^ 0x9e3779b9) >>> 0;
  return {
    next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    int(max) {
      if (max <= 0) return 0;
      return Math.floor(this.next() * max);
    },
    pick(list) {
      return list[this.int(list.length)];
    },
    pickSubset(list, count) {
      const pool = [...list];
      const out = [];
      const limit = Math.min(count, pool.length);
      for (let i = 0; i < limit; i += 1) {
        const idx = this.int(pool.length);
        out.push(pool.splice(idx, 1)[0]);
      }
      return out;
    },
  };
}

function findValidRevealSubsets(candidates, required) {
  if (required === 0) return [[]];
  const list = Array.isArray(candidates) ? candidates : [];
  const subsets = [];
  const total = 1 << list.length;
  for (let mask = 0; mask < total; mask += 1) {
    let sum = 0;
    const zoneIds = [];
    for (let i = 0; i < list.length; i += 1) {
      if (mask & (1 << i)) {
        sum += list[i].weight ?? 1;
        zoneIds.push(list[i].zoneId);
      }
    }
    if (sum === required) subsets.push(zoneIds);
  }
  return subsets;
}

const UI_METADATA_KEYS = new Set(['label', 'requires', 'hideCandidates', 'effect', 'cost']);

function stripUiMetadata(template) {
  const payload = {};
  for (const [key, value] of Object.entries(template)) {
    if (!UI_METADATA_KEYS.has(key) && value !== undefined) {
      payload[key] = structuredClone(value);
    }
  }
  return payload;
}

export const PROFILE_NAMES = ['balanced-random', 'shark-hunter', 'octopus-forager', 'market-chaos'];

function pickLearnGain(gains, profile, rng) {
  if (profile === 2) {
    const eatGains = gains.filter((g) => g.kind === 'card' && g.pile === 'eat');
    if (eatGains.length > 0 && rng.next() < 0.75) {
      return rng.pick(eatGains);
    }
  }
  return rng.pick(gains);
}

export function materializeLegalCommand(template, view, rng, profile = 0) {
  const type = template?.type;
  if (!type) throw new Error('合法命令模板缺少 type');

  if (type === 'CONTINUE_LEARNING') {
    const legalGains = template.requires?.gain?.legalGains ?? [];
    if (!legalGains.length) throw new Error('CONTINUE_LEARNING 缺少 legalGains');
    return {
      type: 'CONTINUE_LEARNING',
      ...(template.learningStep !== undefined ? { learningStep: template.learningStep } : {}),
      gain: structuredClone(pickLearnGain(legalGains, profile, rng)),
    };
  }

  if (type === 'RESOLVE_TRAP') {
    if (template.choice) {
      return {
        type: 'RESOLVE_TRAP',
        role: template.role ?? 'octopus',
        choice: structuredClone(template.choice),
      };
    }
    const req = template.requires || {};
    if (req.kind === 'hide-2') {
      const zonePool = (req.zoneIds ?? []).map((item) => item.zoneId);
      const count = rng.int(Math.min(2, zonePool.length) + 1);
      return {
        type: 'RESOLVE_TRAP',
        role: template.role ?? 'octopus',
        choice: { zoneIds: rng.pickSubset(zonePool, count) },
      };
    }
    if (req.kind === 'discard-2-currents') {
      const spaces = (req.spaces ?? []).map((item) => item.spaceId);
      const min = req.min ?? (spaces.length > 0 ? 1 : 0);
      const max = Math.min(req.max ?? 2, spaces.length);
      const count = min + rng.int(Math.max(0, max - min) + 1);
      return {
        type: 'RESOLVE_TRAP',
        role: template.role ?? 'octopus',
        choice: { spaceIds: rng.pickSubset(spaces, count) },
      };
    }
    return {
      type: 'RESOLVE_TRAP',
      role: template.role ?? 'octopus',
      choice: {},
    };
  }

  if (type === 'OCTOPUS_DISCARD_HIDE') {
    const candidates = template.hideCandidates ?? [];
    const cmd = { type: 'OCTOPUS_DISCARD_HIDE', cardUid: template.cardUid };
    if (candidates.length > 0 && rng.next() < 0.75) {
      cmd.zoneId = rng.pick(candidates).zoneId;
    }
    return cmd;
  }

  if (type === 'USE_FOOD_EFFECT') {
    const cmd = { type: 'USE_FOOD_EFFECT', food: template.food };
    if (template.requires?.target) {
      const gains = template.requires.target.legalGains ?? [];
      if (gains.length === 0 || rng.next() < 0.15) {
        cmd.gains = [];
      } else {
        cmd.gains = [structuredClone(pickLearnGain(gains, profile, rng))];
      }
    }
    return cmd;
  }

  if (type === 'OCTOPUS_PLAY_CARD') {
    const effect = template.effect || {};
    const requires = template.requires || {};
    const requiredCost = requires.reveal?.required ?? 0;
    const revealCandidates = requires.reveal?.candidates ?? [];

    if (effect.type === 'learn') {
      const payments = requires.learningPayments ?? [];
      const eatPayments = profile === 2
        ? payments.filter((p) => p.gains?.some((g) => g.kind === 'card' && g.pile === 'eat'))
        : [];
      const payment = eatPayments.length > 0 && rng.next() < 0.75
        ? rng.pick(eatPayments)
        : rng.pick(payments);
      const gain = pickLearnGain(payment.gains, profile, rng);
      return {
        type: 'OCTOPUS_PLAY_CARD',
        cardUid: template.cardUid,
        reveal: [...payment.reveal],
        target: { gains: [structuredClone(gain)] },
      };
    }

    if (effect.type === 'shuffle' || effect.type === 'reveal-octopus-if-hidden') {
      const payments = requires.shufflePayments ?? [];
      const payment = rng.pick(payments);
      const count = payment.target?.count ?? 2;
      const candZones = (payment.target?.candidates ?? []).map((c) => c.zoneId);
      return {
        type: 'OCTOPUS_PLAY_CARD',
        cardUid: template.cardUid,
        reveal: [...payment.reveal],
        target: { zoneIds: rng.pickSubset(candZones, count) },
      };
    }

    if (effect.type === 'eat') {
      const target = rng.pick(requires.target?.candidates ?? []);
      return {
        type: 'OCTOPUS_PLAY_CARD',
        cardUid: template.cardUid,
        reveal: [],
        target: { zoneId: target.zoneId },
      };
    }

    if (effect.type === 'swap') {
      const subsets = findValidRevealSubsets(revealCandidates, requiredCost);
      const reveal = rng.pick(subsets);
      const count = requires.target?.count ?? 1;
      const pickedPairs = rng.pickSubset(requires.target?.candidates ?? [], count).map((p) => [p.a, p.b]);
      return {
        type: 'OCTOPUS_PLAY_CARD',
        cardUid: template.cardUid,
        reveal,
        target: { pairs: pickedPairs },
      };
    }

    if (effect.type === 'reveal-trap') {
      const subsets = findValidRevealSubsets(revealCandidates, requiredCost);
      const trapCandidates = requires.target?.candidates ?? [];
      const validOptions = [];
      for (const reveal of subsets) {
        const revealedSet = new Set(reveal);
        const remainingTraps = trapCandidates.filter((c) => !revealedSet.has(c.zoneId));
        if (remainingTraps.length > 0) validOptions.push({ reveal, remainingTraps });
      }
      const chosen = rng.pick(validOptions);
      return {
        type: 'OCTOPUS_PLAY_CARD',
        cardUid: template.cardUid,
        reveal: chosen.reveal,
        target: { zoneId: rng.pick(chosen.remainingTraps).zoneId },
      };
    }

    if (effect.type === 'hide') {
      const subsets = findValidRevealSubsets(revealCandidates, requiredCost);
      if (effect.target === 'all-revealed-kelp-blocks') {
        const currentlyRevealedKelp = new Set(
          (view.board?.zones ?? [])
            .filter((z) => z.id.startsWith('kelp-') && z.block?.visibility === 'revealed')
            .map((z) => z.id),
        );
        const validReveals = subsets.filter(
          (rev) => currentlyRevealedKelp.size > 0 || rev.some((zId) => zId.startsWith('kelp-')),
        );
        return {
          type: 'OCTOPUS_PLAY_CARD',
          cardUid: template.cardUid,
          reveal: validReveals.length ? rng.pick(validReveals) : [],
        };
      }
      const currentlyRevealed = new Set(
        (view.board?.zones ?? [])
          .filter((z) => z.block?.visibility === 'revealed')
          .map((z) => z.id),
      );
      const allTargetCandidates = requires.target?.candidates ?? [];
      const minNeeded = effect.min ?? effect.count ?? 1;
      const validSubs = [];
      for (const reveal of subsets) {
        const revealedSet = new Set([...currentlyRevealed, ...reveal]);
        const avail = allTargetCandidates.filter((c) => revealedSet.has(c.zoneId)).map((c) => c.zoneId);
        if (avail.length >= minNeeded) validSubs.push({ reveal, avail });
      }
      const pickedSub = rng.pick(validSubs);
      const kind = requires.target?.kind;
      if (effect.min !== undefined) {
        const maxAllowed = Math.min(effect.max ?? requires.target?.count ?? 2, pickedSub.avail.length);
        const count = effect.min + rng.int(maxAllowed - effect.min + 1);
        return {
          type: 'OCTOPUS_PLAY_CARD',
          cardUid: template.cardUid,
          reveal: pickedSub.reveal,
          target: { zoneIds: rng.pickSubset(pickedSub.avail, count) },
        };
      }
      const count = effect.count ?? 1;
      const pickedZones = rng.pickSubset(pickedSub.avail, count);
      return {
        type: 'OCTOPUS_PLAY_CARD',
        cardUid: template.cardUid,
        reveal: pickedSub.reveal,
        target: kind === 'hide-zone' ? { zoneId: pickedZones[0] } : { zoneIds: pickedZones },
      };
    }

    throw new Error(`未识别的章鱼出牌效果类型：${effect.type}`);
  }

  return stripUiMetadata(template);
}

function pickWeightedType(byType, weights, rng) {
  const entries = [...byType.keys()].map((t) => ({ type: t, w: weights[t] ?? 1 }));
  const total = entries.reduce((sum, e) => sum + e.w, 0);
  let r = rng.next() * total;
  for (const e of entries) {
    r -= e.w;
    if (r <= 0) return e.type;
  }
  return entries[entries.length - 1].type;
}

export function pickRandomCommand(views, rng, profile = 0) {
  const refView = views.octopus || views.shark;
  const roles = refView?.decisionRoles ?? [];
  const activeRoles = roles.filter((r) => (views[r]?.legalCommands?.length ?? 0) > 0);
  const role = activeRoles.length ? rng.pick(activeRoles) : (views.octopus?.legalCommands?.length ? 'octopus' : 'shark');
  const view = views[role];
  const commands = view?.legalCommands ?? [];
  if (!commands.length) return null;

  const byType = new Map();
  for (const cmd of commands) {
    if (!byType.has(cmd.type)) byType.set(cmd.type, []);
    byType.get(cmd.type).push(cmd);
  }

  let weights = {};
  if (profile === 1) {
    if (view.phase === 'shark-actions') {
      weights = { STRIKE: 6, END_ACTION_PLACEMENT: 4, SEARCH: 3, SHARK_VIGILANT_STORE_ENERGY: 2, END_SHARK_TURN: 1 };
    } else if (view.phase === 'shark-energy' && (view.shark?.storedEnergy?.length ?? 0) < 3 && byType.has('END_SHARK_ENERGY')) {
      weights = { END_SHARK_ENERGY: 7, SHARK_BUY_CARD: 1, SHARK_REFRESH_CARD: 1, SHARK_ADVENTURE: 1 };
    } else if (view.phase === 'shark-move') {
      weights = {
        MOVE: 4,
        SHARK_DARING: 2,
        SHARK_RUTHLESS: 2,
        SHARK_CUNNING: 2,
        SHARK_AGILE: 2,
        SHARK_HUNGRY: 2,
        SHARK_RELENTLESS: 2,
        REROLL: 2,
        SHARK_VIGILANT: 2,
        SHARK_HOSTILE: 2,
        PLACE_CURRENT: 1,
      };
    }
  } else if (profile === 2) {
    if (view.phase === 'octopus') {
      weights = { USE_FOOD_EFFECT: 6, OCTOPUS_PLAY_CARD: 6, START_SNAIL_SEARCH: 4, OCTOPUS_DRAW: 2, OCTOPUS_DISCARD_HIDE: 1 };
    } else if (view.phase === 'shark-energy' && (view.shark?.storedEnergy?.length ?? 0) < 3 && byType.has('END_SHARK_ENERGY')) {
      weights = { END_SHARK_ENERGY: 6, SHARK_BUY_CARD: 1, SHARK_REFRESH_CARD: 1, SHARK_ADVENTURE: 1 };
    } else if (view.phase === 'shark-actions') {
      weights = { END_SHARK_TURN: 4, END_ACTION_PLACEMENT: 3, SEARCH: 2, STRIKE: 1, SHARK_VIGILANT_STORE_ENERGY: 2 };
    }
  } else if (profile === 3) {
    weights = {
      SHARK_BUY_CARD: 5,
      SHARK_REFRESH_CARD: 3,
      SHARK_ADVENTURE: 5,
      SHARK_VIGILANT: 4,
      SHARK_VIGILANT_STORE_ENERGY: 5,
      SHARK_REACTIVE: 4,
      SHARK_HOSTILE: 5,
      SHARK_FRAUD: 5,
    };
  }

  const pickedType = pickWeightedType(byType, weights, rng);
  const candidates = byType.get(pickedType);

  let template;
  if (pickedType === 'MOVE') {
    const normal = candidates.filter((c) => !c.swiftCardId);
    const swift = candidates.filter((c) => c.swiftCardId);
    if (normal.length && swift.length) {
      template = rng.pick(rng.next() < 0.5 ? swift : normal);
    } else {
      template = rng.pick(candidates);
    }
  } else if (pickedType === 'OCTOPUS_PLAY_CARD') {
    const eatCmds = candidates.filter((c) => c.effect?.type === 'eat');
    const learnCmds = candidates.filter((c) => c.effect?.type === 'learn');
    const chaosCmds = candidates.filter((c) => ['shuffle', 'reveal-trap', 'reveal-octopus-if-hidden', 'hide'].includes(c.effect?.type));
    if (profile === 2) {
      if (eatCmds.length && rng.next() < 0.75) template = rng.pick(eatCmds);
      else if (learnCmds.length && rng.next() < 0.5) template = rng.pick(learnCmds);
      else template = rng.pick(candidates);
    } else if (profile === 3) {
      if (chaosCmds.length && rng.next() < 0.7) template = rng.pick(chaosCmds);
      else template = rng.pick(candidates);
    } else if (eatCmds.length && rng.next() < 0.6) {
      template = rng.pick(eatCmds);
    } else if (learnCmds.length && rng.next() < 0.35) {
      template = rng.pick(learnCmds);
    } else {
      template = rng.pick(candidates);
    }
  } else if (pickedType === 'OCTOPUS_DISCARD_HIDE' && profile === 2) {
    const nonEat = candidates.filter((c) => !String(c.cardId || '').startsWith('eat-'));
    template = rng.pick(nonEat.length ? nonEat : candidates);
  } else {
    template = rng.pick(candidates);
  }

  const command = materializeLegalCommand(template, view, rng, profile);
  return { role, template, command };
}

function emptyTelemetry() {
  return {
    commandTypes: {},
    octopusCardsPlayed: new Set(),
    sharkCardsBought: new Set(),
    sharkCardsActivated: new Set(),
    trapsTriggered: new Set(),
    foodsEaten: new Set(),
    confrontationOutcomes: [],
    emptyMarketEnergySteps: 0,
    swiftMoves: 0,
    fraudTriggers: 0,
    hostileActivations: 0,
    adventureChoices: 0,
    vigilantStoredEnergy: 0,
  };
}

function recordTelemetry(telemetry, prevState, nextState, command, events) {
  telemetry.commandTypes[command.type] = (telemetry.commandTypes[command.type] || 0) + 1;
  if (command.type === 'OCTOPUS_PLAY_CARD' && command.cardUid) {
    telemetry.octopusCardsPlayed.add(command.cardUid);
  }
  if (command.type === 'SHARK_BUY_CARD' && command.marketCardId) {
    telemetry.sharkCardsBought.add(command.marketCardId);
  }
  if (command.type === 'MOVE' && command.swiftCardId) {
    telemetry.swiftMoves += 1;
  }
  if (command.type === 'SHARK_VIGILANT_STORE_ENERGY') {
    telemetry.vigilantStoredEnergy += 1;
  }
  if (command.type === 'SHARK_HOSTILE') {
    telemetry.hostileActivations += 1;
  }
  if (command.type === 'SHARK_ADVENTURE_GAIN' || command.type === 'SHARK_ADVENTURE_KEEP') {
    telemetry.adventureChoices += 1;
  }
  if (command.type === 'SHARK_FRAUD') {
    telemetry.fraudTriggers += 1;
  }
  if (
    prevState.phase === 'shark-energy'
    && (prevState.shark?.market?.length ?? 0) === 0
    && (prevState.shark?.deck?.length ?? 0) === 0
  ) {
    telemetry.emptyMarketEnergySteps += 1;
  }
  for (const e of events) {
    if (e.type === 'TRAP_TRIGGERED' && e.trapType) telemetry.trapsTriggered.add(e.trapType);
    if (e.type === 'FOOD_EATEN' && e.food) telemetry.foodsEaten.add(e.food);
    if (e.type === 'CONFRONTATION_RESOLVED' && e.outcome) telemetry.confrontationOutcomes.push(e.outcome);
    if (e.type === 'SHARK_CARD_USED' && e.cardId) telemetry.sharkCardsActivated.add(e.cardId);
  }
  if (['SHARK_REACTIVE', 'SHARK_VIGILANT', 'SHARK_VIGILANT_STORE_ENERGY', 'SHARK_AGILE', 'SHARK_DARING', 'SHARK_HUNGRY', 'SHARK_RELENTLESS', 'SHARK_CUNNING', 'SHARK_HOSTILE', 'SHARK_ADVENTURE', 'SHARK_RUTHLESS', 'SHARK_OBSERVANT', 'SHARK_FRAUD'].includes(command.type) && command.cardId) {
    telemetry.sharkCardsActivated.add(command.cardId);
  }
  if (command.type === 'MOVE' && command.swiftCardId) {
    telemetry.sharkCardsActivated.add(command.swiftCardId);
  }
}

export function runFuzzGame(seed, options = {}) {
  const maxSteps = options.maxSteps ?? 1200;
  const checkSideEffects = options.checkSideEffects !== false;
  const verifyReplay = options.verifyReplay !== false;
  const recordTrace = Boolean(options.recordTrace);
  const profile = options.profile ?? (seed % PROFILE_NAMES.length);
  const rng = createPrng(seed);

  let state = createGame(seed);
  let views = {
    octopus: getView(state, 'octopus'),
    shark: getView(state, 'shark'),
  };
  const initialInv = checkStateInvariants(state, { views });
  if (!initialInv.ok) {
    return {
      ok: false,
      seed,
      profile,
      steps: 0,
      turns: state.turn,
      finished: false,
      winner: state.winner,
      endReason: state.endReason,
      failure: { step: 0, phase: state.phase, violations: initialInv.violations },
      commands: [],
      trace: [],
      telemetry: emptyTelemetry(),
      finalState: state,
    };
  }

  const commands = [];
  const trace = [];
  const telemetry = emptyTelemetry();

  for (let step = 1; step <= maxSteps && state.phase !== 'gameover'; step += 1) {
    const picked = pickRandomCommand(views, rng, profile);
    if (!picked) {
      return {
        ok: false,
        seed,
        steps: step - 1,
        turns: state.turn,
        finished: false,
        winner: null,
        endReason: null,
        failure: {
          step,
          phase: state.phase,
          violations: [{ code: 'LEGAL_COMMANDS', message: `第 ${step} 步（${state.phase}）无可选命令` }],
        },
        commands,
        trace,
        telemetry,
        finalState: state,
      };
    }

    const { role, template, command } = picked;
    const prevTurn = state.turn;
    const prevPhase = state.phase;

    let result;
    if (checkSideEffects) {
      const checked = checkApplyCommandNoSideEffects(state, command, { checkResultInvariants: false });
      if (!checked.ok) {
        return {
          ok: false,
          seed,
          steps: step,
          turns: state.turn,
          finished: false,
          winner: null,
          endReason: null,
          failure: { step, phase: prevPhase, role, command, violations: checked.violations },
          commands,
          trace,
          telemetry,
          finalState: state,
        };
      }
      result = checked.result;
    } else {
      result = applyCommand(state, command);
    }

    if (result.events.some((e) => e.type === 'COMMAND_REJECTED')) {
      return {
        ok: false,
        seed,
        steps: step,
        turns: state.turn,
        finished: false,
        winner: null,
        endReason: null,
        failure: {
          step,
          phase: prevPhase,
          role,
          command,
          violations: [{
            code: 'COMMAND_REJECTED',
            message: `合法命令模板实化后被引擎拒绝：${result.events[0]?.reason ?? ''}`,
            detail: { command, templateLabel: template?.label },
          }],
        },
        commands,
        trace,
        telemetry,
        finalState: state,
      };
    }

    commands.push(command);
    const nextState = result.state;
    const nextViews = {
      octopus: getView(nextState, 'octopus'),
      shark: getView(nextState, 'shark'),
    };
    const stepInv = checkStateInvariants(nextState, { views: nextViews });
    if (!stepInv.ok) {
      return {
        ok: false,
        seed,
        steps: step,
        turns: nextState.turn,
        finished: false,
        winner: nextState.winner,
        endReason: nextState.endReason,
        failure: {
          step,
          phase: nextState.phase,
          role,
          command,
          violations: stepInv.violations,
        },
        commands,
        trace,
        telemetry,
        finalState: nextState,
      };
    }

    recordTelemetry(telemetry, state, nextState, command, result.events);

    if (recordTrace) {
      trace.push({
        step,
        turn: prevTurn,
        turnAfter: nextState.turn,
        phase: prevPhase,
        phaseAfter: nextState.phase,
        role,
        command: structuredClone(command),
        templateLabel: template?.label ?? command.type,
        events: structuredClone(result.events),
        snapshot: {
          sharkSpace: nextState.shark.position.space !== null ? `cur-${nextState.shark.position.space}` : '未放置',
          hunger: nextState.shark.hunger.length,
          foods: nextState.foodTrack.length,
          storedEnergy: nextState.shark.storedEnergy.map((d) => `${d.color}:${d.value}`),
          bagCount: nextState.shark.bag.length,
          supplyCount: nextState.shark.supply.length,
          octopusHand: nextState.octopus.hand.length,
          octopusReserve: nextState.reserve.length,
        },
      });
    }

    state = nextState;
    views = nextViews;
  }

  if (verifyReplay) {
    const replay = checkReplayDeterminism(seed, commands, state);
    if (!replay.ok) {
      return {
        ok: false,
        seed,
        steps: commands.length,
        turns: state.turn,
        finished: state.phase === 'gameover',
        winner: state.winner,
        endReason: state.endReason,
        failure: {
          step: commands.length,
          phase: state.phase,
          violations: replay.violations,
        },
        commands,
        trace,
        telemetry,
        finalState: state,
      };
    }
  }

  return {
    ok: true,
    seed,
    steps: commands.length,
    turns: state.turn,
    finished: state.phase === 'gameover',
    winner: state.winner,
    endReason: state.endReason,
    failure: null,
    commands,
    trace,
    telemetry,
    finalState: state,
  };
}

const PHASE_NAMES = {
  'setup-shark-den': '开局放置鲨鱼巢穴',
  octopus: '章鱼行动阶段',
  'octopus-search': '海螺搜索牌堆',
  'shark-draw': '鲨鱼抽骰阶段',
  'shark-draw-recycle': '袋空回收版图水流',
  'shark-pre-roll': '鲨鱼掷骰前响应',
  'shark-move': '鲨鱼移动与置流',
  'shark-actions': '鲨鱼搜索与打击布置',
  'shark-reveal': '鲨鱼行动揭示',
  'shark-energy-store-choice': '鲨鱼选择储能骰',
  'shark-energy': '鲨鱼储能购买阶段',
  fraud: '欺诈响应窗口',
  trap: '陷阱结算阶段',
  confrontation: '对峙暗选阶段',
  'confrontation-strategy': '章鱼逃脱生存策略',
  gameover: '对局结束',
};

const ROLE_NAMES = {
  octopus: '章鱼',
  shark: '鲨鱼',
};

const REASON_NAMES = {
  'four-food': '吃掉第 4 个食物',
  exhausted: '鲨鱼第 7 颗饥饿骰 / 无红骰绝境',
  confrontation: '对峙同色匹配成功',
};

function describeCommand(entry) {
  const { command, templateLabel } = entry;
  if (command.type === 'OCTOPUS_PLAY_CARD') {
    const payText = command.reveal?.length ? `，翻开版图方块费用 [${command.reveal.join('、')}]` : '（0 费）';
    return `${templateLabel}${payText}`;
  }
  if (command.type === 'OCTOPUS_DISCARD_HIDE') {
    return `${templateLabel}${command.zoneId ? ` → 隐藏 ${command.zoneId}` : '（不额外隐藏）'}`;
  }
  if (command.type === 'USE_FOOD_EFFECT' && command.gains !== undefined) {
    return command.gains.length
      ? `${templateLabel} → 获得 ${command.gains.map((g) => (g.kind === 'card' ? `${g.pile} 牌堆` : `${g.blockId}→${g.exchangeZoneId}`)).join('、')}`
      : `${templateLabel} → 本步不再学习`;
  }
  if (command.type === 'CONTINUE_LEARNING' && command.gain) {
    const g = command.gain;
    return `继续学习：${g.kind === 'card' ? `${g.pile} 牌堆顶` : `备用 ${g.blockId}`}${g.exchangeZoneId ? `（替换版图 ${g.exchangeZoneId}）` : ''}`;
  }
  if (command.type === 'RESOLVE_TRAP' && command.choice) {
    if (Array.isArray(command.choice.zoneIds)) {
      return `陷阱隐藏选择：[${command.choice.zoneIds.length ? command.choice.zoneIds.join('、') : '不隐藏'}]`;
    }
    if (Array.isArray(command.choice.spaceIds)) {
      return `陷阱弃水流选择：[${command.choice.spaceIds.length ? command.choice.spaceIds.join('、') : '无'}]`;
    }
  }
  return templateLabel || command.type;
}

export function formatBattleReport(gameResult) {
  const lines = [];
  const winnerText = gameResult.winner
    ? `${ROLE_NAMES[gameResult.winner] || gameResult.winner}胜（${REASON_NAMES[gameResult.endReason] || gameResult.endReason}）`
    : '未分胜负（达到最大步数上限）';
  const profileIndex = gameResult.profile ?? (gameResult.seed % PROFILE_NAMES.length);
  const profileName = PROFILE_NAMES[profileIndex] || String(profileIndex);

  lines.push(`# 藻影追猎 · 随机对撞战报（Seed ${gameResult.seed}）`);
  lines.push('');
  lines.push(`- **结果**：${winnerText}`);
  lines.push(`- **策略档位**：${profileName}（profile ${profileIndex}）`);
  lines.push(`- **规模**：共 ${gameResult.turns} 回合 / ${gameResult.steps} 步指令`);
  lines.push(`- **守恒与重放校验**：${gameResult.ok ? '全部通过（18 块 / 35 骰 / 24+23 牌 / 视角隐私 / 无副作用 / 同 seed 重放零漂移）' : `失败：${JSON.stringify(gameResult.failure)}`}`);
  lines.push('');

  let lastGroupKey = '';
  for (const entry of gameResult.trace) {
    const groupKey = entry.turn === 0
      ? 'setup'
      : `turn-${entry.turn}`;
    if (groupKey !== lastGroupKey) {
      lastGroupKey = groupKey;
      lines.push(entry.turn === 0 ? '## 【开局布置】' : `## 【第 ${entry.turn} 回合】`);
    }

    const roleName = ROLE_NAMES[entry.role] || entry.role;
    const phaseName = PHASE_NAMES[entry.phase] || entry.phase;
    lines.push(`${entry.step}. [${roleName} · ${phaseName}] ${describeCommand(entry)}`);
    for (const evt of entry.events) {
      if (evt.message) lines.push(`   - ${evt.message}`);
    }
    if (entry.phase !== entry.phaseAfter || entry.turn !== entry.turnAfter) {
      const s = entry.snapshot;
      const energyStr = s.storedEnergy.length ? s.storedEnergy.join(', ') : '空';
      lines.push(`   > 版图局势：鲨鱼 @ ${s.sharkSpace} ｜ 饥饿 ${s.hunger}/7 ｜ 已吃食物 ${s.foods}/4 ｜ 储能 [${energyStr}] ｜ 骰袋 ${s.bagCount} / 供应 ${s.supplyCount}`);
    }
  }

  lines.push('');
  lines.push('## 【终局复核统计】');
  const s = gameResult.finalState;
  lines.push(`- 最终阶段：${PHASE_NAMES[s.phase] || s.phase}，第 ${s.turn} 回合`);
  lines.push(`- 饥饿轨：${s.shark.hunger.length}/7，版图水流骰数：${s.currentSpaces.filter((c) => c.value !== null).length}`);
  lines.push(`- 章鱼已食食物：${s.foodTrack.length}/4（${s.foodTrack.join('、') || '无'}）`);
  lines.push(`- 已打出章鱼牌种类数：${gameResult.telemetry.octopusCardsPlayed.size}；已购买鲨鱼牌数：${gameResult.telemetry.sharkCardsBought.size}`);
  lines.push(`- 对峙结算记录：${gameResult.telemetry.confrontationOutcomes.join(' → ') || '无'}`);
  return lines.join('\n');
}

function createEmptyBatchStats(startSeed, games, maxSteps) {
  return {
    startSeed,
    games,
    maxSteps,
    passed: 0,
    failed: 0,
    finished: 0,
    truncated: 0,
    winners: { octopus: 0, shark: 0 },
    endReasons: {},
    sampleSeedsByReason: {},
    totalSteps: 0,
    totalTurns: 0,
    minSteps: Infinity,
    maxStepsSeen: 0,
    commandTypes: {},
    octopusCardsPlayed: new Set(),
    sharkCardsBought: new Set(),
    sharkCardsActivated: new Set(),
    trapsTriggered: new Set(),
    foodsEaten: new Set(),
    emptyMarketEnergyGames: 0,
    swiftMoveGames: 0,
    fraudTriggerGames: 0,
    hostileActivationGames: 0,
    adventureChoiceGames: 0,
    vigilantStoreGames: 0,
    failures: [],
  };
}

function mergeBatchStats(target, chunk) {
  target.passed += chunk.passed;
  target.failed += chunk.failed;
  target.finished += chunk.finished;
  target.truncated += chunk.truncated;
  target.winners.octopus += chunk.winners.octopus || 0;
  target.winners.shark += chunk.winners.shark || 0;
  for (const [k, v] of Object.entries(chunk.endReasons)) {
    target.endReasons[k] = (target.endReasons[k] || 0) + v;
  }
  for (const [k, seeds] of Object.entries(chunk.sampleSeedsByReason)) {
    if (!target.sampleSeedsByReason[k]) target.sampleSeedsByReason[k] = [];
    for (const s of seeds) {
      if (target.sampleSeedsByReason[k].length < 5) target.sampleSeedsByReason[k].push(s);
    }
  }
  target.totalSteps += chunk.totalSteps;
  target.totalTurns += chunk.totalTurns;
  target.minSteps = Math.min(target.minSteps, chunk.minSteps);
  target.maxStepsSeen = Math.max(target.maxStepsSeen, chunk.maxStepsSeen);
  for (const [k, v] of Object.entries(chunk.commandTypes)) {
    target.commandTypes[k] = (target.commandTypes[k] || 0) + v;
  }
  for (const id of chunk.octopusCardsPlayed) target.octopusCardsPlayed.add(id);
  for (const id of chunk.sharkCardsBought) target.sharkCardsBought.add(id);
  for (const id of chunk.sharkCardsActivated) target.sharkCardsActivated.add(id);
  for (const t of chunk.trapsTriggered) target.trapsTriggered.add(t);
  for (const f of chunk.foodsEaten) target.foodsEaten.add(f);
  target.emptyMarketEnergyGames += chunk.emptyMarketEnergyGames;
  target.swiftMoveGames += chunk.swiftMoveGames;
  target.fraudTriggerGames += chunk.fraudTriggerGames;
  target.hostileActivationGames += chunk.hostileActivationGames;
  target.adventureChoiceGames += chunk.adventureChoiceGames;
  target.vigilantStoreGames += chunk.vigilantStoreGames;
  target.failures.push(...chunk.failures);
}

export function runFuzzBatch(options = {}) {
  const startSeed = options.startSeed ?? 1;
  const games = options.games ?? 1000;
  const maxSteps = options.maxSteps ?? 1200;
  const progressInterval = options.progressInterval ?? 100;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;

  const t0 = Date.now();
  const stats = createEmptyBatchStats(startSeed, games, maxSteps);

  for (let i = 0; i < games; i += 1) {
    const seed = startSeed + i;
    const res = runFuzzGame(seed, { maxSteps, checkSideEffects: true, verifyReplay: true, recordTrace: false });
    if (!res.ok) {
      stats.failed += 1;
      stats.failures.push(res.failure ? { seed, ...res.failure } : { seed });
      return { ...stats, durationMs: Date.now() - t0 };
    }
    stats.passed += 1;
    if (res.finished) stats.finished += 1;
    else stats.truncated += 1;
    if (res.winner) stats.winners[res.winner] = (stats.winners[res.winner] || 0) + 1;
    if (res.endReason) {
      const key = `${res.winner}:${res.endReason}`;
      stats.endReasons[key] = (stats.endReasons[key] || 0) + 1;
      if (!stats.sampleSeedsByReason[key]) stats.sampleSeedsByReason[key] = [];
      if (stats.sampleSeedsByReason[key].length < 5) stats.sampleSeedsByReason[key].push(seed);
    }
    stats.totalSteps += res.steps;
    stats.totalTurns += res.turns;
    stats.minSteps = Math.min(stats.minSteps, res.steps);
    stats.maxStepsSeen = Math.max(stats.maxStepsSeen, res.steps);

    for (const [k, v] of Object.entries(res.telemetry.commandTypes)) {
      stats.commandTypes[k] = (stats.commandTypes[k] || 0) + v;
    }
    for (const id of res.telemetry.octopusCardsPlayed) stats.octopusCardsPlayed.add(id);
    for (const id of res.telemetry.sharkCardsBought) stats.sharkCardsBought.add(id);
    for (const id of res.telemetry.sharkCardsActivated) stats.sharkCardsActivated.add(id);
    for (const t of res.telemetry.trapsTriggered) stats.trapsTriggered.add(t);
    for (const f of res.telemetry.foodsEaten) stats.foodsEaten.add(f);
    if (res.telemetry.emptyMarketEnergySteps > 0) stats.emptyMarketEnergyGames += 1;
    if (res.telemetry.swiftMoves > 0) stats.swiftMoveGames += 1;
    if (res.telemetry.fraudTriggers > 0) stats.fraudTriggerGames += 1;
    if (res.telemetry.hostileActivations > 0) stats.hostileActivationGames += 1;
    if (res.telemetry.adventureChoices > 0) stats.adventureChoiceGames += 1;
    if (res.telemetry.vigilantStoredEnergy > 0) stats.vigilantStoreGames += 1;

    if (onProgress && ((i + 1) % progressInterval === 0 || i + 1 === games)) {
      onProgress({ completed: i + 1, total: games, elapsedMs: Date.now() - t0, stats });
    }
  }

  stats.durationMs = Date.now() - t0;
  return stats;
}

function serializeWorkerStats(stats) {
  return {
    ...stats,
    octopusCardsPlayed: [...stats.octopusCardsPlayed],
    sharkCardsBought: [...stats.sharkCardsBought],
    sharkCardsActivated: [...stats.sharkCardsActivated],
    trapsTriggered: [...stats.trapsTriggered],
    foodsEaten: [...stats.foodsEaten],
  };
}

export async function runFuzzBatchParallel(options = {}) {
  const startSeed = options.startSeed ?? 1;
  const games = options.games ?? 1000;
  const maxSteps = options.maxSteps ?? 1200;
  const defaultWorkers = games >= 20 ? Math.min(availableParallelism(), 4) : 1;
  const workersCount = Math.max(1, Math.min(options.workers ?? defaultWorkers, games));
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;

  if (workersCount <= 1) {
    return runFuzzBatch(options);
  }

  const t0 = Date.now();
  const baseChunk = Math.floor(games / workersCount);
  const remainder = games % workersCount;
  const chunks = [];
  let cursor = startSeed;
  for (let w = 0; w < workersCount; w += 1) {
    const count = baseChunk + (w < remainder ? 1 : 0);
    if (count > 0) {
      chunks.push({ startSeed: cursor, games: count, maxSteps });
      cursor += count;
    }
  }

  const aggregated = createEmptyBatchStats(startSeed, games, maxSteps);
  let completedTotal = 0;
  let nextProgressMark = 100;
  let settled = false;
  const activeWorkers = new Set();

  const chunkResults = await new Promise((resolvePromise, rejectPromise) => {
    const results = [];
    const finishFailure = (errOrStats) => {
      if (settled) return;
      settled = true;
      for (const wk of activeWorkers) wk.terminate().catch(() => {});
      if (errOrStats instanceof Error) rejectPromise(errOrStats);
      else resolvePromise([errOrStats]);
    };

    for (const chunk of chunks) {
      const worker = new Worker(new URL(import.meta.url), { workerData: chunk });
      activeWorkers.add(worker);
      let workerDone = false;

      worker.on('message', (msg) => {
        if (settled) return;
        if (msg.type === 'progress') {
          completedTotal += msg.delta;
          if (onProgress && (completedTotal >= nextProgressMark || completedTotal === games)) {
            while (nextProgressMark <= completedTotal) nextProgressMark += 100;
            onProgress({ completed: completedTotal, total: games, elapsedMs: Date.now() - t0, stats: null });
          }
          return;
        }
        if (msg.type === 'done') {
          workerDone = true;
          activeWorkers.delete(worker);
          if (msg.stats.failed > 0) {
            finishFailure(msg.stats);
            return;
          }
          results.push(msg.stats);
          if (results.length === chunks.length) {
            settled = true;
            resolvePromise(results);
          }
        }
      });

      worker.on('error', (error) => {
        activeWorkers.delete(worker);
        finishFailure(error);
      });

      worker.on('exit', (code) => {
        activeWorkers.delete(worker);
        if (!settled && !workerDone && code !== 0) {
          finishFailure(new Error(`Fuzz worker 异常退出，exitCode=${code}`));
        }
      });
    }
  });

  for (const c of chunkResults) {
    mergeBatchStats(aggregated, c);
  }
  aggregated.durationMs = Date.now() - t0;
  return aggregated;
}

function parseCliArgs(argv) {
  const opts = {
    startSeed: 1,
    games: 1000,
    maxSteps: 1200,
    workers: null,
    seed: null,
    report: false,
  };

  function readInt(name, raw) {
    if (!/^\d{1,10}$/.test(String(raw ?? ''))) {
      throw new Error(`参数 --${name} 需要非负整数，收到「${raw}」`);
    }
    const n = Number(raw);
    if (!Number.isSafeInteger(n)) throw new Error(`参数 --${name} 超出整数范围`);
    return n;
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--report') {
      opts.report = true;
      continue;
    }
    const eqIndex = arg.indexOf('=');
    const key = eqIndex >= 0 ? arg.slice(0, eqIndex) : arg;
    const inlineVal = eqIndex >= 0 ? arg.slice(eqIndex + 1) : null;
    const takeVal = () => {
      if (inlineVal !== null) return inlineVal;
      i += 1;
      if (i >= argv.length) throw new Error(`参数 ${key} 缺少数值`);
      return argv[i];
    };

    if (key === '--start-seed') opts.startSeed = readInt('start-seed', takeVal());
    else if (key === '--games') opts.games = readInt('games', takeVal());
    else if (key === '--max-steps') opts.maxSteps = readInt('max-steps', takeVal());
    else if (key === '--workers') opts.workers = readInt('workers', takeVal());
    else if (key === '--seed') opts.seed = readInt('seed', takeVal());
    else throw new Error(`未知参数：${arg}`);
  }

  if (opts.seed !== null && opts.seed > 0xffffffff) {
    throw new Error('--seed 必须 <= 4294967295');
  }
  if (opts.workers !== null && opts.workers < 1) {
    throw new Error('--workers 必须 >= 1');
  }
  return opts;
}

async function main() {
  let opts;
  try {
    opts = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`参数错误：${error.message}`);
    process.exit(2);
  }

  if (opts.report) {
    const targetSeed = opts.seed ?? opts.startSeed;
    const res = runFuzzGame(targetSeed, {
      maxSteps: opts.maxSteps,
      checkSideEffects: true,
      verifyReplay: true,
      recordTrace: true,
    });
    console.log(formatBattleReport(res));
    if (!res.ok) process.exit(1);
    return;
  }

  const totalGames = opts.seed !== null ? 1 : opts.games;
  const effectiveWorkers = opts.workers ?? (totalGames >= 20 ? Math.min(availableParallelism(), 4) : 1);
  const stats = await runFuzzBatchParallel({
    startSeed: opts.seed ?? opts.startSeed,
    games: totalGames,
    maxSteps: opts.maxSteps,
    workers: effectiveWorkers,
    onProgress: ({ completed, total, elapsedMs, stats: cur }) => {
      const detail = cur ? ` | 终局 ${cur.finished} | 章鱼胜 ${cur.winners.octopus} / 鲨鱼胜 ${cur.winners.shark}` : '';
      console.error(`[fuzz] ${completed}/${total} 局 (${(elapsedMs / 1000).toFixed(1)}s)${detail}`);
    },
  });

  if (stats.failed > 0) {
    const first = stats.failures[0];
    console.error('❌ 随机对撞发现违例！');
    console.error(JSON.stringify(first, null, 2));
    console.error(`复现命令：node scripts/fuzz-invariants.mjs --seed=${first.seed} --report`);
    process.exit(1);
  }

  const avgSteps = (stats.totalSteps / Math.max(1, stats.passed)).toFixed(1);
  const avgTurns = (stats.totalTurns / Math.max(1, stats.passed)).toFixed(1);
  console.log('=== 阶段 3 随机对撞完成 ✅ ===');
  console.log(`种子范围：${stats.startSeed}..${stats.startSeed + stats.passed - 1}（共 ${stats.passed} 局，${effectiveWorkers} 线程，耗时 ${(stats.durationMs / 1000).toFixed(2)}s）`);
  console.log(`终局情况：${stats.finished}/${stats.passed} 局到达终局，未截断超时 ${stats.truncated} 局`);
  console.log(`胜负分布：章鱼胜 ${stats.winners.octopus} 局 | 鲨鱼胜 ${stats.winners.shark} 局`);
  console.log(`终局原因分布：${JSON.stringify(stats.endReasons)}`);
  console.log(`样本种子：${JSON.stringify(stats.sampleSeedsByReason)}`);
  console.log(`步数统计：平均 ${avgSteps} 步 / ${avgTurns} 回合（最小 ${stats.minSteps}，最大 ${stats.maxStepsSeen}，总步数 ${stats.totalSteps}）`);
  console.log(`遥测覆盖（非门禁）：`);
  console.log(`  - 章鱼出牌种类：${stats.octopusCardsPlayed.size} 张`);
  console.log(`  - 鲨鱼购牌：${stats.sharkCardsBought.size}/23 张，激活卡次类：${stats.sharkCardsActivated.size} 种`);
  console.log(`  - 陷阱触发：${[...stats.trapsTriggered].sort().join(', ') || '无'}（${stats.trapsTriggered.size}/4）`);
  console.log(`  - 食物被食：${[...stats.foodsEaten].sort().join(', ') || '无'}（${stats.foodsEaten.size}/4）`);
  console.log(`  - 关键机制局数：空市场ENERGY=${stats.emptyMarketEnergyGames}，Swift移动=${stats.swiftMoveGames}，Fraud=${stats.fraudTriggerGames}，Hostile=${stats.hostileActivationGames}，Adventure=${stats.adventureChoiceGames}，Vigilant延后储能=${stats.vigilantStoreGames}`);
  console.log(`  - 指令类型覆盖：${Object.keys(stats.commandTypes).length} 种`);
}

if (!isMainThread && workerData && parentPort) {
  let reported = 0;
  const stats = runFuzzBatch({
    startSeed: workerData.startSeed,
    games: workerData.games,
    maxSteps: workerData.maxSteps,
    progressInterval: 50,
    onProgress: ({ completed }) => {
      const delta = completed - reported;
      reported = completed;
      if (delta > 0) parentPort.postMessage({ type: 'progress', delta });
    },
  });
  parentPort.postMessage({ type: 'done', stats: serializeWorkerStats(stats) });
} else if (isMainThread && process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    console.error('❌ 运行失败：', error);
    process.exit(1);
  });
}
