/**
 * Verhub separates the display version (`version`) from the version used for
 * ordering and update rules (`comparable_version`). The backend validates the
 * latter against this pattern, so anything we derive must satisfy it.
 */
export const COMPARABLE_VERSION_PATTERN =
  /^(?<core>\d+(?:\.\d+)*)(?:-(?<tag>alpha|beta|rc)(?:\.(?<tail>\d+(?:\.\d+)*))?)?$/

const PRERELEASE_ALIASES: Record<string, "alpha" | "beta" | "rc"> = {
  a: "alpha",
  alpha: "alpha",
  b: "beta",
  beta: "beta",
  rc: "rc",
  c: "rc",
  pre: "rc",
  preview: "rc",
}

export function isValidComparableVersion(value: string): boolean {
  return COMPARABLE_VERSION_PATTERN.test(value)
}

/** Strips a leading `v`/`V` and surrounding whitespace: `v1.2.3` -> `1.2.3`. */
export function stripVersionPrefix(raw: string): string {
  return raw.trim().replace(/^[vV](?=\d)/, "")
}

/** True when the version carries any prerelease identifier (`1.2.0-rc.1`, `2.0.0-beta`). */
export function isPrereleaseVersion(version: string): boolean {
  return /-/.test(stripVersionPrefix(version).split("+", 1)[0] ?? "")
}

/**
 * Derives a Verhub-compatible `comparable_version` from a semver-ish tag.
 *
 * Handles the shapes release tooling actually produces (`v1.2.3`, `1.2.3-rc1`,
 * `1.2.3-beta.2+build.7`) and rejects prerelease channels Verhub cannot order
 * (`1.2.3-next`), so the caller can ask for an explicit value instead of
 * letting the API reject the request.
 */
export function deriveComparableVersion(rawVersion: string): string {
  const withoutPrefix = stripVersionPrefix(rawVersion)
  if (withoutPrefix.length === 0) {
    throw new Error("Cannot derive a comparable version from an empty version string.")
  }

  // Build metadata (`+sha.abc123`) carries no ordering information.
  const withoutBuild = withoutPrefix.split("+", 1)[0] ?? ""
  const separatorIndex = withoutBuild.indexOf("-")
  const core = separatorIndex === -1 ? withoutBuild : withoutBuild.slice(0, separatorIndex)
  const prerelease = separatorIndex === -1 ? "" : withoutBuild.slice(separatorIndex + 1)

  if (!/^\d+(?:\.\d+)*$/.test(core)) {
    throw new Error(
      `Cannot derive comparable_version from "${rawVersion}": ` +
        `"${core}" is not a dotted numeric core version. Pass \`comparable-version\` explicitly.`,
    )
  }

  if (prerelease.length === 0) {
    return core
  }

  const normalized = normalizePrerelease(prerelease)
  if (normalized === null) {
    throw new Error(
      `Cannot derive comparable_version from "${rawVersion}": ` +
        `Verhub only orders the alpha/beta/rc prerelease channels, and "${prerelease}" is not one ` +
        "of them. Pass `comparable-version` explicitly.",
    )
  }

  const candidate = `${core}-${normalized}`
  if (!isValidComparableVersion(candidate)) {
    throw new Error(
      `Derived comparable_version "${candidate}" is not accepted by Verhub. ` +
        "Pass `comparable-version` explicitly.",
    )
  }

  return candidate
}

/**
 * `rc1` / `rc.1` / `beta-2` / `alpha` -> `rc.1` / `rc.1` / `beta.2` / `alpha`.
 * Returns null for channels Verhub does not support.
 */
function normalizePrerelease(prerelease: string): string | null {
  const match = /^([A-Za-z]+)[.\-_]?(\d+(?:[.\-_]\d+)*)?$/.exec(prerelease)
  if (!match) {
    return null
  }

  const channel = PRERELEASE_ALIASES[(match[1] ?? "").toLowerCase()]
  if (!channel) {
    return null
  }

  const tail = match[2]
  if (tail === undefined) {
    return channel
  }

  return `${channel}.${tail.replace(/[\-_]/g, ".")}`
}
