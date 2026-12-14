#!/usr/bin/env node
import { availableParallelism } from 'node:os';
import { performance } from 'node:perf_hooks';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createGame, applyCommand, getView } from '../engine/kelp-engine.js';
import { checkStateInvariants } from '../engine/invariants.js';
import {
  createAiMemory,
  createAiRng,
  chooseAiCommand,
  expandLegalCandidates,
} from '../ai/index.js';

export const BENCHMARK_CELLS = [
  { id: 'oct-easy_vs_shk-random', octopus: 'easy', shark: 'random' },
  { id: 'oct-random_vs_shk-easy', octopus: 'random', shark: 'easy' },
  { id: 'oct-normal_vs_shk-easy', octopus: 'normal', shark: 'easy' },
  { id: 'oct-easy_vs_shk-normal', octopus: 'easy', shark: 'normal' },
  { id: 'oct-hard_vs_shk-normal', octopus: 'hard', shark: 'normal' },
  { id: 'oct-normal_vs_shk-hard', octopus: 'normal', shark: 'hard' },
  { id: 'oct-normal_vs_shk-normal', octopus: 'normal', shark: 'normal' },
  { id: 'oct-normal_vs_shk-random', octopus: 'normal', shark: 'random' },
  { id: 'oct-random_vs_shk-normal', octopus: 'random', shark: 'normal' },
];

function parseArgs(argv) {
  const opts = {
    pairs: 100,
    startSeed: 1001,
    maxSteps: 1000,
    workers: Math.max(1, Math.min(4, availableParallelism())),
    noGates: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--pairs' && i + 1 < argv.length) {
      opts.pairs = Number(argv[++i]);
    } else if (arg.startsWith('--pairs=')) {
      opts.pairs = Number(arg.split('=')[1]);
    } else if (arg === '--start-seed' && i + 1 < argv.length) {
      opts.startSeed = Number(argv[++i]);
    } else if (arg.startsWith('--start-seed=')) {
      opts.startSeed = Number(arg.split('=')[1]);
    } else if (arg === '--max-steps' && i + 1 < argv.length) {
      opts.maxSteps = Number(argv[++i]);
    } else if (arg.startsWith('--max-steps=')) {
      opts.maxSteps = Number(arg.split('=')[1]);
    } else if (arg === '--workers' && i + 1 < argv.length) {
      opts.workers = Number(argv[++i]);
    } else if (arg.startsWith('--workers=')) {
      opts.workers = Number(arg.split('=')[1]);
    } else if (arg === '--no-gates') {
      opts.noGates = true;
    } else if (arg === '--json') {
      opts.json = true;
    }
  }
  if (!Number.isInteger(opts.pairs) || opts.pairs < 1) throw new Error(`无效 --pairs: ${opts.pairs}`);
  if (!Number.isInteger(opts.startSeed) || opts.startSeed < 0) throw new Error(`无效 --start-seed: ${opts.startSeed}`);
  if (!Number.isInteger(opts.maxSteps) || opts.maxSteps < 50) throw new Error(`无效 --max-steps: ${opts.maxSteps}`);
  if (!Number.isInteger(opts.workers) || opts.workers < 1) throw new Error(`无效 --workers: ${opts.workers}`);
  return opts;
}

function pickRandomCommand(view, role, rng) {
  const templates = view.legalCommands || [];
  if (!templates.length) return null;
  const shuffled = [...templates];
  // 按模板随机均匀选择，先尝试展开选定模板，空则兜底全展开
  const pickedTpl = shuffled[rng.int(shuffled.length)];
  let expanded = expandLegalCandidates(view, [pickedTpl], role);
  if (!expanded.length) {
    expanded = expandLegalCandidates(view, templates, role);
  }
  if (!expanded.length) return null;
  return structuredClone(expanded[rng.int(expanded.length)].command);
}

