import { NextRequest, NextResponse } from 'next/server'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
}
const MAX_FILE_SIZE = 5 * 1024 * 1024
const ALLOWED_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  'video/mp4', 'video/webm', 'audio/mpeg', 'audio/mp4',
  'audio/webm', 'audio/ogg', 'audio/wav', 'application/pdf',
])

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: cors })
}

// O armazenamento atual usa Data URL persistida no PostgreSQL.
// O limite é mantido explícito até existir um serviço de objetos configurado.
export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData()
    const entry = formData.get('file')

    if (!(entry instanceof File)) {
      return NextResponse.json({ error: 'Nenhum arquivo válido foi enviado.' }, { status: 400, headers: cors })
    }
    if (entry.size <= 0) {
      return NextResponse.json({ error: 'O arquivo está vazio.' }, { status: 400, headers: cors })
    }
    if (entry.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: 'Arquivo muito grande (máximo de 5 MB).' }, { status: 413, headers: cors })
    }
    if (!ALLOWED_TYPES.has(entry.type)) {
      return NextResponse.json({ error: 'Formato de arquivo não permitido.' }, { status: 415, headers: cors })
    }

    const arrayBuffer = await entry.arrayBuffer()
    const base64 = Buffer.from(arrayBuffer).toString('base64')
    const dataUrl = `data:${entry.type};base64,${base64}`
    const safeName = entry.name.replace(/[\\\\/\\0-\\x1f]/g, '_').slice(0, 180) || 'arquivo'

    return NextResponse.json({
      message: 'Arquivo recebido.',
      filename: safeName,
      path: dataUrl,
      url: dataUrl,
      contentType: entry.type,
      size: entry.size,
    }, { headers: cors })
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error)
    console.error('POST /api/upload error:', msg)
    return NextResponse.json({ error: 'Não foi possível processar o arquivo.' }, { status: 500, headers: cors })
  }
}
