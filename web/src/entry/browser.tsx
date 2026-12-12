import { Effect, Option, Schema } from "effect"
import { ViewerPreferences } from "@magnitudedev/sdk/desktop-host"
import { ApplicationHostFailed, type ApplicationHost } from "@magnitudedev/client-common"
import { renderApplication } from "../run"

const PREFERENCES_KEY = "magnitude:viewer-preferences"
/** The key appearance was kept under before language joined it. */
const LEGACY_APPEARANCE_KEY = "magnitude:appearance"

const readPreferences = (): typeof ViewerPreferences.Type => {
  const saved = window.localStorage.getItem(PREFERENCES_KEY)
  if (saved !== null) return Schema.decodeUnknownSync(ViewerPreferences)(JSON.parse(saved))
  const appearance = window.localStorage.getItem(LEGACY_APPEARANCE_KEY)
  return { appearance: Schema.is(Schema.Literal("system", "light", "dark"))(appearance) ? appearance : "system", language: "system" }
}

/** A browser keeps the viewer's preferences; everything about the server comes from ACN. */
const host: ApplicationHost = {
  window: Option.none(),
  viewerPreferences: {
    read: Effect.try({ try: readPreferences, catch: () => new ApplicationHostFailed({ message: "The saved preferences could not be read." }) }),
    save: preferences => Effect.try({ try: () => window.localStorage.setItem(PREFERENCES_KEY, JSON.stringify(Schema.encodeSync(ViewerPreferences)(preferences))), catch: () => new ApplicationHostFailed({ message: "The preferences could not be saved in this browser." }) }),
  },
  shell: Option.none(),
}

renderApplication({ host, origin: Effect.succeed(window.location.origin), navigation: "location", canSignIn: true, reconnect: "OnConnect" })
