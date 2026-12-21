import { NextRequest, NextResponse } from 'next/server'
import { createMediaDownloadUrl, isMediaKind } from '@/lib/oceanos-storage'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const kind = searchParams.get('kind') || ''
    const key = searchParams.get('key') || ''

    if (!isMediaKind(kind) || !key || key.length > 1024 || key.startsWith('/') || key.includes('..')) {
      return NextResponse.json({ error: 'Arquivo não encontrado.' }, { status: 404 })
    }

    const signedUrl = createMediaDownloadUrl(kind, key, 900)
    return NextResponse.redirect(signedUrl, { status: 302 })
  } catch (error) {
    console.error('GET /api/media error:', error)
    return NextResponse.json({ error: 'Não foi possível abrir o arquivo.' }, { status: 500 })
  }
}
