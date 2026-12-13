import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createGame } from './kelp-engine.js';

const octopusTexts = [
  '混洗2个隐藏方块。', '隐藏2个方块。', '交换2个相邻的方块。', '交换2个相邻的方块。',
  '学习2。如果你获得任意卡牌，你可以将其中1张放到你的抽牌堆顶。',
  '学习1。然后你可以废弃你手牌或弃牌堆中的1张卡牌。',
  '隐藏1个方块。然后你可以用一个相邻方块交换它。', '混洗2个隐藏方块。',
  '隐藏海藻区域中所有揭示的方块，然后废弃本卡牌。',
  '隐藏1个或2个方块。然后你可以废弃你手牌或弃牌堆中的1张卡牌。',
  '隐藏2个方块，然后将它们一同混洗。', '隐藏1个或2个方块。然后你可以抽取1张卡牌。',
  '学习1。如果你揭示了陷阱作为揭示费用，改为学习3。',
  '学习2。如果你获得了任意卡牌，你可以将其中1张加入你的手牌（进食卡牌除外）。',
  '学习2。如果你获得了任意方块，可以在将它们放置入场后隐藏它们。',
  '学习3。然后你可以废弃你手牌或弃牌堆中的1张卡牌。',
  '揭示一个陷阱，然后将其和任意一个其他方块交换。它们不需要相邻。',
  '交换任意2个相邻方块，然后交换任意2个相邻方块。',
  '揭示章鱼（如果其尚未揭示），然后将其隐藏并和任意2个隐藏方块一同混洗。',
  '将任意2个隐藏方块和中央区域中的方块一同混洗。',
  '进食时：废弃本卡牌。激活时：隐藏所有方块。',
  '进食时：废弃本卡牌。激活时：找出你的1张卡牌并将其加入自己的手牌。',
  '进食时：废弃本卡牌。激活时：学习3。',
  '进食时：废弃本卡牌。激活时：将手牌上限标记翻至5。抽取卡牌到你的手牌上限。',
];
const sharkTexts = {
  '反应':'将2个骰子放回袋子中，然后选择1个用于替代的骰子。',
  '警觉':'保存一个骰子以供之后的回合中使用（在你通常抽取的骰子之外）。',
  '勇猛':'将你骰池中的任意一个骰子移动到饥饿记录条上，并将一个袭击骰子转至6。',
  '凶狠':'无效果。', '敏锐':'忽略一个陷阱的效果。', '无情':'重掷1个或2个骰子。',
  '欺诈':'如果章鱼在搜索期间被揭示，将其和中央区域中的方块交换。',
  '矫健':'移动额外1格。', '饥饿':'抽取并投掷额外1个骰子。',
  '灵活':'移动前，将鲨鱼转向180°。', '敌视':'移除随机一对对应的对决卡牌。',
  '多谋':'交换你骰池中2个骰子的数值。',
  '冒险':'抽取顶上的鲨鱼卡牌。然后选择将骰子加入你的袋子或将卡牌加入你的待使用卡牌。',
};

