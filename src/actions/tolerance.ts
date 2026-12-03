"use server"

import { revalidatePath } from "next/cache"
import prisma from "@/lib/prisma"
import { requireAdmin } from "@/lib/session"
import { Shift, Role } from "@prisma/client"

export type ToleranceRuleInput = {
  id?: string
  name?: string | null
  shift?: Shift | null
  daysOfWeek?: string | null
  campusId?: string | null
  role?: Role | null
  expectedEntryTime: string // "HH:mm"
  earlyEntryToleranceMinutes?: number
  gracePeriodMinutes: number
  lateToleranceMinutes: number
  enableEarlyTolerance?: boolean
  enableLateTolerance?: boolean
}

function safeRevalidate() {
  try {
    revalidatePath("/dashboard")
    revalidatePath("/")
  } catch (err) {
    // Ignore static generation store missing error outside request context
  }
}

/**
 * Guarda o actualiza una regla de tolerancia en la base de datos.
 */
export async function upsertToleranceRuleAction(data: ToleranceRuleInput) {
  try {
    await requireAdmin()

    // Validar hora esperada
    const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/
    if (!timeRegex.test(data.expectedEntryTime)) {
      return { success: false, message: "El formato de hora debe ser HH:mm (ej: 08:00)" }
    }

    const early = data.earlyEntryToleranceMinutes !== undefined ? Number(data.earlyEntryToleranceMinutes) : 15
    const grace = Number(data.gracePeriodMinutes)
    const late = Number(data.lateToleranceMinutes)

    if (isNaN(early) || early < 0) {
      return { success: false, message: "Los minutos de anticipación permitida no pueden ser negativos." }
    }
    if (isNaN(grace) || grace < 0) {
      return { success: false, message: "Los minutos de gracia no pueden ser negativos." }
    }
    if (isNaN(late) || late < grace) {
      return { success: false, message: "La tolerancia de tardanza debe ser mayor o igual a los minutos de gracia." }
    }

    const cleanCampusId = data.campusId && data.campusId.trim() !== "" ? data.campusId : null
    const cleanRole = data.role ? data.role : null
    const cleanName = data.name && data.name.trim() !== "" ? data.name.trim() : null
    const cleanShift = data.shift ? data.shift : null
    const cleanDays = data.daysOfWeek && data.daysOfWeek.trim() !== "" ? data.daysOfWeek.trim() : null
    const enableEarly = data.enableEarlyTolerance !== undefined ? Boolean(data.enableEarlyTolerance) : true
    const enableLate = data.enableLateTolerance !== undefined ? Boolean(data.enableLateTolerance) : true

    // Si tiene ID, actualizamos directamente
    if (data.id) {
      await prisma.toleranceRule.update({
        where: { id: data.id },
        data: {
          name: cleanName,
          shift: cleanShift,
          daysOfWeek: cleanDays,
          campusId: cleanCampusId,
          role: cleanRole,
          expectedEntryTime: data.expectedEntryTime,
          earlyEntryToleranceMinutes: early,
          gracePeriodMinutes: grace,
          lateToleranceMinutes: late,
          enableEarlyTolerance: enableEarly,
          enableLateTolerance: enableLate,
        },
      })
      // Sincronizar tolerancias en cronogramas del mismo turno si aplica
      if (cleanShift) {
        await prisma.technicianSchedule.updateMany({
          where: { shift: cleanShift },
          data: {
            earlyEntryToleranceMinutes: early,
            gracePeriodMinutes: grace,
            lateToleranceMinutes: late,
            enableEarlyTolerance: enableEarly,
            enableLateTolerance: enableLate,
          },
        })
      }

      revalidatePath("/dashboard")
      revalidatePath("/")
      return { success: true, message: "Regla de horario actualizada con éxito." }
    }

    // Si no tiene ID, verificamos si ya existe una regla con el mismo alcance (sede + rol + hora/turno + días)
    const existing = await prisma.toleranceRule.findFirst({
      where: {
        campusId: cleanCampusId,
        role: cleanRole,
        expectedEntryTime: data.expectedEntryTime,
        daysOfWeek: cleanDays,
      },
    })

    if (existing) {
      await prisma.toleranceRule.update({
        where: { id: existing.id },
        data: {
          name: cleanName ?? existing.name,
          shift: cleanShift ?? existing.shift,
          daysOfWeek: cleanDays ?? existing.daysOfWeek,
          earlyEntryToleranceMinutes: early,
          gracePeriodMinutes: grace,
          lateToleranceMinutes: late,
          enableEarlyTolerance: enableEarly,
          enableLateTolerance: enableLate,
        },
      })

      if (cleanShift ?? existing.shift) {
        await prisma.technicianSchedule.updateMany({
          where: { shift: (cleanShift ?? existing.shift)! },
          data: {
            earlyEntryToleranceMinutes: early,
            gracePeriodMinutes: grace,
            lateToleranceMinutes: late,
            enableEarlyTolerance: enableEarly,
            enableLateTolerance: enableLate,
          },
        })
      }

      safeRevalidate()
      return { success: true, message: "Se actualizó la regla existente para este horario y alcance." }
    }

    await prisma.toleranceRule.create({
      data: {
        name: cleanName,
        shift: cleanShift,
        daysOfWeek: cleanDays,
        campusId: cleanCampusId,
        role: cleanRole,
        expectedEntryTime: data.expectedEntryTime,
        earlyEntryToleranceMinutes: early,
        gracePeriodMinutes: grace,
        lateToleranceMinutes: late,
        enableEarlyTolerance: enableEarly,
        enableLateTolerance: enableLate,
      },
    })

    if (cleanShift) {
      await prisma.technicianSchedule.updateMany({
        where: { shift: cleanShift },
        data: {
          earlyEntryToleranceMinutes: early,
          gracePeriodMinutes: grace,
          lateToleranceMinutes: late,
          enableEarlyTolerance: enableEarly,
          enableLateTolerance: enableLate,
        },
      })
    }

    safeRevalidate()
    return { success: true, message: "Nueva regla de tolerancia creada exitosamente." }
  } catch (error: any) {
    console.error("[upsertToleranceRuleAction]", error)
    return { success: false, message: error.message || "Error al guardar la regla de tolerancia." }
  }
}

