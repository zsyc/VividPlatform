import {
  VALID_DIFFICULTIES,
  VALID_ROLES,
  createAiMemory,
  updateBelief,
} from './belief.js';
import { selectBestCandidate } from './search.js';

export { VALID_DIFFICULTIES, VALID_ROLES, createAiMemory, updateBelief };

const UI_METADATA_KEYS = new Set(['label', 'requires', 'hideCandidates', 'effect', 'cost']);

export function createAiRng(seed = 1) {
  let state = (Number(seed) >>> 0) || 1;
  return {
    next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    int(max) {
      if (!Number.isFinite(max) || max <= 0) return 0;
      return Math.floor(this.next() * max);
    },
    pick(list) {
      if (!Array.isArray(list) || list.length === 0) return undefined;
      return list[this.int(list.length)];
    },
    getState() {
      return state >>> 0;
    },
  };
}

function hashStringToUint32(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 1;
}

function normalizeRng(rng, view, stepCount) {
  if (rng && typeof rng.next === 'function') {
    return {
      next: () => rng.next(),
      int: (max) => (typeof rng.int === 'function' ? rng.int(max) : Math.floor(rng.next() * Math.max(0, max))),
      pick: (list) => (list?.length ? list[Math.floor(rng.next() * list.length)] : undefined),
    };
  }
  if (typeof rng === 'function') {
    return {
      next: () => rng(),
      int: (max) => (max > 0 ? Math.floor(rng() * max) : 0),
      pick: (list) => (list?.length ? list[Math.floor(rng() * list.length)] : undefined),
    };
  }
  if (Number.isInteger(rng)) {
    return createAiRng(rng >>> 0);
  }
  const sig = JSON.stringify({
    role: view?.role,
    turn: view?.turn,
    phase: view?.phase,
    stepCount,
    space: view?.shark?.position?.space,
    food: view?.foodTrack?.length,
    hunger: view?.shark?.hungerCount,
    discard: view?.octopus?.discardCount,
  });
  return createAiRng(hashStringToUint32(sig));
}

function stripUiMetadata(template) {
  const payload = {};
  for (const [key, value] of Object.entries(template || {})) {
    if (!UI_METADATA_KEYS.has(key) && value !== undefined) {
      payload[key] = structuredClone(value);
    }
  }
  return payload;
}

function chooseSubsetsOfSize(items, size) {
  const out = [];
  if (size === 0) return [[]];
  if (!Array.isArray(items) || size < 0 || size > items.length) return out;
  function visit(start, cur) {
    if (cur.length === size) {
      out.push([...cur]);
      return;
    }
    const need = size - cur.length;
    for (let i = start; i <= items.length - need; i += 1) {
      cur.push(items[i]);
      visit(i + 1, cur);
      cur.pop();
    }
  }
  visit(0, []);
  return out;
}

function findValidRevealSubsets(candidates, required) {
  if (!required || required <= 0) return [[]];
  const list = Array.isArray(candidates) ? candidates : [];
  const subsets = [];
  function visit(start, sum, picked) {
    if (sum === required) {
      subsets.push([...picked]);
      return;
    }
    if (sum > required) return;
    for (let i = start; i < list.length; i += 1) {
      const item = list[i];
      const w = item.weight ?? 1;
      if (sum + w <= required) {
        picked.push(item.zoneId);
        visit(i + 1, sum + w, picked);
        picked.pop();
      }
    }
  }
  visit(0, 0, []);
  return subsets;
}

function templateForRole(template, role) {
  if (!template || typeof template.type !== 'string') return false;
  if (template.role !== undefined && template.role !== role) return false;
  return true;
}

/**
 * 将引擎输出的模板化 legalCommands 展开为可直传 applyCommand 的具体合法指令集合。
 */
