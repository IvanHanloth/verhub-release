import { getOctokit } from "@actions/github"

import type { ReleaseApi } from "./release-source.js"

/** Wraps Octokit in the narrow {@link ReleaseApi} the release resolver depends on. */
export function createReleaseApi(token: string, repo: { owner: string; repo: string }): ReleaseApi {
  const octokit = getOctokit(token)

  return {
    async getReleaseByTag(tag: string) {
      try {
        const response = await octokit.rest.repos.getReleaseByTag({ ...repo, tag })
        return response.data
      } catch (error) {
        if (isNotFound(error)) {
          return undefined
        }
        throw error
      }
    },

    async listReleases() {
      // Newest first, which is what the API already returns.
      const response = await octokit.rest.repos.listReleases({ ...repo, per_page: 10 })
      return response.data
    },
  }
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && (error as { status?: unknown }).status === 404
  )
}
