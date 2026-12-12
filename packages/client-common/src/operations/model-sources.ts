import { ModelSources as Rpcs } from "@magnitudedev/sdk";
import { Group, QueryClient } from "@magnitudedev/effect-query";
import { mutation, query } from "./bind";

/**
 * Whether a ModelScope token is saved, and where model searches look first. ACN pokes it whenever
 * either changes, including a change made from a terminal.
 */
const GetModelSourceState = query(Rpcs.getModelSourceState, (client) => client.modelSources.getModelSourceState);
const synchronize = () => QueryClient.invalidate(GetModelSourceState.match({}));

const SetModelScopeToken = mutation(Rpcs.setModelScopeToken, (client) => client.modelSources.setModelScopeToken, { synchronize });
const SignOutOfModelScope = mutation(Rpcs.signOutOfModelScope, (client) => client.modelSources.signOutOfModelScope, { synchronize });
const SetHubPreference = mutation(Rpcs.setHubPreference, (client) => client.modelSources.setHubPreference, { synchronize });

export const ModelSources = Group.make({
  GetModelSourceState,
  SetModelScopeToken,
  SignOutOfModelScope,
  SetHubPreference,
});
