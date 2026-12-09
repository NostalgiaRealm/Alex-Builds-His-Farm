import fs from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage();
  const origin = "http://alex-renderer.test";
  await page.route(origin + "/**", async (route) => {
    const name = new URL(route.request().url()).pathname;
    if (name === "/")
      return route.fulfill({
        contentType: "text/html",
        body: "<!doctype html>",
      });
    if (
      !["/source/", "/tools/checks/", "/public/game/"].some((prefix) =>
        name.startsWith(prefix),
      )
    )
      return route.abort();
    const body = await fs.readFile(resolve("." + name));
    await route.fulfill({
      contentType: name.endsWith(".js")
        ? "application/javascript"
        : name.endsWith(".json")
          ? "application/json"
          : "application/octet-stream",
      body,
    });
  });
  await page.goto(origin + "/");
  const result = await page.evaluate(
    async () => await (await import("/tools/checks/directx.js")).checkDirectX(),
  );
  console.log(
    JSON.stringify({ browser: await browser.version(), ...result }, null, 2),
  );
} finally {
  await browser.close();
}
