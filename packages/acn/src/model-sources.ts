import * as FileSystem from "@effect/platform/FileSystem"
import * as Path from "@effect/platform/Path"
import { Context, Data, Effect, Layer, Option, Redacted, Schema, Stream, SubscriptionRef } from "effect"
import {
  MagnitudeStorage,
  makeConfigStorage,
  GlobalStorage,
  makeGlobalStorage,
  MagnitudeConfigSchema,
  readStructuredFile,
} from "@magnitudedev/storage"
import { IcnModelSources } from "@magnitudedev/icn"
import { AcnChanges } from "./changes"
import { AcnHost } from "./server-settings"

/** Where a search looks first, and where a repository the catalog does not name is read from. */
export const HubPreferenceSchema = Schema.Literal("auto", "modelscope", "huggingFace")
export type HubPreference = typeof HubPreferenceSchema.Type

export class ModelSourcesFailed extends Data.TaggedError("ModelSourcesFailed")<{
  readonly message: string
}> {}

/**
 * The ModelScope access token and the source preference. The token is a secret, kept in its own
 * owner-only file beside the Hugging Face account; the preference is a choice about this machine,
 * kept in the configuration, so it survives a restart and can be read by anything that reads it.
 */
export interface ModelSourcesApi {
  /** Whether a ModelScope token is saved. The token itself never leaves this process. */
  readonly modelScopeToken: Effect.Effect<boolean, ModelSourcesFailed>
  readonly hubPreference: Effect.Effect<HubPreference, ModelSourcesFailed>
  /** ModelScope has no browser or device flow: a viewer pastes an access token from its site. */
  readonly signInToModelScope: (token: string) => Effect.Effect<void, ModelSourcesFailed>
  readonly signOutOfModelScope: Effect.Effect<void, ModelSourcesFailed>
  readonly setHubPreference: (preference: HubPreference) => Effect.Effect<void, ModelSourcesFailed>
  /** The preference as it changes, so a delivery follows it rather than polling. */
  readonly hubPreferenceChanges: Stream.Stream<HubPreference>
}
export class ModelSources extends Context.Tag("ModelSources")<ModelSources, ModelSourcesApi>() {}

const fail = (message: string) => new ModelSourcesFailed({ message })

export const ModelSourcesLive: Layer.Layer<ModelSources, never, FileSystem.FileSystem | Path.Path | AcnHost | MagnitudeStorage> =
  Layer.effect(ModelSources, Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const host = yield* AcnHost
    const magnitudeStorage = yield* MagnitudeStorage
    const auth = magnitudeStorage.auth
    const storage = makeGlobalStorage({ root: host.dataDir })
    const config = yield* makeConfigStorage().pipe(
      Effect.provideService(GlobalStorage, storage),
    )
    const writes = yield* Effect.makeSemaphore(1)

    // One reader and one writer for the setting, so every caller sees the same answer.
    const readPreference = readStructuredFile(
      storage.paths.configFile,
      MagnitudeConfigSchema.pick("hubPreference"),
    ).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.flatMap((result) => result._tag === "Invalid"
        ? Effect.fail(fail("The model source preference could not be read."))
        : Effect.succeed(result._tag === "Missing"
          ? "auto" as const
          : Option.getOrElse(result.value.hubPreference, () => "auto" as const))),
    )
    const saved = yield* SubscriptionRef.make(yield* readPreference.pipe(Effect.orElseSucceed(() => "auto" as const)))

    const readToken = auth.getModelScope.pipe(
      Effect.mapError(() => fail("The saved ModelScope token could not be read.")),
      Effect.map(Option.isSome),
    )

    return ModelSources.of({
      modelScopeToken: readToken,
      hubPreference: SubscriptionRef.get(saved),
      hubPreferenceChanges: saved.changes,
      signInToModelScope: (value) => Effect.gen(function* () {
        const token = value.trim()
        if (token.length === 0) {
          return yield* Effect.fail(fail("A ModelScope token must not be empty."))
        }
        yield* auth.setModelScope({ type: "token", token: Redacted.make(token) }).pipe(
          Effect.mapError(() => fail("The ModelScope token could not be saved. Check access to the Magnitude configuration and try again.")),
        )
      }),
      signOutOfModelScope: auth.removeModelScope.pipe(
        Effect.mapError(() => fail("The saved ModelScope token could not be removed.")),
      ),
      setHubPreference: (preference) => writes.withPermits(1)(Effect.gen(function* () {
        yield* config.update((current) => ({ ...current, hubPreference: Option.some(preference) })).pipe(
          Effect.mapError(() => fail("The model source preference could not be saved. Check access to the Magnitude configuration and try again.")),
        )
        yield* SubscriptionRef.set(saved, preference)
      })),
    })
  }))

/**
 * Hands ICN the ModelScope token and the source preference once ICN is up and again whenever either
 * changes, so both apply without restarting it; a change also tells clients their model reads are
 * stale. A delivery ICN refuses is logged and retried on the next change.
 */
export const ModelSourcesDeliveryLive: Layer.Layer<
  never,
  never,
  ModelSources | IcnModelSources | AcnChanges | MagnitudeStorage
> = Layer.scopedDiscard(Effect.gen(function* () {
  const sources = yield* ModelSources
  const icn = yield* IcnModelSources
  const changes = yield* AcnChanges
  const auth = (yield* MagnitudeStorage).auth

  const deliverToken = auth.getModelScope.pipe(
    Effect.orElseSucceed(() => Option.none()),
    Effect.flatMap((stored) => icn.configureModelScope(Option.map(stored, (credential) => credential.token))),
    Effect.catchAll((error) => Effect.logWarning("The inference service did not accept the ModelScope token; it stays anonymous").pipe(
      Effect.annotateLogs({ cause: error._tag }),
    )),
  )
  const deliverPreference = sources.hubPreference.pipe(
    Effect.flatMap((preference) => icn.configureHubPreference(preference)),
    Effect.catchAll((error) => Effect.logWarning("The inference service did not accept the model source preference").pipe(
      Effect.annotateLogs({ cause: error._tag }),
    )),
  )

  yield* deliverToken
  yield* deliverPreference
  const publish = changes.publish({ operation: "getModelSources" })
  yield* sources.hubPreferenceChanges.pipe(
    Stream.drop(1),
    Stream.runForEach((preference) => icn.configureHubPreference(preference).pipe(
      Effect.catchAll((error) => Effect.logWarning("The inference service did not accept the model source preference").pipe(
        Effect.annotateLogs({ cause: error._tag }),
      )),
      Effect.zipRight(publish),
    )),
    Effect.forkScoped,
  )
}))
