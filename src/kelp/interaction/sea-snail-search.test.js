import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame,applyCommand} from '../engine/kelp-engine.js';
import {createInteraction} from './interaction.js';

test('interaction reveals only real choices after starting and keeps them from shark',()=>{
 const s0=applyCommand(createGame(21),{type:'SETUP_SHARK_DEN',spaceId:'cur-0'}).state;
 const s=applyCommand(s0,{type:'SETUP_AUTO_PLACE_BLOCKS',role:'shark'}).state;s.foodTrack=['sea-snail'];const app=createInteraction(s,'octopus');
 const start=app.view().game.legalCommands.find(c=>c.type==='START_SNAIL_SEARCH'&&c.from==='draw');
 app.execute(start);
 const choices=app.view().game.legalCommands;
 assert.deepEqual(new Set(choices.map(c=>c.cardUid)),new Set(s.octopus.draw.map(c=>c.uid)));
 app.setRole('shark');assert.deepEqual(app.view().game.legalCommands,[]);
 app.setRole('octopus');app.selectCommand(choices[0]);app.confirm();
 assert.ok(app.view().game.octopus.usedFoodEffects.includes('sea-snail'));
});
