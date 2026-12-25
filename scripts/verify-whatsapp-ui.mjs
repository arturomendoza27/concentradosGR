import { chromium } from "playwright-core";
import { mkdir, writeFile } from "node:fs/promises";

const BASE = process.env.VERIFY_BASE_URL || "http://localhost:3100";
await mkdir("verification", { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--no-sandbox", "--disable-gpu"],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  locale: "es-CO",
  timezoneId: "America/Bogota",
});
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (error) => pageErrors.push(error.message));

try {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /Dueño \/ Administrador/ }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.getByText(/Hola, /).waitFor();

  await page.goto(`${BASE}/configuracion/whatsapp`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "WhatsApp", exact: true }).waitFor();
  await page.getByText("Integración deshabilitada en este build").waitFor({ state: "detached" }).catch(() => undefined);
  await page.getByRole("heading", { name: "Sesión de WhatsApp", exact: true }).waitFor();
  const linkButton = page.getByRole("button", { name: /Vincular dispositivo/ });
  await linkButton.waitFor({ timeout: 20_000 });
  const realtime = await page
    .getByText("Tiempo real activo")
    .waitFor({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  console.log("SSE realtime indicator:", realtime);

  await linkButton.click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  await page.waitForSelector('canvas[aria-label="Código QR para vincular WhatsApp"]', { timeout: 60_000 });
  const qrSize = await page
    .locator('canvas[aria-label="Código QR para vincular WhatsApp"]')
    .evaluate((canvas) => ({ width: canvas.width, height: canvas.height }));
  console.log("QR canvas:", qrSize.width, "x", qrSize.height);
  await page.screenshot({ path: "verification/26-whatsapp-qr.png" });

  await dialog.getByRole("button", { name: "Cerrar", exact: true }).first().click();
  await dialog.waitFor({ state: "detached" });
  await page.waitForTimeout(800);

  const og = await page.evaluate(async () => {
    const detail = {
      kind: "ticket",
      businessName: "ConcentradosGR",
      businessSubtitle: "Tienda agropecuaria",
      title: "Venta V-000123",
      subtitle: "Cliente: María Gómez",
      meta: "Pago: efectivo · Caja CAJA-000001",
      items: [
        { name: "Concentrado Engorde 40 kg", detail: "1 bulto × 40 kg", amount: "$ 125.000" },
        { name: "Concentrado Engorde 40 kg", detail: "3,5 kg a granel", amount: "$ 13.300" },
        { name: "Maíz amarillo 50 kg", detail: "2 bultos", amount: "$ 210.000" },
      ],
      totalLabel: "Total",
      totalValue: "$ 348.300",
      footer: "Gracias por su compra. Ticket generado desde la PWA.",
    };
    const response = await fetch("/api/whatsapp/image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(detail),
    });
    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = "";
    for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
    return {
      status: response.status,
      contentType: response.headers.get("content-type"),
      bytes: bytes.length,
      base64: btoa(binary),
    };
  });
  if (og.status !== 200 || !og.contentType?.includes("image/png")) {
    throw new Error(`La generación OG falló: ${og.status} ${og.contentType}`);
  }
  await writeFile("verification/30-og-ticket.png", Buffer.from(og.base64, "base64"));
  console.log("OG image bytes:", og.bytes);

  await page.goto(`${BASE}/reportes?tab=receivables`, { waitUntil: "networkidle" });
  await page.getByText("Cuentas por cobrar").waitFor();
  const reminder = page.getByRole("button", { name: "Recordar" }).first();
  await reminder.waitFor({ timeout: 20_000 });
  await reminder.click();

  const sendDialog = page.getByRole("dialog");
  await sendDialog.waitFor();
  const phone = await sendDialog.getByLabel("Número de WhatsApp").inputValue();
  console.log("prefilled phone:", phone);
  const optIn = sendDialog.getByRole("checkbox");
  const checkedBefore = await optIn.isChecked();
  console.log("opt-in before:", checkedBefore);
  await optIn.check();
  await page.screenshot({ path: "verification/28-whatsapp-send-modal.png" });
  await sendDialog.getByRole("button", { name: "Encolar envío" }).click();
  await sendDialog.waitFor({ state: "detached" });
  await page.waitForTimeout(600);

  await page.goto(`${BASE}/configuracion/whatsapp`, { waitUntil: "domcontentloaded" });
  await page.getByText("Cola de envíos").waitFor();
  await page.getByText("Carlos Martínez").first().waitFor({ timeout: 20_000 });
  await page.getByText("En cola").first().waitFor();
  await page.screenshot({ path: "verification/29-whatsapp-queue.png" });
  console.log("What'sApp UI flow ok");
} catch (error) {
  console.log("WHATSAPP UI ERROR:", error.message);
  await page.screenshot({ path: "verification/99-whatsapp-ui-failure.png" }).catch(() => undefined);
  process.exitCode = 1;
} finally {
  console.log("page errors:", pageErrors.length);
  for (const error of pageErrors) console.log(" -", error);
  await browser.close();
}
