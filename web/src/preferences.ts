import { Atom } from "@effect-atom/atom-react"

/** Set at startup when the saved preferences couldn't be read; the window then follows the system. */
export const preferencesReadError = Atom.keepAlive(Atom.make<string | null>(null))
