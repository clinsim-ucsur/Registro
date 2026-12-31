export interface PdfExtractedTextItem {
  text: string
  x: number
  y: number
  width: number
  height: number
  centerX: number
}

export interface PdfVectorRect {
  x: number
  y: number
  w: number
  h: number
}

export interface PdfGridExtractionResult {
  rawGrid: string[][]
  headerTexts: string[]
  pageCount: number
}

/**
 * Reconstruye una matriz 2D (columnas: [Nombre/Encabezado, Día 1, Día 2, ..., Día 31])
 * a partir de items de texto con coordenadas (x, y) y rectángulos vectoriales opcionales.
 * Exportada como función pura para facilitar pruebas unitarias y reutilización.
 */
export function buildScheduleGridFromPositionedItems(
  items: PdfExtractedTextItem[],
  rects: PdfVectorRect[] = []
): { rawGrid: string[][]; headerTexts: string[] } {
  if (!items || items.length === 0) {
    return { rawGrid: [], headerTexts: [] }
  }

  // Calcular altura mediana para tolerancia de agrupación por fila
  const heights = items
    .map((i) => Math.abs(i.height))
    .filter((h) => h > 0.5)
    .sort((a, b) => a - b)
  const medianH = heights.length > 0 ? heights[Math.floor(heights.length / 2)] : 6
  const yTolerance = Math.max(2.2, Math.min(8, medianH * 0.7))

  // Agrupar por fila (PDF Y va de abajo hacia arriba -> orden descendente)
  const sortedByY = [...items].sort((a, b) => b.y - a.y || a.x - b.x)
  const visualRows: { y: number; items: PdfExtractedTextItem[] }[] = []

  for (const it of sortedByY) {
    const lastRow = visualRows[visualRows.length - 1]
    if (lastRow && Math.abs(lastRow.y - it.y) <= yTolerance) {
      lastRow.items.push(it)
      // Promedio suave de Y
      lastRow.y = (lastRow.y * (lastRow.items.length - 1) + it.y) / lastRow.items.length
    } else {
      visualRows.push({ y: it.y, items: [it] })
    }
  }

  for (const row of visualRows) {
    row.items.sort((a, b) => a.x - b.x)
  }

  // Buscar la fila que contiene los días numerados 1..28/31
  let dayVisualRowIdx = -1
  let dayColumns: { day: number; centerX: number; minX: number; maxX: number }[] = []

  for (let r = 0; r < visualRows.length; r++) {
    const row = visualRows[r]
    // Un item puede contener varios números separados por espacios (ej: "9 10 11 12")
    const expandedNums: { day: number; centerX: number }[] = []
    for (const it of row.items) {
      const parts = it.text.trim().split(/\s+/)
      if (parts.length === 1) {
        if (/^\d{1,2}$/.test(parts[0])) {
          const val = Number(parts[0])
          if (val >= 1 && val <= 31) {
            expandedNums.push({ day: val, centerX: it.centerX })
          }
        }
      } else if (parts.every((p) => /^\d{1,2}$/.test(p))) {
        const step = it.width / parts.length
        parts.forEach((p, idx) => {
          const val = Number(p)
          if (val >= 1 && val <= 31) {
            expandedNums.push({ day: val, centerX: it.x + step * (idx + 0.5) })
          }
        })
      }
    }

    // Verificar secuencia creciente de al menos 15 días únicos
    const uniqueByDay = new Map<number, number>()
    for (const n of expandedNums) {
      if (!uniqueByDay.has(n.day)) {
        uniqueByDay.set(n.day, n.centerX)
      }
    }

    if (uniqueByDay.size >= 15) {
      const ordered = Array.from(uniqueByDay.entries())
        .map(([day, centerX]) => ({ day, centerX }))
        .sort((a, b) => a.centerX - b.centerX)

      // Validar que los días estén mayormente en orden ascendente
      let ascendingCount = 0
      for (let i = 1; i < ordered.length; i++) {
        if (ordered[i].day > ordered[i - 1].day) ascendingCount++
      }

      if (ascendingCount >= 14) {
        dayVisualRowIdx = r
        const colWidths: number[] = []
        for (let i = 1; i < ordered.length; i++) {
          const diff = ordered[i].centerX - ordered[i - 1].centerX
          if (diff > 1) colWidths.push(diff)
        }
        colWidths.sort((a, b) => a - b)
        const avgColW = colWidths.length > 0 ? colWidths[Math.floor(colWidths.length / 2)] : 16

        dayColumns = ordered.map((col, idx) => {
          const prevX = idx > 0 ? ordered[idx - 1].centerX : col.centerX - avgColW
          const nextX = idx < ordered.length - 1 ? ordered[idx + 1].centerX : col.centerX + avgColW
          let minX = (prevX + col.centerX) / 2
          let maxX = (col.centerX + nextX) / 2

          // Si el PDF exportado desde Excel contiene el rectángulo exacto de la celda de encabezado del día,
          // usar sus bordes reales [rx1, rx2] (crucial cuando algunas columnas son más anchas, ej. "M (6:30-3:30)")
          if (rects && rects.length > 0) {
            const headerY = row.y
            const headerCellRects = rects.filter((rc) => {
              const rx1 = Math.min(rc.x, rc.x + rc.w)
              const rx2 = Math.max(rc.x, rc.x + rc.w)
              const ry1 = Math.min(rc.y, rc.y + rc.h)
              const ry2 = Math.max(rc.y, rc.y + rc.h)
              const w = rx2 - rx1
              const h = ry2 - ry1
              if (h > medianH * 4.5 || h < medianH * 0.4) return false
              if (w < 6 || w > avgColW * 4) return false
              return (
                col.centerX >= rx1 - 1 &&
                col.centerX <= rx2 + 1 &&
                headerY >= ry1 - 3 &&
                headerY <= ry2 + 3
              )
            })
            if (headerCellRects.length > 0) {
              headerCellRects.sort((a, b) => Math.abs(a.w * a.h) - Math.abs(b.w * b.h))
              const bestRect = headerCellRects[0]
              const rx1 = Math.min(bestRect.x, bestRect.x + bestRect.w)
              const rx2 = Math.max(bestRect.x, bestRect.x + bestRect.w)
              // Asegurar que el rectángulo solo cubra este número de día y no varios días juntos
              const containsOtherDay = ordered.some(
                (other) => other.day !== col.day && other.centerX > rx1 + 1 && other.centerX < rx2 - 1
              )
              if (!containsOtherDay) {
                minX = rx1
                maxX = rx2
              }
            }
          }

          return {
            day: col.day,
            centerX: col.centerX,
            minX,
            maxX,
          }
        })
        break
      }
    }
  }

  // Recolectar textos de encabezado para detección de mes/año
  const headerTexts = visualRows
    .slice(0, dayVisualRowIdx >= 0 ? dayVisualRowIdx + 2 : Math.min(8, visualRows.length))
    .map((r) => r.items.map((i) => i.text).join(" ").trim())
    .filter(Boolean)

  if (dayVisualRowIdx === -1 || dayColumns.length === 0) {
    // Fallback plano si no se detectó tabla
    return {
      rawGrid: visualRows.map((r) => [r.items.map((i) => i.text).join(" ").trim()]),
      headerTexts,
    }
  }

  const maxDay = Math.max(...dayColumns.map((c) => c.day))
  const leftBoundaryX = dayColumns[0].minX
  const rightBoundaryX = dayColumns[dayColumns.length - 1].maxX

  const findColumnForX = (cx: number): number | null => {
    for (const col of dayColumns) {
      if (cx >= col.minX && cx < col.maxX) return col.day
    }
    if (cx >= rightBoundaryX && cx <= rightBoundaryX + 12) {
      return dayColumns[dayColumns.length - 1].day
    }
    return null
  }

  // Buscar el rectángulo vectorial más estrecho que envuelva un punto (cx, cy) y abarque varias columnas
  const findMergedSpanFromRects = (
    cx: number,
    cy: number
  ): { startDay: number; endDay: number } | null => {
    if (!rects || rects.length === 0) return null
    const candidates = rects.filter((rc) => {
      const rx1 = Math.min(rc.x, rc.x + rc.w)
      const rx2 = Math.max(rc.x, rc.x + rc.w)
      const ry1 = Math.min(rc.y, rc.y + rc.h)
      const ry2 = Math.max(rc.y, rc.y + rc.h)
      const w = rx2 - rx1
      const h = ry2 - ry1
      // Altura de una sola fila (evitar el marco exterior de toda la tabla)
      if (h > medianH * 4.5 || h < medianH * 0.5) return false
      if (w < 8) return false
      // Debe iniciar en la zona de días y contener el punto del texto
      if (rx1 < leftBoundaryX - 4) return false
      return cx >= rx1 - 2 && cx <= rx2 + 2 && cy >= ry1 - 3 && cy <= ry2 + 3
    })

    if (candidates.length === 0) return null
    // Elegir el rectángulo de menor área que contenga el texto
    candidates.sort((a, b) => Math.abs(a.w * a.h) - Math.abs(b.w * b.h))
    const best = candidates[0]
    const rx1 = Math.min(best.x, best.x + best.w)
    const rx2 = Math.max(best.x, best.x + best.w)

    const coveredDays = dayColumns
      .filter((col) => col.centerX >= rx1 - 1 && col.centerX <= rx2 + 1)
      .map((col) => col.day)

    if (coveredDays.length >= 2) {
      return {
        startDay: Math.min(...coveredDays),
        endDay: Math.max(...coveredDays),
      }
    }
    return null
  }

  const rawGrid: string[][] = []

  for (let r = 0; r < visualRows.length; r++) {
    const vRow = visualRows[r]
    const gridRow = new Array<string>(maxDay + 1).fill("")

    const fullRowJoined = vRow.items.map((i) => i.text).join(" ").replace(/\s+/g, " ").trim()
    const upperJoined = fullRowJoined
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()

    // Filas de título o encabezados de sede que están centrados sobre las columnas
    if (
      r < dayVisualRowIdx - 1 ||
      upperJoined.includes("ROL TECNICO") ||
      upperJoined === "SEDE VILLA" ||
      upperJoined === "SEDE NORTE" ||
      upperJoined === "SEDE ATE" ||
      upperJoined.includes("SEDE ARAMBUR") ||
      upperJoined.includes("CAMPUS VILLA") ||
      upperJoined.includes("CAMPUS NORTE") ||
      upperJoined.includes("CAMPUS ATE") ||
      upperJoined.includes("EVENTOS DEL MES") ||
      upperJoined === "LEYENDA"
    ) {
      gridRow[0] = fullRowJoined
      rawGrid.push(gridRow)
      continue
    }

    // Fila exacta de números de día
    if (r === dayVisualRowIdx) {
      gridRow[0] = "Nombres"
      for (const col of dayColumns) {
        gridRow[col.day] = String(col.day)
      }
      rawGrid.push(gridRow)
      continue
    }

    const leftTexts: string[] = []
    const dayBuckets = new Map<number, string[]>()
    const wideVacationItems: PdfExtractedTextItem[] = []

    for (const it of vRow.items) {
      const txt = it.text.trim()
      if (!txt) continue

      if (it.centerX < leftBoundaryX) {
        leftTexts.push(txt)
        continue
      }

      const upperTxt = txt
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toUpperCase()

      if (upperTxt.includes("VACACION") || upperTxt.startsWith("FERIAD") || upperTxt.includes("PUENTE")) {
        wideVacationItems.push(it)
      }

      const dayCol = findColumnForX(it.centerX)
      if (dayCol !== null) {
        const list = dayBuckets.get(dayCol) || []
        list.push(txt)
        dayBuckets.set(dayCol, list)
      }
    }

    gridRow[0] = leftTexts.join(" ").replace(/\s+/g, " ").trim()
    for (const [dayNum, parts] of dayBuckets.entries()) {
      gridRow[dayNum] = parts.join(" ").replace(/\s+/g, " ").trim()
    }

    // Expandir bloques combinados de VACACIONES / FERIADO / PUENTE en el PDF
    for (const vacItem of wideVacationItems) {
      const rawVac = vacItem.text.trim()
      const vacLabel = /VACACION/i.test(rawVac)
        ? "VACACIONES"
        : /^FERIAD/i.test(rawVac)
        ? "FERIADO"
        : /PUENTE/i.test(rawVac)
        ? "PUENTE"
        : rawVac

      const rectSpan = findMergedSpanFromRects(vacItem.centerX, vacItem.y)
      if (rectSpan) {
        for (let d = rectSpan.startDay; d <= rectSpan.endDay; d++) {
          if (!gridRow[d] || gridRow[d] === rawVac) {
            gridRow[d] = vacLabel
          }
        }
      } else {
        // Respaldo por ancho de texto y bloque vacío centrado alrededor de "VACACIONES"
        const centerDay = findColumnForX(vacItem.centerX)
        if (centerDay !== null) {
          // Extender a todas las columnas que toca físicamente el texto [x .. x + width]
          const coveredByText = dayColumns
            .filter((col) => col.maxX >= vacItem.x && col.minX <= vacItem.x + vacItem.width)
            .map((col) => col.day)

          let startD = coveredByText.length > 0 ? Math.min(...coveredByText) : centerDay
          let endD = coveredByText.length > 0 ? Math.max(...coveredByText) : centerDay

          // En Excel -> PDF, "VACACIONES" suele estar centrado en un bloque de celdas vacías contiguas:
          // Si a la izquierda o derecha hay celdas vacías contiguas, expandir simétricamente hasta el primer día ocupado.
          let leftEmpty = startD
          while (leftEmpty > 1 && !gridRow[leftEmpty - 1]) {
            leftEmpty--
          }
          let rightEmpty = endD
          while (rightEmpty < maxDay && !gridRow[rightEmpty + 1]) {
            rightEmpty++
          }

          // Solo expandir a ese bloque vacío si el texto está aproximadamente centrado dentro de [leftEmpty..rightEmpty]
          const leftDist = centerDay - leftEmpty
          const rightDist = rightEmpty - centerDay
          if (Math.abs(leftDist - rightDist) <= 2 && rightEmpty - leftEmpty <= 16) {
            startD = leftEmpty
            endD = rightEmpty
          }

          for (let d = startD; d <= endD; d++) {
            if (!gridRow[d] || gridRow[d] === rawVac) {
              gridRow[d] = vacLabel
            }
          }
        }
      }
    }

    rawGrid.push(gridRow)
  }

  return { rawGrid, headerTexts }
}

