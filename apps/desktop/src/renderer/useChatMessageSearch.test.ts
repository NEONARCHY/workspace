import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useChatMessageSearch } from "./useChatMessageSearch";
import { searchChatMessageIds } from "./workspace-api";

vi.mock("./workspace-api", () => ({ searchChatMessageIds: vi.fn() }));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.resetAllMocks(); });
const advance = () => act(async () => { await vi.advanceTimersByTimeAsync(250); });

it("searches only chat identities after typing settles, without reading message bodies", async () => {
  vi.useFakeTimers();
  vi.mocked(searchChatMessageIds).mockResolvedValue({ chatIds: ["older-chat"] });
  const view = renderHook(({ query }) => useChatMessageSearch("token", query, true), { initialProps: { query: "стар" } });
  view.rerender({ query: "старый результат" });
  expect(searchChatMessageIds).not.toHaveBeenCalled();
  await advance();
  expect(searchChatMessageIds).toHaveBeenCalledTimes(1);
  expect(searchChatMessageIds).toHaveBeenCalledWith("token", "старый результат", expect.any(AbortSignal));
  expect([...view.result.current.ids!]).toEqual(["older-chat"]);
  view.rerender({ query: "" });
  expect(view.result.current.ids).toBeUndefined();
});

it("aborts superseded queries and ignores late replies after query or session changes", async () => {
  vi.useFakeTimers();
  let finish!: (value: { chatIds: string[] }) => void;
  vi.mocked(searchChatMessageIds).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValue({ chatIds: ["new-chat"] });
  const view = renderHook(({ token, query }) => useChatMessageSearch(token, query, true), { initialProps: { token: "first", query: "old" } });
  await advance();
  const firstSignal = vi.mocked(searchChatMessageIds).mock.calls[0]![2]!;
  view.rerender({ token: "second", query: "new" });
  expect(firstSignal.aborted).toBe(true);
  await advance();
  await act(async () => finish({ chatIds: ["stale-chat"] }));
  expect([...view.result.current.ids!]).toEqual(["new-chat"]);
  const lastSignal = vi.mocked(searchChatMessageIds).mock.calls.at(-1)![2]!;
  view.unmount();
  expect(lastSignal.aborted).toBe(true);
});

it("keeps errors explicit and retries only on request", async () => {
  vi.useFakeTimers();
  vi.mocked(searchChatMessageIds).mockRejectedValueOnce(new Error("Источник недоступен"))
    .mockResolvedValue({ chatIds: ["found"] });
  const view = renderHook(() => useChatMessageSearch("token", "text", true));
  await advance();
  expect(view.result.current.error).toBe("Источник недоступен");
  await advance();
  expect(searchChatMessageIds).toHaveBeenCalledTimes(1);
  act(() => view.result.current.retry());
  await advance();
  expect(view.result.current.error).toBe("");
  expect([...view.result.current.ids!]).toEqual(["found"]);
});

it("does not fetch any history for an idle or legacy list", async () => {
  vi.useFakeTimers();
  renderHook(() => useChatMessageSearch("token", "", true));
  renderHook(() => useChatMessageSearch("token", "text", false));
  await advance();
  expect(searchChatMessageIds).not.toHaveBeenCalled();
});
