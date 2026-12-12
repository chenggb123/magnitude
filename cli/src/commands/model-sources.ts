import type { Command } from "@commander-js/extra-typings"
import type { HubPreference } from "@magnitudedev/sdk"

const loadRuntime = () => import("./model-sources-runtime")

const JSON_HELP = "Print one machine-readable JSON document"

/**
 * ModelScope has no browser or device flow: a viewer copies an access token from its site and pastes
 * it here. The source preference says where a search looks first; which hub publishes a repository
 * is the catalog's, not this setting's.
 */
export const registerModelSourceCommands = (program: Command): void => {
  const modelScope = program.command("modelscope")
    .description("Sign Magnitude in to ModelScope for gated models, and choose where model searches look first")
  modelScope.command("login")
    .description("Sign in with an access token from https://modelscope.cn/my/myaccesstoken")
    .option("--token <token>", "The access token; asked for when it is not given")
    .option("--json", JSON_HELP)
    .action(async (options) => {
      const token = options.token ?? process.env.MODELSCOPE_API_TOKEN ?? await askForToken()
      if (token === undefined) throw new Error("A ModelScope token is required: pass --token.")
      const { execute, signInToModelScope } = await loadRuntime()
      await execute(signInToModelScope(token, options))
    })
  modelScope.command("status")
    .description("Show whether Magnitude holds a ModelScope token, and where searches look first")
    .option("--json", JSON_HELP)
    .action(async (options) => {
      const { execute, showSourceStatus } = await loadRuntime()
      await execute(showSourceStatus(options))
    })
  modelScope.command("logout")
    .description("Remove the saved ModelScope token")
    .option("--json", JSON_HELP)
    .action(async (options) => {
      const { execute, signOutOfModelScope } = await loadRuntime()
      await execute(signOutOfModelScope(options))
    })
  modelScope.command("source")
    .description("Choose where model searches look first: auto, modelscope, or huggingFace")
    .argument("<preference>", "auto (ModelScope first, then Hugging Face), modelscope, or huggingFace")
    .option("--json", JSON_HELP)
    .action(async (preference, options) => {
      if (preference !== "auto" && preference !== "modelscope" && preference !== "huggingFace") {
        throw new Error(`Unknown model source "${preference}": choose auto, modelscope, or huggingFace.`)
      }
      const { execute, setHubPreference } = await loadRuntime()
      await execute(setHubPreference(preference satisfies HubPreference, options))
    })
}

/** Reads a token from standard input without echoing it, for a terminal. */
const askForToken = async (): Promise<string | undefined> => {
  if (process.stdin.isTTY !== true) {
    const chunks: Array<Buffer> = []
    for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk))
    const value = Buffer.concat(chunks).toString("utf8").trim()
    return value.length > 0 ? value : undefined
  }
  process.stdout.write("ModelScope access token: ")
  return new Promise((resolve) => {
    const stdin = process.stdin
    stdin.setRawMode?.(true)
    stdin.resume()
    stdin.setEncoding("utf8")
    let value = ""
    const done = (result: string | undefined) => {
      stdin.setRawMode?.(false)
      stdin.pause()
      stdin.removeListener("data", onData)
      process.stdout.write("\n")
      resolve(result)
    }
    const onData = (input: string) => {
      for (const character of input) {
        if (character === "\r" || character === "\n") return done(value.trim().length > 0 ? value.trim() : undefined)
        if (character === "\u0003") return done(undefined)
        if (character === "\u007f") value = value.slice(0, -1)
        else value += character
      }
    }
    stdin.on("data", onData)
  })
}
