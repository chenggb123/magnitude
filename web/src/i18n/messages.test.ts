import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { expect, it } from "vitest"
import { chinese } from "./zh"

const sources = (directory: string): ReadonlyArray<string> =>
  readdirSync(directory).flatMap(name => {
    const path = join(directory, name)
    if (statSync(path).isDirectory()) return name === "i18n" ? [] : sources(path)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })

/** Every message the interface translates, whether spoken plainly or with markup in it. */
const translatedMessages = (): ReadonlyArray<{ readonly message: string; readonly file: string }> =>
  sources(join(import.meta.dirname, "..")).flatMap(file => {
    const source = readFileSync(file, "utf8")
    const at = relative(join(import.meta.dirname, ".."), file).replace(/\\/g, "/")
    const plain = [...source.matchAll(/\bt\(\s*(["'])((?:\\[\s\S]|(?!\1)[^\\])*)\1/g)].map(match => match[2]!)
    const markup = [...source.matchAll(/\<T\s+message=\{?(["'])((?:\\[\s\S]|(?!\1)[^\\])*)\1\}?/g)].map(match => match[2]!)
    return [...plain, ...markup].map(message => ({ message, file: at }))
  })

it("writes every translated message in the Chinese dictionary", () => {
  const missing = translatedMessages().filter(({ message }) => !Object.hasOwn(chinese, message))
  expect(missing.map(({ message, file }) => `${file}: ${message}`)).toEqual([])
})

it("gives every message its own entry", () => {
  const written = readFileSync(join(import.meta.dirname, "zh.ts"), "utf8")
  const keys = [...written.matchAll(/^  ("(?:[^"\\]|\\.)*"):/gm)].map(match => JSON.parse(match[1]) as string)
  expect(keys.filter((key, index) => keys.indexOf(key) !== index)).toEqual([])
})
