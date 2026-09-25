import crypto from 'node:crypto';

type TokenPayload = Record<string, unknown> & {
  purpose: string;
  issuedAt: number;
  expiresAt?: number;
};

function signingKey() {
  const secret =
    process.env.PUBLIC_LINK_SIGNING_KEY || process.env.ENCRYPTION_KEY;
  if (!secret || secret.length < 32) {
    throw new Error('PUBLIC_LINK_SIGNING_KEY or ENCRYPTION_KEY is required');
  }
  return crypto
    .createHash('sha256')
    .update(`domina-public-links:${secret}`)
    .digest();
}

function encode(value: string | Buffer) {
  return Buffer.from(value).toString('base64url');
}

function sign(body: string) {
  return crypto.createHmac('sha256', signingKey()).update(body).digest();
}

export function createSignedToken(
  purpose: string,
  payload: Record<string, unknown>,
  maxAgeSeconds?: number
) {
  const issuedAt = Math.floor(Date.now() / 1000);
  const body = encode(
    JSON.stringify({
      ...payload,
      purpose,
      issuedAt,
      ...(maxAgeSeconds ? { expiresAt: issuedAt + maxAgeSeconds } : {}),
    } satisfies TokenPayload)
  );
  return `${body}.${encode(sign(body))}`;
}

export function verifySignedToken<T extends object>(
  token: string,
  purpose: string
): T & TokenPayload {
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra) throw new Error('Invalid signed token');
  const expected = sign(body);
  const received = Buffer.from(signature, 'base64url');
  if (
    expected.length !== received.length ||
    !crypto.timingSafeEqual(expected, received)
  ) {
    throw new Error('Invalid signed token');
  }
  const payload = JSON.parse(
    Buffer.from(body, 'base64url').toString('utf8')
  ) as T & TokenPayload;
  if (payload.purpose !== purpose) throw new Error('Invalid token purpose');
  if (payload.expiresAt && payload.expiresAt < Math.floor(Date.now() / 1000)) {
    throw new Error('Signed token expired');
  }
  return payload;
}

export function hashTokenSecret(value: string) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function randomTokenSecret(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}
