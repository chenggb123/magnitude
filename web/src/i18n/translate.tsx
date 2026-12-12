import { Fragment, type ReactNode } from "react"
import { useTranslate } from "./language"

/**
 * A message whose placeholders are markup rather than words: the translation decides where each piece
 * goes, so a sentence split by a code span or a link still reads in the language's own order.
 */
export function T({ message, params }: { message: string; params: Readonly<Record<string, ReactNode>> }) {
  const t = useTranslate()
  return <>{t(message).split(/(\{\w+\})/g).map((part, index) => {
    const name = /^\{(\w+)\}$/.exec(part)?.[1]
    return <Fragment key={index}>{name !== undefined && Object.hasOwn(params, name) ? params[name] : part}</Fragment>
  })}</>
}
