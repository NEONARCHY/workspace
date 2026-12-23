import { describe, expect, it } from "vitest";
import { embeddedMobileRecord } from "./mobile-section-link";

const record = "d631d4d3-7ca0-4d15-9e63-c081a80111f9";

describe("embedded iPhone record links", () => {
  it("selects a record for a supported embedded Workspace section", () => {
    const query = new URLSearchParams({ mobileEmbedded: "1", mobileModule: "tasks", mobileEntity: record });
    expect(embeddedMobileRecord(query)).toEqual({ section: "tasks", entityId: record });
  });

  it.each([
    "mobileModule=tasks&mobileEntity=" + record,
    "mobileEmbedded=1&mobileModule=settings&mobileEntity=" + record,
    "mobileEmbedded=1&mobileModule=tasks&mobileEntity=bad-id",
    "mobileEmbedded=1&mobileModule=tasks&mobileEntity=" + record + "&mobileEntity=" + record,
    "mobileEmbedded=1&mobileModule=tasks&mobileModule=messenger&mobileEntity=" + record,
  ])("ignores an invalid embedded entity link (%s)", search => {
    expect(embeddedMobileRecord(new URLSearchParams(search))).toBeUndefined();
  });
});
