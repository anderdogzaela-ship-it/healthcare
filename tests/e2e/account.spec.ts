import { test, expect } from '@playwright/test';

// Avoid waiting for a third-party font service during local runs.
test.beforeEach(async ({ context }) => {
  await context.route('https://fonts.googleapis.com/**', route => route.abort());
});

// Explicit opt-in because these tests create accounts and health records.
test.skip(process.env.E2E_DATABASE !== '1' || !process.env.DATABASE_URL,
  'Set E2E_DATABASE=1 and DATABASE_URL for an isolated test database.');

const password = 'Str0ng-Passw0rd!';
const email = () => `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;

test('an unknown API key is rejected', async ({ request }) => {
  const response = await request.get('/api/v1/patients', {
    headers: { Authorization: 'Bearer hai_definitely_not_a_real_key' },
  });
  expect(response.status()).toBe(401);
});

test('sign up, log health data, and see it on the dashboard', async ({ page }) => {
  const address = email();

  // --- sign up -------------------------------------------------------------
  await page.goto('/signup');
  await page.getByLabel('Full name').fill('Ana Souza');
  await page.getByLabel('Email address').fill(address);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create Account' }).click();

  // --- empty dashboard -----------------------------------------------------
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });
  await expect(page.getByText(/waiting for its first entry/i)).toBeVisible();
  // The sidebar shows the real profile, created by the database trigger.
  await expect(page.getByText('Ana Souza').first()).toBeVisible();

  // --- log health data -----------------------------------------------------
  await page.goto('/health');
  await page.getByLabel('Heart Rate (bpm)').fill('68');
  await page.getByLabel('Systolic BP (mmHg)').fill('118');
  await page.getByLabel('Diastolic BP (mmHg)').fill('76');
  await page.getByLabel('Steps').fill('8200');
  await page.getByRole('button', { name: 'Headache' }).click();
  await page.getByRole('button', { name: /Save Health Log/ }).click();

  await expect(page.getByRole('heading', { name: 'Log Saved!' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/68 bpm looks healthy/)).toBeVisible();

  // --- the dashboard now shows it -----------------------------------------
  await page.goto('/dashboard');
  await expect(page.getByText(/waiting for its first entry/i)).toHaveCount(0);
  await expect(page.getByText(/^68 bpm$/)).toBeVisible();
  await expect(page.getByText('118/76')).toBeVisible();

  await page.goto('/report');
  await expect(page.getByText(/Verify your email in Settings/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send to my email' })).toHaveCount(0);
});

test('settings persist across sign-out and password sign-in', async ({ page }) => {
  const address = email();

  await page.goto('/signup');
  await page.getByLabel('Full name').fill('Team Tester');
  await page.getByLabel('Email address').fill(address);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create Account' }).click();

  await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });

  await page.goto('/settings');
  await expect(page.getByRole('button', { name: 'Verify email' })).toBeVisible();
  await page.getByLabel('Full Name').fill('Renamed Tester');
  await page.getByLabel('WhatsApp number').fill('+55 11 ' + Date.now().toString().slice(-9));
  await page.getByLabel('Daily step goal').fill('9000');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByRole('button', { name: /Saved!/ })).toBeVisible({ timeout: 20_000 });

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.locator('#login-email').fill(address);
  await page.locator('#login-password').fill(password);
  await page.locator('button[type=submit]').click();
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto('/settings');
  await expect(page.getByLabel('Full Name')).toHaveValue('Renamed Tester');
  await expect(page.getByLabel('Daily step goal')).toHaveValue('9000');
});

test('a clinic can be created and a patient added', async ({ page }) => {
  const address = email();

  await page.goto('/signup');
  await page.getByLabel('Full name').fill('Clinic Owner');
  await page.getByLabel('Email address').fill(address);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create Account' }).click();

  await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });

  await page.goto('/clinic');
  await page.getByLabel('Clinic name').fill('Clínica Teste');
  await page.getByRole('button', { name: 'Create clinic' }).click();

  await expect(page.getByRole('heading', { name: 'Clínica Teste' })).toBeVisible({ timeout: 20_000 });

  await page.getByRole('button', { name: 'Add patient' }).click();
  await page.getByLabel('Full name').fill('Paciente Um');
  await page.getByLabel('WhatsApp number').fill('+55 11 97777-6666');
  await page.getByRole('button', { name: 'Save patient' }).click();

  await expect(page.getByText('Paciente Um')).toBeVisible({ timeout: 20_000 });

  await page.goto('/settings');
  await page.getByRole('button', { name: 'Load sample data' }).click();
  await expect(page.getByText(/Added 30 days of health data and [1-9]\d* sample patients/)).toBeVisible();
  const exported = await page.request.get('/api/account/export');
  expect(exported.status()).toBe(200);
  const dataset = await exported.json();
  expect(dataset.health_logs).toHaveLength(30);
  expect(dataset.measurements.length).toBeGreaterThanOrEqual(30);
  expect(dataset.account.email).toBe(address);
});
