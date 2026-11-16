import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
class Element {
 constructor(){this.children=[];this.listeners={};this.dataset={};this.textContent='';}
 setAttribute(k,v){this[k]=String(v);}
 append(...items){this.children.push(...items);}
 replaceChildren(...items){this.children=items;}
 addEventListener(k,fn){this.listeners[k]=fn;}
 click(){if(!this.disabled){this.listeners.click?.();this.onclick?.();}}
}
async function setup(injection,tag){
 const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
 const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
 globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
 globalThis.location={search:''};Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
 const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
 globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
 let source=await readFile(new URL('./game.js',import.meta.url),'utf8');
 source=source.replace(/from '([^']+)'/g,(_,p)=>`from '${new URL(p,new URL('./game.js',import.meta.url)).href}'`);
 source=source.replace('const s=createGame(value);',`const s=createGame(value);${injection}`)+`\n// ${tag}`;
 await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
 for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
 const find=(area,text)=>el[area].children.find(x=>x.textContent.includes(text));
 const click=(area,text)=>{const b=find(area,text);assert.ok(b,`missing ${text}: ${el[area].children.map(x=>x.textContent)}`);assert.ok(!b.disabled,`disabled ${text}`);b.click();};
 return {el,find,click};
}
test('两次行动后可使用食物效果并明确结束回合',async()=>{
 const {el,find,click}=await setup("s.foodTrack=['red-rock-crab'];s.octopus.actionsRemaining=0;",'food-window');
 assert.ok(find('actions','结束章鱼回合'));assert.ok(find('actions','使用食物效果'));
 assert.equal(find('actions','打出'),undefined);assert.equal(find('actions','抽牌'),undefined);
 click('actions','使用食物效果');click('builder','确认使用');click('actions','确认使用');
 assert.ok(find('actions','结束章鱼回合'));assert.equal(find('actions','使用食物效果'),undefined);
 click('actions','结束章鱼回合');assert.match(el.phase.textContent,/鲨鱼抽骰/);
});
test('学习交换只显示实际支付方块，重选支付清除旧选择并可确认',async()=>{
 const {el,find,click}=await setup('', 'learn-payment-B1');
 click('actions','打出 快速学习');click('builder','揭示 海藻区·北');
 click('builder','学习 1 项');click('builder','1 个方块');click('builder','获得 双壳');
 assert.ok(find('builder','海藻区·北'));assert.equal(find('builder','海藻区·东'),undefined);
 click('builder','海藻区·北');
 click('builder','重新选择费用');click('builder','揭示 海藻区·东');
 click('builder','学习 1 项');click('builder','1 个方块');click('builder','获得 双壳');
 assert.ok(find('builder','海藻区·东'));assert.equal(find('builder','海藻区·北'),undefined);
 click('builder','海藻区·东');click('builder','完成学习选择');click('actions','确认学习');
 assert.match(el.log.children.map(x=>x.textContent).join(' '),/双壳/);
});
test('海螺私密检索实际候选，鲨鱼看不到候选，确认后日志不泄露抽牌身份',async()=>{
 const {el,find,click}=await setup("s.foodTrack=['sea-snail'];s.octopus.discard.push(s.octopus.draw.pop());",'snail-search');
 assert.ok(find('actions','搜索抽牌堆'));assert.ok(find('actions','搜索弃牌堆'));assert.ok(find('actions','搜索两个牌堆'));
 click('actions','搜索两个牌堆');click('actions','确认开始搜索');
 assert.match(el.phase.textContent,/私下搜索/);
 const candidate=el.builder.children.find(x=>x.textContent.includes('抽牌堆：'));
 assert.ok(candidate);const label=candidate.textContent;
 el.viewShark.click();assert.equal(find('builder','抽牌堆：'),undefined);assert.equal(find('actions','确认取回'),undefined);
 el.viewOctopus.click();click('builder',label);assert.ok(find('actions','确认取回'));assert.equal(find('actions','取消选择'),undefined);
 click('actions','确认取回');assert.match(el.phase.textContent,/章鱼行动/);
 assert.match(el.log.children.map(x=>x.textContent).join(' '),/从抽牌堆取回一张卡/);
 assert.ok(!el.log.children.map(x=>x.textContent).join(' ').includes(label));
});
test('章鱼市场展示公开牌堆数量与顶牌',async()=>{
 const {find}=await setup('', 'market-view');
 assert.ok(find('builder','市场'));assert.ok(find('builder','顶牌'));
});
test('海螺仅有弃牌时仅提供弃牌搜索并公开取回日志',async()=>{
 const {el,find,click}=await setup("s.foodTrack=['sea-snail'];s.octopus.discard.push(s.octopus.draw.pop());s.octopus.draw=[];",'snail-discard');
 assert.equal(find('actions','搜索抽牌堆'),undefined);assert.equal(find('actions','搜索两个牌堆'),undefined);
 click('actions','搜索弃牌堆');click('actions','确认开始搜索');
 const candidate=find('builder','弃牌堆：');assert.ok(candidate);
 const name=candidate.textContent.split('：')[1].split('（')[0];candidate.click();click('actions','确认取回');
 assert.match(el.log.children.map(x=>x.textContent).join(' '),new RegExp(`从弃牌堆取回 ${name}`));
});
test('海螺两堆均空时无搜索入口',async()=>{
 const {find}=await setup("s.foodTrack=['sea-snail'];s.octopus.draw=[];s.octopus.discard=[];",'snail-empty');
 assert.equal(find('actions','海螺：开始搜索'),undefined);
});
test('快速学习逐项确认并展示新堆顶，必须学满两项',async()=>{
 const {el,find,click}=await setup('', 'staged-fast-B1');
 click('actions','打出 快速学习');click('builder','揭示 海藻区·北');
 assert.match(el.builder.children.map(x=>x.textContent).join(' '),/第 1\/2 步/);
 click('builder','学习 1 项');click('builder','1 张卡');click('builder','学习 墨汁云雾');click('builder','完成学习选择');click('actions','确认学习');
 assert.ok(find('actions','继续学习'));assert.equal(find('actions','结束学习'),undefined);
 assert.match(el.builder.children.map(x=>x.textContent).join(' '),/突然闪避/);
 click('actions','继续学习');assert.ok(find('builder','突然闪避'));
 click('builder','学习 突然闪避');click('builder','完成学习选择');click('actions','确认学习');
 assert.equal(find('actions','继续学习'),undefined);assert.equal(find('actions','抽牌'),undefined);
 assert.ok(find('actions','置顶 墨汁云雾'));assert.ok(find('actions','跳过置顶'));
 click('actions','置顶 墨汁云雾');click('actions','取消选择');assert.ok(find('actions','置顶 墨汁云雾'));
 el.viewShark.click();assert.equal(find('actions','置顶'),undefined);assert.doesNotMatch(el.selection.textContent,/墨汁云雾/);
 el.viewOctopus.click();click('actions','置顶 墨汁云雾');click('actions','确认置顶');
 assert.ok(find('actions','抽牌'));click('actions','抽牌');
 assert.ok(el.hand.children.some(c=>c.innerHTML?.includes('墨汁云雾')));
 assert.doesNotMatch(el.log.children.map(x=>x.textContent).join(' '),/置顶 墨汁云雾/);
});
test('鲍鱼零项学习可取消或确认，确认后不产生待续',async()=>{
 const {find,click}=await setup("s.foodTrack=['south-african-abalone'];s.octopus.actionsRemaining=0;",'abalone-zero');
 click('actions','使用食物效果');click('builder','学习 0 项');click('builder','0 个方块');click('builder','完成学习选择');click('actions','取消选择');
 assert.ok(find('actions','使用食物效果'));
 click('actions','使用食物效果');click('builder','学习 0 项');click('builder','0 个方块');click('builder','完成学习选择');click('actions','确认南非鲍');
 assert.equal(find('actions','继续学习'),undefined);assert.equal(find('actions','使用食物效果'),undefined);
 click('actions','结束章鱼回合');
});
test('鲍鱼学习中取消与切换角色不泄露候选，返回后可提前结束',async()=>{
 const {el,find,click}=await setup("s.foodTrack=['south-african-abalone'];s.octopus.actionsRemaining=0;",'abalone-staged');
 click('actions','使用食物效果');click('builder','学习 1 项');click('builder','1 张卡');click('builder','学习 墨汁云雾');click('builder','完成学习选择');click('actions','确认南非鲍');
 click('actions','继续学习');assert.ok(find('builder','学习 突然闪避'));click('builder','取消继续学习');
 click('actions','继续学习');el.viewShark.click();assert.equal(find('builder','学习 突然闪避'),undefined);assert.equal(find('actions','继续学习'),undefined);
 el.viewOctopus.click();assert.ok(find('actions','结束学习'));click('actions','结束学习');click('actions','取消选择');assert.ok(find('actions','继续学习'));
 click('actions','结束学习');click('actions','确认结束学习');click('actions','结束章鱼回合');assert.match(el.phase.textContent,/鲨鱼抽骰/);
});
test('B4鲍鱼只剩一个来源时界面仍可选第二项或结束',async()=>{
 const inject="s.foodTrack=['south-african-abalone'];for(const p of ['hide','learn','eat'])s.octopus.discard.push(...s.octopus.market[p].splice(0));s.octopus.discard.push(...s.octopus.market.move.splice(2));for(const z of s.zones)s.blocks[z.blockId].visibility='hidden';";
 const {el,find,click}=await setup(inject,'B4-abalone-last');
 click('actions','使用食物效果');click('builder','学习 1 项');click('builder','1 张卡');
 const first=el.builder.children.find(x=>x.textContent.includes('（move 牌堆'));assert.ok(first);first.click();
 click('builder','完成学习选择');click('actions','确认南非鲍');assert.ok(find('actions','结束学习'));
 click('actions','继续学习');const last=el.builder.children.find(x=>x.textContent.includes('（move 牌堆'));assert.ok(last,'剩余一张必须显示');last.click();
 click('builder','完成学习选择');click('actions','确认学习');assert.ok(find('actions','结束学习'));
 click('actions','结束学习');click('actions','确认结束学习');assert.equal(find('actions','继续学习'),undefined);
});
test('B4鲍鱼界面可在一项后结束或完整学习三项',async()=>{
 for(const count of [1,3]){
  const {el,find,click}=await setup("s.foodTrack=['south-african-abalone'];",`B4-abalone-${count}`);
  click('actions','使用食物效果');click('builder','学习 1 项');click('builder','1 张卡');
  let choice=el.builder.children.find(x=>x.textContent.includes('（move 牌堆'));assert.ok(choice);choice.click();
  click('builder','完成学习选择');click('actions','确认南非鲍');
  for(let i=1;i<count;i++){
   click('actions','继续学习');choice=el.builder.children.find(x=>x.textContent.includes('（move 牌堆'));assert.ok(choice);choice.click();
   click('builder','完成学习选择');click('actions','确认学习');
  }
  if(count<3){click('actions','结束学习');click('actions','确认结束学习');}
  assert.equal(find('actions','继续学习'),undefined);assert.match(el.status.textContent,/剩余行动：2/);
 }
});
test('待续界面说明每次只选一项且可返回重选',async()=>{
 const {el,click}=await setup("s.foodTrack=['south-african-abalone'];",'learning-instructions');
 click('actions','使用食物效果');click('builder','学习 1 项');click('builder','1 张卡');click('builder','学习 墨汁云雾');click('builder','完成学习选择');click('actions','确认南非鲍');click('actions','继续学习');
 const text=el.builder.children.map(x=>x.textContent).join(' ');assert.match(text,/每次选择一项/);assert.doesNotMatch(text,/点同一牌堆多次/);
});

