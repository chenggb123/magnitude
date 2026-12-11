import { Option } from "effect"
import type { MachineMeasurement, MachineMeasurementPhase } from "@magnitudedev/sdk"
import { t } from "../../i18n/language"

export const HARDWARE_BENCHMARK_TITLE = "Benchmarking your hardware"

const phaseSubtitle = (phase: MachineMeasurementPhase): string => {
  switch (phase) {
    case "Baseline": return t("Testing baseline compute")
    case "MemoryAndStorage": return t("Testing memory and SSD speed")
    case "TokenGeneration": return t("Testing token generation speed")
    case "PromptProcessing": return t("Testing prompt processing speed")
    case "LongContextAttention": return t("Testing long-context attention")
  }
}

/** Shared status view for the hardware benchmark across onboarding and the Models empty state. */
export interface HardwareBenchmarkView {
  readonly title: string
  readonly subtitle: string
  readonly percent: number | null
  readonly fraction: number | null
  readonly failed: boolean
}

const retryLabel = (retryAt: number): string => {
  const formatted = new Date(retryAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
  return `Could not benchmark hardware · retrying at ${formatted}`
}

/**
 * Standardized benchmark state while recommendations are still settling. Returns `null` once recommendations are
 * complete.
 */
export const hardwareBenchmarkView = (
  measurement: MachineMeasurement | null,
  complete: boolean,
  hasGpu = true,
): HardwareBenchmarkView | null => {
  if (complete) return null
  if (measurement === null) {
    return {
      title: t(HARDWARE_BENCHMARK_TITLE),
      subtitle: phaseSubtitle("Baseline"),
      percent: 0,
      fraction: 0,
      failed: false,
    }
  }
  switch (measurement._tag) {
    case "Unmeasured":
      return {
        title: t(HARDWARE_BENCHMARK_TITLE),
        subtitle: hasGpu ? t("Waiting for your GPU to be free") : t("Waiting for your machine to be ready"),
        percent: null,
        fraction: null,
        failed: false,
      }
    case "Measuring": {
      const progress = Option.getOrNull(measurement.progress)
      const fraction = progress ? Math.min(1, Math.max(0, progress.completed / progress.total)) : 0
      return {
        title: t(HARDWARE_BENCHMARK_TITLE),
        subtitle: phaseSubtitle(progress ? progress.phase : "Baseline"),
        percent: Math.round(fraction * 100),
        fraction,
        failed: false,
      }
    }
    case "Measured":
      return {
        title: t(HARDWARE_BENCHMARK_TITLE),
        subtitle: t("Ranking models for your machine"),
        percent: 100,
        fraction: 1,
        failed: false,
      }
    case "Failed":
      return {
        title: t(HARDWARE_BENCHMARK_TITLE),
        subtitle: retryLabel(measurement.retryAt),
        percent: null,
        fraction: null,
        failed: true,
      }
  }
}
