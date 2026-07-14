import * as core from "@actions/core"
import { context } from "@actions/github"

import { VerhubApiError, VerhubClient, buildSiteRoot } from "./client.js"
import { resolveReleaseContext } from "./github.js"
import { readInputs } from "./inputs.js"
import { createReleaseApi } from "./octokit.js"
import { buildCreateVersionPayload } from "./payload.js"
import { resolveRelease } from "./release-source.js"
import type { CreateVersionPayload, VersionItem } from "./types.js"

export async function run(): Promise<void> {
  const inputs = readInputs()
  // Keep the key out of the logs even if an error message echoes the request.
  core.setSecret(inputs.apiKey)

  const release = await resolveRelease({
    fromEvent: resolveReleaseContext(context),
    releaseTag: inputs.releaseTag,
    fetchRelease: inputs.fetchRelease,
    api: inputs.githubToken ? createReleaseApi(inputs.githubToken, context.repo) : undefined,
    info: (message) => core.info(message),
    warn: (message) => core.warning(message),
  })
  const payload = buildCreateVersionPayload(inputs, release, (message) => core.warning(message))

  core.info(
    `Publishing ${payload.version} (${payload.comparable_version}) to project "${inputs.projectKey}"`,
  )
  core.debug(`Request body: ${JSON.stringify(payload)}`)

  if (inputs.dryRun) {
    core.info("`dry-run` is enabled; no request was sent.")
    core.info(JSON.stringify(payload, null, 2))
    setOutputs(inputs.projectKey, inputs.baseUrl, payload, undefined, {
      created: false,
      skipped: false,
    })
    await writeSummary(inputs.projectKey, inputs.baseUrl, payload, undefined, "dry-run")
    return
  }

  const client = new VerhubClient({
    baseUrl: inputs.baseUrl,
    apiKey: inputs.apiKey,
    timeoutMs: inputs.timeoutMs,
    maxRetries: inputs.maxRetries,
    log: (message) => core.info(message),
  })

  if (inputs.onConflict === "skip") {
    const existing = await client.findPublicVersion(inputs.projectKey, payload.version)
    if (existing) {
      core.info(`Version ${payload.version} already exists (id ${existing.id}); skipping.`)
      setOutputs(inputs.projectKey, inputs.baseUrl, payload, existing, {
        created: false,
        skipped: true,
      })
      await writeSummary(inputs.projectKey, inputs.baseUrl, payload, existing, "skipped")
      return
    }
  }

  let created: VersionItem
  try {
    created = await client.createVersion(inputs.projectKey, payload)
  } catch (error) {
    // The API rejects a duplicate `version` within a project with 409. Losing a race
    // against a concurrent run is still "already published" as far as `skip` is concerned.
    if (error instanceof VerhubApiError && error.status === 409 && inputs.onConflict === "skip") {
      core.info(`Version ${payload.version} already exists; skipping.`)
      setOutputs(inputs.projectKey, inputs.baseUrl, payload, undefined, {
        created: false,
        skipped: true,
      })
      await writeSummary(inputs.projectKey, inputs.baseUrl, payload, undefined, "skipped")
      return
    }
    throw enrich(error)
  }

  core.info(`Published version ${created.version} (id ${created.id}).`)
  setOutputs(inputs.projectKey, inputs.baseUrl, payload, created, { created: true, skipped: false })
  await writeSummary(inputs.projectKey, inputs.baseUrl, payload, created, "published")
}

function setOutputs(
  projectKey: string,
  baseUrl: string,
  payload: CreateVersionPayload,
  version: VersionItem | undefined,
  flags: { created: boolean; skipped: boolean },
): void {
  core.setOutput("version-id", version?.id ?? "")
  core.setOutput("version", payload.version)
  core.setOutput("comparable-version", payload.comparable_version)
  core.setOutput("is-preview", String(payload.is_preview ?? false))
  core.setOutput("created", String(flags.created))
  core.setOutput("skipped", String(flags.skipped))
  core.setOutput("project-url", projectUrl(baseUrl, projectKey))
}

function projectUrl(baseUrl: string, projectKey: string): string {
  return `${buildSiteRoot(baseUrl)}/projects/${encodeURIComponent(projectKey)}`
}

async function writeSummary(
  projectKey: string,
  baseUrl: string,
  payload: CreateVersionPayload,
  version: VersionItem | undefined,
  status: "published" | "skipped" | "dry-run",
): Promise<void> {
  const rows: string[][] = [
    ["Status", status],
    ["Project", projectKey],
    ["Version", payload.version],
    ["Comparable version", payload.comparable_version],
    ["Preview", String(payload.is_preview ?? false)],
    ["Latest", String(payload.is_latest ?? false)],
  ]
  if (version?.id) {
    rows.push(["Version ID", version.id])
  }

  try {
    await core.summary
      .addHeading("Verhub release", 3)
      .addTable([
        [
          { data: "Field", header: true },
          { data: "Value", header: true },
        ],
        ...rows.map((row) => row.map((data) => ({ data }))),
      ])
      .addLink("View project page", projectUrl(baseUrl, projectKey))
      .write()
  } catch (error) {
    // A missing GITHUB_STEP_SUMMARY (e.g. act, or a locally driven run) must not fail the release.
    core.debug(`Could not write the job summary: ${error instanceof Error ? error.message : error}`)
  }
}

/** Turns the common API failures into something a workflow author can act on. */
function enrich(error: unknown): unknown {
  if (!(error instanceof VerhubApiError)) {
    return error
  }
  const hint =
    error.status === 401
      ? " Check that `api-key` is a valid Verhub API key with the `versions:write` scope."
      : error.status === 404
        ? " Check that `project-key` exists on this Verhub instance and that `base-url` points at it."
        : error.status === 409
          ? " This version already exists in the project. Set `on-conflict: skip` to make re-runs a no-op."
          : error.status === 400
            ? " The request body was rejected; see the message above for the offending field."
            : ""
  return new Error(`${error.message}${hint}`)
}

run().catch((error: unknown) => {
  core.setFailed(error instanceof Error ? error.message : String(error))
})
