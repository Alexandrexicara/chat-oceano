import 'server-only'
import { createHash, createHmac, randomUUID } from 'node:crypto'

const endpoint = () => {
  const value = process.env.NEON_STORAGE_ENDPOINT
  if (!value) throw new Error('NEON_STORAGE_ENDPOINT não configurado')
  return new URL(value)
}

const credentials = () => {
  const accessKeyId = process.env.NEON_STORAGE_ACCESS_KEY_ID
  const secretAccessKey = process.env.NEON_STORAGE_SECRET_ACCESS_KEY
  const region = process.env.NEON_STORAGE_REGION || 'us-east-1'
  if (!accessKeyId || !secretAccessKey) throw new Error('Credenciais do armazenamento Neon não configuradas')
  return { accessKeyId, secretAccessKey, region }
}

export const storageBuckets = () => ({
  images: process.env.NEON_STORAGE_IMAGES_BUCKET || 'oceanos-images',
  videos: process.env.NEON_STORAGE_VIDEOS_BUCKET || 'oceanos-videos',
  audio: process.env.NEON_STORAGE_AUDIO_BUCKET || 'oceanos-audio',
})

const sha256 = (value: string | Buffer) =>
  createHash('sha256').update(value).digest('hex')

const hmac = (key: Buffer | string, value: string) =>
  createHmac('sha256', key).update(value).digest()

const signingKey = (secret: string, date: string, region: string) => {
  const dateKey = hmac(`AWS4${secret}`, date)
  const regionKey = hmac(dateKey, region)
  const serviceKey = hmac(regionKey, 's3')
  return hmac(serviceKey, 'aws4_request')
}

const encodePath = (value: string) =>
  value.split('/').map(part => encodeURIComponent(part).replace(/[!'()*]/g, c =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  )).join('/')

const objectUrl = (bucket: string, key: string) => {
  const base = endpoint()
  base.pathname = `/${bucket}/${encodePath(key)}`
  base.search = ''
  return base
}

export function getBucketForContentType(contentType: string) {
  const buckets = storageBuckets()
  if (contentType.startsWith('video/')) return buckets.videos
  if (contentType.startsWith('audio/')) return buckets.audio
  return buckets.images
}

export async function saveMediaObject(input: {
  body: Buffer
  bucket: string
  contentType: string
  fileName: string
}) {
  const { accessKeyId, secretAccessKey, region } = credentials()
  const safeName = input.fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 140) || 'arquivo'
  const date = new Date()
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const shortDate = amzDate.slice(0, 8)
  const key = `${shortDate}/${randomUUID()}-${safeName}`
  const url = objectUrl(input.bucket, key)
  const payloadHash = sha256(input.body)
  const host = url.host
  const canonicalHeaders =
    `content-type:${input.contentType.trim()}\n` +
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date'
  const canonicalRequest = [
    'PUT',
    url.pathname,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n')
  const scope = `${shortDate}/${region}/s3/aws4_request`
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    sha256(canonicalRequest),
  ].join('\n')
  const signature = createHmac('sha256', signingKey(secretAccessKey, shortDate, region))
    .update(stringToSign).digest('hex')
  const authorization =
    `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`

  const response = await fetch(url, {
    method: 'PUT',
    headers: {
      'Content-Type': input.contentType,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      Authorization: authorization,
    },
    body: input.body,
    cache: 'no-store',
  })

  if (!response.ok) {
    const details = await response.text().catch(() => '')
    console.error('Neon Object Storage PUT falhou:', response.status, details.slice(0, 500))
    throw new Error(`Falha ao salvar arquivo no armazenamento (HTTP ${response.status})`)
  }

  return { key, bucket: input.bucket }
}

export function createMediaDownloadUrl(bucket: string, key: string, expiresIn = 900) {
  const { accessKeyId, secretAccessKey, region } = credentials()
  const date = new Date()
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const shortDate = amzDate.slice(0, 8)
  const scope = `${shortDate}/${region}/s3/aws4_request`
  const url = objectUrl(bucket, key)
  const query: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(Math.max(1, Math.min(expiresIn, 604800))),
    'X-Amz-SignedHeaders': 'host',
  }
  const canonicalQuery = Object.entries(query)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&')
  const canonicalRequest = [
    'GET',
    url.pathname,
    canonicalQuery,
    `host:${url.host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n')
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    sha256(canonicalRequest),
  ].join('\n')
  const signature = createHmac('sha256', signingKey(secretAccessKey, shortDate, region))
    .update(stringToSign).digest('hex')
  url.search = `${canonicalQuery}&X-Amz-Signature=${signature}`
  return url.toString()
}
