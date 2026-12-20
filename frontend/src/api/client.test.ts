import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClientError, createApiClient } from "@/api/client";

function fakeResponse(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (payload === undefined ? "" : JSON.stringify(payload)),
  } as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createApiClient", () => {
  it("loads the event snapshot from the configured base URL", async () => {
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse({ meta: {}, event: {} }));
    vi.stubGlobal("fetch", fetchMock);
    const api = createApiClient("https://api.example.com/");

    await api.getEvent();

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.com/event",
      expect.objectContaining({
        headers: expect.objectContaining({ Accept: "application/json" }),
      }),
    );
  });

  it("posts the exact chaos_cap solve payload and reads camelCase jobId", async () => {
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse({ jobId: "job-42" }));
    vi.stubGlobal("fetch", fetchMock);
    const api = createApiClient("https://api.example.com");

    await expect(api.startSolve({ chaosCap: null })).resolves.toEqual({ jobId: "job-42" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.example.com/solves");
    expect(init.method).toBe("POST");
    expect(init.body).toBe('{"chaos_cap":null}');
    expect(init.headers).toMatchObject({
      Accept: "application/json",
      "Content-Type": "application/json",
    });
  });

  it("supports reset, job polling and the current-plan seam", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(fakeResponse({ meta: { event_version: 1 } }))
      .mockResolvedValueOnce(fakeResponse({ job: { job_id: "job-42" }, plan: null, diff: null }))
      .mockResolvedValueOnce(fakeResponse({ meta: {} }));
    vi.stubGlobal("fetch", fetchMock);
    const api = createApiClient("https://api.example.com");

    await api.resetEvent();
    await api.getJob("job-42");
    await api.getCurrentPlan();

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://api.example.com/event/reset",
      "https://api.example.com/jobs/job-42",
      "https://api.example.com/plans/current",
    ]);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ mode: "sample" }),
    });
  });


  it("sends constraints, late RSVP, and candidate accept/discard requests to Phase 5 routes", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(fakeResponse({ meta: { event_version: 4 } }))
      .mockResolvedValueOnce(fakeResponse({ meta: { event_version: 5 } }))
      .mockResolvedValueOnce(fakeResponse({ plan: { plan_version: 3 } }))
      .mockResolvedValueOnce(fakeResponse({ plan: { plan_version: 3, status: "DISCARDED" } }));
    vi.stubGlobal("fetch", fetchMock);
    const api = createApiClient("https://api.example.com");
    const constraints = [
      {
        id: "C001",
        kind: "separate" as const,
        parties: ["P01", "P02"],
        strength: "hard" as const,
        weight: 10,
        table_id: null,
        min_comfort: null,
        label: "Family together",
        source_text: null,
      },
    ];

    await api.updateConstraints(constraints);
    await api.addLateRsvp();
    await api.acceptPlan(3, 5);
    await api.discardPlan(3, 5);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://api.example.com/event/constraints",
      "https://api.example.com/late-rsvp",
      "https://api.example.com/plans/3/accept",
      "https://api.example.com/plans/3/discard",
    ]);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: "PUT",
      body: JSON.stringify({ constraints }),
    });
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ method: "POST" });
    expect(fetchMock.mock.calls[2]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ event_version: 5 }),
    });
    expect(fetchMock.mock.calls[3]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ event_version: 5 }),
    });
  });

  it("sends reset mode, add party, import parties, and delete party requests", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(fakeResponse({ meta: { event_version: 5 } }))
      .mockResolvedValueOnce(fakeResponse({ meta: { event_version: 6 } }))
      .mockResolvedValueOnce(fakeResponse({ meta: { event_version: 7 } }))
      .mockResolvedValueOnce(fakeResponse({ meta: { event_version: 8 } }));
    vi.stubGlobal("fetch", fetchMock);
    const api = createApiClient("https://api.example.com");
    const party = {
      name: "Verma Family",
      size: 5,
      wheelchair_count: 1,
      elderly: true,
      draught_sensitive: false,
      infant: false,
    };

    await api.resetEvent("blank");
    await api.addParty(party);
    await api.importParties({ mode: "replace", parties: [party] });
    await api.deleteParty("P001");

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://api.example.com/event/reset",
      "https://api.example.com/event/parties",
      "https://api.example.com/event/parties/import",
      "https://api.example.com/event/parties/P001",
    ]);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ mode: "blank" }),
    });
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify(party),
    });
    expect(fetchMock.mock.calls[2]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ mode: "replace", parties: [party] }),
    });
    expect(fetchMock.mock.calls[3]?.[1]).toMatchObject({ method: "DELETE" });
  });

  it("normalises API errors with code, status and details", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        fakeResponse(
          { code: "VERSION_CONFLICT", message: "Event changed.", details: { event_version: 4 } },
          409,
        ),
      ),
    );
    const api = createApiClient("https://api.example.com");

    const error = await api.resetEvent().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiClientError);
    expect(error).toMatchObject({
      status: 409,
      code: "VERSION_CONFLICT",
      message: "Event changed.",
      details: { event_version: 4 },
    });
  });

  it("turns network failures into readable ApiClientError messages", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const api = createApiClient("https://api.example.com");

    await expect(api.getEvent()).rejects.toMatchObject({
      name: "ApiClientError",
      status: 0,
      code: "NETWORK_ERROR",
      message: "Could not reach the seating service. Check your connection and try again.",
    });
  });

  it("times out stalled requests with a readable TIMEOUT_ERROR", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("Aborted", "AbortError"));
            });
          }),
      ),
    );
    const api = createApiClient("https://api.example.com", 20);

    await expect(api.getEvent()).rejects.toMatchObject({
      name: "ApiClientError",
      status: 0,
      code: "TIMEOUT_ERROR",
    });
  });
});
