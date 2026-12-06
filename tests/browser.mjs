import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, webkit } from "playwright";
const root = "https://jossammil.github.io/rumb-denr-bridge/";
const engine = process.argv.includes("--webkit") ? webkit : chromium;
const live = engine === webkit || process.argv.includes("--live");
const browser = await engine.launch(
  engine === chromium
    ? { channel: "chrome", args: ["--enable-unsafe-swiftshader"] }
    : {},
);
const ctx = await browser.newContext({
  viewport: { width: 1480, height: 960 },
});
ctx.setDefaultTimeout(45000);
let d,
  m,
  stage = "open two tabs";
try {
  if (!live)
    await ctx.route(root + "**", async (route) => {
      const path =
        new URL(route.request().url()).pathname.split("/").pop() ||
        "index.html";
      if (!/^[\w.-]+\.(html|css|js)$/.test(path)) return route.abort();
      const body = await readFile(new URL("../" + path, import.meta.url));
      await route.fulfill({
        contentType: path.endsWith(".html")
          ? "text/html"
          : path.endsWith(".css")
            ? "text/css"
            : "application/javascript",
        body,
      });
    });
  m = await ctx.newPage();
  await m.goto(root);
  await m.waitForFunction(
    () => !!document.querySelector("#map").contentWindow?.rumb?.app,
  );
  const url = await m.locator("#open-denr").getAttribute("href");
  assert.match(url, /#share=/);
  const popup = ctx.waitForEvent("page");
  await m.locator("#open-denr").click();
  d = await popup;
  await d.getByRole("button", { name: "Add to this workspace" }).click();
  await d.waitForFunction(
    () =>
      window.denr?.session.status === "ready" &&
      window.denr.workspace.files.find((f) => f.name === "rumb_bridge.R"),
    null,
    { timeout: 100000 },
  );
  const run = async (code) =>
    d.evaluate((code) => window.denr.runCode(code, { switchTo: false }), code);
  stage = "activate helper from the editor";
  await d.locator(".run-icon:visible").first().click();
  await m.waitForFunction(
    () =>
      document.querySelector("#connection").textContent === "DENR connected",
  );
  const map = () =>
    m.evaluate(() =>
      document
        .querySelector("#map")
        .contentWindow.rumb.app.layer()
        .collection.features.map((f) => ({
          id: f.id,
          score: f.properties.score,
          type: f.geometry.type,
        })),
    );
  const rdialog = d.locator(".bridge-dialog[open]");
  async function send(object, field, variant = "update") {
    await d.locator(".denr-bridge-trigger").click();
    await rdialog.getByLabel("R data frame or sf object").selectOption(object);
    await rdialog.getByLabel("Map field").selectOption(field);
    await rdialog.getByLabel("When this object").selectOption(variant);
    await rdialog.getByRole("button", { name: "Send to RUMB" }).click();
    await rdialog.waitFor({ state: "hidden" });
  }
  const ids = await m.evaluate(() =>
    document
      .querySelector("#map")
      .contentWindow.rumb.app.layer()
      .collection.features.slice(0, 2)
      .map((f) => String(f.properties.GEOID)),
  );
  await run(
    "results <- data.frame(GEOID=c(" +
      ids.map((x) => JSON.stringify(x)).join(",") +
      "), score=c(2,7))",
  );
  stage = "table from DENR";
  await send("results", "score");
  const firstId = await m.evaluate(
    () => document.querySelector("#map").contentWindow.rumb.state.active,
  );
  assert.deepEqual(
    (await map()).map((f) => f.score),
    [2, 7],
  );
  stage = "refresh same layer";
  await run("results$score <- c(3,9)");
  await send("results", "score");
  assert.equal(
    await m.evaluate(
      () => document.querySelector("#map").contentWindow.rumb.state.active,
    ),
    firstId,
  );
  assert.deepEqual(
    (await map()).map((f) => f.score),
    [3, 9],
  );
  stage = "send as new layer";
  await send("results", "score", "new");
  assert.notEqual(
    await m.evaluate(
      () => document.querySelector("#map").contentWindow.rumb.state.active,
    ),
    firstId,
  );
  const mdialog = m.locator(".bridge-dialog[open]");
  async function back(kind, name) {
    await m.locator("#send-to-denr").click();
    await mdialog.getByLabel("Send as").selectOption(kind);
    await mdialog.getByLabel("R object name").fill(name);
    await mdialog.getByRole("button", { name: "Send to DENR" }).click();
    await mdialog.waitFor({ state: "hidden", timeout: 120000 });
  }
  stage = "one selected feature back to R as data frame";
  await m.evaluate(
    (id) =>
      document.querySelector("#map").contentWindow.rumb.app.selectMany([id]),
    ids[0],
  );
  await back("table", "returned");
  assert.equal(
    await d.evaluate(() =>
      window.denr.session.evalString("paste(returned$GEOID,returned$score)"),
    ),
    ids[0] + " 3",
  );
  stage = "one selected feature to R as sf";
  await back("geometry", "areas");
  assert.equal(
    await d.evaluate(() =>
      window.denr.session.evalString('paste(inherits(areas,"sf"),nrow(areas))'),
    ),
    "TRUE 1",
  );
  stage = "polygon from R used as the next join target";
  await send("areas", "score");
  const areaId = await m.evaluate(
    () => document.querySelector("#map").contentWindow.rumb.state.active,
  );
  await run("from_area <- data.frame(GEOID=areas$GEOID, score=12L)");
  await send("from_area", "score");
  assert.equal((await map())[0].score, 12);
  assert.equal(
    await m.evaluate(
      () =>
        document.querySelector("#map").contentWindow.rumb.app.layer().denrBridge
          .target,
    ),
    areaId,
  );
  stage = "new point geometry from R";
  await run(
    "points <- sf::st_transform(sf::st_point_on_surface(sf::st_transform(areas,5070)),4326)",
  );
  await send("points", "score");
  const points = await map();
  assert.equal(points.length, 1);
  assert.equal(points[0].type, "Point");
  assert.equal(points[0].score, 3);
  assert.equal(await d.evaluate(() => window.denr.session.mode), "repl");
  console.log(
    "PASS",
    engine.name(),
    live ? "public Pages" : "local build",
    "setup link, both directions, selection, update, copy, polygon and point geometry, full R console",
  );
} catch (e) {
  console.error("Failed at", stage, e.message);
  for (const p of [d, m].filter(Boolean))
    console.error(
      await p
        .locator(
          ".bridge-dialog[open] .message,#activity,#connection,#console-output",
        )
        .allTextContents()
        .then((x) => x.map((s) => s.slice(-650))),
    );
  process.exitCode = 1;
} finally {
  await browser.close();
}
