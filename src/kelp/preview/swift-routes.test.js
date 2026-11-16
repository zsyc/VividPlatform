import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame} from '../engine/kelp-engine.js';
import {createInteraction} from '../interaction/interaction.js';
import {describeMove, selectMoveTarget} from './swift-routes.js';

test('路线显示完整路径、抵达朝向和 Swift 卡身份，并选择指定卡',()=>{
 const s=createGame(17);s.phase='shark-move';s.activeRole='shark';s.shark.position={space:0,facing:'center',incoming:null};
 s.shark.cards=[{id:'swift-A',cardId:'swift',used:false},{id:'swift-B',cardId:'swift',used:false}];
 const app=createInteraction(s,'shark'),vm=app.view();
 const a=vm.moveTargets.find(t=>t.swiftCardId==='swift-A');
 const b=vm.moveTargets.find(t=>t.swiftCardId==='swift-B'&&JSON.stringify(t.path)===JSON.stringify(a.path));
 assert.ok(a&&b);
 const ca=vm.game.legalCommands.find(c=>c.swiftCardId==='swift-A'&&JSON.stringify(c.path)===JSON.stringify(a.path));
 const cb=vm.game.legalCommands.find(c=>c.swiftCardId==='swift-B'&&JSON.stringify(c.path)===JSON.stringify(a.path));
 const da=describeMove(ca,vm.game,a.arrivalHeading),db=describeMove(cb,vm.game,b.arrivalHeading);
 assert.notEqual(da,db);assert.match(db,/swift-B/);assert.match(db,/朝/);
 for(const edge of cb.path)assert.ok(db.includes(edge),'完整路径须可区分');
 selectMoveTarget(app,b);app.confirm();
 assert.equal(app.view().game.shark.cards.find(c=>c.id==='swift-B').used,true);
 assert.equal(app.view().game.shark.cards.find(c=>c.id==='swift-A').used,false);
});
