export function bindKeyboardActivation(element, activate) {
  element.addEventListener('keydown', (event) => {
    if (event.repeat) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    activate(event);
  });
}
