import { NextRequest, NextResponse } from 'next/server'
import { getDb, initOceanosDb } from '@/lib/oceanos-db'

let initialized = false
async function ensureInit() {
  if (!initialized) {
    await initOceanosDb()
    initialized = true
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ callId: string }> }
) {
  try {
    await ensureInit()
    const { callId: rawId } = await context.params
    const callId = Number(rawId)
    const body = await req.json()
    const userId = Number(body.userId)
    const action = body.action
    if (!Number.isSafeInteger(callId) || callId <= 0 ||
        !Number.isSafeInteger(userId) || userId <= 0 ||
        !['accept', 'reject', 'end'].includes(action)) {
      return NextResponse.json({ error: 'Dados inválidos' }, { status: 400 })
    }

    const db = getDb()
    const rows = await db`SELECT * FROM oceanos_calls WHERE id = ${callId} LIMIT 1`
    const call = rows[0]
    if (!call || (Number(call.caller_id) !== userId && Number(call.callee_id) !== userId)) {
      return NextResponse.json({ error: 'Chamada não encontrada' }, { status: 404 })
    }
    if (action === 'accept' && Number(call.callee_id) !== userId) {
      return NextResponse.json({ error: 'Somente quem recebeu pode aceitar' }, { status: 403 })
    }
    if (action === 'reject' && Number(call.callee_id) !== userId) {
      return NextResponse.json({ error: 'Somente quem recebeu pode recusar' }, { status: 403 })
    }
    if (call.status !== 'ringing' && action !== 'end') {
      return NextResponse.json({ error: 'A chamada não está aguardando resposta' }, { status: 409 })
    }

    const nextStatus = action === 'accept' ? 'accepted' : action === 'reject' ? 'rejected' : 'ended'
    const updated = await db`
      UPDATE oceanos_calls SET status = ${nextStatus}, updated_at = NOW()
      WHERE id = ${callId} RETURNING *
    `
    return NextResponse.json(updated[0])
  } catch (error) {
    console.error('Oceanos call PATCH:', error)
    return NextResponse.json({ error: 'Não foi possível atualizar a chamada' }, { status: 500 })
  }
}
