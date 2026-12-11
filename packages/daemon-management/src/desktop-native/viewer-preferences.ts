import { FileSystem } from "@effect/platform"
import { GlobalStorage, makeGlobalStorage, makeConfigStorage, MagnitudeConfigSchema, readStructuredFile } from "@magnitudedev/storage"
import type { ViewerPreferences as ViewerPreferencesValue } from "@magnitudedev/sdk/desktop-host"
import { Context, Effect, Option, Schema } from "effect"

export class ViewerPreferencesFailed extends Schema.TaggedError<ViewerPreferencesFailed>()("ViewerPreferencesFailed", {
  message: Schema.String,
}) {}

/** The viewer's own preferences, kept in one owner for every window: appearance and language. */
export interface ViewerPreferences {
  readonly read: Effect.Effect<ViewerPreferencesValue, ViewerPreferencesFailed>
  readonly write: (preferences: ViewerPreferencesValue) => Effect.Effect<void, ViewerPreferencesFailed>
}
export const ViewerPreferences = Context.GenericTag<ViewerPreferences>("desktop/ViewerPreferences")

/** What a viewer who has never chosen sees: the system's own appearance and language. */
export const defaultViewerPreferences: ViewerPreferencesValue = { appearance: "system", language: "system" }

export const makeViewerPreferences = (clientDataDirectory: string) => Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const storage = makeGlobalStorage({ root: clientDataDirectory })
  const config = yield* makeConfigStorage().pipe(Effect.provideService(GlobalStorage, storage))
  return ViewerPreferences.of({
    read: readStructuredFile(storage.paths.configFile, MagnitudeConfigSchema.pick("appearance", "language")).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.flatMap(result => result._tag === "Invalid" ? Effect.fail(result.error)
        : Effect.succeed(result._tag === "Missing" ? defaultViewerPreferences : {
          appearance: Option.getOrElse(result.value.appearance, () => defaultViewerPreferences.appearance),
          language: Option.getOrElse(result.value.language, () => defaultViewerPreferences.language),
        })),
      Effect.mapError(() => new ViewerPreferencesFailed({ message: "The saved preferences could not be read. Using the system appearance and language." })),
    ),
    write: preferences => config.update(current => ({ ...current, appearance: Option.some(preferences.appearance), language: Option.some(preferences.language) })).pipe(
      Effect.asVoid,
      Effect.mapError(() => new ViewerPreferencesFailed({ message: "Preferences could not be saved. Check access to the Magnitude configuration and try again." })),
    ),
  })
})
