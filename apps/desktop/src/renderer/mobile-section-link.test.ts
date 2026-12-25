import { describe, expect, it } from "vitest";
import { embeddedMobileRecord } from "./mobile-section-link";

const record = "d631d4d3-7ca0-4d15-9e63-c081a80111f9";
const attachment = "b1402a62-49b9-4c31-b82a-981917aeb7ac";

describe("embedded iPhone record links", () => {
  it("selects a record for a supported embedded Workspace section", () => {
    const query = new URLSearchParams({ mobileEmbedded: "1", mobileModule: "tasks", mobileEntity: record });
    expect(embeddedMobileRecord(query)).toEqual({ section: "tasks", entityId: record });
  });

  it("opens the exact Referent letter and optionally its source attachment", () => {
    const link = new URLSearchParams({ mobileEmbedded: "1", mobileModule: "ai_referent", mobileEntity: record });
    const letter = { section: "ai_referent", entityId: record };
    expect(embeddedMobileRecord(link)).toEqual(letter);
    link.set("mobileAttachment", attachment.toUpperCase());
    expect(embeddedMobileRecord(link)).toEqual({ ...letter, attachmentId: attachment });
    link.append("mobileAttachment", record);
    expect(embeddedMobileRecord(link)).toEqual(letter);
    link.set("mobileAttachment", "invalid");
    expect(embeddedMobileRecord(link)).toEqual(letter);
    link.set("mobileModule", "tasks");
    link.set("mobileAttachment", attachment);
    expect(embeddedMobileRecord(link)).toEqual({ section: "tasks", entityId: record });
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
