import test from "node:test";
import assert from "node:assert/strict";
import {
  applyBookingCutoffFilter,
  evaluateScheduleTerminals,
  pruneToOptimalPlans,
  createScheduleEnricher
} from "../server/lib/schedule-enrichment.mjs";

test("P10-R3.3 Booking Cutoff Filter skips same-day/past sailings when querying from today, keeps future start dates", () => {
  const sample = [
    { id: "s1", etd: "2026-12-15T10:00:00", legs: [{ vessel: "SITC YUHE", voyage: "2633N", depart: "2026-12-15T10:00:00" }] },
    { id: "s2", etd: "2026-12-16T08:00:00", legs: [{ vessel: "SITC HAKATA", voyage: "2633N", depart: "2026-12-16T08:00:00" }] },
    { id: "s3", etd: "2026-12-22T10:00:00", legs: [{ vessel: "SINAR BANGKA", voyage: "2633N", depart: "2026-12-22T10:00:00" }] }
  ];

  // Querying from today (2026-12-15) -> 12-15 sailing skipped (cannot pick up empty, stuff, customs, gate in)
  const resToday = applyBookingCutoffFilter(sample, { todayIso: "2026-12-15", dateFrom: "2026-12-15" });
  assert.equal(resToday.cutoffApplied, true);
  assert.equal(resToday.filteredCount, 1);
  assert.deepEqual(resToday.kept.map((s) => s.id), ["s2", "s3"]);

  // Querying from future start date (2026-12-20) -> cutoff not applied
  const resFuture = applyBookingCutoffFilter(sample, { todayIso: "2026-12-15", dateFrom: "2026-12-20" });
  assert.equal(resFuture.cutoffApplied, false);
  assert.equal(resFuture.kept.length, 3);
});

test("P10-R3.3 Terminal Mismatch Guard detects cross-terminal transfers (HPP -> CLI) vs same-terminal transfers", () => {
  const crossSched = evaluateScheduleTerminals({
    legs: [
      { vessel: "SINAR BANGKA", voyage: "2633N", from: "MYBTU", to: "VNSGN", to_terminal_code: "HPP", to_terminal_name: "TAN CANG HIEP PHUOC PORT" },
      { vessel: "SITC RUIDE", voyage: "2701N", from: "VNSGN", to: "JPTYO", from_terminal_code: "CLI", from_terminal_name: "CAT LAI PORT CONTAINER TERMINAL" }
    ]
  });
  assert.equal(crossSched.has_cross_terminal, true);
  assert.equal(crossSched.terminal_transfer_checks[0].status, "cross_terminal");
  assert.ok(crossSched.cross_terminal_warnings[0].includes("VNSGN"));

  const sameSched = evaluateScheduleTerminals({
    legs: [
      { vessel: "SITC HAKATA", voyage: "2633N", from: "MYKCH", to: "CNSHK", to_terminal_code: "MWT", to_terminal_name: "SHENZHEN MAWAN CONTAINER TERMINAL" },
      { vessel: "SITC WENDE", voyage: "2701N", from: "CNSHK", to: "JPTYO", from_terminal_code: "MWT", from_terminal_name: "SHENZHEN MAWAN CONTAINER TERMINAL" }
    ]
  });
  assert.equal(sameSched.has_cross_terminal, false);
  assert.equal(sameSched.terminal_transfer_checks[0].status, "same_terminal");
});

