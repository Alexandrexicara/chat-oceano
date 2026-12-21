import { NextResponse } from 'next/server'
import { getDb, initOceanosDb } from '@/lib/oceanos-db'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
}

export async function GET() {
  try {
    await initOceanosDb()
    await getDb()`SELECT 1`
    return NextResponse.json(
      { success: true, data: { message: 'ok', database: 'connected' } },
      { status: 200, headers: corsHeaders }
    )
  } catch (error) {
    console.error('Health check failed:', error)
    return NextResponse.json(
      { success: false, error: 'Database unavailable' },
      { status: 503, headers: corsHeaders }
    )
  }
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: corsHeaders })
}
