import type { Context } from "@actions/github/lib/context.js"

export interface ReleaseAsset {
  name: string
  url: string
}

/** What the workflow event tells us about the release being published. */
export interface ReleaseContext {
  tag: string | undefined
  name: string | undefined
  body: string | undefined
  prerelease: boolean | undefined
  publishedAt: number | undefined
  assets: ReleaseAsset[]
}

/** The fields this action reads from a release, as returned by both the event payload and the API. */
export interface ReleasePayload {
  tag_name?: unknown
  name?: unknown
  body?: unknown
  prerelease?: unknown
  published_at?: unknown
  created_at?: unknown
  assets?: unknown
}

/**
 * Pulls release metadata out of the workflow event so callers rarely have to spell
 * out `version`, `title`, `content` or the download links by hand.
 *
 * Supports the `release` event (richest source) and falls back to the pushed tag
 * for `push` on `refs/tags/*`. Any other event yields an empty context and the
 * user must supply `version` explicitly.
 */
export function resolveReleaseContext(
  context: Pick<Context, "eventName" | "ref" | "payload">,
): ReleaseContext {
  const release = readRelease(context.payload)

  if (release) {
    return toReleaseContext(release)
  }

  return {
    ...EMPTY_RELEASE,
    tag: tagFromRef(context.ref),
  }
}

export const EMPTY_RELEASE: ReleaseContext = {
  tag: undefined,
  name: undefined,
  body: undefined,
  prerelease: undefined,
  publishedAt: undefined,
  assets: [],
}

/**
 * Normalizes a release object into a {@link ReleaseContext}. The `release` event payload and
 * the REST API response share this shape, so both sources go through here.
 */
export function toReleaseContext(release: ReleasePayload): ReleaseContext {
  return {
    tag: asString(release.tag_name),
    name: asString(release.name),
    body: asString(release.body),
    prerelease: typeof release.prerelease === "boolean" ? release.prerelease : undefined,
    publishedAt: asEpochSeconds(release.published_at ?? release.created_at),
    assets: readAssets(release.assets),
  }
}

function readRelease(payload: unknown): ReleasePayload | undefined {
  if (payload === null || typeof payload !== "object") {
    return undefined
  }
  const release = (payload as { release?: unknown }).release
  if (release === null || typeof release !== "object") {
    return undefined
  }
  return release as ReleasePayload
}

function readAssets(assets: unknown): ReleaseAsset[] {
  if (!Array.isArray(assets)) {
    return []
  }
  return assets.flatMap((asset) => {
    if (asset === null || typeof asset !== "object") {
      return []
    }
    const name = asString((asset as { name?: unknown }).name)
    const url = asString((asset as { browser_download_url?: unknown }).browser_download_url)
    if (!url) {
      return []
    }
    return [{ name: name ?? url.split("/").pop() ?? "download", url }]
  })
}

function tagFromRef(ref: string | undefined): string | undefined {
  if (!ref?.startsWith("refs/tags/")) {
    return undefined
  }
  const tag = ref.slice("refs/tags/".length)
  return tag.length > 0 ? tag : undefined
}

function asString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function asEpochSeconds(value: unknown): number | undefined {
  if (typeof value !== "string") {
    return undefined
  }
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? undefined : Math.floor(parsed / 1000)
}
