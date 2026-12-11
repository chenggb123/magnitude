import { Context, Schema, type Effect, type Option, type Stream } from "effect"
import type { ApplicationSnapshot, ViewerPreferences } from "@magnitudedev/sdk/desktop-host"
import type { HostAction, ModelTrayPresentation, QuitFailureDecision } from "./contracts"

export class ApplicationHostFailed extends Schema.TaggedError<ApplicationHostFailed>()("ApplicationHostFailed", {
  message: Schema.String,
}) {}

/** Window chrome of a native application window. */
export interface HostWindow {
  readonly platform: string
}

/** Where the viewer's own preferences are kept: Electron main, or the browser. */
export interface HostViewerPreferences {
  readonly read: Effect.Effect<ViewerPreferences, ApplicationHostFailed>
  readonly save: (preferences: ViewerPreferences) => Effect.Effect<void, ApplicationHostFailed>
}

/** What the native open dialog chooses: one folder. */
export interface HostOpenPathRequest {
  readonly title: string
  readonly defaultPath: Option.Option<string>
}

/** The native shell around the window: tray, menus, the native open dialog, and requests raised by Electron main. */
export interface HostShell {
  readonly actions: Stream.Stream<HostAction, ApplicationHostFailed>
  readonly presentModel: (value: typeof ModelTrayPresentation.Type) => Effect.Effect<void, ApplicationHostFailed>
  readonly resolveQuitFailure: (decision: QuitFailureDecision) => Effect.Effect<void, ApplicationHostFailed>
  readonly retryService: Effect.Effect<void, ApplicationHostFailed>
  readonly chooseOpenPath: (request: HostOpenPathRequest) => Effect.Effect<Option.Option<string>, ApplicationHostFailed>
  /** The desktop owner's own view of the service and tray, available even when ACN is down. */
  readonly application: Stream.Stream<ApplicationSnapshot, ApplicationHostFailed>
}

/**
 * What the machine showing the UI provides. Electron provides every group; a browser provides only
 * viewer preferences. Pages show a control when its capability is present. Everything about the machine
 * running Magnitude, including its owner, comes from ACN instead.
 */
export interface ApplicationHost {
  readonly window: Option.Option<HostWindow>
  readonly viewerPreferences: HostViewerPreferences
  readonly shell: Option.Option<HostShell>
}
export const ApplicationHost = Context.GenericTag<ApplicationHost>("client/ApplicationHost")
