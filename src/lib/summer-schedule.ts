import prisma from "@/lib/prisma"
import { Shift } from "@prisma/client"

export const SUMMER_SCHEDULE_SETTING_KEY = "SUMMER_SCHEDULE_MODE_V1"

export interface SummerScheduleConfig {
  enabled: boolean
  weekdayEntry: string // "08:00" (8:00 AM - 5:00 PM)
  weekdayExit: string // "17:00"
  saturdayEntry: string // "07:00" (7:00 AM - 4:00 PM)
  saturdayExit: string // "16:00"
  updatedAt?: string
}

export const DEFAULT_SUMMER_SCHEDULE_CONFIG: SummerScheduleConfig = {
  enabled: false,
  weekdayEntry: "08:00",
  weekdayExit: "17:00",
  saturdayEntry: "07:00",
  saturdayExit: "16:00",
}

let cachedSummerConfig: SummerScheduleConfig | null = null
let cachedAt = 0
const CACHE_TTL_MS = 10_000

export async function getSummerScheduleConfig(
  forceReload = false
): Promise<SummerScheduleConfig> {
  const now = Date.now()
  if (!forceReload && cachedSummerConfig && now - cachedAt < CACHE_TTL_MS) {
    return cachedSummerConfig
  }

  try {
    const row = await prisma.systemSetting.findUnique({
      where: { key: SUMMER_SCHEDULE_SETTING_KEY },
    })
    if (row?.value) {
      const parsed = JSON.parse(row.value)
      if (parsed && typeof parsed === "object") {
        const resolved: SummerScheduleConfig = {
          ...DEFAULT_SUMMER_SCHEDULE_CONFIG,
          ...parsed,
          enabled: Boolean(parsed.enabled),
        }
        cachedSummerConfig = resolved
        cachedAt = now
        return resolved
      }
    }
  } catch (err) {
    console.warn("[summer-schedule] Error leyendo configuración de verano:", err)
  }

  cachedSummerConfig = { ...DEFAULT_SUMMER_SCHEDULE_CONFIG }
  cachedAt = now
  return cachedSummerConfig
}

export async function setSummerScheduleConfig(
  enabled: boolean
): Promise<SummerScheduleConfig> {
  const next: SummerScheduleConfig = {
    ...DEFAULT_SUMMER_SCHEDULE_CONFIG,
    enabled: Boolean(enabled),
    updatedAt: new Date().toISOString(),
  }

  cachedSummerConfig = next
  cachedAt = Date.now()

  await prisma.systemSetting.upsert({
    where: { key: SUMMER_SCHEDULE_SETTING_KEY },
    update: {
      value: JSON.stringify(next),
      description:
        "Modo Horario de Verano para Técnicos (Intermedio L-V 08:00-17:00, Sábado 07:00-16:00)",
    },
    create: {
      key: SUMMER_SCHEDULE_SETTING_KEY,
      value: JSON.stringify(next),
      description:
        "Modo Horario de Verano para Técnicos (Intermedio L-V 08:00-17:00, Sábado 07:00-16:00)",
    },
  })

  return next
}

export interface ResolvedSummerShift {
  shift: Shift
  expectedEntryTime: string
  expectedExitTime: string
  label: string
}

/**
 * Si el Modo Horario de Verano está activo, todos los técnicos pasan a Turno Intermedio:
 * - Lunes a Viernes (1..5): 08:00 AM — 05:00 PM
 * - Sábados (6): 07:00 AM — 04:00 PM
 * - Domingos (0): retorna null para respetar guardias dominicales o descansos.
 */
export function resolveSummerShiftForDay(
  dayOfWeek: number,
  config: SummerScheduleConfig
): ResolvedSummerShift | null {
  if (!config.enabled) return null

  if (dayOfWeek >= 1 && dayOfWeek <= 5) {
    return {
      shift: Shift.INTERMEDIO,
      expectedEntryTime: config.weekdayEntry || "08:00",
      expectedExitTime: config.weekdayExit || "17:00",
      label: "Horario de Verano (L-V 8:00 AM — 5:00 PM)",
    }
  }

  if (dayOfWeek === 6) {
    return {
      shift: Shift.INTERMEDIO,
      expectedEntryTime: config.saturdayEntry || "07:00",
      expectedExitTime: config.saturdayExit || "16:00",
      label: "Horario de Verano (Sábado 7:00 AM — 4:00 PM)",
    }
  }

  return null
}
