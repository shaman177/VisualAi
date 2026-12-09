import { expect, test } from "@playwright/test";

test("PlantGuard happy path: Admin creates plant, asset & rule, injects fault -> Technician repairs & submits QA -> Approver closes", async ({
  page,
}) => {
  const uniqueSuffix = String(Date.now()).slice(-5);
  const plantName = `E2E Plant ${uniqueSuffix}`;
  const plantCode = `E2E-${uniqueSuffix}`;
  const assetName = `E2E Pump ${uniqueSuffix}`;
  const assetTag = `E2E-PMP-${uniqueSuffix}`;
  const ruleName = `E2E Overheat ${uniqueSuffix}`;

  // 1. Admin logs in
  await page.goto("/login");
  await page.fill("#login-email", "admin@plantguard.io");
  await page.fill("#login-password", "Admin123!");
  await page.click('button[type="submit"]');
  await expect(page.getByRole("heading", { name: /Command center/i })).toBeVisible();

  // 2. Create Plant
  await page.goto("/plants");
  await page.getByRole("button", { name: /Add plant/i }).click();
  await page.fill("#plant-name", plantName);
  await page.fill("#plant-code", plantCode);
  await page.getByRole("dialog").getByRole("button", { name: /Add plant|Save plant/i }).click();
  await expect(page.getByText(plantName)).toBeVisible();

  // 3. Create Asset on Main plant (so seeded Tech & Approver on Main plant can act on it!)
  await page.goto("/assets/new");
  // Step 1: choose CHLF(T)12-20 asset type
  await page.getByText("CHLF(T)12-20").first().click();
  await page.getByRole("button", { name: /Next: Plant/i }).click();

  // Step 2: plant -> select Main plant
  const plantSelect = page.locator("#wizard-plant-select");
  const mainOpt = await plantSelect.locator("option", { hasText: "Main plant" }).first().getAttribute("value");
  if (mainOpt) {
    await plantSelect.selectOption(mainOpt);
  }
  await page.getByRole("button", { name: /Next: Details and review/i }).click();

  // Step 3: asset name & tag -> Create asset
  await page.fill("#asset-name", assetName);
  await page.fill("#asset-tag", assetTag);
  await page.getByRole("button", { name: /Create asset/i }).click();

  // Should land on /assets/:id
  await expect(page).toHaveURL(/\/assets\/\d+/);
  const assetUrl = page.url();
  const assetIdMatch = assetUrl.match(/\/assets\/(\d+)/);
  expect(assetIdMatch).not.toBeNull();
  const createdAssetId = assetIdMatch![1];

  // 4. Create Emergency rule on Electric Motor
  await page.goto(`/rules/new?assetId=${createdAssetId}`);
  const partSelect = page.locator("#rb-part");
  const motorOpt = await partSelect.locator("option", { hasText: "Electric Motor" }).first().getAttribute("value");
  if (motorOpt) {
    await partSelect.selectOption(motorOpt);
  }
  await page.fill("#cond-val-0", "85");
  await page.locator('input[name="response"][value="emergency"]').check();
  await page.fill("#rb-name", ruleName);
  await page.getByRole("button", { name: /Save rule/i }).click();
  await expect(page).toHaveURL(new RegExp(`/assets/${createdAssetId}`));

  // 5. Inject Fault from Simulation Bar on Asset Detail page
  await page.getByRole("button", { name: /Inject Fault/i }).click();
  await expect(page.getByText(/Fault injected:/i)).toBeVisible();

  // 6. Ask scoped AI Copilot on Asset Detail page
  await page.getByLabel("Ask PlantGuard AI Copilot").fill("What is fault E-401 bearing temp limit?");
  await page.getByRole("button", { name: /^Ask$/i }).click();
  await expect(page.getByText(/SKF-6205-2Z|E-401/i).first()).toBeVisible({ timeout: 15000 });

  // 7. Sign out Admin -> Sign in Technician
  await page.getByLabel("Account menu").click();
  await page.getByText("Sign out").click();
  await expect(page).toHaveURL(/\/login/);

  await page.fill("#login-email", "tech@plantguard.io");
  await page.fill("#login-password", "Tech123!");
  await page.click('button[type="submit"]');
  await expect(page).toHaveURL(/\/technician/);
  await expect(page.getByText(ruleName).first()).toBeVisible();

  // Open our newly created Emergency work order if not auto-selected
  await page.getByText(ruleName).first().click();
  const startBtn = page.getByRole("button", { name: /Start Repair/i });
  if (await startBtn.isVisible()) {
    await startBtn.click();
    await expect(page.getByText(/Started repair/i)).toBeVisible();
  }

  // Submit repair notes for QA
  await page.fill("#repair-notes", `E2E replaced drive bearing SKF-6205-2Z for ${assetTag}.`);
  await page.getByRole("button", { name: /Submit for QA Sign-off/i }).click();
  await expect(page.getByText(/Submitted for Approver QA/i).first()).toBeVisible();

  // 8. Sign out Technician -> Sign in Approver
  await page.getByLabel("Account menu").click();
  await page.getByText("Sign out").click();
  await expect(page).toHaveURL(/\/login/);

  await page.fill("#login-email", "approver@plantguard.io");
  await page.fill("#login-password", "Approver123!");
  await page.click('button[type="submit"]');
  await expect(page).toHaveURL(/\/approver/);
  await expect(page.getByText(ruleName).first()).toBeVisible();

  // Approve & Close the QA submission card matching ruleName
  const qaCard = page.locator("div.panel", { hasText: ruleName }).filter({
    has: page.getByRole("button", { name: /Approve & Close/i }),
  }).first();
  await qaCard.getByRole("button", { name: /Approve & Close/i }).click();
  await expect(page.getByText(/Closed work order/i)).toBeVisible();
});
