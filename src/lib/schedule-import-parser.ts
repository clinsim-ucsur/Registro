import { Shift } from "@prisma/client"

export interface ParsedMatrixCell {
  token: string
  shift: Shift
  campusName: string
  entryTime: string
  notes?: string
}

export interface ParsedMatrixRow {
  rowId: string
  techId?: string
  name: string
  dni?: string
  campusName: string
  days: Record<number, ParsedMatrixCell>
}

export interface ParsedMatrixScheduleResult {
  year: number
  month: number
  monthLabel: string
  daysInMonth: number
  daysMeta: {
    dayNumber: number
    dayLetter: string
    isSunday: boolean
    dateStr: string
  }[]
  sedes: string[]
  rows: ParsedMatrixRow[]
  detectedMonthFromFile: boolean
  unmatchedNames: string[]
}

export interface TechnicianLite {
  id: string
  name: string
  dni: string
  defaultShift?: string | null
  campus?: { id: string; name: string } | null
}

export interface GridMergeRange {
  s: { r: number; c: number }
  e: { r: number; c: number }
}

export function normScheduleText(s: string): string {
  return (s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

export function canonicalScheduleCampusName(raw: string): string {
  const u = (raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
  if (u.includes("NORTE")) return "Campus Norte"
  if (/\bATE\b/.test(u) || u.includes("SEDE ATE") || u.includes("CAMPUS ATE")) return "Campus Ate"
  if (u.includes("ARAMBUR") || u.includes("MIRAFLORES")) return "Campus Aramburú"
  return "Campus Villa"
}

export function getScheduleCampusCode(campusName: string): string {
  const canon = canonicalScheduleCampusName(campusName)
  if (canon.includes("Norte")) return "N"
  if (canon.includes("Ate")) return "A"
  if (canon.includes("Aramburú")) return "AR"
  return "V"
}

/**
 * Parsea rangos de horario explícitos dentro de paréntesis del nuevo formato de rol:
 * - "6:30-3:30" -> "06:30"
 * - "6am-10pm"  -> "06:00"
 * - "8:00am-5:00pm" -> "08:00"
 * - "1pm-10pm"  -> "13:00"
 * - "7:00-16:00" -> "07:00"
 */
export function parseExplicitTimeRange(
  raw: string,
  shiftLetter?: string
): { entryTime: string; compactTime: string; rawRange: string } | null {
  const clean = (raw || "").trim()
  const match = clean.match(
    /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\s*(?:-|–|—|a)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/i
  )
  if (!match) return null

  let startH = parseInt(match[1], 10)
  const startM = match[2] ? parseInt(match[2], 10) : 0
  const startPeriod = (match[3] || "").replace(/\./g, "").toLowerCase()

  if (isNaN(startH) || isNaN(startM) || startH < 0 || startH > 23 || startM < 0 || startM > 59) {
    return null
  }

  if (startPeriod === "pm" && startH < 12) {
    startH += 12
  } else if (startPeriod === "am" && startH === 12) {
    startH = 0
  } else if (!startPeriod && shiftLetter === "T" && startH >= 1 && startH <= 5) {
    startH += 12
  }

  const entryTime = `${String(startH).padStart(2, "0")}:${String(startM).padStart(2, "0")}`
  const compactTime = startM === 0 ? `${startH}h` : `${startH}:${String(startM).padStart(2, "0")}`
  return {
    entryTime,
    compactTime,
    rawRange: clean,
  }
}

function resolveCampusCodeToName(code: string): string | null {
  const c = code
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .trim()
  if (c === "N" || c === "NORTE") return "Campus Norte"
  if (c === "A" || c === "ATE") return "Campus Ate"
  if (c === "AR" || c === "ARAMBURU") return "Campus Aramburú"
  if (c === "V" || c === "VILLA") return "Campus Villa"
  return null
}

/**
 * Parsea el contenido de una celda del rol mensual (Excel o PDF).
 * Soporta: M, T, I, N, M (N), I (V), T (N), M (6:30-3:30), I (6am-10pm),
 * VACACIONES, FERIADO, PUENTE, EV, D/vacío.
 */
export function resolveScheduleToken(
  rawToken: unknown,
  defaultCampusName: string,
  isSunday = false
): ParsedMatrixCell {
  const str = String(rawToken ?? "").replace(/\s+/g, " ").trim()
  const upper = str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()

  const baseCampus = canonicalScheduleCampusName(defaultCampusName)

  // Feriado
  if (upper === "F" || upper.startsWith("FERIAD")) {
    return {
      token: "F",
      shift: Shift.DESCANSO,
      campusName: baseCampus,
      entryTime: "00:00",
      notes: "Feriado",
    }
  }

  // Puente vacacional
  if (upper.includes("PUENTE")) {
    return {
      token: "D",
      shift: Shift.DESCANSO,
      campusName: baseCampus,
      entryTime: "00:00",
      notes: "Puente vacacional",
    }
  }

  // Comisión de servicio / Evento especial en provincia
  if (upper === "EV" || upper.startsWith("EV ") || upper.startsWith("EV(") || upper.includes("EVENTO") || upper.includes("COMISION")) {
    return {
      token: "EV",
      shift: Shift.COMISION,
      campusName: baseCampus,
      entryTime: "00:00",
      notes: "Comisión de Servicio / Evento Especial en Provincia",
    }
  }

  // Vacaciones
  if (upper.startsWith("VAC")) {
    return {
      token: "VAC",
      shift: Shift.DESCANSO,
      campusName: baseCampus,
      entryTime: "00:00",
      notes: "Vacaciones",
    }
  }

  // Descanso explícito o celda vacía
  if (!str || /^(D|DESC|DESCANSO|L|LIBRE|-|—)$/.test(upper)) {
    return {
      token: "D",
      shift: Shift.DESCANSO,
      campusName: baseCampus,
      entryTime: "00:00",
      notes: isSunday ? "Descanso dominical" : "Descanso compensatorio semanal",
    }
  }

  // Turno con paréntesis: puede ser rotación de sede "M (N)", "I (V)",
  // horario explícito "M (6:30-3:30)", "I (6am-10pm)", o ambos "M (N) (6:30-3:30)"
  const parenGroupsMatch = str.match(/^([MTIN])\s*\(([^)]+)\)(?:\s*\(([^)]+)\))?$/i)
  if (parenGroupsMatch) {
    const shiftLetter = parenGroupsMatch[1].toUpperCase()
    const inner1 = parenGroupsMatch[2].trim()
    const inner2 = parenGroupsMatch[3]?.trim()

    let targetCampus = baseCampus
    let campusCodeUsed: string | null = null
    let explicitTime: { entryTime: string; compactTime: string; rawRange: string } | null = null

    const inspectInner = (part: string) => {
      const campusHit = resolveCampusCodeToName(part)
      if (campusHit) {
        targetCampus = campusHit
        campusCodeUsed = getScheduleCampusCode(campusHit)
        return
      }
      const timeHit = parseExplicitTimeRange(part, shiftLetter)
      if (timeHit) {
        explicitTime = timeHit
        return
      }
      // También soportar "N 6:30-3:30" dentro de un solo paréntesis
      const splitTokens = part.split(/\s+/)
      if (splitTokens.length >= 2) {
        const firstCampus = resolveCampusCodeToName(splitTokens[0])
        const restTime = parseExplicitTimeRange(splitTokens.slice(1).join(" "), shiftLetter)
        if (firstCampus && restTime) {
          targetCampus = firstCampus
          campusCodeUsed = getScheduleCampusCode(firstCampus)
          explicitTime = restTime
        }
      }
    }

    inspectInner(inner1)
    if (inner2) inspectInner(inner2)

    let shift: Shift = Shift.MANANA
    let entryTime = "06:00"
    if (shiftLetter === "T") {
      shift = isSunday && !explicitTime ? Shift.INTERMEDIO : Shift.TARDE
      entryTime = isSunday && !explicitTime ? "09:00" : "13:00"
    } else if (shiftLetter === "I") {
      shift = Shift.INTERMEDIO
      entryTime = "08:00"
    } else if (shiftLetter === "N") {
      shift = Shift.NOCHE
      entryTime = "19:00"
    }

    const finalTime = explicitTime ? (explicitTime as { entryTime: string; compactTime: string; rawRange: string }).entryTime : entryTime
    const notesParts: string[] = []
    if (campusCodeUsed) {
      notesParts.push(`Rotación a ${targetCampus}`)
    }
    if (explicitTime) {
      notesParts.push(`Horario especial: ${(explicitTime as { rawRange: string }).rawRange}`)
    }

    let token = shiftLetter
    if (campusCodeUsed && explicitTime) {
      token = `${shiftLetter}(${campusCodeUsed} ${(explicitTime as { compactTime: string }).compactTime})`
    } else if (campusCodeUsed) {
      token = `${shiftLetter}(${campusCodeUsed})`
    } else if (explicitTime) {
      token = `${shiftLetter}(${(explicitTime as { compactTime: string }).compactTime})`
    }

    return {
      token,
      shift,
      campusName: targetCampus,
      entryTime: finalTime,
      notes: notesParts.join(" · ") || `Turno ${shift}`,
    }
  }

  // Turno simple sin paréntesis: M, T, I, N
  const singleMatch = upper.match(/^([MTIN])(?:\b|$)/)
  if (singleMatch) {
    const shiftLetter = singleMatch[1].toUpperCase()
    let shift: Shift = Shift.MANANA
    let entryTime = "06:00"

    if (shiftLetter === "T") {
      shift = isSunday ? Shift.INTERMEDIO : Shift.TARDE
      entryTime = isSunday ? "09:00" : "13:00"
    } else if (shiftLetter === "I") {
      shift = Shift.INTERMEDIO
      entryTime = "08:00"
    } else if (shiftLetter === "N") {
      shift = Shift.NOCHE
      entryTime = "19:00"
    }

    return {
      token: shiftLetter,
      shift,
      campusName: baseCampus,
      entryTime,
      notes: isSunday ? `Guardia dominical (${shift})` : `Turno ${shift}`,
    }
  }

  return {
    token: str.slice(0, 12),
    shift: Shift.MANANA,
    campusName: baseCampus,
    entryTime: "06:00",
    notes: `Turno regular (${str})`,
  }
}

const MONTH_NAME_PATTERNS: { regex: RegExp; month: number }[] = [
  { regex: /\benero\b/i, month: 1 },
  { regex: /\bfebrero\b/i, month: 2 },
  { regex: /\bmarzo\b/i, month: 3 },
  { regex: /\babril\b/i, month: 4 },
  { regex: /\bmayo\b/i, month: 5 },
  { regex: /\bjunio\b/i, month: 6 },
  { regex: /\bjulio\b/i, month: 7 },
  { regex: /\bagosto\b/i, month: 8 },
  { regex: /\b(?:septiembre|setiembre)\b/i, month: 9 },
  { regex: /\boctubre\b/i, month: 10 },
  { regex: /\bnoviembre\b/i, month: 11 },
  { regex: /\bdiciembre\b/i, month: 12 },
  { regex: /\bene\.?\b/i, month: 1 },
  { regex: /\bfeb\.?\b/i, month: 2 },
  { regex: /\bmar\.?\b/i, month: 3 },
  { regex: /\babr\.?\b/i, month: 4 },
  { regex: /\bjun\.?\b/i, month: 6 },
  { regex: /\bjul\.?\b/i, month: 7 },
  { regex: /\bago\.?\b/i, month: 8 },
  { regex: /\b(?:sep|set)\.?\b/i, month: 9 },
  { regex: /\boct\.?\b/i, month: 10 },
  { regex: /\bnov\.?\b/i, month: 11 },
  { regex: /\bdic\.?\b/i, month: 12 },
]

function mapDayLetterToWeekday(letterRaw: string): number | null {
  const s = (letterRaw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .trim()
  if (s === "D" || s === "DO" || s === "DOM") return 0
  if (s === "L" || s === "LU" || s === "LUN") return 1
  if (s === "MA" || s === "MAR") return 2
  if (s === "X" || s === "MI" || s === "MIE") return 3
  if (s === "J" || s === "JU" || s === "JUE") return 4
  if (s === "V" || s === "VI" || s === "VIE") return 5
  if (s === "S" || s === "SA" || s === "SAB") return 6
  if (s === "M") return 2 // En la secuencia L, M, X, J, V, S, D -> M = Martes
  return null
}

/**
 * Detecta Mes y Año desde el título del archivo, nombre de hoja, nombre del documento
 * y (si no hay año explícito) verifica la fila de letras de días de la semana (V S D L M X J...)
 * así como el cambio de año Dic -> Ene.
 */
export function detectScheduleMonthYear(params: {
  texts: string[]
  dayLettersByDay?: Record<number, string>
  fallbackYear: number
  fallbackMonth: number
  referenceDate?: Date
}): { year: number; month: number; detectedMonthFromFile: boolean; detectedYearFromFile: boolean } {
  const combined = params.texts
    .filter(Boolean)
    .join(" ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")

  let detectedMonth: number | null = null
  for (const entry of MONTH_NAME_PATTERNS) {
    if (entry.regex.test(combined)) {
      detectedMonth = entry.month
      break
    }
  }

  let detectedYear: number | null = null
  const yearMatch = combined.match(/\b(202\d|203\d)\b/)
  if (yearMatch) {
    detectedYear = Number(yearMatch[1])
  }

  const refDate = params.referenceDate || new Date()
  const curYear = refDate.getFullYear()
  const curMonth = refDate.getMonth() + 1

  const finalMonth = detectedMonth ?? params.fallbackMonth

  let finalYear = detectedYear ?? params.fallbackYear

  // Si detectó el mes del archivo pero no trae año explícito, inferir el año exacto:
  // 1) Si hay fila de letras de días (ej: 1=V, 2=S, 3=D), probar qué año coincide con el calendario real.
  // 2) Si estamos en Nov/Dic y se sube Ene/Feb, asumir año siguiente (ej. Dic 2026 -> Ene 2027).
  if (detectedMonth !== null && detectedYear === null) {
    const preferredOrder: number[] = []
    if (curMonth >= 11 && detectedMonth <= 3) {
      preferredOrder.push(curYear + 1, curYear, curYear + 2)
    } else if (curMonth <= 2 && detectedMonth >= 11) {
      preferredOrder.push(curYear - 1, curYear, curYear + 1)
    } else {
      preferredOrder.push(params.fallbackYear, curYear, curYear + 1, curYear - 1)
    }
    const candidateYears = Array.from(new Set(preferredOrder))

    let matchedByLetters: number | null = null
    const letters = params.dayLettersByDay || {}
    const sampleDays = Object.keys(letters)
      .map(Number)
      .filter((d) => d >= 1 && d <= 14)

    if (sampleDays.length >= 4) {
      let bestYear: number | null = null
      let bestScore = -1
      for (const y of candidateYears) {
        let score = 0
        for (const d of sampleDays) {
          const expectedDow = new Date(Date.UTC(y, finalMonth - 1, d, 12, 0, 0)).getUTCDay()
          const parsedDow = mapDayLetterToWeekday(letters[d])
          if (parsedDow !== null && parsedDow === expectedDow) {
            score++
          }
        }
        if (score > bestScore) {
          bestScore = score
          bestYear = y
        }
      }
      if (bestYear !== null && bestScore >= Math.ceil(sampleDays.length * 0.75)) {
        matchedByLetters = bestYear
      }
    }

    if (matchedByLetters !== null) {
      finalYear = matchedByLetters
    } else if (curMonth >= 11 && detectedMonth <= 3) {
      finalYear = curYear + 1
    } else if (curMonth <= 2 && detectedMonth >= 11) {
      finalYear = curYear - 1
    } else {
      finalYear = params.fallbackYear || curYear
    }
  }

  return {
    year: finalYear,
    month: finalMonth,
    detectedMonthFromFile: detectedMonth !== null,
    detectedYearFromFile: detectedYear !== null,
  }
}

/**
 * Propaga valores de celdas combinadas (ej. "VACACIONES" combinada en días 1..4 o 10..18)
 * a todas las columnas abarcadas por el merge.
 */
export function expandGridMerges(rawGrid: any[][], merges?: GridMergeRange[]): any[][] {
  if (!rawGrid || rawGrid.length === 0) return []
  const grid = rawGrid.map((row) => (Array.isArray(row) ? [...row] : []))
  if (!merges || merges.length === 0) return grid

  for (const m of merges) {
    if (!m?.s || !m?.e) continue
    const startVal = grid[m.s.r]?.[m.s.c]
    const cleanStr = String(startVal ?? "").trim()
    if (!cleanStr) continue

    // Solo expandir merges horizontales dentro de filas de datos (evitar duplicar títulos gigantes como "ROL TÉCNICOS ENERO" o "SEDE VILLA")
    const upper = cleanStr.toUpperCase()
    if (
      upper.includes("ROL TECNICO") ||
      upper.includes("ROL TÉCNICO") ||
      upper.startsWith("SEDE ") ||
      upper.includes("EVENTOS DEL MES") ||
      upper.includes("LEYENDA")
    ) {
      continue
    }

    for (let r = m.s.r; r <= m.e.r; r++) {
      if (!grid[r]) grid[r] = []
      for (let c = m.s.c; c <= m.e.c; c++) {
        if (r === m.s.r && c === m.s.c) continue
        const existing = String(grid[r][c] ?? "").trim()
        if (!existing) {
          grid[r][c] = cleanStr
        }
      }
    }
  }

  return grid
}

export function matchTechnicianFromRowText(
  rowText: string,
  technicians: TechnicianLite[]
): TechnicianLite | null {
  const nRow = normScheduleText(rowText)
  const rowWords = nRow.split(" ").filter((w) => w.length >= 3)
  if (rowWords.length === 0) return null

  // 1. Coincidencia por DNI
  for (const t of technicians) {
    if (t.dni && nRow.includes(t.dni)) return t
  }

  // 2. Coincidencia por palabras del nombre (al menos 2 coincidencias)
  let bestTech: TechnicianLite | null = null
  let bestScore = 0

  for (const t of technicians) {
    const nTech = normScheduleText(t.name)
    const techWords = nTech.split(" ").filter((w) => w.length >= 3)
    const matches = rowWords.filter((rw) =>
      techWords.some((tw) => tw === rw || tw.includes(rw) || rw.includes(tw))
    )
    const score = matches.length

    if (score >= 2 && score > bestScore) {
      bestScore = score
      bestTech = t
    } else if (rowWords.length === 1 && score === 1 && score > bestScore) {
      bestScore = score
      bestTech = t
    }
  }

  return bestTech
}

export function buildMatrixPreviewMeta(year: number, month: number, rows: ParsedMatrixRow[]): Omit<ParsedMatrixScheduleResult, "detectedMonthFromFile" | "unmatchedNames"> {
  const daysInMonth = new Date(year, month, 0).getDate()
  const monthNames = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
  ]
  const dayLetters = ["D", "L", "Ma", "Mi", "J", "V", "S"]

  const daysMeta = []
  for (let d = 1; d <= daysInMonth; d++) {
    const dateObj = new Date(Date.UTC(year, month - 1, d, 12, 0, 0))
    const dayOfWeek = dateObj.getUTCDay()
    const isSunday = dayOfWeek === 0
    const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`
    daysMeta.push({
      dayNumber: d,
      dayLetter: dayLetters[dayOfWeek],
      isSunday,
      dateStr,
    })
  }

  return {
    year,
    month,
    monthLabel: `${monthNames[month - 1].toUpperCase()} ${year}`,
    daysInMonth,
    daysMeta,
    sedes: ["Campus Villa", "Campus Norte", "Campus Ate", "Campus Aramburú"],
    rows,
  }
}

/**
 * Parsea una matriz 2D (procedente de Excel o de PDF) del formato institucional de Rol de Técnicos.
 */
export function parseScheduleMatrixGrid(params: {
  rawGrid: any[][]
  merges?: GridMergeRange[]
  extraHeaderTexts?: string[]
  technicians: TechnicianLite[]
  fallbackYear: number
  fallbackMonth: number
  referenceDate?: Date
}): ParsedMatrixScheduleResult | null {
  const grid = expandGridMerges(params.rawGrid, params.merges)
  if (!grid || grid.length === 0) return null

  // 1. Buscar la fila que contiene los números de día 1..28/31
  let dayRowIndex = -1
  let dayColMap: { col: number; day: number }[] = []

  for (let r = 0; r < Math.min(grid.length, 12); r++) {
    const row = grid[r] || []
    const numbers: { col: number; day: number }[] = []
    const seen = new Set<number>()
    for (let c = 0; c < row.length; c++) {
      const clean = String(row[c] ?? "").trim()
      if (!/^\d{1,2}$/.test(clean)) continue
      const val = Number(clean)
      if (val >= 1 && val <= 31 && !seen.has(val)) {
        seen.add(val)
        numbers.push({ col: c, day: val })
      }
    }
    if (numbers.length >= 15) {
      dayRowIndex = r
      dayColMap = numbers
      break
    }
  }

  if (dayRowIndex === -1 || dayColMap.length === 0) {
    return null
  }

  const firstDayCol = Math.min(...dayColMap.map((x) => x.col))

  // Extraer letras de días de la semana si están en la fila superior o inferior a dayRowIndex
  const dayLettersByDay: Record<number, string> = {}
  const letterRowCandidates = [dayRowIndex - 1, dayRowIndex + 1].filter(
    (idx) => idx >= 0 && idx < grid.length
  )
  for (const lr of letterRowCandidates) {
    const row = grid[lr] || []
    let validLetters = 0
    const temp: Record<number, string> = {}
    for (const colObj of dayColMap) {
      const val = String(row[colObj.col] ?? "").trim()
      if (val && mapDayLetterToWeekday(val) !== null) {
        temp[colObj.day] = val
        validLetters++
      }
    }
    if (validLetters >= 7) {
      Object.assign(dayLettersByDay, temp)
      break
    }
  }

  // 2. Detectar Mes y Año del título, hoja, nombre de archivo y letras de días
  const topTexts = grid
    .slice(0, Math.max(dayRowIndex + 1, 5))
    .map((r) => (r || []).map((c) => String(c ?? "").trim()).filter(Boolean).join(" "))
  const detected = detectScheduleMonthYear({
    texts: [...topTexts, ...(params.extraHeaderTexts || [])],
    dayLettersByDay,
    fallbackYear: params.fallbackYear,
    fallbackMonth: params.fallbackMonth,
    referenceDate: params.referenceDate,
  })

  const refYear = detected.year
  const refMonth = detected.month
  const daysInMonth = new Date(refYear, refMonth, 0).getDate()

  // 3. Recorrer filas de técnicos agrupadas por sede
  let currentCampus = "Campus Villa"
  const matrixRows: ParsedMatrixRow[] = []
  const unmatchedNames: string[] = []

  for (let r = dayRowIndex + 1; r < grid.length; r++) {
    const row = grid[r] || []
    const lineText = row.map((cell) => String(cell ?? "").trim()).filter(Boolean).join(" ")
    if (!lineText) continue
    const upperLine = lineText
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()

    // Detener al llegar a la leyenda / eventos del mes al pie del documento
    if (
      upperLine.includes("EVENTOS DEL MES") ||
      upperLine.startsWith("LEYENDA") ||
      upperLine.includes("TURNO MANANA (") ||
      upperLine.includes("PUENTE VACACIONAL")
    ) {
      break
    }

    // Detección de encabezado de sección de sede
    if (upperLine.includes("SEDE VILLA") || upperLine === "CAMPUS VILLA") {
      currentCampus = "Campus Villa"
      continue
    } else if (upperLine.includes("SEDE NORTE") || upperLine === "CAMPUS NORTE") {
      currentCampus = "Campus Norte"
      continue
    } else if (upperLine.includes("SEDE ATE") || upperLine === "CAMPUS ATE") {
      currentCampus = "Campus Ate"
      continue
    } else if (upperLine.includes("SEDE ARAMBUR") || upperLine.includes("CAMPUS ARAMBUR") || upperLine.includes("MIRAFLORES")) {
      currentCampus = "Campus Aramburú"
      continue
    }

    // Nombre del técnico: columnas a la izquierda de la columna del día 1 (o primeras 3 columnas)
    const nameSliceEnd = Math.max(1, Math.min(firstDayCol, 4))
    const nameCandidate = row
      .slice(0, nameSliceEnd)
      .map((c) => String(c ?? "").trim())
      .filter(Boolean)
      .join(" ")
      .trim()

    if (!nameCandidate || nameCandidate.length < 3) continue
    const upperName = nameCandidate
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
    if (
      upperName === "NOMBRES" ||
      upperName === "NOMBRE" ||
      upperName === "PG" ||
      upperName === "AHA" ||
      upperName === "OTROS" ||
      upperName.startsWith("FERIADO")
    ) {
      continue
    }

    const tech = matchTechnicianFromRowText(nameCandidate, params.technicians)
    if (!tech) {
      unmatchedNames.push(nameCandidate)
      continue
    }

    const rowDays: Record<number, ParsedMatrixCell> = {}
    for (let d = 1; d <= daysInMonth; d++) {
      const colObj = dayColMap.find((x) => x.day === d)
      const cellVal = colObj ? row[colObj.col] : ""
      const dateStr = `${refYear}-${String(refMonth).padStart(2, "0")}-${String(d).padStart(2, "0")}`
      const dObj = new Date(`${dateStr}T12:00:00Z`)
      const isSunday = dObj.getUTCDay() === 0

      rowDays[d] = resolveScheduleToken(cellVal, currentCampus, isSunday)
    }

    matrixRows.push({
      rowId: `import-row-${r}-${tech.id}`,
      techId: tech.id,
      name: tech.name,
      dni: tech.dni,
      campusName: currentCampus,
      days: rowDays,
    })
  }

  const base = buildMatrixPreviewMeta(refYear, refMonth, matrixRows)
  return {
    ...base,
    detectedMonthFromFile: detected.detectedMonthFromFile,
    unmatchedNames,
  }
}
