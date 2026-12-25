/** The customer app in a phone-sized browser. Map, camera, Razorpay and the keychain need a real phone and are not covered. */
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { APP, on, phoneSize } from './shared.mjs';

const CODE = process.env.TEST_LOGIN_CODE;
async function logIn(page, phone, brand, registration) {
  const { button, text, field } = on(page);
  page.on('dialog', (d) => d.accept());
  await page.goto(APP, { timeout: 120_000 });
  await field('Mobile number').fill(phone);
  await button('Send code').click();
  await field('Code sent to').fill('000000');
  await button('Log in').click();
  await expect(text('Wrong or expired code')).toBeVisible();
  await field('Code sent to').fill(CODE);
  await button('Log in').click();
  await text(brand, true).click();
  await page.waitForTimeout(300);
  await page.getByRole('radio').last().click();
  await field('Registration number').fill(registration);
  await button('Save vehicle').click();
  await expect(field('Find a charger')).toBeVisible();
}

test('find, pay, charge live, stop, invoice, rate, refund, support', async ({ browser }) => {
  const page = await (await browser.newContext({ ...phoneSize, permissions: ['geolocation'], geolocation: { latitude: 12.975, longitude: 77.606 } })).newPage();
  const { button, text, field } = on(page);
  await logIn(page, '9811100001', 'Tata', 'KA01MB4455');
  await text('Demo Hub MG Road').click();
  await button('Save').click();
  await expect(button('Saved')).toBeVisible();
  await page.getByText('CCS2').locator('visible=true').first().click();
  await button('Start charging').click();
  await button('Add money').click(); // empty wallet
  await button('Add ₹500').click();
  await expect(text('₹500', true)).toBeVisible();
  await button('Start charging').click();
  await expect(text('48.0 kW')).toBeVisible();
  await expect(text(/^0\.[1-9]/)).toBeVisible(); // more than ₹1, the least that can be refunded
  await button('Stop charging').click();
  const download = page.waitForEvent('download');
  await button('Open invoice').click();
  expect(readFileSync(await (await download).path()).subarray(0, 5).toString()).toBe('%PDF-');
  await page.getByRole('radio', { name: '4', exact: true }).click();
  await button('Send rating').click();
  await expect(text('Thank you')).toBeVisible();
  await button('Ask for a refund').click();
  await field('Why?').fill('Slow');
  await button('Ask for refund').click();
  await expect(text('Requested')).toBeVisible();
  await button('Contact support').click();
  await field('Subject').fill('Light broken');
  await field('What happened?').fill('It is dark at night');
  await button('Send').click();
  await field('Reply').fill('Near gate 2');
  await button('Send').click();
  await expect(text('Near gate 2', true)).toBeVisible();
});

test('estimate, promo code, filters, waiting for a free charger, station report, insights', async ({ browser }) => {
  const [first, second] = await Promise.all([1, 2].map(async () => (await browser.newContext(phoneSize)).newPage()));
  const a = on(first);
  await logIn(first, '9811100003', 'Tata', 'KA01EV0003');
  await a.tab('Wallet');
  await a.button('Use a promo code').click();
  await a.field('Promo code').fill('nosuch1');
  await a.button('Use code').click();
  await expect(a.text('This code is not valid')).toBeVisible();
  await a.field('Promo code').fill('welcome100');
  await a.button('Use code').click();
  await expect(a.text('₹100 was added')).toBeVisible();
  await a.button('Use a promo code').click();
  await a.field('Promo code').fill('WELCOME100');
  await a.button('Use code').click();
  await expect(a.text('already used')).toBeVisible();

  await a.tab('Find');
  await a.button('Sort and more filters').click();
  await a.text('Cheapest', true).click();
  await a.text('Wifi', true).click();
  await expect(a.text('No charger found here')).toBeVisible();
  await a.button('Show all').click();
  await a.text('Demo Hub Connaught Place').click();
  await expect(a.text('11 pm to 6 am')).toBeVisible();
  await first.getByText('CCS2').locator('visible=true').first().click();
  await expect(a.text(/^About$/)).toBeVisible();
  await expect(a.text(/^about \d+ km$/)).toBeVisible();
  const before = await a.text(/(min|h), ₹/).textContent() ?? '';
  await a.text('100%', true).click();
  await expect(a.text(/(min|h), ₹/).or(a.text(/\d+ h \d+ min, ₹/))).not.toHaveText(before);
  await a.button('Start charging').click();
  await expect(a.text('48.0 kW')).toBeVisible();

  const b = on(second);
  await logIn(second, '9811100004', 'Tata', 'KA01EV0004');
  await b.tab('Find');
  await b.text('Demo Hub Connaught Place').click();
  // a Type 2 plug is still free there and fits, so the app does not offer to wait
  await expect(b.text('Report a problem here')).toBeVisible();
  await expect(b.button('Tell me when free')).toBeHidden();
  await b.button('Report a problem here').click();
  await b.text('Blocked by a parked car', true).click();
  await b.field('What happened?').fill('Bay 2 since this morning');
  await b.button('Send').click();
  await expect(b.text('Bay 2 since this morning')).toBeVisible();

  await a.button('Stop charging').click();
  await expect(a.button('Open invoice')).toBeVisible();
  await first.goto(APP);
  await a.tab('Account');
  await a.text('Energy and costs').click();
  await expect(a.text('1 time,')).toBeVisible();
});