test('逐张原文与字段核实、证据及未知状态', async () => {
  const { CARD_CATALOG, CATALOG_CONTRACT } = await import('./card-catalog.js');
  assert.deepEqual(CATALOG_CONTRACT.opening, {separate:'octopus-O1-5',shuffleOtherStarters:7,draw:3,hand:4,drawPile:4,runtimeApplied:false});
  for (const [i, card] of CARD_CATALOG.entries()) {
    assert.equal(card.nameStatus, 'verified');
    assert.equal(card.text, i < 24 ? octopusTexts[i] : card.name === '残忍' ?
      `将你骰池中的1个骰子点数增加最多${card.photoPosition === 'S1-6' ? 2 : 3}。` : sharkTexts[card.name]);
    assert.equal(card.verification.text.status, 'verified');
    assert.equal(card.verification.name.status, 'verified');
    assert.equal(card.verification.mechanismId.status, card.mechanismId === null ? 'unmapped' : 'source-mapped');
    for (const key of ['photoPosition','faction','starter','pile','effect',
      ...(card.faction === 'octopus' ? ['revealCost'] : ['energyCost','grantedDice','printedTiming'])]) {
      assert.equal(card.verification[key].status, 'verified', `${card.physicalId}.${key}`);
      assert.ok(card.verification[key].sources.length > 0);
    }
    assert.deepEqual(card.implementationStatus, {catalog:'recorded',runtime:'not-integrated',rules:card.name === '矫健' ? 'pending-boundaries' : 'not-assessed'});
    assert.ok(card.evidence.some(e => e.id === 'photo' && e.position === card.photoPosition && e.path.endsWith('.jpeg')));
    assert.ok(card.evidence.some(e => e.id === 'approved-spec' && /L\d+/.test(e.locator)));
    assert.equal(card.unknowns.some(u => u.field === 'name'), false);
    assert.equal(card.unknowns.some(u => u.field === 'effect.boundaries'), card.name === '矫健');
    if (card.mechanismId !== null) {
      const engine = await readFile(new URL('./kelp-engine.js', import.meta.url), 'utf8');
      assert.ok(engine.includes(`'${card.mechanismId}'`), '只映射源码已存在标识');
      assert.ok(card.verification.mechanismId.sources.some(s => s.startsWith('engine/kelp-engine.js:')));
    }
  }
  const byPosition = p => CARD_CATALOG.find(c => c.photoPosition === p);
  assert.deepEqual(byPosition('S1-4').verification.effect, {status:'verified',sources:['photo','approved-spec']});
  assert.equal(byPosition('S3-5').grantedDice.type, 'none');
  assert.ok(byPosition('S4-3').verification.grantedDice.sources.includes('user-confirmation'));
  assert.equal(byPosition('O3-7').effect.activation.printedAmount, 3);
  assert.ok(byPosition('O3-7').verification.effect.sources.includes('user-ruling'));
  assert.ok(byPosition('O2-6').verification.effect.sources.includes('rulebook:1137-1140'));
  for (const p of ['O1-5','O2-6']) {
    assert.ok(byPosition(p).verification.effect.sources.includes('user-ruling'), 'Learn2学满明确归因用户裁定');
    assert.ok(byPosition(p).evidence.some(e => e.id === 'user-ruling'));
  }
  for (const [p, field] of [['S3-4','effect.valueCompatibility'],['S3-5','effect.branchResolution'],['S3-3','effect.triggerOrdering']]) {
    assert.equal(byPosition(p).verification[field].status, 'pending');
    assert.ok(byPosition(p).unknowns.some(u => u.field === field && u.status === 'pending'));
  }
});

test('深冻结及JSON往返', async () => {
  const { CARD_CATALOG, CATALOG_CONTRACT } = await import('./card-catalog.js');
  const before = JSON.stringify({CARD_CATALOG,CATALOG_CONTRACT});
  const check = value => {
    if (value && typeof value === 'object') {
      assert.ok(Object.isFrozen(value));
      for (const child of Object.values(value)) check(child);
    }
  };
  check(CARD_CATALOG);
  check(CATALOG_CONTRACT);
  assert.throws(() => { CARD_CATALOG[0].effect.count = 99; }, TypeError);
  assert.throws(() => { CARD_CATALOG[24].grantedDice.colors.push('current'); }, TypeError);
  assert.throws(() => { CARD_CATALOG[0].verification.name.status = 'fake'; }, TypeError);
  assert.throws(() => { CATALOG_CONTRACT.opening.draw = 99; }, TypeError);
  const again = await import('./card-catalog.js');
  assert.equal(JSON.stringify({CARD_CATALOG:again.CARD_CATALOG,CATALOG_CONTRACT:again.CATALOG_CONTRACT}), before);
  assert.deepEqual(JSON.parse(JSON.stringify(CARD_CATALOG)), CARD_CATALOG);
  assert.deepEqual(JSON.parse(JSON.stringify(CATALOG_CONTRACT)), CATALOG_CONTRACT);
});

