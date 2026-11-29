/**
 * best-execution.spec.ts: end-to-end test of Best Execution on the Loan Tape (Step 6f).
 *
 * BUSINESS: what a visitor does after slotting a tape: click Best Execution in the
 *   sidebar, read what will be priced (from which price file, at which multiples),
 *   run it, watch the nine steps of commentary to the pickup, land on the Loan Tape
 *   with Best Execution, AIP and Pickup ($), hover a loan's Best Execution cell to see
 *   its ranked options, filter the winners, and see a new slotting run clear the
 *   result until it is run again. Every number checked comes from the API: the e2e
 *   server prices from Treasury's live curve, so prices move from day to day.
 * TECH:
 *   - Runs in its own Playwright project after the slotting project
 *     (playwright.config.ts), because it needs a slotted tape and changes the shared
 *     server. Each test stands alone: ensureSlotted / ensurePriced make the state it
 *     needs through the API before it starts.
 *   - Elements by role and visible text (.claude/rules/e2e.md). The real pacing runs
 *     (about 4 s for nine steps), well inside the test timeout.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const fmt = (n: number) => n.toLocaleString("en-US");
const dollars = (s: string) => Math.round(Number(s)).toLocaleString("en-US");
// BUSINESS: the worked loan in docs/domain/best-execution.md (a New York loan on the
//   $200K LLB tier); its exact prices move with the curve, its options do not.
const WORKED_LOAN = "LN10965477";

/** BUSINESS: the tape is slotted. TECH: a run is quick on the server. */
async function ensureSlotted(request: APIRequestContext) {
  const status = await (await request.get("/api/slotting/status")).json();
  if (!status.run) expect((await request.post("/api/slotting/run")).ok()).toBe(true);
}

/** BUSINESS: the tape is slotted and priced, with its three columns on the Loan Tape. */
async function ensurePriced(request: APIRequestContext) {
  await ensureSlotted(request);
  const status = await (await request.get("/api/bestex/status")).json();
  if (!status.run || status.stale) expect((await request.post("/api/bestex/run")).ok()).toBe(true);
}

/** TECH: open the Loan Tape and wait until the first block of loans is drawn. */
async function openTape(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("columnheader", { name: "Loan ID" })).toBeVisible();
  await expect(page.getByTestId("row-count")).not.toHaveText("… loans");
}

test("runs Best Execution from the sidebar and updates the Loan Tape", async ({ page, request }) => {
  await ensureSlotted(request);
  const before = await (await request.get("/api/bestex/status")).json();
  await openTape(page);
  const action = page.getByRole("navigation", { name: "Screens" }).getByRole("button", { name: /Best Execution/ });
  await expect(action).toBeEnabled();

  // BUSINESS: the confirm dialog says what will be priced, from the API.
  await action.click();
  const dialog = page.getByRole("dialog", { name: "Run Best Execution?" });
  await expect(dialog).toContainText(before.today.label);
  await expect(dialog).toContainText(before.today.current);
  await expect(dialog).toContainText("GNMA II buy-up 3.5x, no buy-down");
  await dialog.getByRole("button", { name: "Run Best Execution" }).click();

  // BUSINESS: nine commentary lines, then the winners and the pickup; then it closes.
  const running = page.getByRole("dialog");
  await expect(running.getByRole("heading", { name: "Pricing the tape" })).toBeVisible();
  await expect(running.getByRole("heading", { name: "Loan Tape updated" })).toBeVisible({ timeout: 15_000 });
  const t = (await (await request.get("/api/bestex/status")).json()).totals;
  await expect(running.getByRole("listitem")).toHaveCount(9);
  await expect(running).toContainText(`${fmt(t.priced)} of ${fmt(t.loans)} loans priced`);
  await expect(running).toContainText(`$${dollars(t.pickup_usd)}`);
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 8_000 });

  // BUSINESS: the Loan Tape says what changed, and has the three new columns.
  await expect(page.getByRole("status").filter({ hasText: "Loan Tape updated by Best Execution" })).toBeVisible();
  for (const name of ["Best Execution", "AIP", "Pickup ($)"]) {
    await expect(page.getByRole("columnheader", { name, exact: true })).toBeAttached();
  }
  await expect(action).toContainText(/Last run \d{1,2}:\d{2} (AM|PM)/);
  // TECH: exact, since "Slotting & Best Execution" (the whole panel) also contains the name.
  const summary = page.getByRole("region", { name: "Best Execution", exact: true });
  await expect(summary).toContainText(`$${dollars(t.pickup_usd)}`);
  await expect(summary).toContainText(fmt(t.by_execution.TBA.loans));
});

