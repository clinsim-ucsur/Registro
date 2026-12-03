"use client"

import type { DeviceTokenPayload } from "@/lib/device-binding"

// v3: Token único de activación emitido por el servidor y guardado estrictamente en local en este equipo.
export const ACTIVATION_TOKEN_STORAGE_KEY = "clinsim_device_activation_token_v3"
export const ACTIVATION_DNI_STORAGE_KEY = "clinsim_device_activation_dni_v3"
const IDENTITY_CACHE_NAME_V3 = "clinsim_device_activation_cache_v3"
const IDENTITY_CACHE_URL_V3 = "/__clinsim_device_activation_v3"

// Claves heredadas de versiones anteriores (v1/v2) que se purgan automáticamente al abrir la app
const LEGACY_KEYS = [
  "clinsim_device_unique_token_v1",
  "clinsim_bound_device_dni_v1",
  "clinsim_bound_device_dni_v2",
  "clinsim_saved_personal_dni",
]
const LEGACY_CACHE_NAME_V1 = "clinsim_device_identity_cache_v1"

function getCookieValue(name: string): string | null {
  if (typeof document === "undefined") return null
  const match = document.cookie.match(new RegExp("(^| )" + name + "=([^;]+)"))
  return match ? decodeURIComponent(match[2]) : null
}

function setPersistentCookie(name: string, value: string): void {
  if (typeof document === "undefined") return
  try {
    const maxAge = 60 * 60 * 24 * 365 // 1 año
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAge}; SameSite=Lax`
  } catch {}
}

function deleteCookie(name: string): void {
  if (typeof document === "undefined") return
  try {
    document.cookie = `${name}=; path=/; max-age=0`
  } catch {}
}

/**
 * Elimina cualquier rastro local de las versiones v1/v2 para sanear inmediatamente
 * cualquier teléfono que haya heredado el DNI de otro usuario.
 */
export function purgeLegacyDeviceStorage(): void {
  if (typeof window === "undefined") return
  try {
    for (const key of LEGACY_KEYS) {
      localStorage.removeItem(key)
      deleteCookie(key)
    }
    if ("caches" in window) {
      void caches.delete(LEGACY_CACHE_NAME_V1).catch(() => {})
    }
  } catch {}
}

async function readActivationFromCacheStorage(): Promise<{
  token: string
  dni?: string
} | null> {
  if (typeof window === "undefined" || !("caches" in window)) return null
  try {
    const cache = await caches.open(IDENTITY_CACHE_NAME_V3)
    const resp = await cache.match(IDENTITY_CACHE_URL_V3)
    if (!resp) return null
    const data = await resp.json()
    if (data?.token && typeof data.token === "string" && data.token.startsWith("tk_v3_")) {
      return { token: data.token, dni: typeof data.dni === "string" ? data.dni : undefined }
    }
  } catch {}
  return null
}

async function writeActivationToCacheStorage(token: string, dni: string): Promise<void> {
  if (typeof window === "undefined" || !("caches" in window)) return
  try {
    const cache = await caches.open(IDENTITY_CACHE_NAME_V3)
    await cache.put(
      IDENTITY_CACHE_URL_V3,
      new Response(JSON.stringify({ token, dni }), {
        headers: { "Content-Type": "application/json" },
      })
    )
  } catch {}
}

/**
 * Guarda en local (localStorage + Cookie + CacheStorage) el token único de activación emitido por el servidor.
 */
export function saveLocalActivationToken(token: string, dni: string): void {
  if (typeof window === "undefined") return
  if (!token || !token.startsWith("tk_v3_") || !/^\d{8}$/.test(dni)) return
  try {
    purgeLegacyDeviceStorage()
    localStorage.setItem(ACTIVATION_TOKEN_STORAGE_KEY, token)
    localStorage.setItem(ACTIVATION_DNI_STORAGE_KEY, dni)
    setPersistentCookie(ACTIVATION_TOKEN_STORAGE_KEY, token)
    setPersistentCookie(ACTIVATION_DNI_STORAGE_KEY, dni)
    void writeActivationToCacheStorage(token, dni)
  } catch {}
}

/**
 * Borra el token local (cuando un Administrador liberó el dispositivo o cuando la PC se vuelve Estación Oficial).
 */
export function clearLocalDeviceBindingCache(): void {
  if (typeof window === "undefined") return
  try {
    purgeLegacyDeviceStorage()
    localStorage.removeItem(ACTIVATION_TOKEN_STORAGE_KEY)
    localStorage.removeItem(ACTIVATION_DNI_STORAGE_KEY)
    deleteCookie(ACTIVATION_TOKEN_STORAGE_KEY)
    deleteCookie(ACTIVATION_DNI_STORAGE_KEY)
    if ("caches" in window) {
      void caches.delete(IDENTITY_CACHE_NAME_V3).catch(() => {})
    }
  } catch {}
}

/**
 * Obtiene el token local v3 guardado en este celular (o null si aún no fue activado).
 */
export async function getLocalActivationToken(): Promise<string | null> {
  if (typeof window === "undefined") return null
  purgeLegacyDeviceStorage()
  try {
    const fromLs = localStorage.getItem(ACTIVATION_TOKEN_STORAGE_KEY)
    if (fromLs && fromLs.startsWith("tk_v3_")) {
      return fromLs
    }
    const fromCookie = getCookieValue(ACTIVATION_TOKEN_STORAGE_KEY)
    if (fromCookie && fromCookie.startsWith("tk_v3_")) {
      localStorage.setItem(ACTIVATION_TOKEN_STORAGE_KEY, fromCookie)
      return fromCookie
    }
    const fromCache = await readActivationFromCacheStorage()
    if (fromCache?.token) {
      localStorage.setItem(ACTIVATION_TOKEN_STORAGE_KEY, fromCache.token)
      setPersistentCookie(ACTIVATION_TOKEN_STORAGE_KEY, fromCache.token)
      if (fromCache.dni) {
        localStorage.setItem(ACTIVATION_DNI_STORAGE_KEY, fromCache.dni)
      }
      return fromCache.token
    }
  } catch {}
  return null
}

/**
 * Obtiene el DNI asociado al token local (solo para fallback en modo sin conexión).
 */
export function getLocalActivatedDni(): string | null {
  if (typeof window === "undefined") return null
  try {
    const token =
      localStorage.getItem(ACTIVATION_TOKEN_STORAGE_KEY) ||
      getCookieValue(ACTIVATION_TOKEN_STORAGE_KEY)
    if (!token || !token.startsWith("tk_v3_")) return null

    const fromLs = localStorage.getItem(ACTIVATION_DNI_STORAGE_KEY)
    if (fromLs && /^\d{8}$/.test(fromLs)) return fromLs
    const fromCookie = getCookieValue(ACTIVATION_DNI_STORAGE_KEY)
    if (fromCookie && /^\d{8}$/.test(fromCookie)) return fromCookie
  } catch {}
  return null
}

export function detectIsDesktopDevice(): boolean {
  if (typeof navigator === "undefined") return false
  const ua = navigator.userAgent || ""
  const platform = navigator.platform || ""
  if (/iphone|ipad|ipod|android|mobile/i.test(ua)) return false
  return /win|mac/i.test(ua) || /win|mac/i.test(platform)
}

export async function getClientDeviceTokenPayload(): Promise<DeviceTokenPayload> {
  const localToken = await getLocalActivationToken()
  return {
    localToken,
    isDesktopDevice: detectIsDesktopDevice(),
  }
}