test('A06历史隔离契约由B1实体接入取代：导入无副作用与鲨鱼仍隔离', async () => {
  const first = createGame(17);
  await import('./card-catalog.js');
  assert.deepEqual(createGame(17), first);
  assert.equal(first.version, 'kelp-day-v15-graph-27-parallel-setup');
  assert.equal(first.octopus.hand.length, 4);
  assert.equal(first.octopus.draw.length, 4, 'B1修复为实物8起始：手4抽4');
  assert.equal(first.shark.market.length,4);assert.equal(first.shark.deck.length,19);assert.equal(first.shark.marketDataComplete,true);
  const sharkAll=[...first.shark.market,...first.shark.deck];assert.equal(sharkAll.length,23);assert.equal(new Set(sharkAll.map(c=>c.physicalId)).size,23);
  for (const dir of ['interaction','ui','geometry']) {
    for (const file of await readdir(new URL(`../${dir}/`, import.meta.url))) {
      if (!file.endsWith('.js') || file.endsWith('.test.js') || file === 'card-catalog.js') continue;
      const text = await readFile(new URL(`../${dir}/${file}`, import.meta.url), 'utf8');
      assert.ok(!text.includes('card-catalog'), `${dir}/${file}不引用目录`);
    }
  }
});

test('B1实体初始化：八起始与四市场各四独立实体，导入无副作用', async () => {
  const first = createGame(17);
  const { CARD_CATALOG } = await import('./card-catalog.js');
  assert.deepEqual(createGame(17), first);
  assert.equal(first.version, 'kelp-day-v15-graph-27-parallel-setup');
  assert.equal(first.octopus.hand.length, 4);
  assert.equal(first.octopus.hand[0].physicalId, 'octopus-O1-5');
  assert.equal(first.octopus.draw.length, 4);
  const opening = [...first.octopus.hand, ...first.octopus.draw];
  assert.deepEqual(opening.map(c=>c.physicalId).sort(), CARD_CATALOG.filter(c=>c.starter).map(c=>c.physicalId).sort());
  for (const pile of ['hide','learn','move','eat']) {
    assert.equal(first.octopus.market[pile].length, 4);
    assert.deepEqual(first.octopus.market[pile].map(c=>c.physicalId).sort(), CARD_CATALOG.filter(c=>c.faction==='octopus'&&c.pile===pile).map(c=>c.physicalId).sort());
  }
  const all = [...opening,...Object.values(first.octopus.market).flat()];
  assert.equal(new Set(all.map(c=>c.physicalId)).size, 24);
  assert.ok(all.every(c=>c.uid===c.physicalId));
  assert.equal(first.shark.market.length,4);assert.equal(first.shark.deck.length,19);assert.equal(first.shark.marketDataComplete,true);
  assert.equal(first.shark.supply.length,24);assert.deepEqual(Object.fromEntries(['current','search','strike'].map(c=>[c,first.shark.supply.filter(d=>d.color===c).length])),{current:8,search:7,strike:9});
  const sharkAll=[...first.shark.market,...first.shark.deck];assert.equal(new Set(sharkAll.map(c=>c.physicalId)).size,23);
  assert.deepEqual(JSON.parse(JSON.stringify(first)), first);
});

