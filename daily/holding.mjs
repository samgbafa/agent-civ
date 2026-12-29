/** WebKit's driver can tap but not hold, so these are the events that a finger sends. path: where it goes after the long press */
export async function hold(page, link, path = []) {
  const { x, y, width, height } = await link.boundingBox(), from = [x + width / 2, y + height / 2];
  const send = (type, at) => link.evaluate((el, [type, [x, y]]) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 9, pointerType: 'touch', clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0 })), [type, at]);
  await send('pointerdown', from);
  await page.waitForTimeout(550);
  for (const at of path) await send('pointermove', at);
  await send('pointerup', path.at(-1) ?? from);
}
