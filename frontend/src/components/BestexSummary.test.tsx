/**
 * Tests for components/BestexSummary.tsx: Best Execution's part of the Slotting &
 * Best Execution panel.
 *
 * BUSINESS: the panel says, in order of the desk's day:
 *   - before slotting: slot first;
 *   - slotted, not priced yet (or cleared by a new slotting): run Best Execution;
 *   - after a run: the pickup over TBA ($162,040 · 4.71 bps), TBA / spec / not priced
 *     counts, the price file and Current month, and "Stale" once a newer file is out.
 * TECH: the component on its own, fed the seeded run's real status.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CLEARED, NOT_RUN, RUN, STALE } from "../bestex/bestexFixtures";
import { BestexSummary } from "./BestexSummary";

describe("BestexSummary", () => {
  it("asks for slotting first", () => {
    render(<BestexSummary status={NOT_RUN} slotted={false} onRun={vi.fn()} />);
    expect(screen.getByText("Run Product Slotting first; Best Execution prices its slots.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers a run once slotted, and again after a new slotting cleared it", () => {
    const onRun = vi.fn();
    const { rerender } = render(<BestexSummary status={NOT_RUN} slotted onRun={onRun} />);
    fireEvent.click(screen.getByRole("button", { name: "Run Best Execution" }));
    expect(onRun).toHaveBeenCalledTimes(1);
    rerender(<BestexSummary status={CLEARED} slotted onRun={onRun} />);
    expect(screen.getByRole("button", { name: "Run Best Execution" })).toBeInTheDocument();
  });

  it("shows the pickup, the winners and the price file after a run", () => {
    render(<BestexSummary status={RUN} slotted onRun={vi.fn()} />);
    const region = screen.getByRole("region", { name: "Best Execution" });
    expect(region).toHaveTextContent("Pickup over TBA$162,040 · 4.71 bps");
    expect(region).toHaveTextContent("TBA1,179");
    expect(region).toHaveTextContent("Spec pools288");
    expect(region).toHaveTextContent("Not priced533");
    expect(region).toHaveTextContent("Illustrative, as of 2026-11-25 · Current Dec 2026 for every product");
    expect(screen.queryByText("Stale")).toBeNull();
  });

  it("flags a result priced from an older file", () => {
    render(<BestexSummary status={STALE} slotted onRun={vi.fn()} />);
    expect(screen.getByText("Stale")).toBeInTheDocument();
  });
});
