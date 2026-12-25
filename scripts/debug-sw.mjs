import { chromium } from "playwright-core";

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--no-sandbox", "--disable-gpu"],
});
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
page.on("pageerror", (error) => console.log("PAGEERROR", error.message));
page.on("console", (message) => {
  if (message.type() === "error" || message.type() === "warning") console.log("CONSOLE", message.type(), message.text().slice(0, 300));
});
context.on("serviceworker", (worker) => {
  console.log("SERVICEWORKER", worker.url());
  worker.on("close", () => console.log("SW CLOSED"));
});
const BASE = process.env.VERIFY_BASE_URL || "http://localhost:3100";
await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
await page.waitForTimeout(6000);
console.log(
  JSON.stringify(
    await page.evaluate(async () => {
      const regs = await navigator.serviceWorker.getRegistrations();
      let ready = "pending";
      await Promise.race([
        navigator.serviceWorker.ready.then(() => {
          ready = "resolved";
          return null;
        }),
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
      return {
        hasContainer: Boolean(navigator.serviceWorker),
        controller: Boolean(navigator.serviceWorker?.controller),
        ready,
        registrations: regs.map((reg) => ({
          scope: reg.scope,
          active: reg.active?.state ?? null,
          installing: reg.installing?.state ?? null,
          waiting: reg.waiting?.state ?? null,
          scriptURL: reg.active?.scriptURL ?? reg.installing?.scriptURL ?? null,
        })),
        windowSerwist: Boolean(window.serwist),
        swFetch: await fetch("/sw.js").then((r) => r.status).catch((e) => String(e)),
      };
    }),
    null,
    2,
  ),
);
await browser.close();