/**
 * Activa o desactiva la restricción de hora anticipada de ingreso para una regla específica.
 */
export async function toggleRuleEarlyToleranceAction(id: string, enable: boolean) {
  try {
    await requireAdmin()
    const rule = await prisma.toleranceRule.update({
      where: { id },
      data: { enableEarlyTolerance: enable },
    })

    // Sincronizar en los cronogramas asignados a este turno para efecto en tiempo real
    if (rule.shift) {
      await prisma.technicianSchedule.updateMany({
        where: { shift: rule.shift },
        data: { enableEarlyTolerance: enable },
      })
    }

    safeRevalidate()
    return {
      success: true,
      message: enable
        ? "Restricción de hora anticipada activada para esta regla."
        : "Restricción de hora anticipada desactivada (se permite marcar libremente antes del horario).",
    }
  } catch (error: any) {
    console.error("[toggleRuleEarlyToleranceAction]", error)
    return { success: false, message: error.message || "Error al cambiar estado de hora anticipada." }
  }
}

/**
 * Activa o desactiva el control de tardanzas para una regla específica.
 */
export async function toggleRuleLateToleranceAction(id: string, enable: boolean) {
  try {
    await requireAdmin()
    const rule = await prisma.toleranceRule.update({
      where: { id },
      data: { enableLateTolerance: enable },
    })

    // Sincronizar en los cronogramas asignados a este turno
    if (rule.shift) {
      await prisma.technicianSchedule.updateMany({
        where: { shift: rule.shift },
        data: { enableLateTolerance: enable },
      })
    }

    safeRevalidate()
    return {
      success: true,
      message: enable
        ? "Control de tardanzas activado para esta regla."
        : "Control de tardanzas desactivado (las marcaciones tardías no serán penalizadas).",
    }
  } catch (error: any) {
    console.error("[toggleRuleLateToleranceAction]", error)
    return { success: false, message: error.message || "Error al cambiar estado de tardanzas." }
  }
}

/**
 * Activa o desactiva la restricción de hora anticipada en TODAS las reglas.
 */
