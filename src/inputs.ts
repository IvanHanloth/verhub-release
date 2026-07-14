import * as core from "@actions/core"

import { CLIENT_PLATFORMS, type ClientPlatform } from "./types.js"

export type ConflictStrategy = "fail" | "skip"

export interface ActionInputs {
  baseUrl: string
  apiKey: string
  projectKey: string
  githubToken: string | undefined
  releaseTag: string | undefined
  fetchRelease: boolean
  version: string | undefined
  comparableVersion: string | undefined
  title: string | undefined
  content: string | undefined
  downloadUrl: string | undefined
  downloadLinks: unknown[] | undefined
  includeReleaseAssets: boolean
  isLatest: boolean | undefined
  isPreview: boolean | undefined
  isMilestone: boolean
  isDeprecated: boolean
  platform: ClientPlatform | undefined
  platforms: ClientPlatform[] | undefined
  publishedAt: number | undefined
  customData: Record<string, unknown> | undefined
  onConflict: ConflictStrategy
  dryRun: boolean
  timeoutMs: number
  maxRetries: number
}

export function readInputs(): ActionInputs {
  return {
    baseUrl: requiredInput("base-url"),
    apiKey: requiredInput("api-key"),
    projectKey: requiredInput("project-key"),
    githubToken: optionalInput("github-token"),
    releaseTag: optionalInput("release-tag"),
    fetchRelease: booleanInput("fetch-release", true),
    version: optionalInput("version"),
    comparableVersion: optionalInput("comparable-version"),
    title: optionalInput("title"),
    content: optionalInput("content"),
    downloadUrl: optionalInput("download-url"),
    downloadLinks: parseDownloadLinks(optionalInput("download-links")),
    includeReleaseAssets: booleanInput("include-release-assets", false),
    isLatest: optionalBooleanInput("is-latest"),
    isPreview: optionalBooleanInput("is-preview"),
    isMilestone: booleanInput("is-milestone", false),
    isDeprecated: booleanInput("is-deprecated", false),
    platform: parsePlatform(optionalInput("platform")),
    platforms: parsePlatforms(optionalInput("platforms")),
    publishedAt: parsePublishedAt(optionalInput("published-at")),
    customData: parseCustomData(optionalInput("custom-data")),
    onConflict: parseConflictStrategy(optionalInput("on-conflict")),
    dryRun: booleanInput("dry-run", false),
    timeoutMs: parsePositiveInt("timeout-ms", optionalInput("timeout-ms"), 30_000),
    maxRetries: parsePositiveInt("max-retries", optionalInput("max-retries"), 2, { min: 0 }),
  }
}

function requiredInput(name: string): string {
  const value = core.getInput(name, { required: true }).trim()
  if (value.length === 0) {
    throw new Error(`\`${name}\` is required.`)
  }
  return value
}

function optionalInput(name: string): string | undefined {
  const value = core.getInput(name).trim()
  return value.length === 0 ? undefined : value
}

function booleanInput(name: string, fallback: boolean): boolean {
  return optionalBooleanInput(name) ?? fallback
}

/** Tri-state: unset means "let the action decide", which is not the same as `false`. */
function optionalBooleanInput(name: string): boolean | undefined {
  const raw = optionalInput(name)
  if (raw === undefined || raw.toLowerCase() === "auto") {
    return undefined
  }
  if (["true", "yes", "1"].includes(raw.toLowerCase())) {
    return true
  }
  if (["false", "no", "0"].includes(raw.toLowerCase())) {
    return false
  }
  throw new Error(`\`${name}\` must be one of: true, false, auto. Got "${raw}".`)
}

export function parsePlatform(raw: string | undefined): ClientPlatform | undefined {
  if (raw === undefined) {
    return undefined
  }
  const value = raw.trim().toLowerCase()
  if (!isClientPlatform(value)) {
    throw new Error(`\`platform\` must be one of: ${CLIENT_PLATFORMS.join(", ")}. Got "${raw}".`)
  }
  return value
}

export function parsePlatforms(raw: string | undefined): ClientPlatform[] | undefined {
  if (raw === undefined) {
    return undefined
  }
  const values = raw
    .split(/[,\s]+/)
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.length > 0)

  const invalid = values.filter((value) => !isClientPlatform(value))
  if (invalid.length > 0) {
    throw new Error(
      `\`platforms\` may only contain ${CLIENT_PLATFORMS.join(", ")}. ` +
        `Unsupported: ${invalid.join(", ")}.`,
    )
  }
  if (values.length === 0) {
    return undefined
  }
  if (values.length > 8) {
    throw new Error("`platforms` accepts at most 8 entries.")
  }
  return [...new Set(values as ClientPlatform[])]
}

export function parseDownloadLinks(raw: string | undefined): unknown[] | undefined {
  if (raw === undefined) {
    return undefined
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(
      `\`download-links\` must be a JSON array of {url, name?, platform?} objects: ${asMessage(error)}`,
    )
  }
  if (!Array.isArray(parsed)) {
    throw new Error("`download-links` must be a JSON array.")
  }
  return parsed
}

export function parseCustomData(raw: string | undefined): Record<string, unknown> | undefined {
  if (raw === undefined) {
    return undefined
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(`\`custom-data\` must be a JSON object: ${asMessage(error)}`)
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("`custom-data` must be a JSON object.")
  }
  return parsed as Record<string, unknown>
}

/**
 * Verhub stores `published_at` as a UNIX timestamp in **seconds**. Accept both an
 * ISO-8601 date and a raw number, and downgrade millisecond timestamps.
 */
export function parsePublishedAt(raw: string | undefined): number | undefined {
  if (raw === undefined) {
    return undefined
  }
  if (/^\d+$/.test(raw)) {
    const numeric = Number(raw)
    return numeric > 1e11 ? Math.floor(numeric / 1000) : numeric
  }

  const parsed = Date.parse(raw)
  if (Number.isNaN(parsed)) {
    throw new Error(
      `\`published-at\` must be a UNIX timestamp or an ISO-8601 date string. Got "${raw}".`,
    )
  }
  return Math.floor(parsed / 1000)
}

function parseConflictStrategy(raw: string | undefined): ConflictStrategy {
  const value = (raw ?? "fail").toLowerCase()
  if (value !== "fail" && value !== "skip") {
    throw new Error(`\`on-conflict\` must be "fail" or "skip". Got "${raw}".`)
  }
  return value
}

function parsePositiveInt(
  name: string,
  raw: string | undefined,
  fallback: number,
  { min = 1 }: { min?: number } = {},
): number {
  if (raw === undefined) {
    return fallback
  }
  const value = Number(raw)
  if (!Number.isInteger(value) || value < min) {
    throw new Error(`\`${name}\` must be an integer >= ${min}. Got "${raw}".`)
  }
  return value
}

function isClientPlatform(value: string): value is ClientPlatform {
  return (CLIENT_PLATFORMS as readonly string[]).includes(value)
}

function asMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
