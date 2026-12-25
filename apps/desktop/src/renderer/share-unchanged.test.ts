import { describe, expect, it } from "vitest";
import { shareUnchanged } from "./share-unchanged";

describe("shareUnchanged", () => {
  const people = [{ id: "a", name: "Азиза", tags: ["x"] }, { id: "b", name: "Бахтиёр", tags: [] }];
  it("returns the current value when a background read is equal", () => {
    expect(shareUnchanged(people, structuredClone(people))).toBe(people);
  });
  it("keeps untouched records when one changes, moves or leaves", () => {
    const next = shareUnchanged(people, [{ id: "c", name: "Новый", tags: [] }, { id: "b", name: "Бахтиёр", tags: [] }, { id: "a", name: "Азиза К.", tags: ["x"] }]);
    expect(next[1]).toBe(people[1]);
    expect(next[2]).toEqual({ id: "a", name: "Азиза К.", tags: ["x"] });
    expect(next[2]?.tags).toBe(people[0]?.tags);
    expect(people[0]?.name).toBe("Азиза");
  });
  it("does not hide removed, added or emptied fields", () => {
    expect(shareUnchanged({ a: 1, b: 2 }, { a: 1 })).toEqual({ a: 1 });
    expect("b" in shareUnchanged<Record<string, unknown>>({ a: 1 }, { a: 1, b: undefined })).toBe(true);
    expect(shareUnchanged([1, 2], [1])).toEqual([1]);
    expect(shareUnchanged({ a: { id: "x" } }, { a: null })).toEqual({ a: null });
  });
});
