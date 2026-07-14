import { describe, expect, it, vi } from "vitest"

import type { ReleaseContext } from "../src/github.js"
import type { ActionInputs } from "../src/inputs.js"
import { buildCreateVersionPayload } from "../src/payload.js"

function inputs(overrides: Partial<ActionInputs> = {}): ActionInputs {
  return {
    baseUrl: "https://verhub.example.com",
    apiKey: "key",
    projectKey: "demo",
    githubToken: undefined,
    releaseTag: undefined,
    fetchRelease: true,
    version: undefined,
    comparableVersion: undefined,
    title: undefined,
    content: undefined,
    downloadUrl: undefined,
    downloadLinks: undefined,
    includeReleaseAssets: false,
    isLatest: undefined,
    isPreview: undefined,
    isMilestone: false,
    isDeprecated: false,
    platform: undefined,
    platforms: undefined,
    publishedAt: undefined,
    customData: undefined,
    onConflict: "fail",
    dryRun: false,
    timeoutMs: 30_000,
    maxRetries: 2,
    ...overrides,
  }
}

function release(overrides: Partial<ReleaseContext> = {}): ReleaseContext {
  return {
    tag: undefined,
    name: undefined,
    body: undefined,
    prerelease: undefined,
    publishedAt: undefined,
    assets: [],
    ...overrides,
  }
}

describe("buildCreateVersionPayload", () => {
  it("fills version, title, notes and publish time from the release event", () => {
    const payload = buildCreateVersionPayload(
      inputs(),
      release({
        tag: "v1.2.0",
        name: "Spring release",
        body: "notes",
        prerelease: false,
        publishedAt: 1_752_000_000,
      }),
    )

    expect(payload).toMatchObject({
      version: "1.2.0",
      comparable_version: "1.2.0",
      title: "Spring release",
      content: "notes",
      published_at: 1_752_000_000,
      is_latest: true,
      is_preview: false,
      is_milestone: false,
      is_deprecated: false,
    })
  })

  it("treats a GitHub prerelease as a preview that is not latest", () => {
    const payload = buildCreateVersionPayload(
      inputs(),
      release({ tag: "v1.3.0-rc1", prerelease: true }),
    )

    expect(payload.is_preview).toBe(true)
    expect(payload.is_latest).toBe(false)
    expect(payload.comparable_version).toBe("1.3.0-rc.1")
  })

  it("infers preview from a prerelease tag even without release metadata", () => {
    const payload = buildCreateVersionPayload(inputs({ version: "2.0.0-beta.1" }), release())

    expect(payload.is_preview).toBe(true)
    expect(payload.is_latest).toBe(false)
  })

  it("lets an explicit is-latest override the preview default", () => {
    const payload = buildCreateVersionPayload(
      inputs({ version: "2.0.0-beta.1", isLatest: true }),
      release(),
    )

    expect(payload.is_preview).toBe(true)
    expect(payload.is_latest).toBe(true)
  })

  it("prefers explicit inputs over the release event", () => {
    const payload = buildCreateVersionPayload(
      inputs({
        version: "9.9.9",
        comparableVersion: "9.9.9-rc.1",
        title: "Manual",
        content: "manual notes",
        isPreview: false,
      }),
      release({ tag: "v1.0.0", name: "Auto", body: "auto notes", prerelease: true }),
    )

    expect(payload).toMatchObject({
      version: "9.9.9",
      comparable_version: "9.9.9-rc.1",
      title: "Manual",
      content: "manual notes",
      is_preview: false,
      is_latest: true,
    })
  })

  it("merges release assets into download links and de-duplicates by url", () => {
    const payload = buildCreateVersionPayload(
      inputs({
        includeReleaseAssets: true,
        downloadLinks: [
          { url: "https://example.com/app.exe", name: "Windows", platform: "windows" },
        ],
      }),
      release({
        tag: "v1.0.0",
        assets: [
          { name: "app.exe", url: "https://example.com/app.exe" },
          { name: "app.dmg", url: "https://example.com/app.dmg" },
        ],
      }),
    )

    expect(payload.download_links).toEqual([
      { url: "https://example.com/app.exe", name: "Windows", platform: "windows" },
      { url: "https://example.com/app.dmg", name: "app.dmg" },
    ])
  })

  it("truncates over-long notes and warns", () => {
    const warn = vi.fn()
    const payload = buildCreateVersionPayload(
      inputs({ version: "1.0.0", content: "x".repeat(5000) }),
      release(),
      warn,
    )

    expect(payload.content).toHaveLength(4096)
    expect(warn).toHaveBeenCalledOnce()
  })

  it("rejects relative download urls", () => {
    expect(() =>
      buildCreateVersionPayload(
        inputs({ version: "1.0.0", downloadUrl: "/downloads/app.exe" }),
        release(),
      ),
    ).toThrow(/absolute URL/)
  })

  it("fails with an actionable message when no version can be determined", () => {
    expect(() => buildCreateVersionPayload(inputs(), release())).toThrow(
      /Could not determine the version/,
    )
  })
})
