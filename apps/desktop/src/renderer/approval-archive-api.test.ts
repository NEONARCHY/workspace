import { afterEach, describe, expect, it, vi } from "vitest";
import { loadPaymentArchive, loadPaymentArchiveCounts, loadTripArchive, loadTripMapEntries, loadWorkspace } from "./workspace-api";

const bridge = window.yuksalish;
afterEach(() => { window.yuksalish = bridge; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("approval archive API transport", () => {
  it("opts the current client into a bootstrap without full archives", async () => {
    window.yuksalish = undefined;
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({}));
    vi.stubGlobal("fetch", fetchMock);
    await loadWorkspace("test-token");
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.pathname).toMatch(/workspace\/bootstrap$/);
    expect(url.searchParams.get("approvalArchive")).toBe("windowed");
  });
  it("requests a fixed page and literal search for each archive", async () => {
    window.yuksalish = undefined;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ items: [], total: 0, offset: 30 }));
    vi.stubGlobal("fetch", fetchMock);
    await loadPaymentArchive("test-token", { status: "cancelled", q: "  50% & проект  ", scope: "mine", offset: 30 });
    await loadTripArchive("test-token", { status: "completed", offset: 15 });
    const payment = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(Object.fromEntries(payment.searchParams)).toEqual({ scope: "mine", status: "cancelled", limit: "15", offset: "30", q: "50% & проект" });
    const trip = new URL(String(fetchMock.mock.calls[1]?.[0]));
    expect(trip.pathname).toMatch(/trip-requests\/archive$/);
    expect(trip.searchParams.get("limit")).toBe("15");
    expect(trip.searchParams.get("offset")).toBe("15");
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("Authorization")).toBe("Bearer test-token");
  });
  it("does not fetch or cache a full registry when an archive request fails", async () => {
    window.yuksalish = undefined;
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ detail: "Нет доступа" }, { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(loadPaymentArchive("test-token", { status: "finished" })).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("loads counters and map references through separate lightweight endpoints", async () => {
    window.yuksalish = undefined;
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ completed: 81, cancelled: 10 }))
      .mockResolvedValueOnce(Response.json({ items: [] }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(loadPaymentArchiveCounts("test-token", { q: "номер" })).resolves.toEqual({ completed: 81, cancelled: 10 });
    await expect(loadTripMapEntries("test-token")).resolves.toEqual([]);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/archive/counts?");
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("/trip-requests/map");
  });
});
