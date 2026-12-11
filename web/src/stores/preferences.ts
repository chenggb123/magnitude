import type { ViewerPreferences } from "@magnitudedev/sdk/desktop-host"
import { useAppearancePreference } from "./appearance-store"
import { useLanguagePreference } from "../i18n/language"

/** What this window's viewer chose: appearance and language, each following the system until chosen. */
export const useViewerPreferences = (): ViewerPreferences => ({
  appearance: useAppearancePreference(),
  language: useLanguagePreference(),
})
