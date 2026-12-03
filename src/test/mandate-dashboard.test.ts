import { describe, expect, it } from "vitest";

import {
  APP_NAV_ITEMS,
  DEMO_VAULTS,
  INITIAL_MANDATE_DRAFT,
  filterVaults,
  getMandateValidationErrors,
} from "@/lib/mandate-dashboard";

describe("Mandate dashboard navigation", () => {
  it("offers all four primary app views", () => {
    expect(APP_NAV_ITEMS.map((item) => item.id)).toEqual([
      "overview",
      "vaults",
      "replay",
      "about",
    ]);
  });
});

describe("vault search", () => {
  it("finds vaults by name, pair, or curator and combines strategy filters", () => {
    expect(filterVaults(DEMO_VAULTS, "conservative", "All").map((vault) => vault.id)).toEqual([
      "conservative-vault",
    ]);
    expect(filterVaults(DEMO_VAULTS, "eth", "Stable").map((vault) => vault.id)).toEqual([
      "conservative-vault",
    ]);
    expect(filterVaults(DEMO_VAULTS, "", "Volatile")).toHaveLength(1);
  });
});

describe("immutable mandate guardrails", () => {
  it("caps concurrent positions at three", () => {
    expect(getMandateValidationErrors({ ...INITIAL_MANDATE_DRAFT, maxPositions: 3 })).not.toContain(
      "maxPositions",
    );
    expect(getMandateValidationErrors({ ...INITIAL_MANDATE_DRAFT, maxPositions: 4 })).toContain(
      "maxPositions",
    );
  });

  it("caps performance fees at 2,000 basis points", () => {
    expect(
      getMandateValidationErrors({ ...INITIAL_MANDATE_DRAFT, performanceFeeBps: 2000 }),
    ).not.toContain("performanceFeeBps");
    expect(
      getMandateValidationErrors({ ...INITIAL_MANDATE_DRAFT, performanceFeeBps: 2001 }),
    ).toContain("performanceFeeBps");
  });

  it("requires an epoch of at least 3,600 seconds", () => {
    expect(getMandateValidationErrors({ ...INITIAL_MANDATE_DRAFT, epochSeconds: 3600 })).not.toContain(
      "epochSeconds",
    );
    expect(getMandateValidationErrors({ ...INITIAL_MANDATE_DRAFT, epochSeconds: 3599 })).toContain(
      "epochSeconds",
    );
  });

  it("requires a TWAP window of at least 1,800 seconds", () => {
    expect(
      getMandateValidationErrors({ ...INITIAL_MANDATE_DRAFT, twapWindowSeconds: 1800 }),
    ).not.toContain("twapWindowSeconds");
    expect(
      getMandateValidationErrors({ ...INITIAL_MANDATE_DRAFT, twapWindowSeconds: 1799 }),
    ).toContain("twapWindowSeconds");
  });

  it("keeps maximum drawdown between 100 and 5,000 basis points", () => {
    expect(getMandateValidationErrors({ ...INITIAL_MANDATE_DRAFT, maxDrawdownBps: 100 })).not.toContain(
      "maxDrawdownBps",
    );
    expect(getMandateValidationErrors({ ...INITIAL_MANDATE_DRAFT, maxDrawdownBps: 5000 })).not.toContain(
      "maxDrawdownBps",
    );
    expect(getMandateValidationErrors({ ...INITIAL_MANDATE_DRAFT, maxDrawdownBps: 99 })).toContain(
      "maxDrawdownBps",
    );
    expect(getMandateValidationErrors({ ...INITIAL_MANDATE_DRAFT, maxDrawdownBps: 5001 })).toContain(
      "maxDrawdownBps",
    );
  });

  it("keeps the slash rate between 1 and 10,000 basis points", () => {
    expect(getMandateValidationErrors({ ...INITIAL_MANDATE_DRAFT, slashBps: 1 })).not.toContain(
      "slashBps",
    );
    expect(getMandateValidationErrors({ ...INITIAL_MANDATE_DRAFT, slashBps: 10000 })).not.toContain(
      "slashBps",
    );
    expect(getMandateValidationErrors({ ...INITIAL_MANDATE_DRAFT, slashBps: 0 })).toContain(
      "slashBps",
    );
    expect(getMandateValidationErrors({ ...INITIAL_MANDATE_DRAFT, slashBps: 10001 })).toContain(
      "slashBps",
    );
  });

  it("requires a bond ratio of at least 100 basis points", () => {
    expect(
      getMandateValidationErrors({ ...INITIAL_MANDATE_DRAFT, minBondRatioBps: 100 }),
    ).not.toContain("minBondRatioBps");
    expect(
      getMandateValidationErrors({ ...INITIAL_MANDATE_DRAFT, minBondRatioBps: 99 }),
    ).toContain("minBondRatioBps");
  });

  it("ensures curator bonds are tracked in USDC numeraire", () => {
    expect(DEMO_VAULTS[0]!.bond).toBeGreaterThan(0);
    // Scorecard reports USDC bond status
    const { REPLAY_SCORECARD } = require("@/lib/mandate-dashboard");
    expect(REPLAY_SCORECARD.conservative.bondStatus).toContain("USDC");
    expect(REPLAY_SCORECARD.dynamic.bondStatus).toContain("USDC");
  });
});