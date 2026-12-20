// End-to-end check against `wrangler dev` with DEMO_MODE=true and a fresh local database.
// Uses a virtual passkey authenticator, so the real WebAuthn ceremonies run.
//   BASE=http://localhost:8787 SETUP_CODE=... node test/e2e.cjs [screenshot-dir]
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

const BASE = process.env.BASE || 'http://localhost:8787';
const CODE = process.env.SETUP_CODE || 'test-setup-code';
const SHOTS = process.argv[2] || null;

async function withAuthenticator(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
}

const errors = [];
function watch(page, who) {
  page.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|favicon|net::ERR|Failed to load resource/.test(m.text())) errors.push(`${who}: ${m.text()}`); });
}
async function shot(page, name) { if (SHOTS) await page.waitForTimeout(900), await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); }
const step = (s) => console.log(`• ${s}`);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  watch(page, 'owner');
  await withAuthenticator(page);

  step('First-time setup with the setup code and a passkey');
  await page.goto(BASE);
  await page.getByRole('heading', { name: 'Set up your home.' }).waitFor();
  await shot(page, '01-setup');
  await page.getByLabel('Setup code').fill('wrong-code');
  await page.getByLabel('Your name').fill('Alex');
  await page.getByLabel('Home name').fill('Maple House');
  await page.getByRole('button', { name: /Create passkey/ }).click();
  await page.getByText('That setup code is not correct.').waitFor();
  await page.getByLabel('Setup code').fill(CODE);
  await page.getByRole('button', { name: /Create passkey/ }).click();
  await page.getByText('No devices yet.').waitFor();

  step('Connect the sample home');
  await page.goto(`${BASE}/settings`);
  await page.locator('[data-action="connect"][data-id="demo"]').click();
  await page.getByText('Connected', { exact: true }).first().waitFor();
  await page.goto(BASE);
  await page.locator('.attn').first().waitFor();
  const attention = await page.locator('.attn .attn-title').allTextContents();
  console.log('  attention:', attention.join(' | '));
  assert(attention.some((t) => /Back door unlocked for \d+ min/.test(t)), 'unlocked back door is flagged with a verified duration');
  assert(attention.some((t) => /Hallway light is offline/.test(t)), 'offline device is flagged');
  assert(attention.some((t) => /battery at 12%/.test(t)), 'low battery is flagged');
  assert(attention.some((t) => /Bedroom window is open while heating/.test(t)), 'open window while heating is flagged');
  assert(!(await page.getByText(/armed|disarmed/i).count()), 'never claims an alarm state');
  await page.getByText('Sample data — not your real home').waitFor();
  await shot(page, '02-home');

  step('Lock the back door from the attention card: pending, then confirmed by reading the device back');
  await page.locator('.attn', { hasText: 'Back door' }).getByRole('button', { name: 'Lock', exact: true }).click();
  await page.waitForFunction(() => ![...document.querySelectorAll('.attn-title')].some((e) => e.textContent.includes('Back door')), null, { timeout: 20000 });
  await page.goto(`${BASE}/security`);
  await page.locator('.row', { hasText: 'Back door' }).getByText('Locked', { exact: true }).waitFor();
  await shot(page, '03-security');

  step('Hold to unlock asks for a passkey, then confirms');
  const hold = page.getByRole('button', { name: 'Hold to unlock Front door' });
  const box = await hold.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1200);
  await page.mouse.up();
  await page.locator('.row', { hasText: 'Front door' }).getByText(/Unlocking…|Unlocked/).first().waitFor();
  await page.locator('.row', { hasText: 'Front door' }).getByText('Unlocked', { exact: true }).waitFor({ timeout: 20000 });
  await page.locator('.row', { hasText: 'Front door' }).getByRole('button', { name: 'Lock', exact: true }).click();
  await page.locator('.row', { hasText: 'Front door' }).getByText('Locked', { exact: true }).waitFor({ timeout: 20000 });

  step('Unlock without a passkey check is refused by the server');
  const r = await page.evaluate(async () => (await fetch('/api/devices/demo%3Afront-lock/commands', { method: 'POST', headers: { 'X-Home-OS': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'unlock' }) })).status);
  assert.equal(r, 401);
  const csrf = await page.evaluate(async () => (await fetch('/api/devices/demo%3Afront-lock/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'lock' }) })).status);
  assert.equal(csrf, 403, 'requests without the app header are refused');
  const unsupported = await page.evaluate(async () => (await fetch('/api/devices/demo%3Aporch-light/commands', { method: 'POST', headers: { 'X-Home-OS': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'setLevel', value: 40 }) })).status);
  assert.equal(unsupported, 400, 'commands a device does not support are refused');

  step('Lighting: toggle and confirm');
  await page.goto(`${BASE}/lighting`);
  const lamp = page.locator('.light', { hasText: 'Bedside lamp' });
  await lamp.getByRole('switch').click();
  await lamp.getByText(/Turning on…/).waitFor();
  await page.waitForFunction(() => document.querySelector('.light:has(.row-title)') && [...document.querySelectorAll('.light')].find((e) => e.textContent.includes('Bedside lamp'))?.querySelector('[role=switch]')?.getAttribute('aria-checked') === 'true', null, { timeout: 20000 });
  await shot(page, '04-lighting');
  const offline = page.locator('.light', { hasText: 'Hallway light' });
  assert(await offline.getByRole('switch').isDisabled(), 'offline light cannot be toggled');

  step('Climate: raise the heat setpoint');
  await page.goto(`${BASE}/climate`);
  await page.locator('.dial-temp').waitFor();
  const before = await page.locator('.sp-num').first().textContent();
  await page.getByRole('button', { name: 'Raise heat setpoint' }).click();
  await page.getByText('Will send…').waitFor();
  await page.waitForFunction((b) => { const n = document.querySelector('.sp-num'); const cap = document.querySelector('.sp-cap'); return n && n.textContent !== b && cap && cap.textContent === 'Heat to'; }, before, { timeout: 25000 });
  await shot(page, '05-climate');

  step('Cameras: sample cameras say live view is unavailable');
  await page.goto(`${BASE}/cameras`);
  await page.getByText('Recent events').waitFor();
  await page.locator('.cam', { hasText: 'Front doorbell' }).click();
  await page.getByText('Live view is not available with sample data.').first().waitFor();
  await page.keyboard.press('Escape');
  await shot(page, '06-cameras');

  step('Activity: timeline and patterns from 9 days of sample history');
  await page.goto(`${BASE}/activity`);
  await page.getByText('Patterns').waitFor();
  const insights = await page.locator('.insight-title').allTextContents();
  console.log('  insights:', insights.join(' | '));
  assert(insights.length >= 2, 'patterns appear');
  await page.getByRole('button', { name: 'Access' }).click();
  await page.locator('.event.access').first().waitFor();
  await shot(page, '07-activity');

  step('Automations: create from a pattern, refuse unlock in a routine');
  const create = page.getByRole('button', { name: /Create routine/ }).first();
  await page.getByRole('button', { name: 'All' }).click();
  await create.click();
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Routine saved.').waitFor();
  await page.waitForURL('**/automations');
  const bad = await page.evaluate(async () => (await fetch('/api/routines', { method: 'POST', headers: { 'X-Home-OS': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'x', trigger: { type: 'manual' }, actions: [{ deviceId: 'demo:front-lock', command: 'unlock' }] }) })).json());
  assert.match(bad.error, /never|can’t unlock/i);
  await page.getByRole('button', { name: /New routine/ }).click();
  await page.getByLabel('Name').fill('Good night');
  await page.locator('[data-input="action-device"]').selectOption('demo:back-lock');
  await page.locator('[data-input="action-command"]').selectOption('lock');
  await page.getByRole('button', { name: 'Add action' }).click();
  await page.locator('[data-input="action-device"]').nth(1).selectOption('demo:living-lamp');
  await page.locator('[data-input="action-command"]').nth(1).selectOption('off');
  await page.getByRole('switch', { name: 'Show as a scene' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Routine saved.').waitFor();
  await shot(page, '08-automations');
  await page.goto(BASE);
  await page.locator('.scene', { hasText: 'Good night' }).click();
  await page.getByText(/Sent\. Each device confirms/).waitFor();

  step('Invite a guest; the guest joins with their own passkey and sees a reduced home');
  await page.goto(`${BASE}/settings`);
  await page.getByRole('button', { name: 'Invite' }).click();
  await page.getByLabel('Name').fill('Sam');
  await page.getByLabel('Role').selectOption('guest');
  await page.getByRole('button', { name: 'Create invitation link' }).click();
  const link = await page.getByLabel('Invitation link').inputValue();
  assert.match(link, /\/join#/);
  await page.keyboard.press('Escape');
  await shot(page, '09-settings');

  const gctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const guest = await gctx.newPage();
  watch(guest, 'guest');
  await withAuthenticator(guest);
  await guest.goto(link);
  await guest.getByRole('heading', { name: 'Join Maple House.' }).waitFor();
  await guest.getByRole('button', { name: 'Create passkey and join' }).click();
  await guest.locator('.space', { hasText: 'Lighting' }).waitFor();
  assert.equal(await guest.locator('.tab', { hasText: 'Cameras' }).count(), 0, 'guests have no cameras tab');
  const g = await guest.evaluate(async () => (await fetch('/api/devices/demo%3Afront-lock/commands', { method: 'POST', headers: { 'X-Home-OS': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'lock' }) })).status);
  assert.equal(g, 403, 'guests cannot use locks');
  const reuse = await guest.evaluate(async (token) => (await fetch('/api/join/check', { method: 'POST', headers: { 'X-Home-OS': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })).status, link.split('#')[1]);
  assert.equal(reuse, 410, 'invite links work once');
  await gctx.close();

  step('Sign out and sign back in with the passkey');
  await page.goto(`${BASE}/settings`);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('heading', { name: 'Welcome home.' }).waitFor();
  await page.getByRole('button', { name: /Sign in with passkey/ }).click();
  await page.locator('.attn').first().waitFor();

  step('Desktop layout');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(BASE);
  await page.locator('.rail').waitFor();
  await shot(page, '10-desktop-home');
  await page.goto(`${BASE}/lighting`);
  await shot(page, '11-desktop-lighting');

  await browser.close();
  if (errors.length) { console.error('Console errors:\n' + errors.join('\n')); process.exit(1); }
  console.log('All end-to-end checks passed.');
})().catch((err) => { console.error(err); if (errors.length) console.error(errors.join('\n')); process.exit(1); });
