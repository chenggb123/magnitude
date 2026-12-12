import { NodeContext } from "@effect/platform-node"
import { Effect } from "effect"
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { makeUpdatePreferences, makeViewerPreferences } from "@magnitudedev/daemon-management/desktop-native"

it("defaults to the system appearance and language and persists both without replacing other configuration", async () => {
  const directory = await mkdtemp(join(tmpdir(), "magnitude-viewer-preferences-"))
  const make = () => Effect.runPromise(makeViewerPreferences(directory).pipe(Effect.provide(NodeContext.layer)))
  try {
    const preferences = await make()
    expect(await Effect.runPromise(preferences.read)).toEqual({ appearance: "system", language: "system" })
    const path = join(directory, "config.json")
    await writeFile(path, JSON.stringify({ autoDownloadUpdates: false, contextLimits: { softCapRatio: 0.8 }, extra: { value: 42 } }))
    for (const [appearance, language] of [["dark", "zh-CN"], ["light", "en"], ["system", "system"]] as const) {
      await Effect.runPromise(preferences.write({ appearance, language }))
      expect(await Effect.runPromise((await make()).read)).toEqual({ appearance, language })
      expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({ appearance, language, autoDownloadUpdates: false, contextLimits: { softCapRatio: 0.8 }, extra: { value: 42 } })
    }
    const updates = await Effect.runPromise(makeUpdatePreferences(directory).pipe(Effect.provide(NodeContext.layer)))
    await Effect.runPromise(updates.write(true))
    expect(await Effect.runPromise(preferences.read)).toEqual({ appearance: "system", language: "system" })
  } finally { await rm(directory, { recursive: true, force: true }) }
})

it("keeps an appearance saved before language was chosen and fills the language from the system", async () => {
  const directory = await mkdtemp(join(tmpdir(), "magnitude-viewer-preferences-"))
  const path = join(directory, "config.json")
  try {
    await writeFile(path, JSON.stringify({ appearance: "dark" }))
    const preferences = await Effect.runPromise(makeViewerPreferences(directory).pipe(Effect.provide(NodeContext.layer)))
    expect(await Effect.runPromise(preferences.read)).toEqual({ appearance: "dark", language: "system" })
  } finally { await rm(directory, { recursive: true, force: true }) }
})

it("reports invalid settings and failed saves without modifying configuration on read", async () => {
  const directory = await mkdtemp(join(tmpdir(), "magnitude-viewer-preferences-"))
  const path = join(directory, "config.json")
  try {
    const preferences = await Effect.runPromise(makeViewerPreferences(directory).pipe(Effect.provide(NodeContext.layer)))
    for (const contents of ['{"appearance":"invalid"}', '{"language":"klingon"}', 'broken']) {
      await writeFile(path, contents)
      expect((await Effect.runPromise(preferences.read.pipe(Effect.either)))._tag).toBe("Left")
      expect(await readFile(path, "utf8")).toBe(contents)
    }
    await rm(path)
    await mkdir(path)
    expect((await Effect.runPromise(preferences.write({ appearance: "dark", language: "zh-CN" }).pipe(Effect.either)))._tag).toBe("Left")
  } finally { await rm(directory, { recursive: true, force: true }) }
})
