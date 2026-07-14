import { describe, expect, it } from "vitest"

import { resolveReleaseContext } from "../src/github.js"

describe("resolveReleaseContext", () => {
  it("reads tag, notes, prerelease flag and assets from a release event", () => {
    const result = resolveReleaseContext({
      eventName: "release",
      ref: "refs/tags/v1.4.0-rc.1",
      payload: {
        release: {
          tag_name: "v1.4.0-rc.1",
          name: "1.4.0 Release Candidate",
          body: "- fix everything",
          prerelease: true,
          published_at: "2026-07-14T09:30:00Z",
          assets: [
            { name: "app-windows.exe", browser_download_url: "https://example.com/app.exe" },
            { name: "no-url.zip" },
          ],
        },
      },
    } as never)

    expect(result.tag).toBe("v1.4.0-rc.1")
    expect(result.name).toBe("1.4.0 Release Candidate")
    expect(result.body).toBe("- fix everything")
    expect(result.prerelease).toBe(true)
    expect(result.publishedAt).toBe(Math.floor(Date.parse("2026-07-14T09:30:00Z") / 1000))
    expect(result.assets).toEqual([{ name: "app-windows.exe", url: "https://example.com/app.exe" }])
  })

  it("falls back to the pushed tag", () => {
    const result = resolveReleaseContext({
      eventName: "push",
      ref: "refs/tags/v2.0.0",
      payload: {},
    } as never)

    expect(result.tag).toBe("v2.0.0")
    expect(result.prerelease).toBeUndefined()
    expect(result.assets).toEqual([])
  })

  it("yields an empty context for unrelated events", () => {
    const result = resolveReleaseContext({
      eventName: "workflow_dispatch",
      ref: "refs/heads/main",
      payload: {},
    } as never)

    expect(result.tag).toBeUndefined()
  })
})