test('B1支持状态与静态核实分开，未支持实体不可伪执行且拒绝graph16', async () => {
  const { getView, applyCommand } = await import('./kelp-engine.js');
  let s=applyCommand(createGame(17),{type:'SETUP_SHARK_DEN',spaceId:'cur-0'}).state;
  s=applyCommand(s,{type:'SETUP_AUTO_PLACE_BLOCKS',role:'shark'}).state;
  const view=getView(s,'octopus');
  assert.match(view.octopus.supportNotice,/24张牌效已验收/);
  const starterIds=view.octopus.hand.map(c=>c.physicalId);
  assert.deepEqual(starterIds.sort(),['octopus-O1-2','octopus-O1-5','octopus-O1-7','octopus-O1-8'].sort());
  assert.ok(!starterIds.some(id=>['octopus-O2-1','octopus-O2-2','octopus-O2-4'].includes(id)),'起始手牌不含B5实体');
  for(const card of view.octopus.hand) {
    assert.equal(card.runtimeSupport,card.physicalId==='octopus-O1-5'?'b1-complete':['octopus-O1-2','octopus-O1-3','octopus-O1-4','octopus-O1-6','octopus-O1-7'].includes(card.physicalId)?'b2-complete':['octopus-O1-1','octopus-O1-8'].includes(card.physicalId)?'b3-complete':['octopus-O3-5','octopus-O3-6','octopus-O3-7','octopus-O3-8'].includes(card.physicalId)?'b4-complete':'not-implemented');
    if(card.runtimeSupport==='not-implemented') {
      assert.ok(!view.legalCommands.some(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid===card.uid));
      const r=applyCommand(s,{type:'OCTOPUS_PLAY_CARD',cardUid:card.uid});
      assert.equal(r.events[0].type,'COMMAND_REJECTED');assert.deepEqual(r.state,s);
    }
  }
  const market=[];
  for(const pile of ['hide','learn','move','eat'])for(const entry of s.octopus.market[pile])if(['octopus-O2-1','octopus-O2-2','octopus-O2-4'].includes(entry.physicalId))market.push(entry);
  assert.deepEqual(market.map(c=>c.physicalId).sort(),['octopus-O2-1','octopus-O2-2','octopus-O2-4']);
  const b5=s,blockIds=Object.keys(b5.blocks).sort();
  for(const zone of b5.zones.slice(0,2))b5.blocks[zone.blockId].visibility='revealed';
  for(const id of ['octopus-O2-2','octopus-O2-4']){
    const entry=b5.octopus.market.hide.find(c=>c.physicalId===id);b5.octopus.hand.push(entry);b5.octopus.market.hide=b5.octopus.market.hide.filter(c=>c.physicalId!==id);
    const v=getView(b5,'octopus'),shown=v.octopus.hand.find(c=>c.physicalId===id);
    assert.equal(shown.runtimeSupport,'b5-implemented');assert.ok(v.legalCommands.some(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid===id));
  }
  const addFromMarket=(state,id)=>{
    for(const pile of ['hide','learn','move','eat']){
      const index=state.octopus.market[pile].findIndex(c=>c.physicalId===id);
      if(index>=0){state.octopus.hand.push(state.octopus.market[pile].splice(index,1)[0]);return state;}
    }
    throw new Error(`市场缺少实体 ${id}`);
  };
  const zeroKelp=addFromMarket(structuredClone(b5),'octopus-O2-1');
  for(const zone of zeroKelp.zones.filter(z=>z.id.startsWith('kelp-')))zeroKelp.blocks[zone.blockId].visibility='hidden';
  const zeroView=getView(zeroKelp,'octopus');
  assert.equal(zeroView.octopus.hand.find(c=>c.physicalId==='octopus-O2-1').runtimeSupport,'b5-implemented');
  assert.ok(!zeroView.legalCommands.some(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O2-1'),'零目标不提供合法打牌');
  const zeroBefore=structuredClone(zeroKelp);
  const zeroRejected=applyCommand(zeroKelp,{type:'OCTOPUS_PLAY_CARD',cardUid:'octopus-O2-1',reveal:[],target:{}});
  assert.equal(zeroRejected.events[0].reason,'海藻区没有已揭示方块，不能打出隐入海藻');
  assert.deepEqual(zeroRejected.state,zeroBefore);assert.equal(zeroKelp.rng,zeroBefore.rng);
  const withKelp=addFromMarket(structuredClone(b5),'octopus-O2-1');
  withKelp.blocks[withKelp.zones.find(z=>z.id==='kelp-n').blockId].visibility='revealed';
  const kelpView=getView(withKelp,'octopus');
  assert.equal(kelpView.octopus.hand.find(c=>c.physicalId==='octopus-O2-1').runtimeSupport,'b5-implemented');
  assert.ok(kelpView.legalCommands.some(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O2-1'));
  for(const id of ['octopus-O2-6','octopus-O2-5','octopus-O2-8','octopus-O3-2','octopus-O3-3','octopus-O3-4','octopus-O2-7','octopus-O3-1']){
    const ready=addFromMarket(structuredClone(b5),id),rv=getView(ready,'octopus');
    assert.equal(rv.octopus.hand.find(c=>c.physicalId===id).runtimeSupport,'complete-local',id);
    assert.ok(rv.legalCommands.some(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid===id),`${id} 应有合法打牌入口`);
  }
  const shadow=addFromMarket(structuredClone(b5),'octopus-O2-3');
  const shadowView=getView(shadow,'octopus');
  assert.equal(shadowView.octopus.hand.find(c=>c.physicalId==='octopus-O2-3').runtimeSupport,'b6-implemented');
  assert.ok(shadowView.legalCommands.some(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O2-3'));
  for(const zone of shadow.zones)shadow.blocks[zone.blockId].visibility='hidden';
  const shadowZero=getView(shadow,'octopus');
  assert.equal(shadowZero.octopus.hand.find(c=>c.physicalId==='octopus-O2-3').runtimeSupport,'b6-implemented');
  assert.ok(!shadowZero.legalCommands.some(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O2-3'));

  assert.equal(Object.keys(b5.blocks).length,blockIds.length);
  const old=structuredClone(s);old.version='kelp-day-v15-graph-16-confrontation-strategies';
  assert.throws(()=>getView(old,'octopus'),/旧版/);assert.deepEqual(applyCommand(old,{type:'OCTOPUS_DRAW'}).state,old);
  old.version='kelp-day-v15-graph-17-starter8-staged-effects';
  assert.throws(()=>getView(old,'octopus'),/旧版/);assert.deepEqual(applyCommand(old,{type:'OCTOPUS_DRAW'}).state,old);
  old.version='kelp-day-v15-graph-18-starter-effects';
  assert.throws(()=>getView(old,'octopus'),/旧版/);assert.deepEqual(applyCommand(old,{type:'OCTOPUS_DRAW'}).state,old);
  old.version='kelp-day-v15-graph-19-shuffle';
  assert.throws(()=>getView(old,'octopus'),/旧版/);assert.deepEqual(applyCommand(old,{type:'OCTOPUS_DRAW'}).state,old);
  old.version='kelp-day-v15-graph-20-food-learning';
  assert.throws(()=>getView(old,'octopus'),/旧版/);assert.deepEqual(applyCommand(old,{type:'OCTOPUS_DRAW'}).state,old);
  old.version='kelp-day-v15-graph-21-hide-followups';
  assert.throws(()=>getView(old,'octopus'),/旧版/);assert.deepEqual(applyCommand(old,{type:'OCTOPUS_DRAW'}).state,old);
  old.version='kelp-day-v15-graph-22-complete';
  assert.throws(()=>getView(old,'octopus'),/旧版/);assert.deepEqual(applyCommand(old,{type:'OCTOPUS_DRAW'}).state,old);
  old.version='kelp-day-v15-graph-23';
  assert.throws(()=>getView(old,'octopus'),/旧版/);assert.deepEqual(applyCommand(old,{type:'OCTOPUS_DRAW'}).state,old);
  old.version='kelp-day-v15-graph-24-shark-available';
  assert.throws(()=>getView(old,'octopus'),/旧版/);assert.deepEqual(applyCommand(old,{type:'OCTOPUS_DRAW'}).state,old);
  old.version='kelp-day-v15-graph-25-v13-faq';
  assert.throws(()=>getView(old,'octopus'),/旧版/);assert.deepEqual(applyCommand(old,{type:'OCTOPUS_DRAW'}).state,old);
});

// 独立验收转写：按已批准规格及照片顺序，不从目录生成期望。
const octopusFaces = [
  ['O1-1','瞒天过海',2,null,{type:'shuffle',count:2,target:'hidden-blocks'}],
  ['O1-2','隐蔽伪装',0,null,{type:'hide',count:2}],
  ['O1-3','灵活躲避',1,'nimble-dodge',{type:'swap',pairs:1,adjacent:true}],
  ['O1-4','灵活躲避',1,'nimble-dodge',{type:'swap',pairs:1,adjacent:true}],
  ['O1-5','快速学习',1,'fast-learning',{type:'learn',amount:2,mustComplete:true,after:{optional:true,type:'topdeck',count:1,target:'cards-gained-this-effect'}}],
  ['O1-6','全新战术',1,null,{type:'learn',amount:1,after:{optional:true,type:'trash',count:1,from:['hand','discard']}}],
  ['O1-7','融入环境',0,null,{type:'hide',count:1,after:{optional:true,type:'swap',target:'that-block',adjacent:true}}],
  ['O1-8','瞒天过海',2,null,{type:'shuffle',count:2,target:'hidden-blocks'}],
  ['O2-1','隐入海藻',0,null,{type:'hide',target:'all-revealed-kelp-blocks',after:{type:'trash-self'}}],
  ['O2-2','光线把戏',0,null,{type:'hide',min:1,max:2,after:{optional:true,type:'trash',count:1,from:['hand','discard']}}],
  ['O2-3','遁入暗影',0,null,{type:'hide',count:2,after:{type:'shuffle',target:'those-two-blocks'}}],
  ['O2-4','眼皮底下',0,null,{type:'hide',min:1,max:2,after:{optional:true,type:'draw',count:1}}],
  ['O2-5','故作伎俩',1,null,{type:'learn',amount:1,ifRevealCostIncludedTrap:3}],
  ['O2-6','敏锐感官',2,'sharp-senses',{type:'learn',amount:2,mustComplete:true,after:{optional:true,type:'to-hand',count:1,target:'non-eat-cards-gained-this-effect'}}],
  ['O2-7','足智多谋',1,null,{type:'learn',amount:2,after:{optional:true,type:'hide',target:'blocks-gained-and-placed-this-effect'}}],
  ['O2-8','诡计多端',2,null,{type:'learn',amount:3,after:{optional:true,type:'trash',count:1,from:['hand','discard']}}],
  ['O3-1','这是陷阱！',0,null,{type:'reveal-trap',count:1,after:{type:'swap',target:'that-trap-and-any-other-block',adjacent:false}}],
  ['O3-2','突然闪避',2,null,{type:'swap',pairs:2,sequential:true,adjacent:true}],
  ['O3-3','墨汁云雾',3,null,{type:'reveal-octopus-if-hidden',after:{type:'hide-octopus',after:{type:'shuffle',includeOctopus:true,otherHiddenBlocks:2}}}],
  ['O3-4','铤而走险',2,null,{type:'shuffle',hiddenBlocks:2,includeCentralBlock:true}],
  ['O3-5','南非龙虾',null,'eat-cape-rock-lobster',{type:'eat',onEat:'trash-self',activation:{type:'hide',target:'all-blocks'}}],
  ['O3-6','海螺',null,'eat-sea-snail',{type:'eat',onEat:'trash-self',activation:{type:'retrieve-own-card',count:1,to:'hand'}}],
  ['O3-7','南非鲍鱼',null,'eat-south-african-abalone',{type:'eat',onEat:'trash-self',activation:{type:'learn',printedAmount:3,min:0,max:3,optional:true,quantitySource:'user-ruling'}}],
  ['O3-8','红黄道蟹',null,'eat-red-rock-crab',{type:'eat',onEat:'trash-self',activation:{type:'set-hand-limit-and-draw',limit:5}}],
];

const sharkEffects = {
  '反应': {type:'replace-dice',returnCount:2,chooseCount:1},
  '警觉': {type:'save-die',count:1,use:'extra-in-later-turn'},
  '勇猛': {type:'hunger-and-set-strike',hungerCount:1,hungerSource:'pool',strikeValue:6},
  '凶狠': {type:'none'},
  '敏锐': {type:'ignore-trap',count:1},
  '无情': {type:'reroll',min:1,max:2},
  '欺诈': {type:'swap-octopus-with-central-block',trigger:'search-reveals-octopus'},
  '矫健': {type:'extra-move',spaces:1},
  '饥饿': {type:'draw-and-roll',count:1},
  '灵活': {type:'turn',degrees:180},
  '敌视': {type:'remove-confrontation-pair',count:1,random:true,matching:true,trigger:'immediate'},
  '多谋': {type:'swap-pool-values',count:2},
  '冒险': {type:'draw-top-shark-card',choose:['gain-its-dice','add-to-available-cards']},
};
const sharkFaces = [
  ['S1-1','反应',8,['search','strike'],'掷骰前','reactive'],
  ['S1-2','警觉',7,['current','search'],'抽取和掷骰期间','vigilant'],
  ['S1-3','勇猛',7,['strike'],'抽取和掷骰期间','daring'],
  ['S1-4','凶狠',10,['strike','strike'],null,null],
  ['S1-5','敏锐',4,['search'],'搜索/袭击期间','observant'],
  ['S1-6','残忍',6,['search'],'抽取和掷骰期间',null,2],
  ['S2-1','无情',6,['current','strike'],'抽取和掷骰期间','relentless'],
  ['S2-2','欺诈',5,['search'],'搜索期间',null],
  ['S2-3','勇猛',6,['current','strike'],'抽取和掷骰期间','daring'],
  ['S2-4','矫健',5,['current','search'],'移动期间','swift'],
  ['S2-5','饥饿',8,['search','strike'],'抽取和掷骰期间','hungry'],
  ['S2-6','警觉',8,['search'],'抽取和掷骰期间','vigilant'],
  ['S3-1','灵活',4,['current'],'移动前','agile'],
  ['S3-2','敏锐',6,['current','strike'],'搜索/袭击期间','observant'],
  ['S3-3','敌视',10,['current'],'立刻',null],
  ['S3-4','多谋',4,['current','current'],'抽取和掷骰期间',null],
  ['S3-5','冒险',5,[],'能量期间',null],
  ['S3-6','无情',7,['strike'],'抽取和掷骰期间','relentless'],
  ['S4-1','残忍',5,['current','search'],'抽取和掷骰期间',null,3],
  ['S4-2','矫健',4,['current'],'移动期间','swift'],
  ['S4-3','灵活',5,['current','search'],'移动前','agile'],
  ['S4-4','饥饿',7,['strike'],'抽取和掷骰期间','hungry'],
  ['S4-5','反应',7,['current','strike'],'掷骰前','reactive'],
];

for (const [position, name, cost, dice, timing, mechanismId, maxIncrease] of sharkFaces) {
  test(`鲨鱼逐张牌面与机制参数 ${position}`, async () => {
    const { CARD_CATALOG } = await import('./card-catalog.js');
    const card = CARD_CATALOG.find(c => c.photoPosition === position);
    assert.equal(card.name, name);
    assert.deepEqual(card.energyCost, {type:'printed',value:cost});
    assert.deepEqual(card.grantedDice, dice.length ? {type:'printed',colors:dice} : {type:'none',colors:[]});
    assert.deepEqual(card.printedTiming, timing === null ? {type:'none',text:null} : {type:'printed',text:timing});
    assert.equal(card.mechanismId, mechanismId);
    assert.deepEqual(card.effect, name === '残忍' ? {type:'increase-pool-die',count:1,maxIncrease} : sharkEffects[name]);
  });
}

for (const [position, name, cost, mechanismId, effect] of octopusFaces) {
  test(`章鱼逐张牌面与机制参数 ${position}`, async () => {
    const { CARD_CATALOG } = await import('./card-catalog.js');
    const card = CARD_CATALOG.find(c => c.photoPosition === position);
    assert.equal(card.name, name);
    assert.deepEqual(card.revealCost, cost === null ? {type:'not-printed'} : {type:'printed',value:cost});
    assert.equal(card.mechanismId, mechanismId);
    assert.deepEqual(card.effect, effect);
  });
}

// 动态导入使缺目录的RED定位到明确契约，不被测试加载失败掩盖。
test('实体身份与归堆逐张核对', async () => {
  const { CARD_CATALOG } = await import('./card-catalog.js');
  const expected = [];
  for (const [row, count, piles] of [
    ['O1', 8, Array(8).fill('starter')],
    ['O2', 8, ['hide','hide','hide','hide','learn','learn','learn','learn']],
    ['O3', 8, ['move','move','move','move','eat','eat','eat','eat']],
    ['S1', 6, Array(6).fill('shark-deck')],
    ['S2', 6, Array(6).fill('shark-deck')],
    ['S3', 6, Array(6).fill('shark-deck')],
    ['S4', 5, Array(5).fill('shark-deck')],
  ]) {
    for (let col = 1; col <= count; col += 1) {
      const faction = row[0] === 'O' ? 'octopus' : 'shark';
      expected.push({ physicalId: `${faction}-${row}-${col}`, photoPosition: `${row}-${col}`,
        faction, starter: row === 'O1', pile: piles[col - 1] });
    }
  }
  assert.equal(CARD_CATALOG.length, 47);
  assert.equal(new Set(CARD_CATALOG.map(c => c.physicalId)).size, 47);
  assert.deepEqual(CARD_CATALOG.map(({physicalId, photoPosition, faction, starter, pile}) =>
    ({physicalId, photoPosition, faction, starter, pile})), expected);
});
