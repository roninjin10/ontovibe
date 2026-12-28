import { chromium } from "playwright";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { explorer } from "../src/explorer.mjs";
import { analyze } from "../src/lower.mjs";

const installed = "/ms-playwright";
const fallback = process.env.CHROMIUM_PATH ||
  fs.existsSync(installed) &&
  fs
    .readdirSync(installed)
    .filter((n) => n.startsWith("chromium-"))
    .sort()
    .reverse()
    .map((n) => installed + "/" + n + "/chrome-linux64/chrome")
    .find((f) => fs.existsSync(f));
const browser = await chromium.launch({
  headless: true,
  ...(fallback ? { executablePath: fallback } : {}),
});
console.log("Chromium", browser.version());
const errors = [];
fs.mkdirSync("docs/evidence", { recursive: true });
try {
  for (const [name, object, other, steps] of [
    [
      "ecommerce",
      "Order",
      "Customer",
      [
        ["Draft", "payOrder", "cancelOrder"],
        ["Paid", "shipOrder", "cancelOrder"],
        ["Shipped", "deliverOrder"],
        ["Delivered"],
      ],
    ],
    [
      "logistics",
      "Container",
      "Port",
      [
        ["Booked", "load"],
        ["Loaded", "depart"],
        ["InTransit", "inspect", "clearCargo"],
        ["CustomsHold", "clearCargo"],
        ["Cleared", "handOver"],
        ["Delivered"],
      ],
    ],
    [
      "clinical",
      "PatientEncounter",
      "WardBed",
      [
        ["Arrived", "triage"],
        ["Triaged", "admit"],
        ["Admitted", "discharge"],
        ["Discharged"],
      ],
    ],
  ]) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 960 },
      deviceScaleFactor: 1.5,
    });
    page.setDefaultTimeout(4000);
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    await page.goto(pathToFileURL("dist/examples/" + name + ".onto.html").href);
    const clickNode = (label) =>
      page.getByRole("button", { name: label, exact: true }).click();
    await clickNode(other);
    assert.equal(await page.locator("#selected").innerText(), other);
    assert.equal(await page.locator("#actions button").count(), 0);
    await clickNode(object);
    for (const [state, ...allowed] of steps) {
      assert.equal(await page.locator("#state").innerText(), state);
      const enabled = await page
        .locator("#actions button:enabled")
        .evaluateAll((bs) => bs.map((b) => b.firstChild.textContent));
      assert.deepEqual(enabled.sort(), allowed.slice().sort());
      assert.equal(
        await page.locator("#actions button").count(),
        name === "ecommerce" ? 4 : name === "clinical" ? 3 : 5,
      );
      if (["Shipped", "CustomsHold", "Admitted"].includes(state)) {
        assert.match(
          await page.locator("#history").innerText(),
          /OrderShipped|Inspected|BedAssigned/,
        );
        await page.screenshot({
          path: "docs/evidence/" + name + "-graph.png",
          fullPage: true,
        });
      }
      if (allowed.length)
        await page
          .locator("#actions button")
          .filter({ hasText: allowed[0] })
          .click();
    }
    await page.locator("#reset").click();
    assert.equal(await page.locator("#state").innerText(), steps[0][0]);
    assert.equal(await page.locator("#history").innerText(), "No events yet");
    if (name === "ecommerce") {
      await page.locator("#flow").focus();
      await page.keyboard.press("Tab");
      for (const [action, key, state] of [
        ["payOrder", "Enter", "Paid"],
        ["shipOrder", "Space", "Shipped"],
        ["deliverOrder", "Enter", "Delivered"],
      ]) {
        assert.equal(
          await page.locator(":focus").evaluate((el) => el.firstChild.textContent),
          action,
        );
        await page.keyboard.press(key);
        assert.equal(await page.getByRole("status").innerText(), state);
      }
      assert.equal(await page.locator(":focus").getAttribute("id"), "reset");
      await page.keyboard.press("Space");
      assert.equal(await page.getByRole("status").innerText(), "Draft");
      await page.getByText("cancelOrder", { exact: false }).click();
      assert.equal(await page.locator("#state").innerText(), "Cancelled");
    }
    await page.setViewportSize({ width: 320, height: 700 });
    const target = page.getByRole("button", { name: other, exact: true });
    await target.press("Space");
    assert.equal(await target.getAttribute("aria-pressed"), "true");
    assert.ok(await target.evaluate((el) => document.activeElement === el));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.close();
    console.log(name, steps.map((s) => s[0]).join(" -> "));
  }
  const states = Array.from({ length: 8 }, (_, i) => "S" + (i + 1));
  const wide = analyze({
    fileName: "wide.onto",
    source: [
      "object Employee { id: EmployeeId; status: Stage }",
      'link manages: Employee -> Employee (cardinality oneToMany; inverse "manager")',
      "lifecycle Stage { initial S1; states [" +
        states.join(", ") +
        "]; transitions { " +
        states
          .slice(1)
          .map((s, i) => states[i] + " -> " + s)
          .join("; ") +
        " } }",
    ].join("\n"),
  });
  assert.deepEqual(wide.diagnostics, []);
  const page = await browser.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.setContent(explorer("wide.onto", wide.graph));
  const nodes = await page
    .locator("#flow svg > rect")
    .evaluateAll((rs) =>
      rs.map((r) => [r.getBBox().x, r.getBBox().x + r.getBBox().width]),
    );
  assert.equal(nodes.length, states.length);
  for (const [i, [left]] of nodes.slice(1).entries())
    assert.ok(nodes[i][1] < left, "Overlapping states at " + i);
  const runs = await page
    .locator("#flow svg > path")
    .evaluateAll((ps) =>
      ps.map(
        (p) =>
          p.getPointAtLength(p.getTotalLength()).x - p.getPointAtLength(0).x,
      ),
    );
  assert.equal(runs.length, states.length - 1);
  assert.ok(runs.every((run) => run > 0));
  const loop = await page
    .locator("#map svg > path")
    .evaluate((p) => ({ length: p.getTotalLength(), top: p.getBBox().y }));
  const top = await page
    .locator("#map g[role] rect")
    .evaluate((r) => r.getBBox().y);
  assert.ok(loop.length > 0 && loop.top < top);
  await page.close();
  assert.deepEqual(errors, []);
  console.log("Zero console or page errors");
} finally {
  await browser.close();
}