function playSingleGame(cell, seed, maxSteps) {
  let state = createGame(seed);
  const roles = { octopus: cell.octopus, shark: cell.shark };
  const memories = {
    octopus: roles.octopus === 'random' ? null : createAiMemory('octopus'),
    shark: roles.shark === 'random' ? null : createAiMemory('shark'),
  };
  const rngs = {
    octopus: createAiRng((seed * 2654435761 + 17) >>> 0),
    shark: createAiRng((seed * 2246822519 + 31) >>> 0),
  };
  const timings = { easy: [], normal: [], hard: [] };
  let steps = 0;

  while (state.phase !== 'gameover' && steps < maxSteps) {
    const probe = getView(state, 'octopus');
    const decisionRoles = probe.decisionRoles || [];
    if (!decisionRoles.length) {
      return { ok: false, kind: 'deadlock', detail: `seed=${seed} phase=${state.phase} 缺少 decisionRoles`, steps, timings };
    }
    const role = decisionRoles[0];
    const diff = roles[role];
    const view = role === 'octopus' ? probe : getView(state, role);
    let command = null;

    if (diff === 'random') {
      command = pickRandomCommand(view, role, rngs[role]);
    } else {
      const t0 = performance.now();
      const out = chooseAiCommand({
        view,
        legalCommands: view.legalCommands,
        memory: memories[role],
        difficulty: diff,
        rng: rngs[role],
      });
      const dt = performance.now() - t0;
      timings[diff].push(dt);
      command = out.command;
      memories[role] = out.nextMemory;
    }

    if (!command) {
      return { ok: false, kind: 'deadlock', detail: `seed=${seed} role=${role} diff=${diff} phase=${view.phase} 无合法命令`, steps, timings };
    }

    const res = applyCommand(state, command);
    const rejected = res.events?.find((e) => e.type === 'COMMAND_REJECTED');
    if (rejected) {
      return {
        ok: false,
        kind: 'illegal',
        detail: `seed=${seed} role=${role} diff=${diff} cmd=${command.type} 被拒：${rejected.reason}`,
        steps,
        timings,
      };
    }

    const inv = checkStateInvariants(res.state);
    if (!inv.ok) {
      return {
        ok: false,
        kind: 'invariant',
        detail: `seed=${seed} step=${steps} 守恒失败：${inv.violations.map((v) => v.message).join('; ')}`,
        steps,
        timings,
      };
    }

    state = res.state;
    steps += 1;
  }

  if (state.phase !== 'gameover') {
    return {
      ok: false,
      kind: 'deadlock',
      detail: `seed=${seed} (${cell.id}) 超过最大步数 ${maxSteps} 仍未终局 (turn=${state.turn}, phase=${state.phase})`,
      steps,
      timings,
    };
  }

  return {
    ok: true,
    winner: state.winner,
    endReason: state.endReason || 'unknown',
    steps,
    timings,
  };
}

function runWorkerTasks(tasks, maxSteps) {
  const cellStats = Object.fromEntries(
    BENCHMARK_CELLS.map((c) => [
      c.id,
      {
        games: 0,
        octopusWins: 0,
        sharkWins: 0,
        totalSteps: 0,
        endReasons: { confrontation: 0, 'four-food': 0, exhausted: 0, other: 0 },
      },
    ]),
  );
  const timings = { easy: [], normal: [], hard: [] };
  const failures = { crashes: 0, deadlocks: 0, invariants: 0, illegals: 0, samples: [] };

  for (const task of tasks) {
    const cell = BENCHMARK_CELLS[task.cellIndex];
    let res;
    try {
      res = playSingleGame(cell, task.seed, maxSteps);
    } catch (err) {
      failures.crashes += 1;
      if (failures.samples.length < 10) failures.samples.push(`crash ${cell.id} seed=${task.seed}: ${err?.stack || err}`);
      continue;
    }
    for (const diff of ['easy', 'normal', 'hard']) {
      if (res.timings[diff]?.length) timings[diff].push(...res.timings[diff]);
    }
    if (!res.ok) {
      if (res.kind === 'deadlock') failures.deadlocks += 1;
      else if (res.kind === 'invariant') failures.invariants += 1;
      else if (res.kind === 'illegal') failures.illegals += 1;
      if (failures.samples.length < 10) failures.samples.push(`${res.kind} ${cell.id}: ${res.detail}`);
      continue;
    }
    const st = cellStats[cell.id];
    st.games += 1;
    st.totalSteps += res.steps;
    if (res.winner === 'octopus') st.octopusWins += 1;
    else if (res.winner === 'shark') st.sharkWins += 1;
    if (st.endReasons[res.endReason] !== undefined) st.endReasons[res.endReason] += 1;
    else st.endReasons.other += 1;
  }

  return { cellStats, timings, failures };
}

