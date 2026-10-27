#!/usr/bin/env node
/**
 * 引擎 / 表现层边界检查（plans/D1.md §2 / §6）。
 *
 * 扫描 engine/ 下的全部 JavaScript，确认规则引擎不接触表现层：
 * - 无 DOM / 浏览器 API
 * - 无动画 API（requestAnimationFrame / setTimeout / setInterval / performance.now）
 * - 无随机源绕过（Math.random / crypto.randomUUID）
 * - 无时钟（Date.now / new Date / Date()）
 * - 无网络 API（fetch / XMLHttpRequest / WebSocket / EventSource / sendBeacon / URL 请求）
 * - 无 Node 平台 API（process / require / import）
 * - 无 console 输出
 *
 * 用法：node scripts/check-engine-boundaries.mjs
 * 退出码：0 = 全部通过；1 = 存在越界引用或读取失败。
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const engineDir = join(here, '..', 'engine');

const CHECKS = [
  {
    id: 'dom',
    label: 'DOM / 浏览器 API',
    pattern: /\b(document|window|navigator|localStorage|sessionStorage|HTMLElement|SVGElement|Element|NodeList|addEventListener|removeEventListener|querySelector|querySelectorAll|getElementById|createElement|classList|innerHTML|textContent)\b/,
  },
  {
    id: 'animation',
    label: '动画 / 定时 API',
    pattern: /\b(requestAnimationFrame|cancelAnimationFrame|setTimeout|clearTimeout|setInterval|clearInterval|setImmediate|performance)\b/,
  },
  {
    id: 'random',
    label: '随机源绕过',
    pattern: /\bMath\.random\b|\bcrypto\.(getRandomValues|randomUUID)\b/,
  },
  {
    id: 'clock',
    label: '时钟',
    pattern: /\bDate\.now\b|\bnew Date\b|\bDate\s*\(\s*\)/,
  },
  {
    id: 'network',
    label: '网络 API',
    pattern: /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|EventSourcePolyfill)\b/,
  },
  {
    id: 'platform',
    label: 'Node / 宿主平台 API',
    pattern: /\bprocess\b|\brequire\s*\(|\b__dirname\b|\bglobalThis\b/,
  },
  {
    id: 'logging',
    label: 'console 输出',
    pattern: /\bconsole\.\w+/,
  },
];

/** 去掉块注释、行注释与字符串字面量，避免把说明文字当代码判定。 */
function stripNonCode(source) {
  let output = '';
  let index = 0;
  const length = source.length;
  while (index < length) {
    const char = source[index];
    const next = source[index + 1];
    if (char === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2);
      index = end === -1 ? length : end + 2;
      output += ' ';
      continue;
    }
    if (char === '/' && next === '/') {
      const end = source.indexOf('\n', index + 2);
      index = end === -1 ? length : end;
      output += ' ';
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      const quote = char;
      index += 1;
      while (index < length) {
        if (source[index] === '\\') {
          index += 2;
          continue;
        }
        if (source[index] === quote) {
          index += 1;
          break;
        }
        index += 1;
      }
      output += '""';
      continue;
    }
    output += char;
    index += 1;
  }
  return output;
}

let files;
try {
  files = readdirSync(engineDir).filter((name) => name.endsWith('.js')).sort();
} catch (error) {
  console.error(`FAIL 无法读取 engine/：${error.message}`);
  process.exit(1);
}

if (files.length === 0) {
  console.error('FAIL engine/ 下没有任何 .js 文件');
  process.exit(1);
}

const violations = [];
for (const file of files) {
  const raw = readFileSync(join(engineDir, file), 'utf8');
  const code = stripNonCode(raw);
  const isTest = /\.test\.(js|mjs)$/.test(file);

  if (!isTest && /(^|\n)\s*import\b/.test(code)) {
    violations.push({ file, check: 'import', label: '引擎必须是零依赖模块', line: findLine(code, /\bimport\b/) });
  }
  if (isTest) {
    // 测试文件只允许 node: 内建模块，不得引入浏览器、网络或第三方依赖。
    const specifiers = [...raw.matchAll(/(?:from\s*|import\s*\(\s*)['"]([^'"]+)['"]/g)].map((match) => match[1]);
    for (const specifier of specifiers) {
      if (!specifier.startsWith('node:') && !specifier.startsWith('./')) {
        violations.push({ file, check: 'import', label: `测试文件只能引用 node: 内建模块：${specifier}`, line: findLine(code, new RegExp(escapeRegExp(specifier))) });
      }
    }
  }
  for (const check of CHECKS) {
    const match = code.match(check.pattern);
    if (match) {
      violations.push({ file, check: check.id, label: check.label, token: match[0], line: findLine(code, check.pattern) });
    }
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findLine(code, pattern) {
  const lines = code.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    if (pattern.test(lines[index])) return index + 1;
  }
  return 0;
}

console.log(`engine/ 扫描文件：${files.join(', ')}`);
console.log(`检查项：${CHECKS.map((check) => check.label).join('、')}；另禁止 import`);

if (violations.length > 0) {
  for (const violation of violations) {
    const detail = violation.token ? `（命中 ${violation.token}）` : '';
    console.error(`FAIL ${violation.file}:${violation.line} ${violation.label}${detail}`);
  }
  console.error(`边界检查未通过：${violations.length} 处越界引用`);
  process.exit(1);
}

console.log('PASS 引擎与表现层解耦：无 DOM、无动画/定时、无 Math.random、无时钟、无网络、无宿主平台 API、无 console');
