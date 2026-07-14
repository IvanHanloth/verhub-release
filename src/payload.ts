import type { ActionInputs } from "./inputs.js"
import type { ReleaseContext } from "./github.js"
import type { CreateVersionPayload, VersionDownloadLink } from "./types.js"
import { deriveComparableVersion, isPrereleaseVersion, stripVersionPrefix } from "./version.js"

/** Field limits enforced by the Verhub DTOs; exceeding them yields a 400. */
const LIMITS = {
  version: 64,
  comparableVersion: 64,
  title: 128,
  content: 4096,
  url: 2048,
  linkName: 128,
  linkPlatform: 64,
  links: 32,
} as const

export type Warn = (message: string) => void

/**
 * Builds the create-version request body from the action inputs, filling anything
 * the user left out from the workflow's release event.
 */
export function buildCreateVersionPayload(
  inputs: ActionInputs,
  release: ReleaseContext,
  warn: Warn = () => {},
): CreateVersionPayload {
  const version = resolveVersion(inputs, release)
  const comparableVersion = resolveComparableVersion(inputs, version)
  const isPreview = inputs.isPreview ?? release.prerelease ?? isPrereleaseVersion(version)

  const title = truncate(inputs.title ?? release.name, LIMITS.title, "title", warn)
  const content = truncate(inputs.content ?? release.body, LIMITS.content, "content", warn)
  const downloadLinks = resolveDownloadLinks(inputs, release, warn)

  const payload: CreateVersionPayload = {
    version,
    comparable_version: comparableVersion,
    // A preview must not silently become the latest version, but an explicit
    // `is-latest` always wins.
    is_latest: inputs.isLatest ?? !isPreview,
    is_preview: isPreview,
    is_milestone: inputs.isMilestone,
    is_deprecated: inputs.isDeprecated,
  }

  if (title !== undefined) {
    payload.title = title
  }
  if (content !== undefined) {
    payload.content = content
  }
  if (inputs.downloadUrl !== undefined) {
    payload.download_url = assertUrl(inputs.downloadUrl, "download-url")
  }
  if (downloadLinks.length > 0) {
    payload.download_links = downloadLinks
  }
  const publishedAt = inputs.publishedAt ?? release.publishedAt
  if (publishedAt !== undefined) {
    payload.published_at = publishedAt
  }
  if (inputs.platform !== undefined) {
    payload.platform = inputs.platform
  }
  if (inputs.platforms !== undefined) {
    payload.platforms = inputs.platforms
  }
  if (inputs.customData !== undefined) {
    payload.custom_data = inputs.customData
  }

  return payload
}

function resolveVersion(inputs: ActionInputs, release: ReleaseContext): string {
  const raw = inputs.version ?? release.tag
  if (raw === undefined) {
    throw new Error(
      "Could not determine the version to publish. Provide `version`, or run this action on a " +
        "`release` event or a `push` to `refs/tags/*`.",
    )
  }

  const version = stripVersionPrefix(raw)
  if (version.length === 0) {
    throw new Error(`\`version\` resolved to an empty string (from "${raw}").`)
  }
  if (version.length > LIMITS.version) {
    throw new Error(`\`version\` must be at most ${LIMITS.version} characters. Got "${version}".`)
  }
  return version
}

function resolveComparableVersion(inputs: ActionInputs, version: string): string {
  const comparable = inputs.comparableVersion ?? deriveComparableVersion(version)
  if (comparable.length > LIMITS.comparableVersion) {
    throw new Error(
      `\`comparable-version\` must be at most ${LIMITS.comparableVersion} characters. Got "${comparable}".`,
    )
  }
  return comparable
}

function resolveDownloadLinks(
  inputs: ActionInputs,
  release: ReleaseContext,
  warn: Warn,
): VersionDownloadLink[] {
  const explicit = (inputs.downloadLinks ?? []).map((entry, index) =>
    normalizeDownloadLink(entry, `download-links[${index}]`),
  )
  const assets = inputs.includeReleaseAssets
    ? release.assets.map((asset) => ({
        url: assertUrl(asset.url, "release asset url"),
        name: asset.name.slice(0, LIMITS.linkName),
      }))
    : []

  const merged: VersionDownloadLink[] = []
  const seen = new Set<string>()
  for (const link of [...explicit, ...assets]) {
    if (seen.has(link.url)) {
      continue
    }
    seen.add(link.url)
    merged.push(link)
  }

  if (merged.length > LIMITS.links) {
    warn(`Verhub accepts at most ${LIMITS.links} download links; dropping the extras.`)
    return merged.slice(0, LIMITS.links)
  }
  return merged
}

function normalizeDownloadLink(entry: unknown, label: string): VersionDownloadLink {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
    throw new Error(`${label} must be an object with a \`url\` property.`)
  }

  const { url, name, platform } = entry as Record<string, unknown>
  if (typeof url !== "string") {
    throw new Error(`${label}.url is required and must be a string.`)
  }

  const link: VersionDownloadLink = { url: assertUrl(url, `${label}.url`) }
  if (name !== undefined) {
    if (typeof name !== "string") {
      throw new Error(`${label}.name must be a string.`)
    }
    link.name = name.slice(0, LIMITS.linkName)
  }
  if (platform !== undefined) {
    if (typeof platform !== "string") {
      throw new Error(`${label}.platform must be a string.`)
    }
    link.platform = platform.slice(0, LIMITS.linkPlatform)
  }
  return link
}

/** Verhub validates download URLs with `require_protocol`, so reject anything relative. */
function assertUrl(value: string, label: string): string {
  const trimmed = value.trim()
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`${label} must be an absolute URL including the protocol. Got "${value}".`)
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${label} must use http or https. Got "${value}".`)
  }
  if (trimmed.length > LIMITS.url) {
    throw new Error(`${label} must be at most ${LIMITS.url} characters.`)
  }
  return trimmed
}

function truncate(
  value: string | undefined,
  max: number,
  label: string,
  warn: Warn,
): string | undefined {
  if (value === undefined) {
    return undefined
  }
  if (value.length <= max) {
    return value
  }
  warn(`\`${label}\` is ${value.length} characters; truncating to the ${max} Verhub allows.`)
  return `${value.slice(0, max - 1)}…`
}
