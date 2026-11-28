/**
 * Tests for the Best Execution flow across the app: sidebar action, run dialog, panel,
 * notices and the Loan Tape's reload (Step 6f).
 *
 * BUSINESS: what a visitor sees, in the desk's order:
 *   - before slotting the sidebar action is disabled and says to slot first;
 *   - once slotted, the confirm dialog shows what will be priced (1,467 loans), the
 *     price file and its Current month, and the multiples; Escape leaves it untouched;
 *   - the commentary appears one line at a time, then the winners and the pickup;
 *   - the dialog closes by itself, the notice says what changed, the grid's columns
 *     are fetched again with Best Execution, AIP and Pickup ($), and the cells open
 *     their cards;
 *   - a result priced from an older file says so (sidebar, panel and stale notice),
 *     and the notice's button opens the dialog;
 *   - a refused run (HTTP 409) shows the server's reason.
 * TECH: the real routes in a memory router, fetch mocked per URL, the run's stream a
 *   real ReadableStream; LoanGrid is a stub (Playwright covers the real grid). Fake
 *   timers drive the pacing, as in slotting/SlottingFlow.test.tsx.
 */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { RouterProvider, createMemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { routes } from "../App";
import type { BestexStatus, SlottingStatus } from "../api/types";
import { NOT_RUN as SLOTTING_NOT_RUN, RUN as SLOTTED } from "../slotting/slottingFixtures";
import { bestexConfig } from "./bestexConfig";
import { NOT_RUN, RUN, STALE, STEPS, streamText } from "./bestexFixtures";

vi.mock("../components/LoanGrid", () => ({
  LoanGrid: ({ columns, onBestexHover }: { columns: { name: string }[]; onBestexHover?: unknown }) => (
    <div>
      <span>grid columns: {columns.map((c) => c.name).join(",")}</span>
      <span>bestex hover: {onBestexHover ? "on" : "off"}</span>
    </div>
  ),
}));

const col = (name: string, label: string) => ({ name, type: "VARCHAR", kind: "text", label, default_visible: true });
const SLOT_COLUMNS = [col("loan_id", "Loan ID"), col("slot", "Slot"), col("spec_stories", "Spec Stories")];
const BESTEX_COLUMNS = [...SLOT_COLUMNS, col("best_execution", "Best Execution"), col("bestex_aip", "AIP"),
  col("bestex_pickup_usd", "Pickup ($)")];

let slotting: SlottingStatus;
let bestex: BestexStatus;
let runResponse: () => Response;

const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });

function streamResponse(text: string): Response {
  const body = new ReadableStream<Uint8Array>({
    start(ctrl) {
      ctrl.enqueue(new TextEncoder().encode(text));
      ctrl.close();
    },
  });
  return new Response(body, { status: 200 });
}

// TECH: the mock answers by URL, like the real API; anything else is a 404.
function answer(url: string): Response {
  if (url === "/api/bestex/run") return runResponse();
  if (url.includes("/api/bestex/status")) return json(bestex);
  if (url.includes("/api/slotting/status")) return json(slotting);
  if (url.includes("/api/loans/columns")) return json(bestex.run && bestex.stale_reason !== "slotting" ? BESTEX_COLUMNS : SLOT_COLUMNS);
  if (url.includes("/api/tape")) return json({ loans: 2000, fields: 41, sellers: 6 });
  if (url.includes("/api/loans/summary")) return json({ loan_count: 2000, total_current_upb: 6e8, wac: 6, wa_fico: 740, wa_ltv: 75, delinquent_loans: 1 });
  if (url.includes("/api/loans/breakdowns")) return json({ programs: [], note_rates: [], dq_status: [] });
  if (url.includes("/api/loans/questions")) return json([]);
  return json({ detail: "not found" }, 404);
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  slotting = SLOTTED;
  bestex = NOT_RUN;
  runResponse = () => {
    bestex = RUN; // BUSINESS: the server publishes as the run finishes.
    // TECH: the done event says running: true, as the real server's does.
    return streamResponse(streamText(STEPS, { ...RUN, running: true }));
  };
  vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve(answer(String(url)))));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const renderApp = (path = "/") => {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
};
const sidebarAction = () =>
  within(screen.getByRole("navigation", { name: "Screens" })).getByRole("button", { name: /Best Execution/ });
