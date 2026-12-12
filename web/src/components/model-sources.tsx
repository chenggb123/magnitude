import { useMemo, useState } from "react"
import { Atom, Result, useAtomSet, useAtomValue } from "@effect-atom/atom-react"
import { Cause, Effect, Option } from "effect"
import type { HubPreference } from "@magnitudedev/sdk"
import { useAgentClient } from "@magnitudedev/client-common"
import { Button } from "./ui/button"
import { Input } from "./ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select"
import { SettingsRow } from "./settings-row"
import { ErrorNotice, type NoticeContent } from "./error-notice"
import { useTranslate } from "../i18n/language"

const failureNotice = (cause: Cause.Cause<unknown>, title: string): NoticeContent => {
  const description = Cause.failureOption(cause).pipe(
    Option.map((error) => error !== null && typeof error === "object" && "message" in error && typeof error.message === "string" ? error.message : ""),
    Option.getOrElse(() => ""),
  )
  return { title, description: description.length > 0 ? description : "Try again." }
}

/**
 * ModelScope: a pasted access token (its site has no browser flow), and where a search looks first.
 * Which hub publishes a repository is the catalog's, so this setting only decides what a search
 * asks, and what a pasted repository is read from.
 */
export function ModelScopeRow() {
  const t = useTranslate()
  const client = useAgentClient()
  const state = useAtomValue(client.ModelSources.GetModelSourceState({})).result
  const setToken = useAtomSet(client.ModelSources.SetModelScopeToken)
  const setting = useAtomValue(client.ModelSources.SetModelScopeToken)
  const signOut = useAtomSet(client.ModelSources.SignOutOfModelScope)
  const signingOut = useAtomValue(client.ModelSources.SignOutOfModelScope)
  const [token, setTyped] = useState("")
  const signedIn = Result.isSuccess(state) ? state.value.modelScope.signedIn : false
  const pending = setting.waiting || signingOut.waiting
  const notice = !pending && Result.isFailure(setting)
    ? failureNotice(setting.cause, t("The ModelScope token wasn’t saved"))
    : !pending && Result.isFailure(signingOut) ? failureNotice(signingOut.cause, t("Couldn’t sign out of ModelScope"))
    : !pending && Result.isFailure(state) ? { title: t("Couldn’t read your model sources"), description: t("Check the service in Settings, then try again.") }
    : undefined
  if (signedIn) return <SettingsRow label={t("ModelScope")} hint={t("Signed in. ModelScope no longer asks for a token.")} alert={notice && <ErrorNotice {...notice} />}
    control={<Button size="sm" variant="outline" disabled={pending} onClick={() => signOut({})}>{t("Sign out")}</Button>} />
  return <SettingsRow label={t("ModelScope")}
    hint={t("A gated model needs an access token from modelscope.cn. Paste it here; it is saved on this computer only.")}
    alert={notice && <ErrorNotice {...notice} />}
    control={<Button size="sm" variant="outline" disabled={pending || token.trim().length === 0} onClick={() => { setToken({ token: token.trim() }); setTyped("") }}>{setting.waiting ? t("Saving…") : t("Save token")}</Button>}>
    <div className="mt-2">
      <Input aria-label={t("ModelScope access token")} type="password" autoComplete="off" spellCheck={false} value={token}
        placeholder={t("Access token")} onChange={(event) => setTyped(event.target.value)} className="max-w-md font-mono" />
    </div>
  </SettingsRow>
}

const preferenceLabel = (preference: HubPreference, t: ReturnType<typeof useTranslate>): string => {
  switch (preference) {
    case "auto": return t("Auto")
    case "modelscope": return t("ModelScope only")
    case "huggingFace": return t("Hugging Face only")
  }
}

/** Where a search looks first: the catalog still owns which hub publishes each repository. */
export function ModelSourcePreferenceRow() {
  const t = useTranslate()
  const client = useAgentClient()
  const state = useAtomValue(client.ModelSources.GetModelSourceState({})).result
  const save = useAtomSet(client.ModelSources.SetHubPreference)
  const saving = useAtomValue(client.ModelSources.SetHubPreference)
  const current: HubPreference = Result.isSuccess(state) ? state.value.hubPreference : "auto"
  const choices = useMemo(() => (["auto", "modelscope", "huggingFace"] as const).map((preference) => ({
    value: preference,
    label: preferenceLabel(preference, t),
  })), [t])
  return <SettingsRow label={t("Model source")}
    hint={t("Where a search looks first. A model Magnitude has published from a specific source still comes from it.")}
    alert={!saving.waiting && Result.isFailure(saving) ? <ErrorNotice {...failureNotice(saving.cause, t("The model source wasn’t saved"))} /> : undefined}
    control={<Select items={choices} value={current} disabled={saving.waiting || !Result.isSuccess(state)}
      onValueChange={(next) => { if (next === "auto" || next === "modelscope" || next === "huggingFace") save({ preference: next }) }}>
      <SelectTrigger aria-label={t("Model source")} className="min-w-52"><SelectValue /></SelectTrigger>
      <SelectContent>{choices.map((choice) => <SelectItem key={choice.value} value={choice.value}>{choice.label}</SelectItem>)}</SelectContent>
    </Select>} />
}
