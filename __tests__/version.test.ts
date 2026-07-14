import { describe, expect, it } from "vitest"

import {
  COMPARABLE_VERSION_PATTERN,
  deriveComparableVersion,
  isPrereleaseVersion,
  stripVersionPrefix,
} from "../src/version.js"

describe("stripVersionPrefix", () => {
  it("removes a leading v only when a digit follows", () => {
    expect(stripVersionPrefix("v1.2.3")).toBe("1.2.3")
    expect(stripVersionPrefix("V1.2.3")).toBe("1.2.3")
    expect(stripVersionPrefix(" 1.2.3 ")).toBe("1.2.3")
    expect(stripVersionPrefix("vulcan-1")).toBe("vulcan-1")
  })
})

describe("deriveComparableVersion", () => {
  it.each([
    ["v1.2.3", "1.2.3"],
    ["1.2.3", "1.2.3"],
    ["1.2", "1.2"],
    ["2024.6.1", "2024.6.1"],
    ["1.2.3+build.7", "1.2.3"],
    ["v1.2.3-rc.2", "1.2.3-rc.2"],
    ["1.2.3-rc2", "1.2.3-rc.2"],
    ["1.2.3-RC1", "1.2.3-rc.1"],
    ["1.2.3-beta", "1.2.3-beta"],
    ["1.2.3-beta.4+sha.abc", "1.2.3-beta.4"],
    ["1.2.3-alpha-1", "1.2.3-alpha.1"],
    ["1.2.3-preview.2", "1.2.3-rc.2"],
  ])("derives %s -> %s", (input, expected) => {
    const derived = deriveComparableVersion(input)
    expect(derived).toBe(expected)
    expect(COMPARABLE_VERSION_PATTERN.test(derived)).toBe(true)
  })

  it.each(["1.2.3-next", "1.2.3-canary.1", "nightly", ""])(
    "rejects %s, which Verhub cannot order",
    (input) => {
      expect(() => deriveComparableVersion(input)).toThrow()
    },
  )
})

describe("isPrereleaseVersion", () => {
  it("detects prerelease suffixes", () => {
    expect(isPrereleaseVersion("1.2.3")).toBe(false)
    expect(isPrereleaseVersion("v1.2.3+build.1")).toBe(false)
    expect(isPrereleaseVersion("1.2.3-rc.1")).toBe(true)
    expect(isPrereleaseVersion("v2.0.0-beta")).toBe(true)
  })
})
