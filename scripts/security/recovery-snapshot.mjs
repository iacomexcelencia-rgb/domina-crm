// Encrypted logical recovery copy. GETs only; never restores into production.
// This supplements, NOT replaces, pg_dump + an isolated restore test.
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function seal(bytes, secret) {
  if (!secret || secret.length < 32) throw new Error('Recovery encryption key unavailable');
  const salt = randomBytes(32), iv = randomBytes(12);
  const key = hkdfSync('sha256', secret, salt, 'domina-recovery-v1', 32);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([Buffer.from('DOMINA01'), salt, iv, cipher.getAuthTag(), body]);
}

export function unseal(bytes, secret) {
  if (bytes.subarray(0, 8).toString() !== 'DOMINA01') throw new Error('Invalid snapshot');
  const key = hkdfSync('sha256', secret, bytes.subarray(8, 40), 'domina-recovery-v1', 32);
  const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(40, 52));
  cipher.setAuthTag(bytes.subarray(52, 68));
  return Buffer.concat([cipher.update(bytes.subarray(68)), cipher.final()]);
}

async function main() {
  const secret = process.env.DOMINA_BACKUP_KEY || process.env.ENCRYPTION_KEY;
  if (!secret || secret.length < 32) throw new Error('Missing encryption key');
  if (process.argv[2] === '--verify') {
    const folder = resolve(process.argv[3] || '.recovery');
    let verified = 0;
    for (const name of await readdir(folder)) {
      if (!name.endsWith('.aes')) continue;
      JSON.parse(unseal(await readFile(join(folder, name)), secret).toString());
      verified++;
    }
    if (!verified) throw new Error('No encrypted snapshot parts found');
    console.log(JSON.stringify({ authenticatedDecryptionPassed: verified, restoredToDatabase: false }));
    return;
  }
  const origin = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || '').origin;
  if (origin !== 'https://vjzoxwufoaubofcdkauh.supabase.co') throw new Error('Unexpected project');
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) throw new Error('Missing service credential');
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
  async function get(path, extraHeaders = {}) {
    const response = await fetch(origin + path, { headers: { ...headers, ...extraHeaders } });
    if (!response.ok) throw new Error(`Read failed: ${response.status} ${path.split('?')[0]}`);
    return response.json();
  }
  const folder = resolve('.recovery', new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(folder, { recursive: true });
  const manifest = { format: 1, startedAt: new Date().toISOString(), project: new URL(origin).hostname,
    consistency: 'per-request logical snapshot, not transactional pg_dump',
    scope: 'REST schema, public relations and Storage bucket metadata; no Auth secrets or file bodies',
    parts: [], finishedAt: null };
  async function save(name, value) {
    const plain = Buffer.from(JSON.stringify(value));
    const encrypted = seal(plain, secret);
    if (!unseal(encrypted, secret).equals(plain)) throw new Error('Roundtrip check failed');
    await writeFile(join(folder, name + '.aes'), encrypted, { flag: 'wx', mode: 0o600 });
    manifest.parts.push({ name, sha256: createHash('sha256').update(plain).digest('hex'), bytes: plain.length });
  }
  const schema = await get('/rest/v1/', { Accept: 'application/openapi+json' });
  await save('rest-schema', schema);
  for (const [path, spec] of Object.entries(schema.paths)) {
    if (!/^\/[a-z_][a-z_0-9]*$/.test(path) || !spec.get) continue;
    const name = path.slice(1), definition = schema.definitions?.[name];
    const columns = Object.entries(definition?.properties || {});
    const pk = columns.filter(([,v])=>/Primary Key|<pk\//i.test(v.description || '')).map(([k])=>k);
    const order = pk.length ? pk : columns.some(([k])=>k==='id') ? ['id'] : [];
    let total = 0;
    for (let offset = 0;; offset += 1000) {
      const query = new URLSearchParams({ select: '*', offset: String(offset), limit: '1000' });
      if (order.length) query.set('order', order.map(k=>`${k}.asc`).join(','));
      const rows = await get(`/rest/v1/${name}?${query}`);
      await save(`${name}-${offset}`, rows);
      total += rows.length;
      if (rows.length < 1000) break;
    }
    console.log(JSON.stringify({ relation: name, copiedRows: total }));
  }
  const buckets = await get('/storage/v1/bucket');
  await save('storage-buckets', buckets);
  // Object bodies and Auth are deliberately not misrepresented as backed up.
  manifest.finishedAt = new Date().toISOString();
  await writeFile(join(folder, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ recoveryFolder: folder, encryptedParts: manifest.parts.length,
    completePostgresBackup: false, note: manifest.scope }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error=>{ console.error(error.message); process.exitCode = 1; });
}