export function expandLegalCandidates(view, legalCommands = view?.legalCommands, role = view?.role) {
  const templates = Array.isArray(legalCommands) ? legalCommands : [];
  const candidates = [];
  const seen = new Set();

  function push(command, template, extraMeta = {}) {
    const sig = JSON.stringify(command);
    if (seen.has(sig)) return;
    seen.add(sig);
    candidates.push({
      command,
      meta: {
        type: command.type,
        cardId: template?.cardId ?? null,
        effect: template?.effect ?? null,
        cost: template?.cost ?? null,
        label: template?.label ?? '',
        template,
        ...extraMeta,
      },
    });
  }

  for (const template of templates) {
    if (!templateForRole(template, role)) continue;
    const type = template.type;

    if (type === 'CONTINUE_LEARNING') {
      const legalGains = template.requires?.gain?.legalGains ?? [];
      for (const gain of legalGains) {
        push(
          {
            type: 'CONTINUE_LEARNING',
            role: template.role ?? 'octopus',
            ...(template.learningStep !== undefined ? { learningStep: template.learningStep } : {}),
            gain: structuredClone(gain),
          },
          template,
          { gain },
        );
      }
      continue;
    }

    if (type === 'RESOLVE_TRAP') {
      if (template.choice) {
        push(
          {
            type: 'RESOLVE_TRAP',
            role: template.role ?? 'octopus',
            choice: structuredClone(template.choice),
          },
          template,
        );
        continue;
      }
      const req = template.requires || {};
      if (req.kind === 'hide-2') {
        const zoneIds = (req.zoneIds ?? []).map((x) => x.zoneId);
        const maxCount = Math.min(req.max ?? 2, zoneIds.length);
        for (let k = 0; k <= maxCount; k += 1) {
          for (const sub of chooseSubsetsOfSize(zoneIds, k)) {
            push(
              {
                type: 'RESOLVE_TRAP',
                role: template.role ?? 'octopus',
                choice: { zoneIds: sub },
              },
              template,
            );
          }
        }
        continue;
      }
      if (req.kind === 'discard-2-currents') {
        const spaces = (req.spaces ?? []).map((x) => x.spaceId);
        const minCount = req.min ?? (spaces.length > 0 ? 1 : 0);
        const maxCount = Math.min(req.max ?? 2, spaces.length);
        for (let k = minCount; k <= maxCount; k += 1) {
          for (const sub of chooseSubsetsOfSize(spaces, k)) {
            push(
              {
                type: 'RESOLVE_TRAP',
                role: template.role ?? 'octopus',
                choice: { spaceIds: sub },
              },
              template,
            );
          }
        }
        continue;
      }
      push(
        {
          type: 'RESOLVE_TRAP',
          role: template.role ?? 'octopus',
          choice: {},
        },
        template,
      );
      continue;
    }

    if (type === 'OCTOPUS_DISCARD_HIDE') {
      push({ type: 'OCTOPUS_DISCARD_HIDE', cardUid: template.cardUid }, template, { hideZoneId: null });
      for (const cand of template.hideCandidates ?? []) {
        push(
          { type: 'OCTOPUS_DISCARD_HIDE', cardUid: template.cardUid, zoneId: cand.zoneId },
          template,
          { hideZoneId: cand.zoneId },
        );
      }
      continue;
    }

    if (type === 'USE_FOOD_EFFECT') {
      const base = { type: 'USE_FOOD_EFFECT', food: template.food };
      if (template.requires?.target) {
        const gains = template.requires.target.legalGains ?? [];
        push({ ...base, gains: [] }, template, { gain: null });
        for (const gain of gains) {
          push({ ...base, gains: [structuredClone(gain)] }, template, { gain });
        }
      } else {
        push(base, template);
      }
      continue;
    }

    if (type === 'OCTOPUS_PLAY_CARD') {
      const effect = template.effect || {};
      const requires = template.requires || {};
      const requiredCost = requires.reveal?.required ?? 0;
      const revealCandidates = requires.reveal?.candidates ?? [];

      if (effect.type === 'learn') {
        const payments = requires.learningPayments ?? [];
        for (const payment of payments) {
          for (const gain of payment.gains ?? []) {
            push(
              {
                type: 'OCTOPUS_PLAY_CARD',
                cardUid: template.cardUid,
                reveal: [...payment.reveal],
                target: { gains: [structuredClone(gain)] },
              },
              template,
              { reveal: payment.reveal, gain, learnAmount: payment.amount ?? effect.amount ?? 1 },
            );
          }
        }
        continue;
      }

      if (effect.type === 'shuffle' || effect.type === 'reveal-octopus-if-hidden') {
        const payments = requires.shufflePayments ?? [];
        for (const payment of payments) {
          const count = payment.target?.count ?? 2;
          const zoneIds = (payment.target?.candidates ?? []).map((c) => c.zoneId);
          for (const picked of chooseSubsetsOfSize(zoneIds, count)) {
            push(
              {
                type: 'OCTOPUS_PLAY_CARD',
                cardUid: template.cardUid,
                reveal: [...payment.reveal],
                target: { zoneIds: picked },
              },
              template,
              { reveal: payment.reveal, shuffleTargetZones: picked },
            );
          }
        }
        continue;
      }

      if (effect.type === 'eat') {
        for (const target of requires.target?.candidates ?? []) {
          push(
            {
              type: 'OCTOPUS_PLAY_CARD',
              cardUid: template.cardUid,
              reveal: [],
              target: { zoneId: target.zoneId },
            },
            template,
            { eatZoneId: target.zoneId },
          );
        }
        continue;
      }

      if (effect.type === 'swap') {
        const subsets = findValidRevealSubsets(revealCandidates, requiredCost);
        const pairCands = requires.target?.candidates ?? [];
        const pairCount = requires.target?.count ?? 1;
        const pairSubsets = chooseSubsetsOfSize(pairCands, pairCount);
        for (const reveal of subsets) {
          for (const pairs of pairSubsets) {
            push(
              {
                type: 'OCTOPUS_PLAY_CARD',
                cardUid: template.cardUid,
                reveal: [...reveal],
                target: { pairs: pairs.map((p) => [p.a, p.b]) },
              },
              template,
              { reveal, pairs: pairs.map((p) => [p.a, p.b]) },
            );
          }
        }
        continue;
      }

      if (effect.type === 'reveal-trap') {
        const subsets = findValidRevealSubsets(revealCandidates, requiredCost);
        const trapCandidates = requires.target?.candidates ?? [];
        for (const reveal of subsets) {
          const revSet = new Set(reveal);
          for (const trap of trapCandidates) {
            if (revSet.has(trap.zoneId)) continue;
            push(
              {
                type: 'OCTOPUS_PLAY_CARD',
                cardUid: template.cardUid,
                reveal: [...reveal],
                target: { zoneId: trap.zoneId },
              },
              template,
              { reveal, trapZoneId: trap.zoneId },
            );
          }
        }
        continue;
      }

      if (effect.type === 'hide') {
        const subsets = findValidRevealSubsets(revealCandidates, requiredCost);
        if (effect.target === 'all-revealed-kelp-blocks') {
          const currentlyRevealedKelp = new Set(
            (view?.board?.zones ?? [])
              .filter((z) => z.id.startsWith('kelp-') && z.block?.visibility === 'revealed')
              .map((z) => z.id),
          );
          for (const reveal of subsets) {
            if (currentlyRevealedKelp.size > 0 || reveal.some((zId) => zId.startsWith('kelp-'))) {
              push(
                {
                  type: 'OCTOPUS_PLAY_CARD',
                  cardUid: template.cardUid,
                  reveal: [...reveal],
                },
                template,
                { reveal, hideAllKelp: true },
              );
            }
          }
          continue;
        }
        const currentlyRevealed = new Set(
          (view?.board?.zones ?? [])
            .filter((z) => z.block?.visibility === 'revealed')
            .map((z) => z.id),
        );
        const allTargets = (requires.target?.candidates ?? []).map((c) => c.zoneId);
        const kind = requires.target?.kind;
        for (const reveal of subsets) {
          const revealedAfter = new Set([...currentlyRevealed, ...reveal]);
          const avail = allTargets.filter((zId) => revealedAfter.has(zId));
          if (effect.min !== undefined) {
            const maxAllowed = Math.min(effect.max ?? requires.target?.count ?? 2, avail.length);
            for (let k = effect.min; k <= maxAllowed; k += 1) {
              for (const picked of chooseSubsetsOfSize(avail, k)) {
                push(
                  {
                    type: 'OCTOPUS_PLAY_CARD',
                    cardUid: template.cardUid,
                    reveal: [...reveal],
                    target: { zoneIds: picked },
                  },
                  template,
                  { reveal, hideZones: picked },
                );
              }
            }
          } else {
            const count = effect.count ?? 1;
            for (const picked of chooseSubsetsOfSize(avail, count)) {
              push(
                {
                  type: 'OCTOPUS_PLAY_CARD',
                  cardUid: template.cardUid,
                  reveal: [...reveal],
                  target: kind === 'hide-zone' ? { zoneId: picked[0] } : { zoneIds: picked },
                },
                template,
                { reveal, hideZones: picked },
              );
            }
          }
        }
        continue;
      }
    }

    push(stripUiMetadata(template), template);
  }

  return candidates;
}

