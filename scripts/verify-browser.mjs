import { chromium } from "playwright-core";
import { mkdir } from "node:fs/promises";

const BASE = process.env.VERIFY_BASE_URL || "http://localhost:3100";
const SHOTS = "verification";
await mkdir(SHOTS, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--no-sandbox", "--disable-gpu"],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  locale: "es-CO",
  timezoneId: "America/Bogota",
  acceptDownloads: true,
});
const page = await context.newPage();
const pageErrors = [];
const consoleErrors = [];
page.on("pageerror", (error) => pageErrors.push(`PAGEERROR: ${error.message}`));
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(`CONSOLE: ${message.text().slice(0, 400)}`);
});

const log = (...args) => console.log(...args);
const shot = async (name) => {
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });
  log("screenshot", name);
};
const waitEnabled = async (locator, timeout = 10000) => {
  await page.waitForFunction(
    (selector) => {
      const node = document.querySelector(selector);
      return node && !node.disabled;
    },
    await locator.evaluate((el) => {
      if (!el.id) el.id = `pw-${Math.random().toString(36).slice(2)}`;
      return `#${el.id}`;
    }),
    { timeout },
  );
};

try {
  log("1) login page");
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /Dueño \/ Administrador/ }).waitFor({ timeout: 20000 });
  await shot("01-login");
  await page.getByRole("button", { name: /Dueño \/ Administrador/ }).click();
  await page.waitForURL((url) => url.pathname === "/", { timeout: 20000 });
  await page.getByText(/Hola, /).waitFor({ timeout: 20000 });
  await page.waitForTimeout(1000);
  await shot("02-dashboard");
  log("dashboard loaded");

  log("2) POS mixed sale");
  await page.getByRole("link", { name: /Vender ahora/ }).click();
  await page.waitForURL((url) => url.pathname === "/pos", { timeout: 20000 });
  await page.getByText("Punto de venta").first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(700);
  await shot("03-pos");

  const productCard = page.locator("article", { hasText: "Concentrado Engorde 40 kg" }).first();
  await productCard.getByRole("button", { name: /Bulto 40 kg/ }).click();
  await page.getByRole("dialog").waitFor();
  const addSack = page.getByRole("dialog").getByRole("button", { name: /^Agregar ·/ });
  await waitEnabled(addSack);
  log("picker first item:", await page.getByRole("dialog").innerText().then((t) => t.slice(0, 260)));
  await addSack.click();
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: 10000 });

  await productCard.getByRole("button", { name: /Granel kg/ }).first().click();
  await page.getByRole("dialog").waitFor();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Borrar" }).click();
  await dialog.getByRole("button", { name: "3", exact: true }).click();
  await dialog.getByRole("button", { name: "Punto decimal" }).click();
  await dialog.getByRole("button", { name: "5", exact: true }).click();
  const addBulk = dialog.getByRole("button", { name: /^Agregar ·/ });
  await waitEnabled(addBulk);
  log("picker bulk:", await dialog.innerText().then((t) => t.slice(0, 300)));
  await addBulk.click();
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: 10000 });

  await page.waitForFunction(() => {
    const buttons = Array.from(document.querySelectorAll("aside button"));
    const pay = buttons.find((button) => button.textContent?.includes("Cobrar"));
    return Boolean(pay && !pay.disabled);
  }, { timeout: 10000 });
  await shot("04-pos-cart");
  await page.locator("aside").getByRole("button", { name: /^Cobrar / }).click();
  const checkout = page.getByRole("dialog");
  await checkout.getByText("Cobrar venta").waitFor();
  await page.waitForTimeout(500);
  await shot("05-checkout");
  const charge = checkout.getByRole("button", { name: /^Cobrar / });
  await waitEnabled(charge);
  await charge.click();
  await page.getByText("Venta registrada").waitFor({ timeout: 20000 });
  await page.locator('img[alt^="Ticket"]').waitFor({ timeout: 20000 });
  await page.waitForTimeout(350);
  await shot("06-ticket");
  await page.getByRole("button", { name: /Cerrar y hacer otra venta/ }).click();
  await page.waitForTimeout(500);
  log("sale completed and ticket generated");

  log("3) inventory product + kardex");
  await page.getByRole("link", { name: "Volver al inicio" }).click();
  await page.waitForURL((url) => url.pathname === "/", { timeout: 15000 });
  await page.getByText(/Hola, /).waitFor();
  await page.getByRole("link", { name: "Inventario", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/inventario", { timeout: 20000 });
  await page.getByText("Productos activos").waitFor({ timeout: 20000 });
  await page.waitForTimeout(500);
  await shot("07-inventory");
  await page.getByRole("link", { name: /Concentrado Engorde 40 kg/ }).first().click();
  await page.getByText("Kardex del producto").waitFor({ timeout: 20000 });
  await page.waitForTimeout(500);
  await shot("08-product-kardex");
  log("inventory kardex loaded");

  log("4) purchase order + share image");
  await page.getByRole("link", { name: "Pedidos", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/pedidos", { timeout: 20000 });
  await page.getByRole("link", { name: /PED-000001/ }).first().click();
  await page.getByText("Productos pedidos").waitFor({ timeout: 20000 });
  await page.waitForTimeout(400);
  await shot("09-order-detail");
  await page.getByRole("button", { name: "Compartir por WhatsApp" }).click();
  await page.locator('img[alt^="Pedido"]').waitFor({ timeout: 20000 });
  await page.waitForTimeout(400);
  await shot("10-order-image");
  log("order image generated:", await page.locator('img[alt^="Pedido"]').getAttribute("alt"));
  await page.getByRole("dialog").getByRole("button", { name: "Cerrar", exact: true }).click();

  log("5) CMR, OCR, cash, reports, settings pages");
  await page.goto(`${BASE}/recepcion`, { waitUntil: "networkidle" });
  await page.getByText("Pedidos por recibir").waitFor({ timeout: 20000 });
  await shot("11-recepcion");

  await page.goto(`${BASE}/ocr`, { waitUntil: "networkidle" });
  await page.getByText("Sube la factura del proveedor").waitFor({ timeout: 20000 });
  await shot("12-ocr");

  await page.goto(`${BASE}/caja`, { waitUntil: "networkidle" });
  await page.getByText("Turno abierto").waitFor({ timeout: 20000 });
  await shot("13-caja");

  await page.goto(`${BASE}/reportes`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Reportes" }).waitFor({ timeout: 20000 });
  await page.getByText("Bultos cerrados").first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(500);
  await shot("14-reportes-utilidad");
  await page.getByRole("button", { name: "Por pagar" }).click();
  await page.getByText("Cuentas por pagar").last().waitFor({ timeout: 20000 });
  await shot("15-reportes-por-pagar");

  await page.goto(`${BASE}/ajustes`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Datos del negocio" }).waitFor({ timeout: 20000 });
  await shot("16-ajustes");

  log("6) service worker + offline reload");
  await page.evaluate(async () => {
    if ("serviceWorker" in navigator) {
      await navigator.serviceWorker.ready;
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
  });
  const controlled = await page.evaluate(() => Boolean(navigator.serviceWorker?.controller));
  log("service worker controlling:", controlled);
  if (!controlled) {
    await page.reload({ waitUntil: "networkidle" });
    await page.evaluate(async () => {
      if ("serviceWorker" in navigator) {
        await navigator.serviceWorker.ready;
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }
    });
    log("controller after reload:", await page.evaluate(() => Boolean(navigator.serviceWorker?.controller)));
  }
  await context.setOffline(true);
  try {
    await page.goto(`${BASE}/pos`, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.getByText("Punto de venta").first().waitFor({ timeout: 20000 });
    await page.waitForTimeout(700);
    await shot("17-pos-offline");
    log("OFFLINE POS loaded correctly");
  } catch (error) {
    await shot("17-offline-failure");
    log("OFFLINE TEST FAILED:", error.message);
    pageErrors.push(`OFFLINE_TEST: ${error.message}`);
  }
  await context.setOffline(false);
} catch (error) {
  log("FLOW ERROR:", error.message);
  pageErrors.push(`FLOW: ${error.message}`);
  try {
    await shot("99-failure");
  } catch {
    // ignore screenshot failure
  }
} finally {
  log("---- page errors ----");
  for (const item of pageErrors) log(item);
  log("---- console errors ----");
  for (const item of consoleErrors) log(item);
  await browser.close();
}
