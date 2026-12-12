import { Schema } from "effect"

/** Where a search looks first, and where a repository the catalog does not name is read from. */
export const HubPreferenceSchema = Schema.Literal("auto", "modelscope", "huggingFace")
export type HubPreference = typeof HubPreferenceSchema.Type

/** What the model sources are set to: whether a ModelScope token is saved, and where searches look. */
export const ModelSourceStateSchema = Schema.Struct({
  modelScope: Schema.Struct({ signedIn: Schema.Boolean }),
  hubPreference: HubPreferenceSchema,
})
export type ModelSourceState = typeof ModelSourceStateSchema.Type

export class ModelSourcesFailed extends Schema.TaggedError<ModelSourcesFailed>()("ModelSourcesFailed", {
  message: Schema.String,
}) {}
