import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';

// ?seed= 是回归脚本复现自然局的入口，解析必须严格：非法值不能被静默改写。

class Element {
  constructor(){this.children=[];this.listeners={};this.dataset={};this.disabled=false;this.textContent='';}
  setAttribute(k,v){this[k]=String(v);}
  append(...items){this.children.push(...items);}
  replaceChildren(...items){this.children=items;}
  addEventListener(k,fn){this.listeners[k]=fn;}
  focus(){}
  click(){if(!this.disabled)this.listeners.click?.();}
}

const IDS=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];

async function load(search, tag){
  const el=Object.fromEntries(IDS.map(id=>[id,new Element()]));
  const extras={'h1':new Element(),'.sub':new Element()};
  globalThis.document={
    getElementById:id=>el[id],
    createElement:()=>new Element(),
    createElementNS:()=>new Element(),
    querySelector:sel=>extras[sel]??new Element(),
  };
  globalThis.location={search};
  Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
  const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
  globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
  await import(`./game.js?${tag}`);
  for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
  return {el,extras};
}

test('合法 seed 显示在副标题，方便复现', async () => {
  const {extras}=await load('?seed=0','seed-zero');
  assert.match(extras['.sub'].textContent,/seed 0/);
});

test('非数字 seed 回退 17 并明确提示', async () => {
  const {el}=await load('?seed=abc','seed-abc');
  assert.match(el.status.textContent,/回退 17/);
  assert.match(el.phase.textContent,/第 1 回合/);
});

test('超出 uint32 的 seed 回退 17 并明确提示', async () => {
  const {el}=await load('?seed=5000000000','seed-overflow');
  assert.match(el.status.textContent,/超出 0–4294967295/);
});

test('科学计数法与负数不被当成有效 seed', async () => {
  for(const [search,tag] of [['?seed=1e3','seed-exp'],['?seed=-1','seed-negative']]){
    const {el}=await load(search,tag);
    assert.match(el.status.textContent,/回退 17/,search);
  }
});

test('最大合法 seed 可以正常重开，不抛 uint32 异常', async () => {
  const {el}=await load('?seed=4294967295','seed-max');
  assert.match(el.phase.textContent,/第 1 回合/);
  assert.doesNotThrow(()=>el.restart.click(),'重开不应抛 createGame(seed) 的 uint32 异常');
  assert.match(el.phase.textContent,/第 1 回合/);
  assert.ok(el.hand.children.length>=4,'重开后手牌重新发好');
});
