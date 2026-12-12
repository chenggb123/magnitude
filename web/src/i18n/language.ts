import type { LanguagePreference } from "@magnitudedev/sdk/desktop-host"
import { useMemo, useSyncExternalStore } from "react"
import { chinese } from "./zh"

export type { LanguagePreference }
/** A language the interface speaks itself, as opposed to following the system. */
export type ResolvedLanguage = Exclude<LanguagePreference, "system">

/** What a translator takes: the English message the interface is written in, and its substitutions. */
export type Translate = (message: string, params?: Readonly<Record<string, string | number>>) => string

const listeners = new Set<() => void>()
let preference: LanguagePreference = "system"
let initialized = false

/** The interface speaks Chinese when the system asks for any Chinese variant, and English otherwise. */
const systemLanguage = (): ResolvedLanguage => {
  if (typeof navigator === "undefined") return "en"
  const preferred = navigator.languages?.length ? navigator.languages : [navigator.language]
  return preferred.some(language => language.toLowerCase().startsWith("zh")) ? "zh-CN" : "en"
}

export const getResolvedLanguage = (): ResolvedLanguage => preference === "system" ? systemLanguage() : preference

const dictionaries: Readonly<Record<ResolvedLanguage, Readonly<Record<string, string>>>> = { en: {}, "zh-CN": chinese }

const substitute = (message: string, params?: Readonly<Record<string, string | number>>): string => params === undefined ? message
  : message.replace(/\{(\w+)\}/g, (placeholder, name: string) => Object.hasOwn(params, name) ? String(params[name]) : placeholder)

/** The message in `language`, or in the English it is written in when that language has no translation. */
export const translateIn = (language: ResolvedLanguage, message: string, params?: Readonly<Record<string, string | number>>): string =>
  substitute(dictionaries[language][message] ?? message, params)

/** The message in the language this window speaks now. */
export const t: Translate = (message, params) => translateIn(getResolvedLanguage(), message, params)

const applyLanguage = (): void => {
  const language = getResolvedLanguage()
  if (typeof document !== "undefined") document.documentElement.lang = language
  listeners.forEach(listener => listener())
}

export const initializeLanguage = (initial: LanguagePreference = "system"): void => {
  if (initialized) return
  initialized = true
  preference = initial
  // The system's language arrives through `languagechange`, which has no media-query equivalent.
  if (typeof window !== "undefined") window.addEventListener("languagechange", () => { if (preference === "system") applyLanguage() })
  applyLanguage()
}

export const setLanguagePreference = (next: LanguagePreference): void => {
  if (preference === next) return
  preference = next
  applyLanguage()
}

export const getLanguagePreference = (): LanguagePreference => preference

export const subscribeLanguage = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useLanguagePreference = (): LanguagePreference =>
  useSyncExternalStore(subscribeLanguage, getLanguagePreference, () => "system" as const)

export const useResolvedLanguage = (): ResolvedLanguage =>
  useSyncExternalStore(subscribeLanguage, getResolvedLanguage, () => "en" as const)

/** The translator bound to the language this window speaks, so a language change rerenders the caller. */
export const useTranslate = (): Translate => {
  const language = useResolvedLanguage()
  return useMemo(() => (message, params) => translateIn(language, message, params), [language])
}