test('B2预览隐藏伪装选择两块才可确认，草稿可取消',async()=>{
 const {el,find,click}=await setup("s.blocks[s.zones.find(z=>z.id==='kelp-n').blockId].visibility='revealed';s.blocks[s.zones.find(z=>z.id==='kelp-e').blockId].visibility='revealed';",'B2-hide-two');
 click('actions','打出 隐藏伪装');click('builder','隐藏 海藻区·北');assert.equal(find('builder','确认隐藏选择'),undefined);
 click('builder','取消打牌');assert.match(el.status.textContent,/剩余行动：2/);
 click('actions','打出 隐藏伪装');click('builder','隐藏 海藻区·北');click('builder','隐藏 海藻区·东');
 click('builder','确认隐藏选择');click('actions','确认打出');assert.match(el.status.textContent,/剩余行动：1/);
 assert.equal(el.log.children.filter(x=>/^隐藏 kelp-/.test(x.textContent)).length,2);
});
test('B2预览全新战术废弃刚所得及显式跳过，双方可查真实废弃区',async()=>{
 const inject="const i=s.octopus.draw.findIndex(c=>c.physicalId==='octopus-O1-6');s.octopus.hand.push(s.octopus.draw.splice(i,1)[0]);s.octopus.draw.push(s.octopus.hand.splice(1,1)[0]);";
 for(const skip of [false,true]) {
  const {el,find,click}=await setup(inject,`B2-trash-${skip}`);
  click('actions','打出 全新战术');click('builder','揭示 海藻区·北');click('builder','学习 1 项');click('builder','1 张卡');click('builder','学习 隐入海藻');click('builder','完成学习选择');click('actions','确认学习');
  assert.equal(find('actions','抽牌'),undefined);assert.ok(find('actions','跳过废弃'));
  const label=skip?'跳过废弃':'废弃弃牌：隐入海藻';click('actions',label);click('actions','取消选择');assert.ok(find('actions',label));
  el.viewShark.click();assert.equal(find('actions','废弃'),undefined);assert.equal(find('actions','跳过废弃'),undefined);
  el.viewOctopus.click();click('actions',label);click('actions','确认牌效后续');assert.ok(find('actions','抽牌'));
  const read=()=>el.hand.children.map(c=>c.textContent).join(' ');
  assert.match(read(),skip?/废弃区：无/:/废弃区：.*隐入海藻/);el.viewShark.click();assert.match(read(),skip?/废弃区：无/:/废弃区：.*隐入海藻/);
 }
});
test('B2预览融入环境后续交换或跳过，不撤销已隐藏步骤',async()=>{
 for(const skip of [false,true]) {
  const {el,find,click}=await setup("s.blocks[s.zones.find(z=>z.id==='kelp-n').blockId].visibility='revealed';",`B2-blend-${skip}`);
  click('actions','打出 融入环境');click('builder','海藻区·北');click('actions','确认打出');
  assert.equal(find('actions','抽牌'),undefined);const label=skip?'跳过交换':'交换刚隐藏方块与 中央';
  click('actions',label);click('actions','取消选择');assert.ok(find('actions',label));
  click('actions',label);click('actions','确认牌效后续');assert.match(el.status.textContent,/剩余行动：1/);
  assert.equal(el.log.children.filter(x=>/^隐藏 kelp-n/.test(x.textContent)).length,1);
 }
});

