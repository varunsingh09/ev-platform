/** The controls in the portal and what a customer sees of them at the same moment. */
import { expect, test } from '@playwright/test';
import { APP, button, done, modal, on, phoneSize, popup, PORTAL, portalLogIn } from './shared.mjs';

const closed = (page) => expect(page.locator('.ant-modal:visible')).toHaveCount(0);
test('pause, notice, message, wallet correction, booking, charger commands, emergency stop, suspended operator, permissions', async ({ browser }) => {
  const customer = await (await browser.newContext(phoneSize)).newPage();
  const c = on(customer);
  await customer.goto(APP, { timeout: 120_000 });
  await c.field('Mobile number').fill('9811100009');
  await c.button('Send code').click();
  await c.field('Code sent to').fill(process.env.TEST_LOGIN_CODE);
  await c.button('Log in').click();
  await c.text('Tata', true).click();
  await customer.waitForTimeout(300);
  await customer.getByRole('radio').last().click();
  await c.field('Registration number').fill('KA09CT0009');
  await c.button('Save vehicle').click();
  await expect(c.text('Demo Hub MG Road')).toBeVisible();

  const root = await (await browser.newContext()).newPage();
  await portalLogIn(root, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
  await expect(root.getByText('Revenue per day')).toBeVisible();

  // wallet: the customer has nothing yet
  await root.goto(`${PORTAL}/wallets`);
  await root.locator('tr.clickable', { hasText: '9811100009' }).click();
  await button(root, 'Correct balance').click();
  await modal(root).locator('#amount').fill('300');
  await modal(root).locator('#reason').fill('Goodwill for a broken charger');
  await button(modal(root), 'Correct balance').click();
  await done(root, 'Balance corrected');
  await c.tab('Wallet');
  await expect(c.text('₹300', true)).toBeVisible();
  await expect(c.text('Correction')).toBeVisible();

  // pause and notice reach the open app without a reload
  await root.goto(`${PORTAL}/control`);
  await button(root, 'Change switches').click();
  await modal(root).locator('#chargingPaused').click();
  await modal(root).locator('#notice').fill('Charging is back at 6 pm');
  await button(modal(root), 'Save switches').click();
  await done(root, 'Switches changed');
  await expect(root.getByText('Paused: new charging')).toBeVisible();
  await c.tab('Find');
  await expect(c.text('Charging is back at 6 pm')).toBeVisible();
  await c.text('Demo Hub MG Road').click();
  await customer.getByText('CCS2').locator('visible=true').first().click();
  await expect(c.button('Start charging')).toBeDisabled();
  await closed(root);
  await button(root, 'Change switches').click();
  await modal(root).locator('#chargingPaused').click();
  await modal(root).locator('#notice').fill('');
  await button(modal(root), 'Save switches').click();
  await expect(root.getByText('Everything is running')).toBeVisible();
  await expect(c.button('Start charging')).toBeEnabled();
  await closed(root);
  await button(root, 'Write message').click();
  await modal(root).locator('#title').fill('Three new stations');
  await modal(root).locator('#body').fill('Now also in Mysuru');
  await button(modal(root), 'Send to all').click();
  await done(root, 'Message sent');

  // booking, cancelled by the operator
  await c.button('Book for later').click();
  await c.text('Tomorrow').click();
  await c.text('2:00 pm', true).click();
  await c.button('Book tomorrow at 2:00 pm').click();
  await expect(c.text('Booked tomorrow')).toBeVisible();
  const op = await (await browser.newContext()).newPage();
  await portalLogIn(op, process.env.TEST_OPERATOR_EMAIL, process.env.TEST_OPERATOR_PASSWORD);
  await expect(op.getByText('Revenue per day')).toBeVisible();
  await expect(op.locator('.ant-menu-item', { hasText: 'Control' })).toHaveCount(0);
  await op.goto(`${PORTAL}/bookings`);
  await button(op, 'Cancel booking').click();
  await modal(op).locator('#reason').fill('Cable is being replaced');
  await button(modal(op), 'Cancel booking').click();
  await done(op, 'Booking cancelled');
  await c.tab('Account');
  await c.text('Notifications', true).click();
  await expect(c.text('Cable is being replaced')).toBeVisible();
  await expect(c.text('Now also in Mysuru')).toBeVisible();

  // charger commands
  await op.goto(`${PORTAL}/stations`);
  await op.locator('tr.clickable', { hasText: 'MG Road' }).click();
  await button(op, 'Unlock cable').click();
  await button(popup(op), 'Unlock').click();
  await done(op, 'Cable unlocked');
  await button(op, 'Restart').click();
  await button(popup(op), 'Restart').click();
  await done(op, 'The charger is restarting');
  await button(op, 'Take out of service').click();
  await done(op, 'Connector out of service');
  await button(op, 'Back in service').click();
  await done(op, 'Connector back in service');

  // emergency stop while the customer charges
  await customer.goto(`${APP}/connector/DEMO-1/1`);
  await c.button('Start charging').click();
  await expect(c.text('48.0 kW')).toBeVisible();
  await button(op, 'Restart').click();
  await button(popup(op), 'Restart').click();
  await done(op, 'Somebody is charging');
  await button(op, 'Emergency stop').click();
  await modal(op).locator('#reason').fill('Smoke');
  await button(modal(op), 'Emergency stop').click();
  await expect(op.locator('.ant-modal-confirm-title', { hasText: '1 session stopped' })).toBeVisible();
  await expect(c.text('Stopped by the station')).toBeVisible();
  await button(op, 'OK').click();
  await button(op, 'Back in service').click();
  await done(op, 'Back in service');

  // operator suspended: its stations leave the app
  await root.goto(`${PORTAL}/operators`);
  const demo = root.getByRole('row', { name: /Demo Charging/ });
  await button(demo, 'Suspend').click();
  await button(popup(root), 'Suspend').click();
  await done(root, 'Operator suspended');
  await customer.goto(APP);
  await expect(c.text('No charger found here')).toBeVisible();
  await button(demo, 'Restore').click();
  await button(popup(root), 'Restore').click();
  await done(root, 'Operator restored');

  // permissions of one admin
  await root.goto(`${PORTAL}/admins`);
  const row = root.getByRole('row', { name: /operator@test.local/ });
  await button(row, 'Permissions').click();
  await modal(root).locator('input[value="charger.control"]').uncheck();
  await modal(root).locator('input[value="revenue.view"]').uncheck();
  await button(modal(root), 'Save permissions').click();
  await done(root, 'Permissions changed');
  await op.reload();
  await expect(op.locator('.ant-menu-item', { hasText: 'Stations' })).toBeVisible();
  await expect(op.locator('.ant-menu-item', { hasText: 'Dashboard' })).toHaveCount(0);
  await expect(button(op, 'Set price')).toBeVisible();
  await expect(button(op, 'Emergency stop')).toHaveCount(0);
  await closed(root);
  await button(row, 'Permissions').click();
  await modal(root).locator('input[value="charger.control"]').check();
  await modal(root).locator('input[value="revenue.view"]').check();
  await button(modal(root), 'Save permissions').click();
  await expect(root.locator('.ant-modal:visible')).toHaveCount(0);
});
