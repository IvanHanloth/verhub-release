import { describe, expect, it, vi } from "vitest"

import { VerhubApiError, VerhubClient, buildApiRoot, buildSiteRoot } from "../src/client.js"

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function client(fetchImpl: typeof fetch, maxRetries = 0): VerhubClient {
  return new VerhubClient({
    baseUrl: "https://verhub.example.com",
    apiKey: "secret-key",
    timeoutMs: 1000,
    maxRetries,
    fetchImpl,
    sleep: async () => {},
  })
}

describe("buildApiRoot", () => {
  it.each([
    ["https://verhub.example.com", "https://verhub.example.com/api/v1"],
    ["https://verhub.example.com/", "https://verhub.example.com/api/v1"],
    ["https://verhub.example.com/api/v1", "https://verhub.example.com/api/v1"],
    ["https://example.com/verhub", "https://example.com/verhub/api/v1"],
  ])("normalizes %s", (input, expected) => {
    expect(buildApiRoot(input)).toBe(expected)
  })

  it("rejects non-http(s) urls", () => {
    expect(() => buildApiRoot("ftp://verhub.example.com")).toThrow(/http or https/)
    expect(() => buildApiRoot("verhub.example.com")).toThrow(/not a valid URL/)
  })

  it("derives the site root for landing page links", () => {
    expect(buildSiteRoot("https://verhub.example.com/api/v1")).toBe("https://verhub.example.com")
  })
})

describe("VerhubClient.createVersion", () => {
  it("POSTs to the admin versions endpoint with the api key header", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(201, { id: "ver_1", version: "1.0.0" }))
    const result = await client(fetchImpl as unknown as typeof fetch).createVersion("my app", {
      version: "1.0.0",
      comparable_version: "1.0.0",
    })

    expect(result.id).toBe("ver_1")
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("https://verhub.example.com/api/v1/admin/projects/my%20app/versions")
    expect(init.method).toBe("POST")
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("secret-key")
    expect(JSON.parse(init.body as string)).toEqual({
      version: "1.0.0",
      comparable_version: "1.0.0",
    })
  })

  it("does not retry a 4xx and surfaces the status", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(409, { message: "version exists" }))
    const call = client(fetchImpl as unknown as typeof fetch, 3).createVersion("demo", {
      version: "1.0.0",
      comparable_version: "1.0.0",
    })

    await expect(call).rejects.toBeInstanceOf(VerhubApiError)
    await expect(call).rejects.toMatchObject({ status: 409 })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it("retries a 5xx and succeeds", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(503, { message: "unavailable" }))
      .mockResolvedValueOnce(jsonResponse(201, { id: "ver_2", version: "1.0.0" }))

    const result = await client(fetchImpl as unknown as typeof fetch, 2).createVersion("demo", {
      version: "1.0.0",
      comparable_version: "1.0.0",
    })

    expect(result.id).toBe("ver_2")
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it("gives up after max-retries", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(500, { message: "boom" }))

    await expect(
      client(fetchImpl as unknown as typeof fetch, 2).createVersion("demo", {
        version: "1.0.0",
        comparable_version: "1.0.0",
      }),
    ).rejects.toMatchObject({ status: 500 })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })
})

describe("VerhubClient.findPublicVersion", () => {
  it("returns null on 404", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(404, { message: "not found" }))
    await expect(
      client(fetchImpl as unknown as typeof fetch).findPublicVersion("demo", "1.0.0"),
    ).resolves.toBeNull()
  })

  it("hits the unauthenticated public endpoint", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { id: "ver_3", version: "1.0.0" }))
    const found = await client(fetchImpl as unknown as typeof fetch).findPublicVersion(
      "demo",
      "1.0.0",
    )

    expect(found?.id).toBe("ver_3")
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("https://verhub.example.com/api/v1/public/demo/versions/by-version/1.0.0")
    expect((init.headers as Record<string, string>)["x-api-key"]).toBeUndefined()
  })
})