test('B5预览隐入海藻零目标不可出，有目标时隐藏海藻区并自废弃',async()=>{
 const inject="const i=s.octopus.market.hide.findIndex(c=>c.physicalId==='octopus-O2-1');s.octopus.hand.push(s.octopus.market.hide.splice(i,1)[0]);";
 const zero=await setup(inject,'B5-O21-zero');
 assert.equal(zero.find('actions','打出 隐入海藻'),undefined,'零目标不提供出牌按钮');
 const {el,find,click}=await setup(inject+"s.blocks[s.zones.find(z=>z.id==='kelp-n').blockId].visibility='revealed';s.blocks[s.zones.find(z=>z.id==='kelp-e').blockId].visibility='revealed';s.blocks[s.zones.find(z=>z.id==='center').blockId].visibility='revealed';",'B5-O21-play');
 click('actions','打出 隐入海藻');assert.ok(find('actions','确认打出'));click('actions','确认打出');
 assert.match(el.status.textContent,/剩余行动：1/);assert.equal(find('actions','继续'),undefined);
 const hidden=el.log.children.filter(x=>/^隐藏 kelp-/.test(x.textContent)).length;assert.equal(hidden,2);
 assert.match(el.hand.children.map(x=>x.textContent).join(' '),/废弃区：.*隐入海藻/);
 assert.equal(find('actions','打出 隐入海藻'),undefined);
});
test('F1预览坏支付组合禁用且可重选费用',async()=>{
 const base="for(const p of Object.values(s.octopus.market)){const i=p.findIndex(c=>c.physicalId===ID);if(i>=0)s.octopus.hand.push(...p.splice(i,1));}for(const z of s.zones)s.blocks[z.blockId].visibility=HID.includes(z.id)?'hidden':'revealed';";
 const o34=base.replace('ID',"'octopus-O3-4'").replace('HID',"['center','kelp-n','kelp-e','kelp-s']");
 const a=await setup(o34,'F1-ui-o34');
 a.click('actions','打出 铤而走险');a.click('builder','揭示 海藻区·北');
 const east=a.find('builder','揭示 海藻区·东');assert.ok(east&&east.disabled,'北+东应禁用');
 const center=a.find('builder','揭示 中央暴露区');assert.ok(center&&!center.disabled,'中央+北应可用');a.click('builder','揭示 中央暴露区');
 assert.equal(a.el.builder.children.filter(x=>x.textContent.startsWith('混洗 ')).length,2);
 a.click('builder','重新选择费用');assert.ok(a.find('builder','揭示 海藻区·北'));
 const o33=base.replace('ID',"'octopus-O3-3'").replace('HID',"['center','kelp-n','kelp-e','kelp-s','kelp-w']");
 const b=await setup(o33,'F1-ui-o33');
 b.click('actions','打出 墨汁云雾');b.click('builder','揭示 海藻区·北');b.click('builder','揭示 海藻区·东');
 const south=b.find('builder','揭示 海藻区·南');assert.ok(south&&south.disabled,'北+东+南应禁用');
 const center3=b.find('builder','揭示 中央暴露区');assert.ok(center3&&!center3.disabled,'中央+北+东应可用');b.click('builder','揭示 中央暴露区');
 assert.equal(b.el.builder.children.filter(x=>x.textContent.startsWith('混洗 ')).length,2);
});
test('B10预览突然闪避二次交换与B11铤而走险三块混洗入口',async()=>{
 const swapInject="const i=s.octopus.market.move.findIndex(c=>c.physicalId==='octopus-O3-2');s.octopus.hand.push(s.octopus.market.move.splice(i,1)[0]);";
 const swap=await setup(swapInject,'B10-preview');
 swap.click('actions','打出 突然闪避');
 swap.click('builder','揭示 中央暴露区');swap.click('builder','揭示 海藻区·北');
 swap.click('builder','选择 中央暴露区 ↔ 海藻区·北');swap.click('builder','确认交换选择');swap.click('actions','确认交换');
 const second=swap.el.actions.children.find(x=>x.textContent.startsWith('交换 '));assert.ok(second,'第二次交换应可选');second.click();
 swap.click('actions','确认牌效后续');assert.match(swap.el.status.textContent,/剩余行动：1/);
 const shuffleInject="const i=s.octopus.market.move.findIndex(c=>c.physicalId==='octopus-O3-4');s.octopus.hand.push(s.octopus.market.move.splice(i,1)[0]);";
 const shuffle=await setup(shuffleInject,'B11-preview');
 shuffle.click('actions','打出 铤而走险');
 shuffle.click('builder','揭示 中央暴露区');shuffle.click('builder','揭示 海藻区·北');
 shuffle.click('builder','混洗 海藻区·东');shuffle.click('builder','混洗 海藻区·南');
 shuffle.click('builder','确认混洗选择');shuffle.click('actions','确认打出');
 assert.match(shuffle.el.status.textContent,/混洗进行中/);
});
test('B6预览遁入暗影藏两块后进入双角色混洗',async()=>{
 const inject="const i=s.octopus.market.hide.findIndex(c=>c.physicalId==='octopus-O2-3');s.octopus.hand.push(s.octopus.market.hide.splice(i,1)[0]);s.blocks[s.zones.find(z=>z.id==='kelp-n').blockId].visibility='revealed';s.blocks[s.zones.find(z=>z.id==='kelp-e').blockId].visibility='revealed';";
 const {el,find,click}=await setup(inject,'B6-preview');
 click('actions','打出 遁入暗影');
 click('builder','隐藏 海藻区·北');click('builder','隐藏 海藻区·东');click('builder','确认隐藏选择');click('actions','确认打出');
 assert.match(el.status.textContent,/混洗进行中/);
 for(let i=0;i<2;i++){
  click('actions','盲抽一个方块');click('actions','确认混洗步骤');
  el.viewShark.click();
  const place=el.actions.children.find(x=>x.textContent.startsWith('放回 '));assert.ok(place);place.click();click('actions','确认混洗步骤');
  if(i===0)el.viewOctopus.click();
 }
 el.viewOctopus.click();
 assert.match(el.status.textContent,/剩余行动：1/);assert.equal(find('actions','盲抽一个方块'),undefined);
});
test('B6预览不足两块时不提供遁入暗影',async()=>{
 const inject="const i=s.octopus.market.hide.findIndex(c=>c.physicalId==='octopus-O2-3');s.octopus.hand.push(s.octopus.market.hide.splice(i,1)[0]);s.blocks[s.zones.find(z=>z.id==='kelp-n').blockId].visibility='revealed';";
 const {find}=await setup(inject,'B6-preview-short');
 assert.equal(find('actions','打出 遁入暗影'),undefined);
 const zeroInject="const i=s.octopus.market.hide.findIndex(c=>c.physicalId==='octopus-O2-3');s.octopus.hand.push(s.octopus.market.hide.splice(i,1)[0]);";
 const zero=await setup(zeroInject,'B6-preview-zero');
 assert.equal(zero.find('actions','打出 遁入暗影'),undefined);
});
test('B5预览两牌藏一或两块后可重选并完成后续',async()=>{
 for(const [id,name,count,label] of [['octopus-O2-2','光线把戏',2,'跳过废弃'],['octopus-O2-4','眼皮底下',1,'抽取 1 张牌']]){
  const inject=`const i=s.octopus.market.hide.findIndex(c=>c.physicalId==='${id}');s.octopus.hand.push(s.octopus.market.hide.splice(i,1)[0]);for(const z of s.zones.slice(0,2))s.blocks[z.blockId].visibility='revealed';`;
  const {el,find,click}=await setup(inject,`B5-preview-${id}`);
  click('actions',`打出 ${name}`);click('builder','隐藏 中央');if(count===2)click('builder','隐藏 海藻区·北');
  click('builder','确认隐藏选择');click('actions','确认打出');assert.ok(find('actions',label));
  click('actions',label);click('actions','取消选择');el.viewShark.click();assert.equal(find('actions',label),undefined);
  el.viewOctopus.click();click('actions',label);click('actions','确认牌效后续');assert.match(el.status.textContent,/剩余行动：1/);
 }
});
