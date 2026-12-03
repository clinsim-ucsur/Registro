import crypto from "crypto"
import prisma from "@/lib/prisma"

export const DEVICE_BINDINGS_SETTING_KEY = "MOBILE_DEVICE_DNI_BINDINGS_V1"
const LEGACY_DNI_PREFIX = "DEVBIND_DNI:"
const LEGACY_TOK_PREFIX = "DEVBIND_TOK:"

// v3: Token único de activación generado por el servidor al activar un DNI en un celular.
// NUNCA compara modelo de teléfono, pantalla, GPU ni IP: dos iPhones o Androids idénticos jamás se cruzan.
const TOKEN_DNI_PREFIX = "DEVTOKEN_DNI:"
const TOKEN_VAL_PREFIX = "DEVTOKEN_VAL:"

export interface DeviceTokenPayload {
  /** Token único guardado localmente en el celular (null/vacío si el equipo aún no ha sido activado) */
  localToken?: string | null
  /** Indica si la petición proviene de una computadora de escritorio (Windows/Mac) para no bloquear el celular del usuario */
  isDesktopDevice?: boolean
}

export interface DeviceBindingEntry {
  dni: string
  userId: string
  userName: string
  role: string
  token: string
  activatedAt: string
  updatedAt: string
}

let cachedByDni: Map<string, DeviceBindingEntry> | null = null
let cachedDniByToken: Map<string, string> | null = null
let cacheLoadedAt = 0
const CACHE_TTL_MS = 4_000

function generateUniqueActivationToken(): string {
  return `tk_v3_${crypto.randomBytes(24).toString("hex")}`
}

async function loadTokenCache(forceReload = false): Promise<{
  byDni: Map<string, DeviceBindingEntry>
  byToken: Map<string, string>
}> {
  const now = Date.now()
  if (
    !forceReload &&
    cachedByDni &&
    cachedDniByToken &&
    now - cacheLoadedAt < CACHE_TTL_MS
  ) {
    return { byDni: cachedByDni, byToken: cachedDniByToken }
  }

  const byDni = new Map<string, DeviceBindingEntry>()
  const byToken = new Map<string, string>()

  try {
    const rows = await prisma.systemSetting.findMany({
      where: {
        OR: [
          { key: { startsWith: TOKEN_DNI_PREFIX } },
          { key: { startsWith: TOKEN_VAL_PREFIX } },
        ],
      },
    })

    for (const row of rows) {
      if (row.key.startsWith(TOKEN_DNI_PREFIX)) {
        try {
          const entry = JSON.parse(row.value) as DeviceBindingEntry
          if (entry && entry.dni && entry.token) {
            byDni.set(entry.dni, entry)
            byToken.set(entry.token, entry.dni)
          }
        } catch {}
      } else if (row.key.startsWith(TOKEN_VAL_PREFIX)) {
        const token = row.key.slice(TOKEN_VAL_PREFIX.length)
        const dni = (row.value || "").trim()
        if (token && dni) {
          byToken.set(token, dni)
        }
      }
    }

    cachedByDni = byDni
    cachedDniByToken = byToken
    cacheLoadedAt = Date.now()
    return { byDni, byToken }
  } catch (err) {
    console.warn("[device-binding] Error cargando tokens de activación:", err)
    return {
      byDni: cachedByDni || byDni,
      byToken: cachedDniByToken || byToken,
    }
  }
}

async function persistActivationEntry(entry: DeviceBindingEntry): Promise<void> {
  const dniKey = `${TOKEN_DNI_PREFIX}${entry.dni}`
  const tokKey = `${TOKEN_VAL_PREFIX}${entry.token}`
  const valueJson = JSON.stringify(entry)

  await Promise.all([
    prisma.systemSetting.upsert({
      where: { key: dniKey },
      update: {
        value: valueJson,
        description: `Token único local v3 activado para ${entry.userName} (${entry.dni})`,
      },
      create: {
        key: dniKey,
        value: valueJson,
        description: `Token único local v3 activado para ${entry.userName} (${entry.dni})`,
      },
    }),
    prisma.systemSetting.upsert({
      where: { key: tokKey },
      update: {
        value: entry.dni,
        description: `Índice de token único local v3 -> DNI ${entry.dni}`,
      },
      create: {
        key: tokKey,
        value: entry.dni,
        description: `Índice de token único local v3 -> DNI ${entry.dni}`,
      },
    }),
  ])

  if (cachedByDni) {
    cachedByDni.set(entry.dni, entry)
  }
  if (cachedDniByToken) {
    cachedDniByToken.set(entry.token, entry.dni)
  }
}

/**
 * Verifica un token guardado localmente en el celular para saber qué DNI está activado en ese equipo.
 * Si el celular no tiene token local (o fue revocado por un Admin), retorna null.
 * NUNCA adivina ni busca por modelo de teléfono, pantalla ni IP.
 */
