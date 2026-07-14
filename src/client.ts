import type { CreateVersionPayload, VersionItem } from "./types.js"

export interface VerhubClientOptions {
  /** Instance origin, e.g. `https://verhub.example.com`. May include a path prefix. */
  baseUrl: string
  /** Long-lived API key with the `versions:write` scope. */
  apiKey: string
  timeoutMs: number
  maxRetries: number
  /** Injected in tests; defaults to the global fetch of Node 20+. */
  fetchImpl?: typeof fetch
  /** Injected in tests; called between retries. */
  sleep?: (ms: number) => Promise<void>
  log?: (message: string) => void
}

export class VerhubApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(message)
    this.name = "VerhubApiError"
  }
}

const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504])
const USER_AGENT = "verhub-release-action"

export class VerhubClient {
  private readonly apiRoot: string
  private readonly options: Required<Omit<VerhubClientOptions, "baseUrl" | "apiKey">> & {
    apiKey: string
  }

  constructor(options: VerhubClientOptions) {
    this.apiRoot = buildApiRoot(options.baseUrl)
    this.options = {
      apiKey: options.apiKey,
      timeoutMs: options.timeoutMs,
      maxRetries: options.maxRetries,
      fetchImpl: options.fetchImpl ?? globalThis.fetch,
      sleep: options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
      log: options.log ?? (() => {}),
    }
  }

  /** `POST /admin/projects/{projectKey}/versions` — the only endpoint an API key may write to. */
  async createVersion(projectKey: string, payload: CreateVersionPayload): Promise<VersionItem> {
    return this.request<VersionItem>(
      "POST",
      `/admin/projects/${encodeURIComponent(projectKey)}/versions`,
      {
        body: payload,
        headers: { "x-api-key": this.options.apiKey },
      },
    )
  }

  /**
   * `GET /public/{projectKey}/versions/by-version/{version}` — public, unauthenticated.
   * Returns null when the version does not exist yet, which is how the action stays idempotent
   * without needing an admin JWT.
   */
  async findPublicVersion(projectKey: string, version: string): Promise<VersionItem | null> {
    try {
      return await this.request<VersionItem>(
        "GET",
        `/public/${encodeURIComponent(projectKey)}/versions/by-version/${encodeURIComponent(version)}`,
      )
    } catch (error) {
      if (error instanceof VerhubApiError && error.status === 404) {
        return null
      }
      throw error
    }
  }

  private async request<T>(
    method: "GET" | "POST",
    path: string,
    init: { body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<T> {
    const url = `${this.apiRoot}${path}`
    const headers: Record<string, string> = {
      accept: "application/json",
      "user-agent": USER_AGENT,
      ...init.headers,
    }
    if (init.body !== undefined) {
      headers["content-type"] = "application/json"
    }

    let lastError: unknown
    for (let attempt = 0; attempt <= this.options.maxRetries; attempt += 1) {
      if (attempt > 0) {
        const delayMs = retryDelayMs(attempt)
        this.options.log(`Retrying ${method} ${path} in ${delayMs}ms (attempt ${attempt + 1})`)
        await this.options.sleep(delayMs)
      }

      try {
        const response = await this.fetchWithTimeout(url, {
          method,
          headers,
          ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        })
        const text = await response.text()

        if (response.ok) {
          return (text.length === 0 ? {} : JSON.parse(text)) as T
        }

        const error = new VerhubApiError(
          `${method} ${path} failed with ${response.status} ${response.statusText}: ${describeBody(text)}`,
          response.status,
          text,
        )
        if (!RETRYABLE_STATUSES.has(response.status)) {
          throw error
        }
        lastError = error
      } catch (error) {
        // 4xx (and any non-retryable status) must surface immediately.
        if (error instanceof VerhubApiError && !RETRYABLE_STATUSES.has(error.status)) {
          throw error
        }
        lastError = error
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error(`${method} ${path} failed: ${String(lastError)}`)
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs)
    try {
      return await this.options.fetchImpl(url, { ...init, signal: controller.signal })
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error(`Request to ${url} timed out after ${this.options.timeoutMs}ms`)
      }
      throw error
    } finally {
      clearTimeout(timer)
    }
  }
}

/**
 * Normalizes an instance URL into the `/api/v1` root.
 * `https://verhub.example.com`, `https://verhub.example.com/`, and
 * `https://verhub.example.com/api/v1` all resolve to the same root.
 */
export function buildApiRoot(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "")
  if (trimmed.length === 0) {
    throw new Error("`base-url` must not be empty.")
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`\`base-url\` is not a valid URL: "${baseUrl}"`)
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`\`base-url\` must use http or https, got "${parsed.protocol}"`)
  }

  return /\/api\/v\d+$/.test(trimmed) ? trimmed : `${trimmed}/api/v1`
}

/** Instance origin + path prefix, without the API suffix — used to build the landing page URL. */
export function buildSiteRoot(baseUrl: string): string {
  return buildApiRoot(baseUrl).replace(/\/api\/v\d+$/, "")
}

function retryDelayMs(attempt: number): number {
  const base = Math.min(1000 * 2 ** (attempt - 1), 8000)
  return base + Math.floor(Math.random() * 250)
}

function describeBody(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim()
  return collapsed.length > 500 ? `${collapsed.slice(0, 500)}…` : collapsed || "<empty body>"
}
