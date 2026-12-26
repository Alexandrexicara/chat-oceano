import { NextRequest, NextResponse } from 'next/server'
import { getDb, initOceanosDb } from '@/lib/oceanos-db'

let initialized = false
async function ensureInit() {
  if (!initialized) {
    await initOceanosDb()
    initialized = true
  }
}

export async function GET(req: NextRequest) {
  try {
    await ensureInit()
    const userId = Number(req.nextUrl.searchParams.get('userId'))
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      return NextResponse.json({ error: 'userId inválido' }, { status: 400 })
    }
    const db = getDb()
    await db`UPDATE oceanos_calls SET status = 'ended', updated_at = NOW() WHERE status = 'ringing' AND created_at < NOW() - INTERVAL '60 seconds'`
    const calls = await db`
      SELECT c.*, caller.name AS caller_name, caller.username AS caller_username,
             callee.name AS callee_name, callee.username AS callee_username
      FROM oceanos_calls c
      JOIN oceanos_users caller ON caller.id = c.caller_id
      JOIN oceanos_users callee ON callee.id = c.callee_id
      WHERE (c.caller_id = ${userId} OR c.callee_id = ${userId})
        AND c.status IN ('ringing', 'accepted', 'rejected', 'ended')
        AND c.created_at > NOW() - INTERVAL '15 minutes'
      ORDER BY c.created_at DESC
      LIMIT 10
    `
    return NextResponse.json(calls)
  } catch (error) {
    console.error('Oceanos calls GET:', error)
    return NextResponse.json({ error: 'Não foi possível consultar as chamadas' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureInit()
    const body = await req.json()
    const callerId = Number(body.callerId)
    const calleeId = Number(body.calleeId)
    const mediaMode = body.mediaMode === 'audio' ? 'audio' : 'video'
    if (!Number.isSafeInteger(callerId) || callerId <= 0 ||
        !Number.isSafeInteger(calleeId) || calleeId <= 0 || callerId === calleeId) {
      return NextResponse.json({ error: 'Participantes inválidos' }, { status: 400 })
    }

    const db = getDb()
    const users = await db`
      SELECT id FROM oceanos_users WHERE id IN (${callerId}, ${calleeId})
    `
    if (users.length !== 2) {
      return NextResponse.json({ error: 'Um dos participantes não existe no Oceano' }, { status: 404 })
    }

    const contact = await db`
      SELECT id FROM oceanos_contacts
      WHERE (user_id = ${callerId} AND contact_id = ${calleeId})
         OR (user_id = ${calleeId} AND contact_id = ${callerId})
      LIMIT 1
    `
    if (!contact.length) {
      return NextResponse.json({ error: 'A chamada só pode ser feita entre contatos' }, { status: 403 })
    }

    await db`UPDATE oceanos_calls SET status = 'ended', updated_at = NOW() WHERE status = 'ringing' AND created_at < NOW() - INTERVAL '60 seconds'`
    const active = await db`
      SELECT id FROM oceanos_calls
      WHERE status IN ('ringing', 'accepted')
        AND created_at > NOW() - INTERVAL '15 minutes'
        AND (caller_id IN (${callerId}, ${calleeId}) OR callee_id IN (${callerId}, ${calleeId}))
        AND created_at > NOW() - INTERVAL '15 minutes'
      LIMIT 1
    `
    if (active.length) {
      return NextResponse.json({ error: 'Um dos participantes já está em outra chamada' }, { status: 409 })
    }

    const created = await db`
      INSERT INTO oceanos_calls (caller_id, callee_id, media_mode, status)
      VALUES (${callerId}, ${calleeId}, ${mediaMode}, 'ringing')
      RETURNING *
    `
    return NextResponse.json(created[0], { status: 201 })
  } catch (error) {
    console.error('Oceanos calls POST:', error)
    return NextResponse.json({ error: 'Não foi possível iniciar a chamada' }, { status: 500 })
  }
}