export async function toggleAllToleranceRulesEarlyAction(enable: boolean) {
  try {
    await requireAdmin()
    await prisma.toleranceRule.updateMany({
      data: { enableEarlyTolerance: enable },
    })

    // Sincronizar inmediatamente en todos los cronogramas de técnicos para efecto en tiempo real
    await prisma.technicianSchedule.updateMany({
      data: { enableEarlyTolerance: enable },
    })

    safeRevalidate()
    return {
      success: true,
      message: enable
        ? "Restricción de hora anticipada activada en todas las reglas."
        : "Restricción de hora anticipada desactivada en todas las reglas (marcado libre previo).",
    }
  } catch (error: any) {
    console.error("[toggleAllToleranceRulesEarlyAction]", error)
    return { success: false, message: error.message || "Error al cambiar estado general de hora anticipada." }
  }
}

/**
 * Activa o desactiva el control de tardanzas en TODAS las reglas.
 */
export async function toggleAllToleranceRulesLateAction(enable: boolean) {
  try {
    await requireAdmin()
    await prisma.toleranceRule.updateMany({
      data: { enableLateTolerance: enable },
    })

    // Sincronizar inmediatamente en todos los cronogramas de técnicos para efecto en tiempo real
    await prisma.technicianSchedule.updateMany({
      data: { enableLateTolerance: enable },
    })

    safeRevalidate()
    return {
      success: true,
      message: enable
        ? "Control de tardanzas activado en todas las reglas."
        : "Control de tardanzas desactivado en todas las reglas (todas las entradas marcan A Tiempo).",
    }
  } catch (error: any) {
    console.error("[toggleAllToleranceRulesLateAction]", error)
    return { success: false, message: error.message || "Error al cambiar estado general de tardanzas." }
  }
}

/**
 * Elimina una regla de tolerancia.
 */
export async function deleteToleranceRuleAction(id: string) {
  try {
    await requireAdmin()

    await prisma.toleranceRule.delete({
      where: { id },
    })

    safeRevalidate()
    return { success: true, message: "Regla de tolerancia eliminada correctamente." }
  } catch (error: any) {
    console.error("[deleteToleranceRuleAction]", error)
    return { success: false, message: error.message || "Error al eliminar la regla." }
  }
}

/**
 * Crea una regla global predeterminada si no existe ninguna.
 */
export async function seedDefaultToleranceRuleAction() {
  try {
    await requireAdmin()

    const existingGlobal = await prisma.toleranceRule.findFirst({
      where: { campusId: null, role: null },
    })

    if (existingGlobal) {
      return { success: false, message: "Ya existe una regla global predeterminada en el sistema." }
    }

    await prisma.toleranceRule.create({
      data: {
        campusId: null,
        role: null,
        expectedEntryTime: "08:00",
        earlyEntryToleranceMinutes: 15,
        gracePeriodMinutes: 10,
        lateToleranceMinutes: 30,
      },
    })

    safeRevalidate()
    return { success: true, message: "Regla global creada: Entrada 08:00 AM (Anticipación: 15 min, Gracia: 10 min, Tardanza hasta 30 min)." }
  } catch (error: any) {
    console.error("[seedDefaultToleranceRuleAction]", error)
    return { success: false, message: error.message || "Error al inicializar la regla predeterminada." }
  }
}

/**
 * Obtiene el mapa de reglas específicas y liberaciones fuera de hora por Técnico.
 */
export async function getTechnicianCustomRulesAction() {
  try {
    const { getTechnicianCustomRulesMap } = await import("@/lib/tech-custom-rules")
    const map = await getTechnicianCustomRulesMap(true)
    return { success: true, map }
  } catch (error: any) {
    return { success: false, map: {} }
  }
}

/**
 * Libera manualmente a un técnico para ingresar fuera de hora o le asigna una regla/horario específico.
 */
