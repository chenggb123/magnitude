import { Effect } from "effect"
import { HubPreferenceSchema, ModelSourceStateSchema, type HubPreference, type ModelSourceState } from "@magnitudedev/sdk"
import { withClient } from "./inference-client"
import { asJson, commandEffect, jsonDocument, type JsonOption } from "./output"

/** Runs a command whose failure the CLI reports in its own words. */
export const execute = (command: Effect.Effect<void>): Promise<void> => Effect.runPromise(command)

/** What a viewer is told about each source, and which repository a search asks first. */
export const HUB_PREFERENCES: ReadonlyArray<HubPreference> = ["auto", "modelscope", "huggingFace"]
export { HubPreferenceSchema }

export const renderSourceState = (state: ModelSourceState): string => [
  state.modelScope.signedIn
    ? "Signed in to ModelScope."
    : "Not signed in to ModelScope. Sign in for gated models: magnitude modelscope login --token <token>",
  sourcePreferenceLine(state.hubPreference),
  "",
].join("\n")

/** The preference in the words a viewer reads, with what "auto" means spelled out. */
export const sourcePreferenceLine = (preference: HubPreference): string => {
  switch (preference) {
    case "auto": return "Model source: auto (ModelScope first, then Hugging Face)"
    case "modelscope": return "Model source: ModelScope only"
    case "huggingFace": return "Model source: Hugging Face only"
  }
}

export const sourceStateJson = jsonDocument(ModelSourceStateSchema, (state: ModelSourceState) => state)

export const showSourceStatus = (options: JsonOption = {}) => commandEffect({
  effect: withClient((client) => client.modelSources.getModelSourceState({})),
  render: renderSourceState,
  json: asJson(options, sourceStateJson),
})

/** Saves a pasted access token: ModelScope has no browser or device flow. */
export const signInToModelScope = (token: string, options: JsonOption = {}) => commandEffect({
  effect: withClient((client) => client.modelSources.setModelScopeToken({ token }).pipe(
    Effect.zipRight(client.modelSources.getModelSourceState({})),
  )),
  render: () => "Signed in to ModelScope.\n",
  json: asJson(options, sourceStateJson),
})

export const signOutOfModelScope = (options: JsonOption = {}) => commandEffect({
  effect: withClient((client) => client.modelSources.signOutOfModelScope({}).pipe(
    Effect.zipRight(client.modelSources.getModelSourceState({})),
  )),
  render: () => "Signed out of ModelScope.\n",
  json: asJson(options, sourceStateJson),
})

/** Chooses where later searches look first; the catalog still owns each repository's own source. */
export const setHubPreference = (preference: HubPreference, options: JsonOption = {}) => commandEffect({
  effect: withClient((client) => client.modelSources.setHubPreference({ preference }).pipe(
    Effect.zipRight(client.modelSources.getModelSourceState({})),
  )),
  render: renderSourceState,
  json: asJson(options, sourceStateJson),
})
