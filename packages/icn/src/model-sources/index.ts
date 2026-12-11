import { Context, Effect, Layer, Option, Redacted } from "effect"
import { IcnClient, type IcnClientService } from "../client.js"

export type ModelScopeCredentialError = Effect.Effect.Error<ReturnType<IcnClientService["huggingFace"]["configureModelScopeCredential"]>>
export type HubPreferenceError = Effect.Effect.Error<ReturnType<IcnClientService["huggingFace"]["configureHubPreference"]>>
export type HubPreference = Parameters<IcnClientService["huggingFace"]["configureHubPreference"]>[0]["payload"]

/**
 * The ModelScope token ICN presents on ModelScope requests, and where searches look first. Both
 * apply at once, without restarting ICN; ICN never returns the token.
 */
export interface IcnModelSourcesService {
  readonly configureModelScope: (token: Option.Option<Redacted.Redacted<string>>) => Effect.Effect<void, ModelScopeCredentialError>
  readonly configureHubPreference: (preference: HubPreference) => Effect.Effect<void, HubPreferenceError>
}
export class IcnModelSources extends Context.Tag("@magnitudedev/icn/IcnModelSources")<
  IcnModelSources,
  IcnModelSourcesService
>() {}

export const makeIcnModelSources = (): Layer.Layer<IcnModelSources, never, IcnClient> =>
  Layer.effect(IcnModelSources, Effect.map(IcnClient, (client) => IcnModelSources.of({
    configureModelScope: (token) => client.huggingFace.configureModelScopeCredential({
      payload: { token: Option.map(token, Redacted.value) },
    }).pipe(Effect.asVoid),
    configureHubPreference: (preference) => client.huggingFace.configureHubPreference({
      payload: preference,
    }).pipe(Effect.asVoid),
  })))
