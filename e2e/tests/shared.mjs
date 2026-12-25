import { expect } from '@playwright/test';
process.loadEnvFile('../.env.example');
export const APP = 'http://localhost:8181';
export const PORTAL = 'http://localhost:5274';
export const phoneSize = { viewport: { width: 390, height: 844 }, hasTouch: true };
export const on = (page) => ({
  button: (name) => page.locator(`[role=button][aria-label="${name}"]:visible`).last(),
  text: (t, exact = false) => page.getByText(t, { exact }).locator('visible=true').last(),
  field: (label) => page.getByLabel(label).locator('visible=true').last(),
  tab: (name) => page.getByRole('tab', { name }).or(page.getByRole('link', { name })).locator('visible=true').last().click(),
});
export async function portalLogIn(page, email, password) {
  await page.goto(PORTAL);
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(password);
  await page.locator('button[type=submit]').click();
}
export const button = (root, name) => root.getByRole('button').filter({ hasText: new RegExp(`^${name}$`) }).first(); // by visible text: a loading icon changes the name
export const modal = (page) => page.locator('.ant-modal:visible').last();
export const popup = (page) => page.locator('.ant-popover:visible').last();
export const done = (page, text) => expect(page.locator('.ant-message', { hasText: text }).last()).toBeVisible();