test("hovering a Best Execution cell shows the loan's ranked options", async ({ page, request }) => {
  await ensurePriced(request);
  const card = await (await request.get(`/api/loans/${WORKED_LOAN}/bestex`)).json();
  const winner = card.options[0];
  await openTape(page);
  await page.getByRole("textbox", { name: "Loan ID Filter Input" }).fill(WORKED_LOAN);
  await expect(page.getByTestId("row-count")).toHaveText("1 loan");

  // BUSINESS: the cell names the winner: product, coupon, execution.
  const grid = page.getByRole("region", { name: "Loan grid" });
  const cell = grid.getByText(`${card.product} ${winner.coupon} · ${winner.label}`, { exact: true });
  await cell.hover();
  const tip = page.getByRole("tooltip");
  await expect(tip).toContainText(WORKED_LOAN);
  await expect(tip.getByRole("row")).toHaveCount(card.options.length + card.blocked.length + 1);
  const first = tip.getByRole("row").nth(1);
  await expect(first).toContainText(`${winner.side_label} ${winner.coupon}`);
  await expect(first).toContainText(winner.aip_32nds);
  await expect(tip).toContainText(card.price_file.label);

  await page.mouse.move(0, 0);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
});

test("the Best Execution column filters like any column, with the run's count", async ({ page, request }) => {
  await ensurePriced(request);
  const t = (await (await request.get("/api/bestex/status")).json()).totals;
  await openTape(page);
  await page.getByRole("textbox", { name: "Best Execution Filter Input" }).fill("LLB");
  // TECH: the floating filter uses "contains"; only LLB winners contain that text.
  await expect(page.getByTestId("row-count")).toHaveText(`${fmt(t.by_execution.LLB.loans)} loans`);
});

test("after a run, Ask the Tape knows Best Execution", async ({ page, request }) => {
  // BUSINESS: Step 6g: the agent's scope grows with the desk; the strip says so.
  // TECH: the agent's copy is rebuilt in the background after the run, so the status
  //   is polled until it reports bestex as known.
  await ensurePriced(request);
  await expect.poll(async () => {
    const status = await (await request.get("/api/ask/status")).json();
    return status.stages.find((s: { id: string }) => s.id === "bestex")?.state;
  }).toBe("known");
  await page.goto("/ask");
  const strip = page.getByRole("list", { name: "What Ask the Tape knows" });
  await expect(strip.getByRole("listitem").filter({ hasText: "BestEx" })).toContainText("✓");
});

test("a new slotting run clears Best Execution until it runs again", async ({ page, request }) => {
  await ensurePriced(request);
  // BUSINESS: prices belong to the slotting they came from.
  expect((await request.post("/api/slotting/run")).ok()).toBe(true);
  await openTape(page);
  const stale = page.getByRole("status").filter({ hasText: "Product Slotting ran again" });
  await expect(stale).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "AIP", exact: true })).toHaveCount(0);

  // BUSINESS: the notice's button runs it again, and the columns come back.
  await stale.getByRole("button", { name: "Run Best Execution" }).click();
  await page.getByRole("dialog", { name: "Run Best Execution?" }).getByRole("button", { name: "Run Best Execution" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByRole("columnheader", { name: "AIP", exact: true })).toBeAttached();
  await expect(page.getByRole("status").filter({ hasText: "Product Slotting ran again" })).toHaveCount(0);
});
