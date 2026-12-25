import { chromium } from "playwright-core";
import { mkdir } from "node:fs/promises";

const BASE = process.env.VERIFY_BASE_URL || "http://localhost:3100";
await mkdir("verification", { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--no-sandbox", "--disable-gpu"],
});
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  locale: "es-CO",
  timezoneId: "America/Bogota",
});
const page = await context.newPage();
page.on("pageerror", (error) => console.log("PAGEERROR", error.message));
try {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.screenshot({ path: "verification/18-mobile-login.png" });
  await page.getByRole("button", { name: /Dueño \/ Administrador/ }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.getByText(/Hola, /).waitFor({ timeout: 20000 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: "verification/19-mobile-dashboard.png" });
  await page.goto(`${BASE}/pos`, { waitUntil: "networkidle" });
  await page.getByText("Punto de venta").first().waitFor();
  await page.waitForTimeout(700);
  await page.screenshot({ path: "verification/20-mobile-pos.png" });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  console.log("mobile POS horizontal overflow px:", overflow);
  const card = page.locator("article", { hasText: "Concentrado Engorde 40 kg" }).first();
  await card.getByRole("button", { name: /Bulto 40 kg/ }).click();
  await page.getByRole("dialog").waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({ path: "verification/21-mobile-picker.png" });
  const add = page.getByRole("dialog").getByRole("button", { name: /^Agregar ·/ });
  await page.waitForFunction(() => {
    const node = Array.from(document.querySelectorAll('[role="dialog"] button')).find((button) =>
      button.textContent?.trim().startsWith("Agregar"),
    );
    return Boolean(node && !node.disabled);
  });
  await add.click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await page.getByRole("button", { name: /Ver carrito/ }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: "verification/22-mobile-cart.png" });
  console.log("mobile flow ok");
} catch (error) {
  console.log("MOBILE FLOW ERROR:", error.message);
  await page.screenshot({ path: "verification/99-mobile-failure.png" }).catch(() => undefined);
} finally {
  await browser.close();
}
