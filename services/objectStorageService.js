'use strict';
const {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const STORAGE_SCHEME = 's3://';
let client;

function isEnabled() {
  const provider = (process.env.CARD_STORAGE_PROVIDER || 'local').toLowerCase();
  if (provider === 'local') return false;
  if (provider === 'contabo' || provider === 's3') return true;
  throw new Error(`Unknown CARD_STORAGE_PROVIDER "${provider}". Choose "local" or "contabo".`);
}

function storageConfig() {
  const { OBJECT_STORAGE_ENDPOINT, OBJECT_STORAGE_BUCKET, OBJECT_STORAGE_ACCESS_KEY, OBJECT_STORAGE_SECRET_KEY } = process.env;
  const missing = Object.entries({
    OBJECT_STORAGE_ENDPOINT,
    OBJECT_STORAGE_BUCKET,
    OBJECT_STORAGE_ACCESS_KEY,
    OBJECT_STORAGE_SECRET_KEY,
  }).filter(([, value]) => !value);
  if (missing.length) {
    throw new Error(`Object storage is enabled but missing ${missing.map(([name]) => name).join(', ')}.`);
  }
  return {
    endpoint: OBJECT_STORAGE_ENDPOINT,
    bucket: OBJECT_STORAGE_BUCKET,
    region: process.env.OBJECT_STORAGE_REGION || 'default',
    accessKeyId: OBJECT_STORAGE_ACCESS_KEY,
    secretAccessKey: OBJECT_STORAGE_SECRET_KEY,
  };
}

function getClient(config) {
  if (!client) {
    client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: true,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    });
  }
  return client;
}

function parseReference(reference) {
  if (typeof reference !== 'string' || !reference.startsWith(STORAGE_SCHEME)) return null;
  const separator = reference.indexOf('/', STORAGE_SCHEME.length);
  if (separator < 0) throw new Error('Invalid object-storage reference.');
  return { bucket: reference.slice(STORAGE_SCHEME.length, separator), key: reference.slice(separator + 1) };
}

async function uploadCard(key, body) {
  const config = storageConfig();
  await getClient(config).send(
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: key,
      Body: body,
      ContentType: 'image/jpeg',
      CacheControl: 'private, max-age=3600',
    })
  );
  return `${STORAGE_SCHEME}${config.bucket}/${key}`;
}

async function resolveCardUrl(reference, expiresIn = 3600) {
  const parsed = parseReference(reference);
  if (!parsed) return reference;
  const config = storageConfig();
  if (parsed.bucket !== config.bucket) throw new Error('Card object belongs to a different configured bucket.');
  const publicBase = process.env.OBJECT_STORAGE_PUBLIC_URL?.replace(/\/+$/, '');
  if (publicBase) return `${publicBase}/${parsed.key.split('/').map(encodeURIComponent).join('/')}`;
  return getSignedUrl(
    getClient(config),
    new GetObjectCommand({ Bucket: parsed.bucket, Key: parsed.key }),
    { expiresIn: Math.min(Math.max(expiresIn, 60), 604800) }
  );
}

async function deleteCardObject(reference) {
  const parsed = parseReference(reference);
  if (!parsed) return false;
  const config = storageConfig();
  if (parsed.bucket !== config.bucket) throw new Error('Card object belongs to a different configured bucket.');
  await getClient(config).send(new DeleteObjectCommand({ Bucket: parsed.bucket, Key: parsed.key }));
  return true;
}

module.exports = { isEnabled, uploadCard, resolveCardUrl, deleteCardObject, parseReference };