export async function verifyLocalDeviceToken(
  rawToken?: string | null
): Promise<DeviceBindingEntry | null> {
  const token = (rawToken || "").trim()
  if (!token || !token.startsWith("tk_v3_")) return null

  const { byDni, byToken } = await loadTokenCache()
  const cachedDni = byToken.get(token)
  if (cachedDni) {
    const entry = byDni.get(cachedDni)
    if (entry && entry.token === token) {
      return entry
    }
  }

  // Verificación directa en BD para consistencia inmediata entre instancias serverless
  try {
    const tokRow = await prisma.systemSetting.findUnique({
      where: { key: `${TOKEN_VAL_PREFIX}${token}` },
    })
    if (!tokRow?.value) return null
    const dni = tokRow.value.trim()
    const dniRow = await prisma.systemSetting.findUnique({
      where: { key: `${TOKEN_DNI_PREFIX}${dni}` },
    })
    if (!dniRow?.value) return null
    const entry = JSON.parse(dniRow.value) as DeviceBindingEntry
    if (entry && entry.dni === dni && entry.token === token) {
      byDni.set(dni, entry)
      byToken.set(token, dni)
      return entry
    }
  } catch {}

  return null
}

export async function findActivationByDni(dni: string): Promise<DeviceBindingEntry | null> {
  const cleanDni = (dni || "").trim()
  if (!cleanDni) return null

  const { byDni } = await loadTokenCache()
  const cached = byDni.get(cleanDni)
  if (cached) return cached

  try {
    const row = await prisma.systemSetting.findUnique({
      where: { key: `${TOKEN_DNI_PREFIX}${cleanDni}` },
    })
    if (row?.value) {
      const entry = JSON.parse(row.value) as DeviceBindingEntry
      if (entry && entry.dni && entry.token) {
        byDni.set(cleanDni, entry)
        return entry
      }
    }
  } catch {}
  return null
}

/**
 * Comprueba (sin activar ni modificar nada) si un DNI puede ser usado en este equipo:
 * - Si este equipo ya tiene un `localToken` válido de OTRO DNI -> BLOQUEADO.
 * - Si el DNI ingresado ya fue activado en OTRO celular (su token en BD no coincide con `localToken`) -> BLOQUEADO.
 * - Si el DNI aún no está activado en ningún celular -> PERMITIDO (pendiente de activación al marcar/confirmar).
 */
export async function checkDniEligibilityForDevice(params: {
  dni: string
  userName?: string
  localToken?: string | null
  isDesktopDevice?: boolean
}): Promise<{
  allowed: boolean
  alreadyActivatedOnThisDevice: boolean
  code?: "DEVICE_BOUND_TO_OTHER_DNI" | "DNI_BOUND_TO_OTHER_DEVICE"
  boundDni?: string
  boundUserName?: string
  message?: string
}> {
  const cleanDni = (params.dni || "").trim()
  if (!cleanDni) {
    return { allowed: true, alreadyActivatedOnThisDevice: false }
  }

  // 1. Si este equipo tiene un token local válido, solo puede usar el DNI dueño de ese token
  if (params.localToken) {
    const tokenOwner = await verifyLocalDeviceToken(params.localToken)
    if (tokenOwner) {
      if (tokenOwner.dni !== cleanDni) {
        return {
          allowed: false,
          alreadyActivatedOnThisDevice: false,
          code: "DEVICE_BOUND_TO_OTHER_DNI",
          boundDni: tokenOwner.dni,
          boundUserName: tokenOwner.userName,
          message: `🔒 Este celular ya tiene activado el token de ${tokenOwner.userName} (DNI: ${tokenOwner.dni}). No se permite ingresar otro DNI en este equipo.`,
        }
      }
      return {
        allowed: true,
        alreadyActivatedOnThisDevice: true,
        boundDni: tokenOwner.dni,
        boundUserName: tokenOwner.userName,
      }
    }
  }

  // 2. Verificar si el DNI ingresado ya fue activado en otro celular
  const existingForDni = await findActivationByDni(cleanDni)
  if (existingForDni) {
    if (params.localToken && existingForDni.token === params.localToken.trim()) {
      return {
        allowed: true,
        alreadyActivatedOnThisDevice: true,
        boundDni: existingForDni.dni,
        boundUserName: existingForDni.userName,
      }
    }
    return {
      allowed: false,
      alreadyActivatedOnThisDevice: false,
      code: "DNI_BOUND_TO_OTHER_DEVICE",
      boundDni: existingForDni.dni,
      boundUserName: existingForDni.userName,
      message: `🔒 El DNI ${cleanDni}${params.userName ? ` (${params.userName})` : ""} ya fue activado en su teléfono personal. No se permite activar ni usar este DNI en otro dispositivo. Si cambió de celular, solicite al Administrador liberarlo.`,
    }
  }

  return { allowed: true, alreadyActivatedOnThisDevice: false }
}

