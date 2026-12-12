import { Rpc } from "@effect/rpc"
import { Schema } from "effect"
import { atMostOnce, replaySafe } from "../transport/recovery"
import { HubPreferenceSchema, ModelSourcesFailed, ModelSourceStateSchema } from "../schemas/model-sources"

/** Whether a ModelScope token is saved and where model searches look first. The token is never returned. */
const GetModelSourceState = Rpc.make("GetModelSourceState", {
  payload: Schema.Struct({}),
  success: ModelSourceStateSchema,
  error: ModelSourcesFailed,
}).pipe(replaySafe)

/** Saves a pasted access token. ModelScope has no browser or device flow. */
const SetModelScopeToken = Rpc.make("SetModelScopeToken", {
  payload: Schema.Struct({ token: Schema.NonEmptyTrimmedString }),
  success: Schema.Struct({}),
  error: ModelSourcesFailed,
}).pipe(atMostOnce)

const SignOutOfModelScope = Rpc.make("SignOutOfModelScope", {
  payload: Schema.Struct({}),
  success: Schema.Struct({}),
  error: ModelSourcesFailed,
}).pipe(atMostOnce)

/** Where later searches look first, and where a repository the catalog does not name is read from. */
const SetHubPreference = Rpc.make("SetHubPreference", {
  payload: Schema.Struct({ preference: HubPreferenceSchema }),
  success: Schema.Struct({}),
  error: ModelSourcesFailed,
}).pipe(atMostOnce)

export const ModelSources = {
  getModelSourceState: GetModelSourceState,
  setModelScopeToken: SetModelScopeToken,
  signOutOfModelScope: SignOutOfModelScope,
  setHubPreference: SetHubPreference,
}
