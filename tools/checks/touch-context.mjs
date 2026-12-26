import assert from 'node:assert/strict';

// Inspect the rendered overlay, including hidden ancestors (movies and dialogs).
function renderedControls() {
  return [...document.querySelectorAll('#stick, #touch button, #skip')]
    .filter(el => el.checkVisibility())
    .map(el => {
      const {width,height} = el.getBoundingClientRect();
      return {id:el.id, width, height, dialogue:el.matches('#player:not(.cinematic) #skip'), radius:getComputedStyle(el).borderTopLeftRadius};
    });
}

export async function expectTouchContext(page, label, expected) {
  const ids = expected.slice().sort(), until = Date.now() + 2500;
  let controls, actual;
  do {
    controls = await page.evaluate(renderedControls);
    // Spoken reminders can start and finish independently of the game's
    // controls. Still check their geometry and require Skip when requested.
    actual = controls.filter(c => !c.dialogue || ids.includes('skip')).map(c => c.id).sort();
    if (JSON.stringify(actual) === JSON.stringify(ids)) break;
    await page.waitForTimeout(40);
  } while (Date.now() < until);
  assert.deepEqual(actual, ids, label + ' touch controls');
  for (const {id,width,height,radius} of controls) {
    assert.ok(width >= 44 && Math.abs(width-height) <= 1 && radius === '50%',
      label + ' needs a round touch target for ' + id + ', got ' + [width,height,radius].join(' / '));
  }
  return actual;
}
