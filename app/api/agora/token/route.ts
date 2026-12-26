import { NextRequest, NextResponse } from 'next/server'
const { RtcTokenBuilder, Role } = require('../../../../lib/agora/src/RtcTokenBuilder2')
import { getDb, initOceanosDb } from '@/lib/oceanos-db'

export const runtime = 'nodejs'
let initialized = false
async function ensureInit() {
  if (!initialized) {
    await initOceanosDb()
    initialized = true
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureInit()
    const { callId: rawCallId, userId: rawUserId } = await req.json()
    const callId = Number(rawCallId)
    const userId = Number(rawUserId)
    if (!Number.isSafeInteger(callId) || callId <= 0 ||
        !Number.isSafeInteger(userId) || userId <= 0 ||
        userId > 4294967295) {
      return NextResponse.json({ error: 'Identificação da chamada inválida' }, { status: 400 })
    }

    const appId = process.env.AGORA_APP_ID
    const appCertificate = process.env.AGORA_APP_CERTIFICATE
    if (!appId || !appCertificate) {
      return NextResponse.json({ error: 'Agora não está configurado no servidor' }, { status: 503 })
    }

    const db = getDb()
    const rows = await db`SELECT * FROM oceanos_calls WHERE id = ${callId} LIMIT 1`
    const call = rows[0]
    if (!call || (Number(call.caller_id) !== userId && Number(call.callee_id) !== userId)) {
      return NextResponse.json({ error: 'Chamada não encontrada para este usuário' }, { status: 404 })
    }
    if (call.status !== 'accepted') {
      return NextResponse.json({ error: 'A chamada ainda não foi aceita' }, { status: 409 })
    }

    const channelName = `oceano_call_${callId}`
    const expiresInSeconds = 3600
    const now = Math.floor(Date.now() / 1000)
    const token = RtcTokenBuilder.buildTokenWithUid(
      appId,
      appCertificate,
      channelName,
      userId,
      Role.PUBLISHER,
      expiresInSeconds,
      expiresInSeconds
    )

    return NextResponse.json({
      appId,
      channelName,
      uid: userId,
      token,
      expiresAt: now + expiresInSeconds,
      mediaMode: call.media_mode,
    })
  } catch (error) {
    console.error('Agora token error:', error)
    return NextResponse.json({ error: 'Não foi possível gerar o token Agora' }, { status: 500 })
  }
}
