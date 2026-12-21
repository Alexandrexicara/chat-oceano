import { NextRequest, NextResponse } from 'next/server'
import { getBucketForContentType, saveMediaObject } from '@/lib/oceanos-storage'

export const runtime = 'nodejs'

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

// POST /api/upload — salva o arquivo no bucket privado correspondente ao tipo de mídia.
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

    const bucket = getBucketForContentType(entry.type)
    const saved = await saveMediaObject({
      body: Buffer.from(await entry.arrayBuffer()),
      bucket,
      contentType: entry.type,
      fileName: entry.name,
    })
    const mediaUrl = `/api/media?bucket=${encodeURIComponent(saved.bucket)}&key=${encodeURIComponent(saved.key)}`

    return NextResponse.json({
      message: 'Arquivo armazenado com sucesso.',
      filename: entry.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 180),
      path: mediaUrl,
      url: mediaUrl,
      contentType: entry.type,
      size: entry.size,
      bucket: saved.bucket,
      key: saved.key,
    }, { headers: cors })
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error)
    console.error('POST /api/upload error:', msg)
    return NextResponse.json({
      error: msg.includes('não configurado')
        ? 'O armazenamento de mídia ainda não está configurado no servidor.'
        : 'Não foi possível salvar o arquivo no armazenamento.',
    }, { status: 500, headers: cors })
  }
}
