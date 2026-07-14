import {
  EMPTY_RELEASE,
  toReleaseContext,
  type ReleaseContext,
  type ReleasePayload,
} from "./github.js"

/** The minimal slice of Octokit this module needs, so tests can hand in a stub. */
export interface ReleaseApi {
  /** Resolves to undefined when no release is tagged with `tag`. */
  getReleaseByTag(tag: string): Promise<ReleasePayload | undefined>
  listReleases(): Promise<(ReleasePayload & { draft?: unknown })[]>
}

export interface ResolveReleaseOptions {
  /** Release metadata carried by the workflow event, if any. */
  fromEvent: ReleaseContext
  /** Explicit tag to read from the API. `latest` picks the newest published release. */
  releaseTag: string | undefined
  /** When false, the API is never called and only the event payload is used. */
  fetchRelease: boolean
  api: ReleaseApi | undefined
  info: (message: string) => void
  warn: (message: string) => void
}

/**
 * Decides which GitHub release to publish and returns its metadata.
 *
 * The workflow event alone is not enough in the flows people actually use: a `push` on a tag
 * carries no release at all, and a release whose notes GitHub generated (or that a previous job
 * created moments earlier) is only complete once you read it back from the API. So by default we
 * fetch the release over REST and fall back to the event payload when that is not possible.
 */
export async function resolveRelease(options: ResolveReleaseOptions): Promise<ReleaseContext> {
  const { fromEvent, releaseTag, fetchRelease, api, info, warn } = options

  const wanted = releaseTag ?? fromEvent.tag
  const useLatest = wanted === undefined || wanted.toLowerCase() === "latest"

  if (!fetchRelease) {
    return fallback(fromEvent, wanted, useLatest)
  }
  if (!api) {
    warn(
      "No `github-token` available, so the release could not be read from the GitHub API. " +
        "Falling back to the workflow event payload.",
    )
    return fallback(fromEvent, wanted, useLatest)
  }

  try {
    const fetched = useLatest ? await fetchLatest(api, info) : await fetchByTag(api, wanted, info)
    if (fetched === undefined) {
      warn(
        useLatest
          ? "This repository has no published releases; falling back to the workflow event payload."
          : `No GitHub release found for tag "${wanted}"; falling back to the workflow event payload.`,
      )
      return fallback(fromEvent, wanted, useLatest)
    }
    return fetched
  } catch (error) {
    warn(
      `Could not read the release from the GitHub API (${asMessage(error)}). ` +
        "Falling back to the workflow event payload. If the repository is private, make sure the " +
        "job grants `contents: read` and passes a `github-token`.",
    )
    return fallback(fromEvent, wanted, useLatest)
  }
}

async function fetchByTag(
  api: ReleaseApi,
  tag: string,
  info: (message: string) => void,
): Promise<ReleaseContext | undefined> {
  const release = await api.getReleaseByTag(tag)
  if (release === undefined) {
    return undefined
  }

  const context = toReleaseContext(release)
  info(`Read release "${context.name ?? context.tag ?? tag}" from the GitHub API.`)
  return context
}

/**
 * `GET /releases/latest` deliberately skips prereleases, which would silently publish the wrong
 * version for projects that ship RCs. List instead and take the newest non-draft release.
 */
async function fetchLatest(
  api: ReleaseApi,
  info: (message: string) => void,
): Promise<ReleaseContext | undefined> {
  const releases = await api.listReleases()
  const newest = releases.find((release) => release.draft !== true)
  if (!newest) {
    return undefined
  }

  const context = toReleaseContext(newest)
  info(`Read the latest release "${context.name ?? context.tag}" from the GitHub API.`)
  return context
}

/** Keep whatever the event told us; at minimum preserve the tag we were asked to publish. */
function fallback(
  fromEvent: ReleaseContext,
  wanted: string | undefined,
  useLatest: boolean,
): ReleaseContext {
  if (fromEvent.tag !== undefined || useLatest || wanted === undefined) {
    return fromEvent
  }
  return { ...EMPTY_RELEASE, ...fromEvent, tag: wanted }
}

function asMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
