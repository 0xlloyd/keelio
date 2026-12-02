// Regression tests for the December 2026 security review.
import { describe, expect, it } from "vitest";
import { readJournal } from "../apps/dashboard/src/journal.js";
import { apiUrlProblem } from "../apps/dashboard/src/testnet-config.js";

describe("the dashboard journal read", () => {
  it("keeps the last journal and reports the problem when the read fails", async () => {
    const last = [{ burnHeight: 7n, value: { type: "true" } }] as never;
    const session = {
      journal: () => Promise.reject(new Error("too many events")),
    };
    await expect(readJournal(session, last)).resolves.toStrictEqual({
      records: last,
      problem: "too many events",
    });
  });

  it("returns the fresh journal with no problem when the read works", async () => {
    const session = { journal: () => Promise.resolve([]) };
    await expect(readJournal(session, [])).resolves.toStrictEqual({
      records: [],
      problem: null,
    });
  });
});

describe("the API URL", () => {
  it("refuses plain http except for a node on this machine", () => {
    expect(apiUrlProblem("http://api.example.org")).toMatch(/https/);
    expect(apiUrlProblem("http://localhost:3999")).toBeNull();
    expect(apiUrlProblem("http://127.0.0.1:3999")).toBeNull();
  });
});