/**
 * Usa el DNI del colaborador como código único de activación para emitir un token único local (`tk_v3_...`)
 * en su celular y registrarlo en la base de datos.
 * - Si el DNI ya fue activado en otro dispositivo, rechaza la activación sin contaminar el equipo actual.
 * - Si el equipo ya tiene un token válido de otro DNI, rechaza el intento.
 * - Si viene de una PC de escritorio (Windows/Mac), permite operar sin bloquear el celular del trabajador.
 */
export async function activateOrVerifyDeviceTokenForUser(params: {
  dni: string
  userId: string
  userName: string
  role: string
  localToken?: string | null
  isDesktopDevice?: boolean
}): Promise<{
  allowed: boolean
  activationToken?: string
  newlyActivated?: boolean
  code?: "DEVICE_BOUND_TO_OTHER_DNI" | "DNI_BOUND_TO_OTHER_DEVICE"
  boundDni?: string
  boundUserName?: string
  message?: string
  entry?: DeviceBindingEntry
}> {
  const cleanDni = (params.dni || "").trim()

  const check = await checkDniEligibilityForDevice({
    dni: cleanDni,
    userName: params.userName,
    localToken: params.localToken,
    isDesktopDevice: params.isDesktopDevice,
  })

  if (!check.allowed) {
    return {
      allowed: false,
      code: check.code,
      boundDni: check.boundDni,
      boundUserName: check.boundUserName,
      message: check.message,
    }
  }

  if (check.alreadyActivatedOnThisDevice && params.localToken) {
    const existing = await findActivationByDni(cleanDni)
    return {
      allowed: true,
      activationToken: params.localToken.trim(),
      newlyActivated: false,
      boundDni: cleanDni,
      boundUserName: params.userName,
      entry: existing || undefined,
    }
  }

  // En computadoras de escritorio (Windows/Mac) no vinculamos el DNI personal del trabajador
  if (params.isDesktopDevice) {
    return {
      allowed: true,
      newlyActivated: false,
      boundDni: cleanDni,
      boundUserName: params.userName,
    }
  }

  // Emitir token único nuevo para este celular usando el DNI como código único de activación
  const nowIso = new Date().toISOString()
  const newToken = generateUniqueActivationToken()
  const newEntry: DeviceBindingEntry = {
    dni: cleanDni,
    userId: params.userId,
    userName: params.userName,
    role: params.role,
    token: newToken,
    activatedAt: nowIso,
    updatedAt: nowIso,
  }

  await persistActivationEntry(newEntry)

  return {
    allowed: true,
    activationToken: newToken,
    newlyActivated: true,
    boundDni: newEntry.dni,
    boundUserName: newEntry.userName,
    entry: newEntry,
  }
}

/**
 * Revoca y libera el token activado de un colaborador (para uso del Administrador si cambió de teléfono o reinstaló la app).
 */
export async function unbindDeviceForDni(dni: string): Promise<boolean> {
  const cleanDni = (dni || "").trim()
  if (!cleanDni) return false

  const existing = await findActivationByDni(cleanDni)
  const keysToDelete: string[] = [
    `${TOKEN_DNI_PREFIX}${cleanDni}`,
    `${LEGACY_DNI_PREFIX}${cleanDni}`,
  ]
  if (existing?.token) {
    keysToDelete.push(`${TOKEN_VAL_PREFIX}${existing.token}`)
    cachedDniByToken?.delete(existing.token)
  }
  cachedByDni?.delete(cleanDni)

  try {
    const res = await prisma.systemSetting.deleteMany({
      where: { key: { in: keysToDelete } },
    })
    return res.count > 0
  } catch (err) {
    console.warn("[unbindDeviceForDni] Error:", err)
    return false
  }
}

/**
 * Limpia cualquier token local asociado a un equipo cuando se convierte en Estación Oficial (Kiosco).
 */
export async function unbindDeviceByLocalToken(rawToken?: string | null): Promise<void> {
  const token = (rawToken || "").trim()
  if (!token) return
  const existing = await verifyLocalDeviceToken(token)
  if (existing) {
    await unbindDeviceForDni(existing.dni)
  }
}

/**
 * Purga todas las claves heredadas de las versiones anteriores (v1/v2) que causaban colisiones por hardware.
 */
export async function purgeAllLegacyDeviceBindings(): Promise<number> {
  try {
    const res = await prisma.systemSetting.deleteMany({
      where: {
        OR: [
          { key: DEVICE_BINDINGS_SETTING_KEY },
          { key: { startsWith: LEGACY_DNI_PREFIX } },
          { key: { startsWith: LEGACY_TOK_PREFIX } },
        ],
      },
    })
    return res.count
  } catch (err) {
    console.warn("[purgeAllLegacyDeviceBindings] Error:", err)
    return 0
  }
}

export async function getAllDeviceBindings(): Promise<Record<string, DeviceBindingEntry>> {
  const { byDni } = await loadTokenCache(true)
  const result: Record<string, DeviceBindingEntry> = {}
  for (const [dni, entry] of byDni.entries()) {
    result[dni] = entry
  }
  return result
}