/**
 * 纯函数 AI 唯一对外入口：严格只读脱敏 view、legalCommands、memory 与 rng。
 */
export function chooseAiCommand({
  view,
  legalCommands,
  memory,
  difficulty = 'normal',
  rng,
  budgetMs,
} = {}) {
  if (!view || !VALID_ROLES.has(view.role)) {
    throw new TypeError(`chooseAiCommand 需要有效的 view.role，收到：${view?.role}`);
  }
  if (!VALID_DIFFICULTIES.has(difficulty)) {
    throw new TypeError(`未知 AI 难度：${difficulty}（允许 easy / normal / hard）`);
  }

  const role = view.role;
  const nextMemory = updateBelief(memory ?? createAiMemory(role), view, difficulty);
  nextMemory.stepCount = (nextMemory.stepCount || 0) + 1;

  const candidates = expandLegalCandidates(view, legalCommands ?? view.legalCommands ?? [], role);
  if (candidates.length === 0) {
    return { command: null, nextMemory };
  }
  if (candidates.length === 1) {
    return { command: structuredClone(candidates[0].command), nextMemory };
  }

  const normalizedRng = normalizeRng(rng, view, nextMemory.stepCount);
  const chosen = selectBestCandidate({
    candidates,
    view,
    memory: nextMemory,
    difficulty,
    rng: normalizedRng,
    budgetMs,
  });

  return {
    command: chosen ? structuredClone(chosen.command) : structuredClone(candidates[0].command),
    nextMemory,
  };
}
