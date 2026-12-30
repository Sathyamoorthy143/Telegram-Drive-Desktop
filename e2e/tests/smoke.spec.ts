import { test, expect } from '@playwright/test';

// Auth strategy: pre-seed cookies/localStorage from a manual login.
// Run: cd e2e && npm install && npx playwright install chromium

test.describe('smoke', () => {
  test.skip('login -> upload -> preview -> share -> delete', async ({ page }) => {
    // 1. Login (requires a running backend + Telegram session)
    await page.goto('/');
    // 2. Upload a small file
    // 3. Preview it
    // 4. Create a share link
    // 5. Delete the file
    await expect(page).toHaveTitle(/Telegram/);
  });
});
EOF