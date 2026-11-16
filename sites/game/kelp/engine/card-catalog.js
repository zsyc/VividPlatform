// 静态实体目录，不是规则执行器；B1仅以实体身份/牌面初始化章鱼24张，鲨鱼未接入。
// batch A的runtimeApplied/implementationStatus保留为当时的证据快照，不表示当前可执行性；
// 当前运行时支持由引擎cardView.runtimeSupport独立给出，verified仍只表示牌面已核实。
// null机制标识表示源码没有可核实的对应标识，不猜测英文牌名。
const octopus = [
  ['瞒天过海',2,null,{type:'shuffle',count:2,target:'hidden-blocks'}],
  ['隐藏伪装',0,null,{type:'hide',count:2}],
  ['灵活躲避',1,'nimble-dodge',{type:'swap',pairs:1,adjacent:true}],
  ['灵活躲避',1,'nimble-dodge',{type:'swap',pairs:1,adjacent:true}],
  ['快速学习',1,'fast-learning',{type:'learn',amount:2,mustComplete:true,after:{optional:true,type:'topdeck',count:1,target:'cards-gained-this-effect'}}],
  ['全新战术',1,null,{type:'learn',amount:1,after:{optional:true,type:'trash',count:1,from:['hand','discard']}}],
  ['融入环境',0,null,{type:'hide',count:1,after:{optional:true,type:'swap',target:'that-block',adjacent:true}}],
  ['瞒天过海',2,null,{type:'shuffle',count:2,target:'hidden-blocks'}],
  ['隐入海藻',0,null,{type:'hide',target:'all-revealed-kelp-blocks',after:{type:'trash-self'}}],
  ['光线把戏',0,null,{type:'hide',min:1,max:2,after:{optional:true,type:'trash',count:1,from:['hand','discard']}}],
  ['遁入暗影',0,null,{type:'hide',count:2,after:{type:'shuffle',target:'those-two-blocks'}}],
  ['眼皮底下',0,null,{type:'hide',min:1,max:2,after:{optional:true,type:'draw',count:1}}],
  ['狡诈技俩',1,null,{type:'learn',amount:1,ifRevealCostIncludedTrap:3}],
  ['敏锐感官',2,'sharp-senses',{type:'learn',amount:2,mustComplete:true,after:{optional:true,type:'to-hand',count:1,target:'non-eat-cards-gained-this-effect'}}],
  ['足智多谋',1,null,{type:'learn',amount:2,after:{optional:true,type:'hide',target:'blocks-gained-and-placed-this-effect'}}],
  ['诡计多端',2,null,{type:'learn',amount:3,after:{optional:true,type:'trash',count:1,from:['hand','discard']}}],
  ['这是陷阱！',0,null,{type:'reveal-trap',count:1,after:{type:'swap',target:'that-trap-and-any-other-block',adjacent:false}}],
  ['突然闪避',2,null,{type:'swap',pairs:2,sequential:true,adjacent:true}],
  ['墨汁云雾',3,null,{type:'reveal-octopus-if-hidden',after:{type:'hide-octopus',after:{type:'shuffle',includeOctopus:true,otherHiddenBlocks:2}}}],
  ['铤而走险',2,null,{type:'shuffle',hiddenBlocks:2,includeCentralBlock:true}],
  ['南非龙虾',null,'eat-cape-rock-lobster',{type:'eat',onEat:'trash-self',activation:{type:'hide',target:'all-blocks'}}],
  ['海螺',null,'eat-sea-snail',{type:'eat',onEat:'trash-self',activation:{type:'retrieve-own-card',count:1,to:'hand'}}],
  ['南非鲍鱼',null,'eat-south-african-abalone',{type:'eat',onEat:'trash-self',activation:{type:'learn',printedAmount:3,min:0,max:3,optional:true,quantitySource:'user-ruling'}}],
  ['红黄道蟹',null,'eat-red-rock-crab',{type:'eat',onEat:'trash-self',activation:{type:'set-hand-limit-and-draw',limit:5}}],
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

const shark = [
  ['反应',8,['search','strike'],'掷骰前','reactive'],
  ['警觉',7,['current','search'],'抽取和掷骰期间','vigilant'],
  ['勇猛',7,['strike'],'抽取和掷骰期间','daring'],
  ['凶狠',10,['strike','strike'],null,null],
  ['敏锐',4,['search'],'搜索/袭击期间','observant'],
  ['残忍',6,['search'],'抽取和掷骰期间',null,2],
  ['无情',6,['current','strike'],'抽取和掷骰期间','relentless'],
  ['欺诈',5,['search'],'搜索期间',null],
  ['勇猛',6,['current','strike'],'抽取和掷骰期间','daring'],
  ['矫健',5,['current','search'],'移动期间','swift'],
  ['饥饿',8,['search','strike'],'抽取和掷骰期间','hungry'],
  ['警觉',8,['search'],'抽取和掷骰期间','vigilant'],
  ['灵活',4,['current'],'移动前','agile'],
  ['敏锐',6,['current','strike'],'搜索/袭击期间','observant'],
  ['敌视',10,['current'],'立刻',null],
  ['多谋',4,['current','current'],'抽取和掷骰期间',null],
  ['冒险',5,[],'能量期间',null],
  ['无情',7,['strike'],'抽取和掷骰期间','relentless'],
  ['残忍',5,['current','search'],'抽取和掷骰期间',null,3],
  ['矫健',4,['current'],'移动期间','swift'],
  ['灵活',5,['current','search'],'移动前','agile'],
  ['饥饿',7,['strike'],'抽取和掷骰期间','hungry'],
  ['反应',7,['current','strike'],'掷骰前','reactive'],
];

// 原文仅合并换行，数字/标点规范化；不以机制描述冒充英文原名。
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

const photoPaths = {
  octopus:'/opt/data/cache/documents/native-inputs/7f352b4c8d05517e4c97d56ada40c17318a649ca66ad91ea28191fd3ffcbae78/img_0640e75af15f.jpeg',
  shark:'/opt/data/cache/documents/native-inputs/d6f906103ad1b62a794d36e0d1e48b957df6162c3885d87f816c6cd2b3847c2c/img_ba49e51e9566.jpeg',
};
const mechanismLines = {
  'nimble-dodge':'334-340', 'fast-learning':'317-324', 'sharp-senses':'326-332',
  'eat-cape-rock-lobster':'351-358', 'eat-sea-snail':'360-367',
  'eat-south-african-abalone':'369-376', 'eat-red-rock-crab':'342-349',
  reactive:'1577-1589', vigilant:'1465-1472', agile:'1485-1491', daring:'1495-1506',
  hungry:'1510-1528', relentless:'1532-1543', observant:'2216-2224', swift:'1702-1711',
};

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export const CATALOG_CONTRACT = deepFreeze({
  batch:'A', kind:'static-evidence-only',
  opening:{separate:'octopus-O1-5',shuffleOtherStarters:7,draw:3,hand:4,drawPile:4,runtimeApplied:false},
  openingSources:['user-confirmation','rulebook:218-225'],
  foodUse:{numericRevealCost:'not-printed',requires:['matching-card-in-hand','matching-food-in-play','orthogonally-adjacent-octopus'],
    reveal:['octopus-if-hidden','matching-food-if-hidden'],source:'rulebook:439-451'},
});

export const CARD_CATALOG = deepFreeze([
  ['O1', ['starter','starter','starter','starter','starter','starter','starter','starter']],
  ['O2', ['hide','hide','hide','hide','learn','learn','learn','learn']],
  ['O3', ['move','move','move','move','eat','eat','eat','eat']],
  ['S1', Array(6).fill('shark-deck')],
  ['S2', Array(6).fill('shark-deck')],
  ['S3', Array(6).fill('shark-deck')],
  ['S4', Array(5).fill('shark-deck')],
].flatMap(([row, piles]) => piles.map((pile, i) => {
  const faction = row[0] === 'O' ? 'octopus' : 'shark';
  const photoPosition = `${row}-${i + 1}`;
  const face = faction === 'octopus' ? octopus[(Number(row[1]) - 1) * 8 + i] :
    shark[(Number(row[1]) - 1) * 6 + i];
  const details = faction === 'octopus' ? {
    name:face[0], revealCost:face[1] === null ? {type:'not-printed'} : {type:'printed',value:face[1]},
    mechanismId:face[2], effect:face[3],
  } : {
    name:face[0], energyCost:{type:'printed',value:face[1]},
    grantedDice:{type:face[2].length ? 'printed' : 'none',colors:face[2]},
    printedTiming:face[3] === null ? {type:'none',text:null} : {type:'printed',text:face[3]},
    mechanismId:face[4], effect:face[0] === '残忍' ?
      {type:'increase-pool-die',count:1,maxIncrease:face[5]} : sharkEffects[face[0]],
  };
  const faceIndex = faction === 'octopus' ? (Number(row[1]) - 1) * 8 + i : (Number(row[1]) - 1) * 6 + i;
  const namePending = ['O2-5','O3-2'].includes(photoPosition);
  const unknowns = [];
  if (namePending) unknowns.push({field:'name',status:'pending',reason:'中文名称字形待确认，实体ID不受影响'});
  if (details.mechanismId === null) unknowns.push({field:'mechanismId',status:'unmapped',reason:'源码没有已核实对应标识；不猜英文牌名'});
  if (details.name === '矫健') unknowns.push({field:'effect.boundaries',status:'pending',reason:'跨空格/多段水流递减重置、成长归属、额外步被堵的处理待裁定'});
  if (details.name === '多谋') unknowns.push({field:'effect.valueCompatibility',status:'pending',reason:'交换后超出目标骰可表示面值的组合待核实'});
  if (details.name === '冒险') unknowns.push({field:'effect.branchResolution',status:'pending',reason:'取骰后牌去向、无骰分支、取得敌视及立即效果顺序待核实'});
  if (details.name === '敌视') unknowns.push({field:'effect.triggerOrdering',status:'pending',reason:'立即效果与补市场及冒险交叠的精确顺序待核实'});
  const verification = {};
  for (const field of ['photoPosition','faction','starter','pile','effect','text',
    ...(faction === 'octopus' ? ['revealCost'] : ['energyCost','grantedDice','printedTiming'])]) {
    verification[field] = {status:'verified',sources:['photo','approved-spec']};
  }
  verification.name = {status:namePending ? 'pending' : 'verified',sources:['photo','approved-spec']};
  verification.mechanismId = details.mechanismId === null ? {status:'unmapped',sources:[]} :
    {status:'source-mapped',sources:[`engine/kelp-engine.js:${mechanismLines[details.mechanismId]}`]};
  if (row === 'O1') verification.starter.sources.push('user-confirmation');
  if (photoPosition === 'S4-3') verification.grantedDice.sources.push('user-confirmation');
  if (photoPosition === 'O3-7') verification.effect.sources.push('user-ruling');
  if (['O1-5','O2-6'].includes(photoPosition)) verification.effect.sources.push('user-ruling');
  if (photoPosition === 'O2-6') verification.effect.sources.push('rulebook:1137-1140');
  for (const unknown of unknowns) {
    if (!verification[unknown.field]) verification[unknown.field] = {status:unknown.status,sources:['approved-spec']};
  }
  const evidence = [
    {id:'photo',path:photoPaths[faction],position:photoPosition},
    {id:'approved-spec',path:'/opt/data/cache/scratch/kelp-card-spec-draft.md',
      locator:`L${faction === 'octopus' ? 46 + faceIndex : 14 + faceIndex}`},
  ];
  if (row === 'O1' || photoPosition === 'S4-3') evidence.push({id:'user-confirmation',locator:'用户消息1570250382846988401；批次A授权附件再次确认'});
  if (photoPosition === 'O3-7') evidence.push({id:'user-ruling',locator:'HANDOFF.md §2.7；已批准规格L88：沿用至多3，不改印刷学习3'});
  if (['O1-5','O2-6'].includes(photoPosition)) evidence.push({id:'user-ruling',locator:'HANDOFF.md §2.7；已批准规格L88：Learn 2须学满'});
  if (photoPosition === 'O2-6') evidence.push({id:'rulebook:1137-1140',path:'/opt/data/reference/kelp13.txt',locator:'L1137-L1140'});
  return { physicalId: `${faction}-${photoPosition}`, photoPosition, faction,
    starter: row === 'O1', pile, ...details,
    nameStatus:namePending ? 'pending-glyph' : 'verified',
    text:faction === 'octopus' ? octopusTexts[faceIndex] : details.name === '残忍' ?
      `将你骰池中的1个骰子点数增加最多${face[5]}。` : sharkTexts[details.name],
    evidence, verification, unknowns,
    implementationStatus:{catalog:'recorded',runtime:'not-integrated',rules:details.name === '矫健' ? 'pending-boundaries' : 'not-assessed'},
  };
})));