test('search, booking, profile, vehicles, QR link, no connection, log out', async ({ browser }) => {
  const context = await browser.newContext(phoneSize);
  const page = await context.newPage();
  const { button, text, field, tab } = on(page);
  await logIn(page, '9811100002', 'Kia', 'mh 12 ab 9 876');
  await expect(text('Allow location')).toBeVisible();
  await field('Find a charger').fill('Atlantis');
  await expect(text('No charger found for')).toBeVisible();
  await field('Find a charger').fill('560034');
  await text('Demo Hub Koramangala').click();
  await page.getByText('CCS2').locator('visible=true').first().click();
  await expect(text('MH12AB9876')).toBeVisible();

  await button('Book for later').click();
  await text('Tomorrow').click();
  await text('9:30 am', true).click();
  await button('Book tomorrow at 9:30 am').click();
  await expect(text('Booked tomorrow')).toBeVisible();
  await button('Go to connector').click();
  await button('Book for later').click();
  await text('Tomorrow').click();
  await expect(text('10:30 am', true)).toBeVisible();
  await expect(page.getByText('9:30 am', { exact: true }).locator('visible=true')).toHaveCount(0);
  await page.goto(APP); // the login survives a restart
  await tab('Activity');
  await button('Cancel booking').click();
  await expect(button('Cancel booking')).toBeHidden();

  await tab('Account');
  await text('Profile and GSTIN').click();
  await field('Name').fill('Asha Rao');
  await field('GSTIN').fill('123');
  await expect(text('This is not a valid GSTIN')).toBeVisible();
  await field('GSTIN').fill('27AAPFU0939F1ZV');
  await button('Save changes').click();
  await expect(text('Asha Rao')).toBeVisible();
  await text('Vehicles', true).click();
  await button('Add vehicle').click();
  await text('MG', true).click();
  await page.waitForTimeout(300);
  await page.getByRole('radio').last().click();
  await field('Registration number').fill('DL01XY1111');
  await button('Save vehicle').click();
  await button('Remove').click();
  await expect(button('Remove')).toBeHidden();

  await page.goto(`${APP}/connector/NOPE/1`);
  await expect(text('No charger with this code')).toBeVisible();
  await page.goto(APP);
  await tab('Wallet');
  await button('Add money').click();
  await field('Amount in rupees').fill('50');
  await expect(text('Enter ₹100 to ₹20,000')).toBeVisible();
  await field('Amount in rupees').fill('300');
  await button('Add ₹300').click();
  await expect(text('Money added')).toBeVisible();

  await page.goto(`${APP}/connector/DEMO-2/1`);
  await expect(button('Start charging')).toBeEnabled();
  await context.setOffline(true);
  await button('Start charging').click();
  await expect(text('No connection')).toBeVisible();
  await context.setOffline(false);
  await page.waitForTimeout(3000);
  await expect(button('Start charging'), 'must not start by itself once the connection is back').toBeVisible();
  await button('Start charging').click();
  await expect(text('48.0 kW')).toBeVisible();
  await context.setOffline(true);
  await expect(text('Charging continues at the station')).toBeVisible({ timeout: 60_000 });
  await context.setOffline(false);
  await expect(text('Charging continues at the station')).toBeHidden({ timeout: 60_000 });
  await page.goto(APP);
  await text('Charging at').click();
  await button('Stop charging').click();
  await expect(button('Open invoice')).toBeVisible();

  await page.goto(APP);
  await tab('Account');
  await button('Log out').click();
  await expect(field('Mobile number')).toBeVisible();
  await page.reload();
  await expect(field('Mobile number')).toBeVisible();
});
