import { NextRequest, NextResponse } from 'next/server'
import { createMediaDownloadUrl, storageBuckets } from '@/lib/oceanos-storage'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const bucket = searchParams.get('bucket') || ''
    const key = searchParams.get('key') || ''
    const allowedBuckets = Object.values(storageBuckets())

    if (!allowedBuckets.includes(bucket) || !key || key.length > 1024 || key.startsWith('/') || key.includes('..')) {
      return NextResponse.json({ error: 'Arquivo não encontrado.' }, { status: 404 })
    }

    const signedUrl = createMediaDownloadUrl(bucket, key, 900)
    return NextResponse.redirect(signedUrl, { status: 302 })
  } catch (error) {
    console.error('GET /api/media error:', error)
    return NextResponse.json({ error: 'Não foi possível abrir o arquivo.' }, { status: 500 })
  }
}