export async function saveTechnicianCustomRuleAction(params: {
  userId: string
  dni: string
  userName: string
  freeOutOfHours: boolean
  customRuleId?: string | null
  customEntryTime?: string | null
  customGraceMinutes?: number | null
  customLateMinutes?: number | null
  notes?: string | null
}) {
  try {
    const session = await requireAdmin()
    const { upsertTechnicianCustomRule } = await import("@/lib/tech-custom-rules")
    const { invalidateAttendanceDirectoryCache } = await import("@/actions/attendance")

    const saved = await upsertTechnicianCustomRule({
      userId: params.userId,
      dni: params.dni,
      userName: params.userName,
      freeOutOfHours: Boolean(params.freeOutOfHours),
      customRuleId: params.customRuleId || null,
      customEntryTime: params.customEntryTime || null,
      customGraceMinutes:
        params.customGraceMinutes != null ? Number(params.customGraceMinutes) : null,
      customLateMinutes:
        params.customLateMinutes != null ? Number(params.customLateMinutes) : null,
      notes: params.notes || null,
    })

    await invalidateAttendanceDirectoryCache()

    try {
      const { recordAuditLog } = await import("@/lib/audit-log")
      await recordAuditLog({
        actorName: session.name,
        actorDni: session.dni,
        actorRole: session.role,
        category: "SCHEDULES",
        action: params.freeOutOfHours
          ? "Liberación de Técnico para Ingreso Fuera de Hora"
          : "Configuración de Regla Específica para Técnico",
        target: `${params.userName} (${params.dni})`,
        details: params.freeOutOfHours
          ? `Técnico liberado manualmente para registrar asistencia fuera de hora sin restricción.${params.customEntryTime ? ` Hora personalizada: ${params.customEntryTime}.` : ""}`
          : params.customEntryTime || params.customRuleId
          ? `Regla específica asignada al técnico (${params.customEntryTime || params.customRuleId}).`
          : "Se restauró la regla estándar del turno para el técnico.",
      })
    } catch {}

    safeRevalidate()
    return {
      success: true,
      saved,
      message: params.freeOutOfHours
        ? `🔓 ${params.userName} ha sido liberado para ingresar fuera de hora.`
        : params.customEntryTime || params.customRuleId
        ? `✓ Regla específica guardada para ${params.userName}.`
        : `Se restauró el horario estándar para ${params.userName}.`,
    }
  } catch (error: any) {
    console.error("[saveTechnicianCustomRuleAction]", error)
    return {
      success: false,
      message: error.message || "Error al guardar la configuración del técnico.",
    }
  }
}

/**
 * Consulta si el Modo Horario de Verano para Técnicos está activo.
 */
export async function getSummerScheduleModeAction() {
  try {
    const { getSummerScheduleConfig } = await import("@/lib/summer-schedule")
    const config = await getSummerScheduleConfig(true)
    return { success: true, config }
  } catch (error: any) {
    return {
      success: false,
      config: {
        enabled: false,
        weekdayEntry: "08:00",
        weekdayExit: "17:00",
        saturdayEntry: "07:00",
        saturdayExit: "16:00",
      },
    }
  }
}

/**
 * Activa o desactiva el Modo Horario de Verano para todos los técnicos:
 * Lunes a Viernes: Intermedio 08:00 AM — 05:00 PM
 * Sábados: Intermedio 07:00 AM — 04:00 PM
 */
export async function toggleSummerScheduleModeAction(enabled: boolean) {
  try {
    const session = await requireAdmin()
    const { setSummerScheduleConfig } = await import("@/lib/summer-schedule")
    const { invalidateAttendanceDirectoryCache } = await import("@/actions/attendance")

    const config = await setSummerScheduleConfig(enabled)
    await invalidateAttendanceDirectoryCache()

    try {
      const { recordAuditLog } = await import("@/lib/audit-log")
      await recordAuditLog({
        actorName: session.name,
        actorDni: session.dni,
        actorRole: session.role,
        category: "SCHEDULES",
        action: enabled
          ? "Activación de Horario de Verano (Técnicos)"
          : "Desactivación de Horario de Verano (Técnicos)",
        details: enabled
          ? "Todos los técnicos pasan a Turno Intermedio: L-V 08:00-17:00 y Sábados 07:00-16:00."
          : "Se restauraron los horarios regulares de todos los técnicos.",
      })
    } catch {}

    safeRevalidate()
    return {
      success: true,
      config,
      message: enabled
        ? "☀️ Horario de Verano ACTIVADO: Técnicos en Intermedio L-V 8:00 AM — 5:00 PM y Sábados 7:00 AM — 4:00 PM."
        : "Horario de Verano desactivado. Se restauraron los horarios regulares de los técnicos.",
    }
  } catch (error: any) {
    console.error("[toggleSummerScheduleModeAction]", error)
    return {
      success: false,
      message: error.message || "Error al cambiar el Modo Horario de Verano.",
    }
  }
}

