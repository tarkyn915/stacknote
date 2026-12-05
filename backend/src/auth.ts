import crypto from 'node:crypto'
import { readMeta, writeMeta } from './db'

const b64 = (data: string | Buffer) => Buffer.from(data).toString('base64url')

let secret = process.env.JWT_SECRET ?? readMeta('jwt_secret')
if (!secret) {
  secret = crypto.randomBytes(32).toString('hex')
  writeMeta('jwt_secret', secret)
}

export const signJwt = (payload: Record<string, unknown>) => {
  const body = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' })) + '.' + b64(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + 30 * 86400 }))
  return body + '.' + crypto.createHmac('sha256', secret).update(body).digest('base64url')
}

export const verifyJwt = (token: string) => {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [head, body, sig] = parts
  const expected = crypto.createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url')
  if (expected.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) return null
  try {
    const header = JSON.parse(Buffer.from(head, 'base64url').toString()) as { alg?: string; typ?: string }
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString()) as { sub: number; exp: number; ver?: number }
    return header.alg === 'HS256' && Number.isSafeInteger(payload.sub) && payload.sub > 0 && Number.isFinite(payload.exp) && payload.exp * 1000 > Date.now() ? payload : null
  } catch {
    return null
  }
}

export const hashPassword = (password: string) => {
  const salt = crypto.randomBytes(16).toString('hex')
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`
}

export const verifyPassword = (password: string, stored: string) => {
  const [salt, hash] = stored.split(':')
  if (password.length > 128 || !/^[\da-f]{32}$/.test(salt ?? '') || !/^[\da-f]{128}$/.test(hash ?? '')) return false
  try {
    const actual = crypto.scryptSync(password, salt, 64)
    const expected = Buffer.from(hash, 'hex')
    return crypto.timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}