test("P10-R3.3 Optimal Plan Selector prunes dozens of redundant 2nd-leg combos down to 1-2 best plans per 1st-leg sailing", () => {
  const redundantTs = [
    // Same 1st-leg sailing (SITC HAKATA 2633N on 12-24) paired with 5 different 2nd legs & a 2-transfer option
    {
      id: "cross_fast",
      etd: "2026-12-24T14:00:00",
      days: 15,
      transfers: 1,
      transshipment_ports: ["VNSGN"],
      total_wait_hours: 48,
      legs: [
        { vessel: "SITC HAKATA", voyage: "2633N", from: "MYKCH", to: "VNSGN", depart: "2026-12-24T14:00:00", to_terminal_code: "HPP" },
        { vessel: "VSL A", voyage: "1N", from: "VNSGN", to: "JPTYO", from_terminal_code: "CLI" }
      ]
    },
    {
      id: "same_term_best",
      etd: "2026-12-24T14:00:00",
      days: 16,
      transfers: 1,
      transshipment_ports: ["CNSHK"],
      total_wait_hours: 36,
      legs: [
        { vessel: "SITC HAKATA", voyage: "2633N", from: "MYKCH", to: "CNSHK", depart: "2026-12-24T14:00:00", to_terminal_code: "MWT" },
        { vessel: "VSL B", voyage: "2N", from: "CNSHK", to: "JPTYO", from_terminal_code: "MWT" }
      ]
    },
    {
      id: "slow_same_hub",
      etd: "2026-12-24T14:00:00",
      days: 26,
      transfers: 1,
      transshipment_ports: ["CNSHK"],
      total_wait_hours: 240,
      legs: [
        { vessel: "SITC HAKATA", voyage: "2633N", from: "MYKCH", to: "CNSHK", depart: "2026-12-24T14:00:00", to_terminal_code: "MWT" },
        { vessel: "VSL C", voyage: "3N", from: "CNSHK", to: "JPTYO", from_terminal_code: "MWT" }
      ]
    },
    {
      id: "slow_2ts",
      etd: "2026-12-24T14:00:00",
      days: 22,
      transfers: 2,
      transshipment_ports: ["CNQZH", "VNHPH"],
      total_wait_hours: 72,
      legs: [
        { vessel: "SITC HAKATA", voyage: "2633N", from: "MYKCH", to: "CNQZH", depart: "2026-12-24T14:00:00" },
        { vessel: "VSL D", voyage: "4S", from: "CNQZH", to: "VNHPH" },
        { vessel: "VSL E", voyage: "5N", from: "VNHPH", to: "JPTYO" }
      ]
    }
  ];

  const res = pruneToOptimalPlans({ transshipment1: redundantTs.slice(0, 3), transshipment2: [redundantTs[3]], maxPerFirstLeg: 2 });
  assert.equal(res.transshipment2.length, 0, "Should drop 2-transfer options when 1-transfer exists for the same 1st-leg");
  assert.ok(res.transshipment1.length <= 2, "Should keep at most 2 optimal plans for same 1st-leg");
  assert.equal(res.transshipment1[0].id, "same_term_best", "Same-terminal transfer should rank #1 over cross-terminal transfer");
  assert.ok(res.prunedCount >= 2);
});

test("P10-R3.3 Schedule Enricher attaches official serviceLineCode & terminals from mocked searchTsPlan", async () => {
  const mockFetch = async (url) => {
    if (String(url).includes("searchTsPlan")) {
      return {
        ok: true,
        async json() {
          return {
            data: {
              list: [
                {
                  serviceLineCode: "CMI2->VTX2",
                  vesselVoyageLeg: "SINAR BANGKA 2633N->SITC RUIDE 2701N",
                  port: "MYBTU->VNSGN->JPTYO",
                  etdEta: "2026-12-22 10:00->2026-12-24 19:00->2026-12-27 05:00->2027-01-09 16:00",
                  terminalCode: "BTT->HPP->CLI->TY2",
                  terminalName: "BINTULU INTERNATIONAL CONTAINER TERMINAL->TAN CANG HIEP PHUOC PORT->CAT LAI PORT CONTAINER TERMINAL->Y2 CONTAINER TERMINAL",
                  underway: 18
                }
              ]
            }
          };
        }
      };
    }
    return { ok: true, async json() { return { data: { list: [] } }; } };
  };

  const enricher = createScheduleEnricher({ fetchImpl: mockFetch });
  const enriched = await enricher.enrichAndOptimizeSchedules(
    { direct: [], transshipment1: [], transshipment2: [] },
    {
      originCode: "MYBTU",
      destCode: "JPTYO",
      dateFrom: "2026-12-15",
      dateTo: "2027-01-12",
      todayIso: "2026-12-15",
      fastMode: false
    }
  );

  assert.equal(enriched.transshipment1.length, 1);
  const item = enriched.transshipment1[0];
  assert.deepEqual(item.service_line_codes, ["CMI2", "VTX2"]);
  assert.equal(item.legs[0].service_line_code, "CMI2");
  assert.equal(item.legs[1].service_line_code, "VTX2");
  assert.equal(item.legs[0].to_terminal_name, "TAN CANG HIEP PHUOC PORT");
  assert.equal(item.legs[1].from_terminal_name, "CAT LAI PORT CONTAINER TERMINAL");
  assert.equal(item.has_cross_terminal, true);
});
