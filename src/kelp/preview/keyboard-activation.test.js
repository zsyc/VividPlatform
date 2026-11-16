import test from 'node:test';
import assert from 'node:assert/strict';
import { bindKeyboardActivation } from './keyboard-activation.js';

function keyboardListener(activate) {
  let listener;
  const element = { addEventListener(type, callback) { if (type === 'keydown') listener = callback; } };
  bindKeyboardActivation(element, activate);
  return (event) => listener(event);
}

test('版图目标通过 Enter 或 Space 可键盘激活并阻止页面滚动', () => {
  let activated = 0;
  let prevented = 0;
  const dispatch = keyboardListener(() => { activated += 1; });
  for (const key of ['Enter', ' ']) {
    dispatch({ key, repeat: false, preventDefault() { prevented += 1; } });
  }
  assert.equal(activated, 2);
  assert.equal(prevented, 2);
});

test('其他按键与长按重复事件不会触发版图目标', () => {
  let activated = 0;
  const dispatch = keyboardListener(() => { activated += 1; });
  dispatch({ key: 'Tab', repeat: false, preventDefault() { throw new Error('不应阻止 Tab'); } });
  dispatch({ key: 'Enter', repeat: true, preventDefault() { throw new Error('重复事件不应提交'); } });
  assert.equal(activated, 0);
});