function computeStats(arr) {
  if (!arr.length) return { count: 0, p50: 0, p95: 0, max: 0 };
  const sorted = [...arr].sort((a, b) => a - b);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
  return {
    count: sorted.length,
    p50: Number(pick(0.5).toFixed(2)),
    p95: Number(pick(0.95).toFixed(2)),
    max: Number(sorted[sorted.length - 1].toFixed(2)),
  };
}

function pct(num, den) {
  return den > 0 ? Number(((num / den) * 100).toFixed(1)) : 0;
}

if (!isMainThread) {
  const result = runWorkerTasks(workerData.tasks, workerData.maxSteps);
  parentPort.postMessage(result);
  process.exit(0);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const tStart = performance.now();

  const tasks = [];
  for (let i = 0; i < opts.pairs; i += 1) {
    const seed = opts.startSeed + i;
    for (let c = 0; c < BENCHMARK_CELLS.length; c += 1) {
      tasks.push({ cellIndex: c, seed });
    }
  }

  const workerCount = Math.min(opts.workers, tasks.length);
  const buckets = Array.from({ length: workerCount }, () => []);
  tasks.forEach((task, idx) => buckets[idx % workerCount].push(task));

  const partials = workerCount === 1
    ? [runWorkerTasks(buckets[0], opts.maxSteps)]
    : await Promise.all(
        buckets.map(
          (bucket) =>
            new Promise((resolve, reject) => {
              const w = new Worker(new URL(import.meta.url), {
                workerData: { tasks: bucket, maxSteps: opts.maxSteps },
              });
              w.on('message', resolve);
              w.on('error', reject);
              w.on('exit', (code) => {
                if (code !== 0) reject(new Error(`Benchmark worker exited with code ${code}`));
              });
            }),
        ),
      );

  const cellStats = Object.fromEntries(
    BENCHMARK_CELLS.map((c) => [
      c.id,
      {
        games: 0,
        octopusWins: 0,
        sharkWins: 0,
        totalSteps: 0,
        endReasons: { confrontation: 0, 'four-food': 0, exhausted: 0, other: 0 },
      },
    ]),
  );
  const timings = { easy: [], normal: [], hard: [] };
  const failures = { crashes: 0, deadlocks: 0, invariants: 0, illegals: 0, samples: [] };

  for (const part of partials) {
    for (const cell of BENCHMARK_CELLS) {
      const src = part.cellStats[cell.id];
      const dst = cellStats[cell.id];
      dst.games += src.games;
      dst.octopusWins += src.octopusWins;
      dst.sharkWins += src.sharkWins;
      dst.totalSteps += src.totalSteps;
      for (const k of Object.keys(dst.endReasons)) dst.endReasons[k] += src.endReasons[k];
    }
    for (const d of ['easy', 'normal', 'hard']) timings[d].push(...part.timings[d]);
    failures.crashes += part.failures.crashes;
    failures.deadlocks += part.failures.deadlocks;
    failures.invariants += part.failures.invariants;
    failures.illegals += part.failures.illegals;
    for (const s of part.failures.samples) {
      if (failures.samples.length < 10) failures.samples.push(s);
    }
  }

  const elapsedSec = Number(((performance.now() - tStart) / 1000).toFixed(2));
  const totalCompleted = BENCHMARK_CELLS.reduce((acc, c) => acc + cellStats[c.id].games, 0);
  const totalSteps = BENCHMARK_CELLS.reduce((acc, c) => acc + cellStats[c.id].totalSteps, 0);

  const c0 = cellStats['oct-easy_vs_shk-random'];
  const c1 = cellStats['oct-random_vs_shk-easy'];
  const c2 = cellStats['oct-normal_vs_shk-easy'];
  const c3 = cellStats['oct-easy_vs_shk-normal'];
  const c4 = cellStats['oct-hard_vs_shk-normal'];
  const c5 = cellStats['oct-normal_vs_shk-hard'];
  const c6 = cellStats['oct-normal_vs_shk-normal'];
  const c7 = cellStats['oct-normal_vs_shk-random'];
  const c8 = cellStats['oct-random_vs_shk-normal'];

  const mirrors = {
    easyVsRandom: {
      wins: c0.octopusWins + c1.sharkWins,
      games: c0.games + c1.games,
      rate: pct(c0.octopusWins + c1.sharkWins, c0.games + c1.games),
    },
    normalVsEasy: {
      wins: c2.octopusWins + c3.sharkWins,
      games: c2.games + c3.games,
      rate: pct(c2.octopusWins + c3.sharkWins, c2.games + c3.games),
    },
    hardVsNormal: {
      wins: c4.octopusWins + c5.sharkWins,
      games: c4.games + c5.games,
      rate: pct(c4.octopusWins + c5.sharkWins, c4.games + c5.games),
    },
  };

  const ladders = {
    sharkVsNormalOctopus: {
      random: pct(c7.sharkWins, c7.games),
      easy: pct(c2.sharkWins, c2.games),
      normal: pct(c6.sharkWins, c6.games),
      hard: pct(c5.sharkWins, c5.games),
    },
    octopusVsNormalShark: {
      random: pct(c8.octopusWins, c8.games),
      easy: pct(c3.octopusWins, c3.games),
      normal: pct(c6.octopusWins, c6.games),
      hard: pct(c4.octopusWins, c4.games),
    },
  };

  const latency = {
    easy: computeStats(timings.easy),
    normal: computeStats(timings.normal),
    hard: computeStats(timings.hard),
  };

  const failedGates = [];
  if (totalCompleted < 600) failedGates.push(`总完成局数不足 600：${totalCompleted}`);
  if (failures.crashes > 0) failedGates.push(`崩溃数 > 0：${failures.crashes}`);
  if (failures.deadlocks > 0) failedGates.push(`死锁数 > 0：${failures.deadlocks}`);
  if (failures.invariants > 0) failedGates.push(`守恒违例数 > 0：${failures.invariants}`);
  if (failures.illegals > 0) failedGates.push(`非法指令数 > 0：${failures.illegals}`);
  if (mirrors.easyVsRandom.rate <= 50) failedGates.push(`入门 vs 随机合并胜率未超过 50%：${mirrors.easyVsRandom.rate}%`);
  if (mirrors.normalVsEasy.rate < 60) failedGates.push(`标准 vs 入门合并胜率 < 60%：${mirrors.normalVsEasy.rate}%`);
  if (mirrors.hardVsNormal.rate < 55) failedGates.push(`困难 vs 标准合并胜率 < 55%：${mirrors.hardVsNormal.rate}%`);

  const shkL = ladders.sharkVsNormalOctopus;
  if (!(shkL.hard > shkL.normal && shkL.normal > shkL.easy && shkL.easy > shkL.random)) {
    failedGates.push(`鲨鱼对标准章鱼梯度非严格递增：${JSON.stringify(shkL)}`);
  }
  const octL = ladders.octopusVsNormalShark;
  if (!(octL.hard > octL.normal && octL.normal > octL.easy && octL.easy > octL.random)) {
    failedGates.push(`章鱼对标准鲨鱼梯度非严格递增：${JSON.stringify(octL)}`);
  }
  if (latency.hard.p95 > 120) failedGates.push(`困难档 P95 耗时 > 120ms：${latency.hard.p95}ms`);
  if (latency.hard.max > 300) failedGates.push(`困难档 Max 耗时 > 300ms：${latency.hard.max}ms`);

  const summary = {
    pairs: opts.pairs,
    startSeed: opts.startSeed,
    workers: workerCount,
    totalPlanned: tasks.length,
    totalCompleted,
    totalSteps,
    elapsedSec,
    failures,
    mirrors,
    ladders,
    latency,
    cellStats,
    gatesPassed: failedGates.length === 0,
    failedGates,
  };

  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`=== Kelp AI 自动互打基准报告 (${totalCompleted}/${tasks.length} 局, ${totalSteps} 步, ${elapsedSec}s, workers=${workerCount}) ===`);
    console.log(`安全指标: crashes=${failures.crashes}, deadlocks=${failures.deadlocks}, invariants=${failures.invariants}, illegals=${failures.illegals}`);
    if (failures.samples.length) {
      for (const s of failures.samples) console.log(`  [FAIL] ${s}`);
    }
    console.log('\n[各分组详情]');
    for (const c of BENCHMARK_CELLS) {
      const st = cellStats[c.id];
      const avgSteps = st.games ? (st.totalSteps / st.games).toFixed(1) : '0';
      console.log(
        `  ${c.id.padEnd(26)} | 局=${st.games} 章胜=${st.octopusWins}(${pct(st.octopusWins, st.games)}%) 鲨胜=${st.sharkWins}(${pct(st.sharkWins, st.games)}%) | 终局: 对峙=${st.endReasons.confrontation} 四食=${st.endReasons['four-food']} 饥饿绝境=${st.endReasons.exhausted} | 均步=${avgSteps}`,
      );
    }
    console.log('\n[配对种子双阵营互换合并胜率]');
    console.log(`  入门 vs 随机: ${mirrors.easyVsRandom.wins}/${mirrors.easyVsRandom.games} (${mirrors.easyVsRandom.rate}%)  [要求 > 50%]`);
    console.log(`  标准 vs 入门: ${mirrors.normalVsEasy.wins}/${mirrors.normalVsEasy.games} (${mirrors.normalVsEasy.rate}%)  [要求 >= 60%]`);
    console.log(`  困难 vs 标准: ${mirrors.hardVsNormal.wins}/${mirrors.hardVsNormal.games} (${mirrors.hardVsNormal.rate}%)  [要求 >= 55%]`);
    console.log('\n[单阵营对固定标准档基准对手梯度]');
    console.log(`  鲨鱼 vs 标准章鱼: random=${shkL.random}% < easy=${shkL.easy}% < normal=${shkL.normal}% < hard=${shkL.hard}%`);
    console.log(`  章鱼 vs 标准鲨鱼: random=${octL.random}% < easy=${octL.easy}% < normal=${octL.normal}% < hard=${octL.hard}%`);
    console.log('\n[单步耗时 (ms)]');
    for (const d of ['easy', 'normal', 'hard']) {
      const l = latency[d];
      console.log(`  ${d.padEnd(7)} count=${l.count} P50=${l.p50}ms P95=${l.p95}ms Max=${l.max}ms`);
    }
    if (!opts.noGates) {
      console.log(`\n验收门禁: ${failedGates.length === 0 ? '全部通过 ✅' : `未通过 ❌ (${failedGates.join('；')})`}`);
    } else {
      console.log(`\n诊断模式 (--no-gates): 潜在未过门禁 = ${failedGates.length ? failedGates.join('；') : '无 (已达标 ✅)'}`);
    }
  }

  if (!opts.noGates && failedGates.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
