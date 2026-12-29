import { test, expect } from "@playwright/test";
import { loginAsAdmin } from "./helpers/auth";

test("unauthenticated visitor is redirected to /login", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText("MSHub")).toBeVisible();
});

test("the F1 overview lives on the home page while other series are hidden", async ({ page }) => {
  await loginAsAdmin(page);

  await page.goto("/f1");

  await page.waitForURL("/");
  await expect(page.getByRole("link", { name: "Standings" })).toBeVisible();
});
