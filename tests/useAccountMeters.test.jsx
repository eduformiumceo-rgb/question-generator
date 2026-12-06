// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

vi.mock("../src/auth.js", () => ({ getToken: () => "tok", ACCOUNT_API: "/api/exam-account" }));
import { useAccountMeters } from "../src/hooks/useAccountMeters.js";

const reply = (body, ok = true) => vi.fn(async (url) => (String(url).endsWith("/free-usage") ? new Response(JSON.stringify(body), { status: ok ? 200 : 500 }) : new Response(JSON.stringify({ balance: 5 }), { status: 200 })));
afterEach(() => vi.restoreAllMocks());

describe("free usage meter", () => {
  it("accepts a real { remaining, limit }", async () => {
    globalThis.fetch = reply({ remaining: 2, limit: 3 });
    const { result } = renderHook(() => useAccountMeters());
    await waitFor(() => expect(result.current.freeUsage).toEqual({ remaining: 2, limit: 3 }));
  });
  it("REGRESSION: a malformed reply never produces 'undefined / undefined left today'", async () => {
    globalThis.fetch = reply({ error: "boom" });
    const { result } = renderHook(() => useAccountMeters());
    await new Promise(r => setTimeout(r, 50));
    expect(result.current.freeUsage).toBeNull();
  });
});
