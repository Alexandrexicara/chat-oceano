import { NextRequest, NextResponse } from 'next/server'
import { getDb, initOceanosDb } from '@/lib/oceanos-db'

let initialized = false
let initialization: Promise<void> | null = null
async function ensureInit() {
  if (initialized) return
  if (!initialization) {
    initialization = initOceanosDb().then(() => { initialized = true }).catch(error => {
      initialization = null
      throw error
    })
  }
  await initialization
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: cors })
}

// POST /api/messages — persistir mensagem privada ou publicação pública.
export async function POST(req: NextRequest) {
  try {
    await ensureInit()
    const db = getDb()
    const body = await req.json()
    const { sender_id, receiver_id, text, media_url, media_type, file_name, is_oceano } = body ?? {}

    const senderId = String(sender_id ?? '')
    const receiverId = receiver_id == null || receiver_id === '' ? null : String(receiver_id)
    const publicPost = is_oceano === true

    if (!/^\d+$/.test(senderId) || BigInt(senderId) <= 0n) {
      return NextResponse.json({ error: 'Remetente inválido.' }, { status: 400, headers: cors })
    }
    if (!publicPost && (!receiverId || !/^\d+$/.test(receiverId) || BigInt(receiverId) <= 0n)) {
      return NextResponse.json({ error: 'Selecione um destinatário válido.' }, { status: 400, headers: cors })
    }
    if (receiverId && senderId === receiverId && !publicPost) {
      return NextResponse.json({ error: 'Não é possível enviar mensagem para si mesmo.' }, { status: 400, headers: cors })
    }

    const messageText = typeof text === 'string' ? text.trim() : ''
    const mediaUrl = typeof media_url === 'string' ? media_url : null
    const mediaType = typeof media_type === 'string' ? media_type : null
    const fileName = typeof file_name === 'string' ? file_name.slice(0, 255) : null

    if (!messageText && !mediaUrl) {
      return NextResponse.json({ error: 'A mensagem precisa conter texto ou mídia.' }, { status: 400, headers: cors })
    }
    if (messageText.length > 20000) {
      return NextResponse.json({ error: 'A mensagem excede o limite de 20.000 caracteres.' }, { status: 413, headers: cors })
    }
    if (mediaUrl && mediaUrl.length > 7_500_000) {
      return NextResponse.json({ error: 'A mídia excede o limite permitido.' }, { status: 413, headers: cors })
    }
    if (mediaType && !['image', 'video', 'audio', 'file'].includes(mediaType)) {
      return NextResponse.json({ error: 'Tipo de mídia inválido.' }, { status: 400, headers: cors })
    }

    const sender = await db`SELECT id, name, avatar FROM oceanos_users WHERE id = ${senderId} LIMIT 1`
    if (sender.length === 0) {
      return NextResponse.json({ error: 'Conta remetente não encontrada.' }, { status: 404, headers: cors })
    }

    if (receiverId) {
      const receiver = await db`SELECT id FROM oceanos_users WHERE id = ${receiverId} LIMIT 1`
      if (receiver.length === 0) {
        return NextResponse.json({ error: 'Destinatário não encontrado.' }, { status: 404, headers: cors })
      }
    }

    const result = await db`
      INSERT INTO oceanos_messages (sender_id, receiver_id, text, media_url, media_type, file_name, is_oceano)
      VALUES (${senderId}, ${receiverId}, ${messageText}, ${mediaUrl}, ${mediaType}, ${fileName}, ${publicPost})
      RETURNING *
    `

    const msg = {
      ...result[0],
      sender_name: sender[0].name,
      sender_avatar: sender[0].avatar || null,
    }
    return NextResponse.json(msg, { status: 201, headers: cors })
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error)
    console.error('POST /api/messages error:', msg)
    return NextResponse.json({ error: 'Não foi possível salvar a mensagem.' }, { status: 500, headers: cors })
  }
}