/**
 * Extrae la grilla de un buffer PDF en el servidor usando pdfjs-dist/legacy.
 */
export async function extractScheduleGridFromPdfBuffer(
  buffer: Uint8Array
): Promise<PdfGridExtractionResult> {
  // Precargar explícitamente el worker en memoria (globalThis.pdfjsWorker) para Vercel Serverless,
  // evitando que pdf.mjs falle buscando './pdf.worker.mjs' por ruta dinámica en /var/task/node_modules
  if (!(globalThis as any).pdfjsWorker?.WorkerMessageHandler) {
    // @ts-expect-error pdfjs-dist no expone declaración .d.ts para pdf.worker.mjs
    const pdfWorker: any = await import("pdfjs-dist/legacy/build/pdf.worker.mjs")
    ;(globalThis as any).pdfjsWorker = pdfWorker
  }

  // Import dinámico del build legacy de pdfjs-dist para Node.js
  const pdfjsLib: any = await import("pdfjs-dist/legacy/build/pdf.mjs")

  const loadingTask = pdfjsLib.getDocument({
    data: buffer,
    useSystemFonts: true,
    disableFontFace: true,
    isEvalSupported: false,
  })

  const pdfDoc = await loadingTask.promise
  const pageCount = pdfDoc.numPages || 1
  const page = await pdfDoc.getPage(1)

  const textContent = await page.getTextContent()
  const items: PdfExtractedTextItem[] = []

  for (const rawItem of textContent.items || []) {
    if (!("str" in rawItem)) continue
    const text = String(rawItem.str || "").trim()
    if (!text) continue
    const tx = rawItem.transform || [1, 0, 0, 1, 0, 0]
    const x = Number(tx[4]) || 0
    const y = Number(tx[5]) || 0
    const width = Number(rawItem.width) || 0
    const height = Math.abs(Number(rawItem.height) || Number(tx[3]) || Number(tx[0]) || 6)
    items.push({
      text,
      x,
      y,
      width,
      height,
      centerX: x + width / 2,
    })
  }

  // Extraer rectángulos vectoriales de la página (para celdas combinadas como VACACIONES)
  const rects: PdfVectorRect[] = []
  try {
    const opList = await page.getOperatorList()
    const OPS = pdfjsLib.OPS || {}
    const fnArray: number[] = opList.fnArray || []
    const argsArray: any[] = opList.argsArray || []

    // Matriz de transformación actual (stack simplificado)
    type Mat = [number, number, number, number, number, number]
    const stack: Mat[] = [[1, 0, 0, 1, 0, 0]]
    const multiply = (m1: Mat, m2: Mat): Mat => [
      m1[0] * m2[0] + m1[2] * m2[1],
      m1[1] * m2[0] + m1[3] * m2[1],
      m1[0] * m2[2] + m1[2] * m2[3],
      m1[1] * m2[2] + m1[3] * m2[3],
      m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
      m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
    ]
    const applyPt = (m: Mat, px: number, py: number) => ({
      x: m[0] * px + m[2] * py + m[4],
      y: m[1] * px + m[3] * py + m[5],
    })

    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i]
      const args = argsArray[i]
      const cur = stack[stack.length - 1]

      if (fn === OPS.save) {
        stack.push([...cur] as Mat)
      } else if (fn === OPS.restore) {
        if (stack.length > 1) stack.pop()
      } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        stack[stack.length - 1] = multiply(cur, [
          Number(args[0]),
          Number(args[1]),
          Number(args[2]),
          Number(args[3]),
          Number(args[4]),
          Number(args[5]),
        ])
      } else if (fn === OPS.rectangle && Array.isArray(args) && args.length >= 4) {
        const p1 = applyPt(cur, Number(args[0]), Number(args[1]))
        const p2 = applyPt(cur, Number(args[0]) + Number(args[2]), Number(args[1]) + Number(args[3]))
        rects.push({
          x: Math.min(p1.x, p2.x),
          y: Math.min(p1.y, p2.y),
          w: Math.abs(p2.x - p1.x),
          h: Math.abs(p2.y - p1.y),
        })
      } else if (fn === OPS.constructPath && Array.isArray(args) && args.length >= 2) {
        const subOps: number[] = args[0] || []
        const coords: number[] = args[1] || []
        let cIdx = 0
        for (const sop of subOps) {
          if (sop === OPS.rectangle) {
            const rx = Number(coords[cIdx++])
            const ry = Number(coords[cIdx++])
            const rw = Number(coords[cIdx++])
            const rh = Number(coords[cIdx++])
            const p1 = applyPt(cur, rx, ry)
            const p2 = applyPt(cur, rx + rw, ry + rh)
            rects.push({
              x: Math.min(p1.x, p2.x),
              y: Math.min(p1.y, p2.y),
              w: Math.abs(p2.x - p1.x),
              h: Math.abs(p2.y - p1.y),
            })
          } else if (sop === OPS.moveTo || sop === OPS.lineTo) {
            cIdx += 2
          } else if (sop === OPS.curveTo) {
            cIdx += 6
          } else if (sop === OPS.curveTo2 || sop === OPS.curveTo3) {
            cIdx += 4
          }
        }
      }
    }
  } catch {
    // Si la extracción de rectángulos falla en algún PDF atípico, continuar solo con texto posicionado
  }

  const { rawGrid, headerTexts } = buildScheduleGridFromPositionedItems(items, rects)

  try {
    await pdfDoc.destroy()
  } catch {}

  return {
    rawGrid,
    headerTexts,
    pageCount,
  }
}