const panel = () => screen.getByRole("region", { name: "Best Execution" });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe("Best Execution flow", () => {
  it("before slotting: the action is disabled and says to slot first", async () => {
    slotting = SLOTTING_NOT_RUN;
    renderApp();
    await waitFor(() => expect(sidebarAction()).toHaveTextContent("Slot the tape first"));
    expect(sidebarAction()).toBeDisabled();
  });

  it("the confirm dialog shows the loans, the price file and the multiples, and Escape leaves it", async () => {
    renderApp();
    await waitFor(() => expect(sidebarAction()).toHaveTextContent("Not run on this tape"));
    fireEvent.click(sidebarAction());
    const dialog = await screen.findByRole("dialog", { name: "Run Best Execution?" });
    expect(within(dialog).getByText("1,467 slotted loans to price; 533 not slotted show as Not priced")).toBeInTheDocument();
    expect(await within(dialog).findByText("Illustrative, as of 2026-11-25")).toBeInTheDocument();
    expect(within(dialog).getByText("Dec 2026 for every product")).toBeInTheDocument();
    expect(within(dialog).getByText(/UMBS buy-up 4\.0x, buy-down 5\.0x; GNMA II buy-up 3\.5x, no buy-down/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/This replaces/)).toBeNull();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u) === "/api/bestex/run")).toBe(false);
  });

  it("paces the commentary, shows the pickup, then updates the Loan Tape", async () => {
    renderApp();
    await screen.findByText("grid columns: loan_id,slot,spec_stories");
    fireEvent.click(within(panel()).getByRole("button", { name: "Run Best Execution" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Run Best Execution" }));
    await screen.findByRole("heading", { name: "Pricing the tape" });

    // BUSINESS: every step has arrived, but only the paced lines show.
    const lines = () => within(screen.getByRole("dialog")).queryAllByRole("listitem")
      .filter((li) => !li.textContent?.endsWith("…"));
    expect(lines()).toHaveLength(0);
    await advance(bestexConfig.stepMs);
    expect(lines().map((l) => l.textContent)).toEqual([STEPS[0].line]);
    await advance(bestexConfig.stepMs * 2);

    // BUSINESS: done: the winners and the pickup from the done event.
    expect(screen.getByRole("heading", { name: "Loan Tape updated" })).toBeInTheDocument();
    expect(screen.getByText("1,467 of 2,000 loans priced: 1,179 TBA, 288 in a spec pool; 847 at the buy-down coupon."))
      .toBeInTheDocument();
    expect(screen.getByText(/Pickup over delivering everything TBA: \$162,040 \(4\.71 bps\)/)).toBeInTheDocument();

    // BUSINESS: the dialog closes by itself; the notice, the columns and the panel follow.
    await advance(bestexConfig.doneHoldMs);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Loan Tape updated by Best Execution");
    expect(screen.getByRole("status")).toHaveTextContent("1,467 loans priced; pickup $162,040 over TBA");
    await screen.findByText("grid columns: loan_id,slot,spec_stories,best_execution,bestex_aip,bestex_pickup_usd");
    expect(screen.getByText("bestex hover: on")).toBeInTheDocument();
    expect(panel()).toHaveTextContent("$162,040 · 4.71 bps");
    expect(sidebarAction()).toHaveTextContent(/Last run \d{1,2}:\d{2} (AM|PM)/);
    expect(screen.getByText(/or a Best Execution cell for its options/)).toBeInTheDocument();
  });

  it("a result from an older price file says so, and the stale notice runs it again", async () => {
    bestex = STALE;
    renderApp();
    const notice = await screen.findByRole("status");
    expect(notice).toHaveTextContent("priced from the 2026-11-25 price file, and today's file is newer");
    await waitFor(() => expect(sidebarAction()).toHaveTextContent("Stale: run again"));
    expect(within(panel()).getByText("Stale")).toBeInTheDocument();
    // BUSINESS: the columns stay, marked stale, until the desk runs it again.
    expect(await screen.findByText("bestex hover: on")).toBeInTheDocument();
    fireEvent.click(within(notice).getByRole("button", { name: "Run Best Execution" }));
    expect(await screen.findByRole("dialog", { name: "Run Best Execution?" })).toHaveTextContent(
      /This replaces the best execution from \d{1,2}:\d{2} (AM|PM)\./);
  });

  it("a refused run shows the server's reason", async () => {
    runResponse = () => json({ detail: "Best Execution is already running on this tape." }, 409);
    renderApp();
    await waitFor(() => expect(sidebarAction()).toHaveTextContent("Not run"));
    fireEvent.click(sidebarAction());
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Run Best Execution" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already running");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
