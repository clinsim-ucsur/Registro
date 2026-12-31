import { NextResponse } from "next/server"
import { getAdminSession } from "@/lib/session"
import { extractScheduleGridFromPdfBuffer } from "@/lib/pdf-schedule-extractor"

export const runtime = "nodejs"

export async function POST(request: Request) {
  try {
    const session = await getAdminSession().catch(() => null)
    if (!session) {
      return NextResponse.json(
        { success: false, message: "Sesión administrativa requerida." },
        { status: 401 }
      )
    }

    const formData = await request.formData()
    const file = formData.get("file")

    if (!file || !(file instanceof File)) {
      return NextResponse.json(
        { success: false, message: "Debe adjuntar un archivo PDF válido." },
        { status: 400 }
      )
    }

    if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
      return NextResponse.json(
        { success: false, message: "El archivo seleccionado no es un PDF." },
        { status: 400 }
      )
    }

    const arrayBuffer = await file.arrayBuffer()
    const uint8 = new Uint8Array(arrayBuffer)
    const extracted = await extractScheduleGridFromPdfBuffer(uint8)

    if (!extracted.rawGrid || extracted.rawGrid.length === 0) {
      return NextResponse.json(
        {
          success: false,
          message:
            "No se pudo detectar texto tabular en el PDF. Asegúrese de que el PDF haya sido exportado desde Excel (no escaneado como imagen).",
        },
        { status: 422 }
      )
    }

    return NextResponse.json({
      success: true,
      fileName: file.name,
      rawGrid: extracted.rawGrid,
      headerTexts: extracted.headerTexts,
      pageCount: extracted.pageCount,
    })
  } catch (error: any) {
    console.error("[POST /api/schedules/parse-pdf] Error:", error)
    return NextResponse.json(
      {
        success: false,
        message: error?.message || "Error al procesar el archivo PDF del cronograma.",
      },
      { status: 500 }
    )
  }
}
