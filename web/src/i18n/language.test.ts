import { describe, expect, it } from "vitest"
import { getResolvedLanguage, setLanguagePreference, t, translateIn } from "./language"

describe("the language the interface speaks", () => {
  it("translates a message into Chinese and leaves a message it doesn't know in English", () => {
    expect(translateIn("zh-CN", "Models")).toBe("模型")
    expect(translateIn("en", "Models")).toBe("Models")
    expect(translateIn("zh-CN", "A message nothing has translated")).toBe("A message nothing has translated")
  })

  it("fills the parts of a message it is given", () => {
    expect(translateIn("zh-CN", "{count} quants", { count: 3 })).toBe("3 个量化版本")
    expect(translateIn("zh-CN", "{count} quants", {})).toBe("{count} 个量化版本")
  })

  it("speaks the chosen language, and English before one is chosen", () => {
    setLanguagePreference("en")
    expect(getResolvedLanguage()).toBe("en")
    expect(t("Models")).toBe("Models")
    setLanguagePreference("zh-CN")
    expect(getResolvedLanguage()).toBe("zh-CN")
    expect(t("Models")).toBe("模型")
    setLanguagePreference("system")
  })
})
