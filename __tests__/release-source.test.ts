import { describe, expect, it, vi } from "vitest"

import { EMPTY_RELEASE, type ReleaseContext } from "../src/github.js"
import { resolveRelease, type ReleaseApi } from "../src/release-source.js"

const GENERATED_NOTES = "## What's Changed\n* Bump deps by @dependabot in #12"

function apiStub(overrides: Partial<ReleaseApi> = {}): ReleaseApi {
  return {
    getReleaseByTag: vi.fn(async (tag: string) => ({
      tag_name: tag,
      name: `Release ${tag}`,
      body: GENERATED_NOTES,
      prerelease: false,
      published_at: "2026-07-14T09:30:00Z",
      assets: [{ name: "app.exe", browser_download_url: "https://example.com/app.exe" }],
    })),
    listReleases: vi.fn(async () => []),
    ...overrides,
  }
}

function options(overrides: Partial<Parameters<typeof resolveRelease>[0]> = {}) {
  return {
    fromEvent: { ...EMPTY_RELEASE } as ReleaseContext,
    releaseTag: undefined,
    fetchRelease: true,
    api: apiStub(),
    info: vi.fn(),
    warn: vi.fn(),
    ...overrides,
  }
}

describe("resolveRelease", () => {
  it("reads GitHub-generated notes over the API for the event's tag", async () => {
    const api = apiStub()
    const result = await resolveRelease(
      options({ fromEvent: { ...EMPTY_RELEASE, tag: "v1.2.3" }, api }),
    )

    expect(api.getReleaseByTag).toHaveBeenCalledWith("v1.2.3")
    expect(result.body).toBe(GENERATED_NOTES)
    expect(result.name).toBe("Release v1.2.3")
    expect(result.assets).toHaveLength(1)
  })

  it("prefers the API over a stale event payload, which is the point of fetching", async () => {
    const result = await resolveRelease(
      options({
        fromEvent: {
          ...EMPTY_RELEASE,
          tag: "v1.2.3",
          name: "stale name",
          body: "notes not generated yet",
        },
      }),
    )

    expect(result.body).toBe(GENERATED_NOTES)
    expect(result.name).toBe("Release v1.2.3")
  })

  it("honours an explicit release-tag over the event tag", async () => {
    const api = apiStub()
    await resolveRelease(
      options({ fromEvent: { ...EMPTY_RELEASE, tag: "v9.9.9" }, releaseTag: "v1.0.0", api }),
    )

    expect(api.getReleaseByTag).toHaveBeenCalledWith("v1.0.0")
  })

  it("picks the newest non-draft release for `latest`, including prereleases", async () => {
    const api = apiStub({
      listReleases: vi.fn(async () => [
        { tag_name: "v2.0.0-rc.1", name: "draft", draft: true },
        { tag_name: "v1.9.0-rc.1", name: "RC", body: "rc notes", prerelease: true, draft: false },
        { tag_name: "v1.8.0", name: "Stable", draft: false },
      ]),
    })

    const result = await resolveRelease(options({ releaseTag: "latest", api }))

    expect(result.tag).toBe("v1.9.0-rc.1")
    expect(result.prerelease).toBe(true)
    expect(api.getReleaseByTag).not.toHaveBeenCalled()
  })

  it("falls back to the latest release when the event carries no tag", async () => {
    const api = apiStub({
      listReleases: vi.fn(async () => [{ tag_name: "v3.0.0", name: "Three", draft: false }]),
    })

    const result = await resolveRelease(options({ api }))

    expect(result.tag).toBe("v3.0.0")
  })

  it("warns and keeps the event data when the tag has no release", async () => {
    const warn = vi.fn()
    const api = apiStub({ getReleaseByTag: vi.fn(async () => undefined) })

    const result = await resolveRelease(
      options({ fromEvent: { ...EMPTY_RELEASE, tag: "v1.2.3" }, api, warn }),
    )

    expect(result.tag).toBe("v1.2.3")
    expect(warn).toHaveBeenCalledOnce()
  })

  it("warns and keeps the event data when the API call fails", async () => {
    const warn = vi.fn()
    const api = apiStub({
      getReleaseByTag: vi.fn(async () => {
        throw new Error("403 Forbidden")
      }),
    })

    const result = await resolveRelease(
      options({ fromEvent: { ...EMPTY_RELEASE, tag: "v1.2.3", body: "event notes" }, api, warn }),
    )

    expect(result.body).toBe("event notes")
    expect(warn.mock.calls[0]?.[0]).toContain("403 Forbidden")
  })

  it("keeps an explicit release-tag as the version when the API is unavailable", async () => {
    const result = await resolveRelease(
      options({ releaseTag: "v4.5.6", api: undefined, warn: vi.fn() }),
    )

    expect(result.tag).toBe("v4.5.6")
  })

  it("skips the API entirely when fetch-release is false", async () => {
    const api = apiStub()
    const result = await resolveRelease(
      options({
        fromEvent: { ...EMPTY_RELEASE, tag: "v1.2.3", body: "event notes" },
        fetchRelease: false,
        api,
      }),
    )

    expect(api.getReleaseByTag).not.toHaveBeenCalled()
    expect(result.body).toBe("event notes")
  })
})
