import { chromium } from "playwright-core";
import { mkdir } from "node:fs/promises";

const BASE = process.env.VERIFY_BASE_URL || "http://localhost:3100";
await mkdir("verification", { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--no-sandbox", "--disable-gpu"],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "es-CO", timezoneId: "America/Bogota" });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(`console: ${message.text().slice(0, 200)}`);
});

try {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /Dueño \/ Administrador/ }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.getByText(/Hola, /).waitFor();

  await page.goto(`${BASE}/pedidos/nuevo`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Nuevo pedido" }).waitFor();
  await page.getByText("Agregar otro producto").waitFor();
  await page.getByRole("button", { name: "Agregar otro producto" }).click();
  await page.getByText("Producto 2").waitFor();
  await page.screenshot({ path: "verification/23-pedido-nuevo.png" });

  await page.goto(`${BASE}/inventario`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Nuevo producto" }).click();
  await page.getByRole("dialog").waitFor();
  await page.getByLabel("Ubicación en la tienda").fill("Bodega C · Estiba 1");
  await page.screenshot({ path: "verification/24-producto-nuevo.png" });
  await page.getByRole("dialog").getByRole("button", { name: "Cancelar" }).click();

  await page.goto(`${BASE}/pedidos`, { waitUntil: "networkidle" });
  await page.getByRole("link", { name: /PED-000001/ }).first().click();
  await page.getByText("Productos pedidos").waitFor();
  await page.getByRole("link", { name: "Registrar recepción" }).click();
  await page.getByText("Factura del proveedor").waitFor();
  await page.getByRole("button", { name: "Guardar recepción" }).waitFor();
  await page.getByRole("button", { name: "Llenar lo pedido" }).first().click();
  await page.getByText("Bultos cerrados recibidos").first().waitFor();
  await page.screenshot({ path: "verification/25-cmr.png" });
  await page.getByRole("button", { name: "Agregar producto no pedido" }).click();
  await page.getByText("Producto no pedido", { exact: true }).waitFor();

  await page.goto(`${BASE}/configuracion/whatsapp`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "WhatsApp", exact: true }).waitFor();
  const setupShown = (await page.getByText("Integración deshabilitada en este build").count()) > 0;
  console.log("whatsapp page:", setupShown ? "integration disabled (expected in default build)" : "integration enabled");
  if (setupShown) {
    await page.screenshot({ path: "verification/31-whatsapp-disabled.png" });
  }
  console.log("extra flow ok");
} catch (error) {
  console.log("EXTRA FLOW ERROR:", error.message);
  await page.screenshot({ path: "verification/99-extra-failure.png" }).catch(() => undefined);
} finally {
  console.log("page errors:", errors.length);
  for (const error of errors) console.log(" -", error);
  await browser.close();
}
