#!/usr/bin/env node
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=join(dirname(fileURLToPath(import.meta.url)),'..');
const files=['web/index.html','web/game.js','web/game.css'];
const missing=files.filter((file)=>{try{readFileSync(join(root,file));return false}catch{return true}});
if(missing.length){console.error(`FAIL 缺少 UI 文件：${missing.join(', ')}`);process.exit(1)}
const html=readFileSync(join(root,'web/index.html'),'utf8');
if(!html.includes('<script type="module" src="./game.js"></script>')||!html.includes('<link rel="stylesheet" href="./game.css">')){console.error('FAIL index.html 必须只通过 module script 与 stylesheet 接入 UI');process.exit(1)}
const js=readFileSync(join(root,'web/game.js'),'utf8');
for(const token of ['createGame','applyCommand','getView']) if(!js.includes(token)){console.error(`FAIL game.js 未接入 ${token}`);process.exit(1)}
if(/Math\.random|document\.cookie|localStorage|sessionStorage/.test(js)){console.error('FAIL UI 使用了禁止的随机/持久化状态 API');process.exit(1)}
console.log('PASS UI 文件、engine 适配入口与单一状态边界检查');
