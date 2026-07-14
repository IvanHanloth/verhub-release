export const CLIENT_PLATFORMS = ["ios", "android", "windows", "mac", "web"] as const

export type ClientPlatform = (typeof CLIENT_PLATFORMS)[number]

export interface VersionDownloadLink {
  url: string
  name?: string
  platform?: string
}

/** Request body of `POST /api/v1/admin/projects/{projectKey}/versions`. */
export interface CreateVersionPayload {
  version: string
  comparable_version: string
  title?: string
  content?: string
  download_url?: string | null
  download_links?: VersionDownloadLink[]
  is_latest?: boolean
  is_preview?: boolean
  is_milestone?: boolean
  is_deprecated?: boolean
  published_at?: number
  platform?: ClientPlatform
  platforms?: ClientPlatform[]
  custom_data?: Record<string, unknown>
}

/** Subset of the version resource returned by Verhub that this action consumes. */
export interface VersionItem {
  id: string
  version: string
  comparable_version: string
  title?: string | null
  content?: string | null
  download_url?: string | null
  download_links?: VersionDownloadLink[]
  is_latest?: boolean
  is_preview?: boolean
  is_milestone?: boolean
  is_deprecated?: boolean
  published_at?: number
  [key: string]: unknown
}
