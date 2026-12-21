import 'server-only'
import { createHash, createHmac, randomUUID } from 'node:crypto'

export type MediaKind = 'images' | 'videos' | 'audio'

type StorageConfig = {
  endpoint: URL
  region: string
  accessKeyId: string
  secretAccessKey: string
  bucket: string
}

const storageConfig = (kind: MediaKind): StorageConfig => {
  const prefix = `NEON_${kind.toUpperCase()}_STORAGE`
  const endpointValue = process.env[`${prefix}_ENDPOINT`]
  const accessKeyId = process.env[`${prefix}_ACCESS_KEY_ID`]
  const secretAccessKey = process.env[`${prefix}_SECRET_ACCESS_KEY`]
  const region = process.env[`${prefix}_REGION`] || 'us-east-1'
  const bucket = process.env[`${prefix}_BUCKET`]
  if (!endpointValue || !accessKeyId || !secretAccessKey || !bucket) {
    throw new Error(`Armazenamento Neon de ${kind} não configurado`)
  }
  return { endpoint: new URL(endpointValue), region, accessKeyId, secretAccessKey, bucket }
}

export const isMediaKind = (value: string): value is MediaKind =>
  value === 'images' || value === 'videos' || value === 'audio'

export function getMediaKindForContentType(contentType: string): MediaKind {
  if (contentType.startsWith('video/')) return 'videos'
  if (contentType.startsWith('audio/')) return 'audio'
  return 'images'
}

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

const objectUrl = (config: StorageConfig, key: string) => {
  const url = new URL(config.endpoint)
  url.pathname = `/${config.bucket}/${encodePath(key)}`
  url.search = ''
  return url
}

export async function saveMediaObject(input: {
  body: Buffer
  kind: MediaKind
  contentType: string
  fileName: string
}) {
  const config = storageConfig(input.kind)
  const safeName = input.fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 140) || 'arquivo'
  const date = new Date()
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const shortDate = amzDate.slice(0, 8)
  const key = `${shortDate}/${randomUUID()}-${safeName}`
  const url = objectUrl(config, key)
  const payloadHash = sha256(input.body)
  const canonicalHeaders =
    `content-type:${input.contentType.trim()}\n` +
    `host:${url.host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date'
  const canonicalRequest = [
    'PUT', url.pathname, '', canonicalHeaders, signedHeaders, payloadHash,
  ].join('\n')
  const scope = `${shortDate}/${config.region}/s3/aws4_request`
  const stringToSign = [
    'AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest),
  ].join('\n')
  const signature = createHmac('sha256', signingKey(config.secretAccessKey, shortDate, config.region))
    .update(stringToSign).digest('hex')
  const authorization =
    `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, ` +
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

  return { key, kind: input.kind }
}

export function createMediaDownloadUrl(kind: MediaKind, key: string, expiresIn = 900) {
  const config = storageConfig(kind)
  const date = new Date()
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const shortDate = amzDate.slice(0, 8)
  const scope = `${shortDate}/${config.region}/s3/aws4_request`
  const url = objectUrl(config, key)
  const query: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${config.accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(Math.max(1, Math.min(expiresIn, 604800))),
    'X-Amz-SignedHeaders': 'host',
  }
  const canonicalQuery = Object.entries(query)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&')
  const canonicalRequest = [
    'GET', url.pathname, canonicalQuery, `host:${url.host}\n`, 'host', 'UNSIGNED-PAYLOAD',
  ].join('\n')
  const stringToSign = [
    'AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest),
  ].join('\n')
  const signature = createHmac('sha256', signingKey(config.secretAccessKey, shortDate, config.region))
    .update(stringToSign).digest('hex')
  url.search = `${canonicalQuery}&X-Amz-Signature=${signature}`
  return url.toString()
}
