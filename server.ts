import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';

dotenv.config();

type MediaCategory = 'video' | 'image' | 'audio' | 'avatar' | 'post' | 'document';
type FileVisibility = 'public' | 'private';

interface MediaFileRecord {
  id: string;
  filename: string;
  safeFilename: string;
  mimeType: string;
  size: number;
  sha256: string;
  category: MediaCategory;
  visibility: FileVisibility;
  ownerId: string;
  description: string;
  relativePath: string;
  directPath: string;
  downloads: number;
  bytesServed: number;
  createdAt: string;
  lastAccessedAt: string | null;
}

interface UploadSessionRecord {
  sessionId: string;
  filename: string;
  safeFilename: string;
  mimeType: string;
  size: number;
  category: MediaCategory;
  visibility: FileVisibility;
  ownerId: string;
  description: string;
  chunkSize: number;
  totalChunks: number;
  receivedChunks: number[];
  uploadedBytes: number;
  status: 'uploading' | 'completed';
  createdAt: string;
  updatedAt: string;
}

interface ApiKeyRecord {
  id: string;
  name: string;
  prefix: string;
  keyHash: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  requestsCount: number;
}

interface VyoraDatabase {
  files: MediaFileRecord[];
  uploadSessions: UploadSessionRecord[];
  apiKeys: ApiKeyRecord[];
  stats: {
    totalBytesServed: number;
    totalApiRequests: number;
  };
}

interface AdminCredentialRecord {
  email: string;
  passwordHash: string;
  salt: string;
  createdAt: string;
}

interface AuthRequest extends Request {
  authType?: 'admin' | 'api-key';
  adminEmail?: string;
  apiKeyId?: string;
}

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const ROOT_DIR = process.cwd();
const STORAGE_ROOT = path.resolve(ROOT_DIR, 'storage');
const MEDIA_DIR = path.resolve(STORAGE_ROOT, 'media');
const CHUNKS_DIR = path.resolve(STORAGE_ROOT, '.chunks');
const DATA_DIR = path.resolve(ROOT_DIR, 'data');
const DB_PATH = path.resolve(DATA_DIR, 'vyora-db.json');
const ADMIN_PATH = path.resolve(DATA_DIR, 'admin.json');

const ALLOWED_CATEGORIES: MediaCategory[] = ['video', 'image', 'audio', 'avatar', 'post', 'document'];
const DEFAULT_CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB chunks for reliable resumable uploads
const MAX_CHUNK_SIZE = 10 * 1024 * 1024; // 10 MB per chunk max
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB max single file limit
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const RAW_ENV_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const ENV_EMAIL_INVALID = Boolean(RAW_ENV_ADMIN_EMAIL && !RAW_ENV_ADMIN_EMAIL.includes('@'));
const DEFAULT_ADMIN_EMAIL =
  RAW_ENV_ADMIN_EMAIL && RAW_ENV_ADMIN_EMAIL.includes('@')
    ? RAW_ENV_ADMIN_EMAIL
    : 'mahmoudomran324@gmail.com';

function ensureDirectories(): void {
  fs.mkdirSync(STORAGE_ROOT, { recursive: true });
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  fs.mkdirSync(CHUNKS_DIR, { recursive: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  for (const cat of ALLOWED_CATEGORIES) {
    fs.mkdirSync(path.join(MEDIA_DIR, cat), { recursive: true });
  }
}

ensureDirectories();

function readDb(): VyoraDatabase {
  if (!fs.existsSync(DB_PATH)) {
    const emptyDb: VyoraDatabase = {
      files: [],
      uploadSessions: [],
      apiKeys: [],
      stats: { totalBytesServed: 0, totalApiRequests: 0 },
    };
    writeJsonAtomic(DB_PATH, emptyDb);
    return emptyDb;
  }
  const raw = fs.readFileSync(DB_PATH, 'utf8');
  const parsed = JSON.parse(raw) as Partial<VyoraDatabase>;
  return {
    files: Array.isArray(parsed.files) ? parsed.files : [],
    uploadSessions: Array.isArray(parsed.uploadSessions) ? parsed.uploadSessions : [],
    apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : [],
    stats: {
      totalBytesServed: parsed.stats?.totalBytesServed ?? 0,
      totalApiRequests: parsed.stats?.totalApiRequests ?? 0,
    },
  };
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const tempPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tempPath, filePath);
}

let dbWriteChain = Promise.resolve();
function mutateDb<T>(fn: (db: VyoraDatabase) => T | Promise<T>): Promise<T> {
  const next = dbWriteChain.then(async () => {
    const db = readDb();
    const result = await fn(db);
    writeJsonAtomic(DB_PATH, db);
    return result;
  });
  dbWriteChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function readAdminRecord(): AdminCredentialRecord | null {
  if (!fs.existsSync(ADMIN_PATH)) return null;
  try {
    const raw = fs.readFileSync(ADMIN_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AdminCredentialRecord>;
    if (parsed.email && parsed.passwordHash && parsed.salt) {
      return {
        email: parsed.email,
        passwordHash: parsed.passwordHash,
        salt: parsed.salt,
        createdAt: parsed.createdAt || new Date().toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function getEnvAdminPassword(): string {
  return (process.env.ADMIN_PASSWORD || '').trim();
}

function isInsideDir(baseDir: string, targetPath: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  return resolvedTarget.startsWith(resolvedBase + path.sep);
}

function isValidId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{8,64}$/.test(id);
}

function sanitizeFilename(name: string): string {
  const base = path.basename(name || 'file').replace(/[^\w.\-\u0600-\u06FF ]+/g, '_').trim();
  return (base || 'file').slice(0, 120);
}

function safeExtension(filename: string, mimeType: string): string {
  const ext = path.extname(filename).toLowerCase().replace(/[^a-z0-9.]/g, '');
  if (ext && ext.length <= 10) return ext;
  if (mimeType.startsWith('video/mp4')) return '.mp4';
  if (mimeType.startsWith('video/webm')) return '.webm';
  if (mimeType.startsWith('video/')) return '.mp4';
  if (mimeType.startsWith('image/png')) return '.png';
  if (mimeType.startsWith('image/jpeg')) return '.jpg';
  if (mimeType.startsWith('image/webp')) return '.webp';
  if (mimeType.startsWith('audio/mpeg')) return '.mp3';
  if (mimeType.startsWith('audio/')) return '.m4a';
  return '.bin';
}

function isDangerousMimeOrExt(mimeType: string, filename: string): boolean {
  const lowerMime = mimeType.toLowerCase();
  const lowerExt = path.extname(filename).toLowerCase();
  const blockedExts = ['.html', '.htm', '.svg', '.js', '.mjs', '.xhtml', '.xml', '.php'];
  if (blockedExts.includes(lowerExt)) return true;
  if (
    lowerMime.includes('html') ||
    lowerMime.includes('svg') ||
    lowerMime.includes('javascript') ||
    lowerMime.includes('xml')
  ) {
    return true;
  }
  return false;
}

function hashPasswordScrypt(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a).digest();
  const digestB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function signAdminToken(email: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      email,
      exp: Date.now() + SESSION_TTL_MS,
      jti: crypto.randomUUID(),
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyAdminToken(token: string): { email: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  if (!timingSafeStringEqual(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      email?: string;
      exp?: number;
    };
    if (!parsed.email || !parsed.exp || Date.now() > parsed.exp) return null;
    return { email: parsed.email };
  } catch {
    return null;
  }
}

function signMediaUrl(fileId: string, expSeconds: number): string {
  const message = `${fileId}:${expSeconds}`;
  return crypto.createHmac('sha256', SESSION_SECRET).update(message).digest('base64url');
}

function verifyMediaSignature(fileId: string, expStr: string, sig: string): boolean {
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Math.floor(Date.now() / 1000) > exp) return false;
  const expected = signMediaUrl(fileId, exp);
  return timingSafeStringEqual(sig, expected);
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function getDiskCapacity(): {
  diskTotalBytes: number;
  diskFreeBytes: number;
  effectiveQuotaBytes: number;
} {
  try {
    const stat = fs.statfsSync(STORAGE_ROOT);
    const diskTotalBytes = Number(stat.bsize) * Number(stat.blocks);
    const diskFreeBytes = Number(stat.bsize) * Number(stat.bavail);
    const envQuota = Number(process.env.VYORA_STORAGE_QUOTA_BYTES || 0);
    const db = readDb();
    const usedByVyora = db.files.reduce((acc, f) => acc + f.size, 0);
    const effectiveQuotaBytes =
      Number.isFinite(envQuota) && envQuota > 0
        ? envQuota
        : diskFreeBytes + usedByVyora;
    return { diskTotalBytes, diskFreeBytes, effectiveQuotaBytes };
  } catch {
    const fallback = 10 * 1024 * 1024 * 1024;
    return { diskTotalBytes: fallback, diskFreeBytes: fallback, effectiveQuotaBytes: fallback };
  }
}

async function verifyApiKeyString(req: AuthRequest, rawKey: string): Promise<boolean> {
  const trimmed = rawKey.trim();
  if (!trimmed) return false;
  const incomingHash = sha256Hex(trimmed);
  const db = readDb();
  const matched = db.apiKeys.find((k) => timingSafeStringEqual(k.keyHash, incomingHash));
  if (!matched) return false;
  req.authType = 'api-key';
  req.apiKeyId = matched.id;
  await mutateDb((draft) => {
    const target = draft.apiKeys.find((k) => k.id === matched.id);
    if (target) {
      target.lastUsedAt = new Date().toISOString();
      target.requestsCount += 1;
    }
    draft.stats.totalApiRequests += 1;
  });
  return true;
}

async function authenticateRequest(req: AuthRequest): Promise<boolean> {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const admin = verifyAdminToken(token);
    if (admin) {
      req.authType = 'admin';
      req.adminEmail = admin.email;
      return true;
    }
    if (token.startsWith('vyora_live_') && (await verifyApiKeyString(req, token))) {
      return true;
    }
  }

  const candidateKey =
    req.headers['x-vyora-api-key'] ||
    req.headers['x-auth-secret'] ||
    req.headers['x-upload-preset'];
  if (typeof candidateKey === 'string' && (await verifyApiKeyString(req, candidateKey))) {
    return true;
  }
  return false;
}

function requireAdmin(req: AuthRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'مطلوب تسجيل الدخول بصلاحية المدير.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const admin = verifyAdminToken(token);
  if (!admin) {
    res.status(401).json({ error: 'انتهت الجلسة أو رمز التحقق غير صالح.' });
    return;
  }
  req.authType = 'admin';
  req.adminEmail = admin.email;
  next();
}

async function requireAdminOrApiKey(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  const ok = await authenticateRequest(req);
  if (!ok) {
    res.status(401).json({ error: 'غير مصرح. أرفق رمز الدخول أو مفتاح VYORA API صالح.' });
    return;
  }
  next();
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', true);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  app.use('/api', express.json({ limit: '2mb' }));

  // --- Auth Routes ---
  app.get('/api/auth/status', (_req, res) => {
    const envPassword = getEnvAdminPassword();
    const adminRecord = readAdminRecord();
    res.json({
      initialized: Boolean(envPassword || adminRecord),
      envConfigured: Boolean(envPassword),
      envEmailInvalid: ENV_EMAIL_INVALID,
      adminEmail: adminRecord?.email || DEFAULT_ADMIN_EMAIL,
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    const envPassword = getEnvAdminPassword();
    const existing = readAdminRecord();
    if (envPassword || existing) {
      res.status(403).json({ error: 'تم إعداد حساب المدير مسبقاً. استخدم نموذج تسجيل الدخول.' });
      return;
    }

    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !email.includes('@') || email.length > 160) {
      res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح.' });
      return;
    }
    if (email !== DEFAULT_ADMIN_EMAIL) {
      res.status(403).json({ error: `البريد الإلكتروني المسموح لتفعيل الإدارة هو ${DEFAULT_ADMIN_EMAIL}.` });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'كلمة المرور يجب أن تكون 8 أحرف على الأقل.' });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashPasswordScrypt(password, salt);
    const record: AdminCredentialRecord = {
      email,
      passwordHash,
      salt,
      createdAt: new Date().toISOString(),
    };
    writeJsonAtomic(ADMIN_PATH, record);

    const token = signAdminToken(email);
    res.status(201).json({
      token,
      admin: { email },
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      res.status(400).json({ error: 'أدخل البريد الإلكتروني وكلمة المرور.' });
      return;
    }

    const envPassword = getEnvAdminPassword();
    if (envPassword) {
      const emailOk = email === DEFAULT_ADMIN_EMAIL;
      const passOk = timingSafeStringEqual(password, envPassword);
      if (!emailOk || !passOk) {
        res.status(401).json({ error: 'بيانات الدخول غير صحيحة.' });
        return;
      }
      const token = signAdminToken(email);
      res.json({ token, admin: { email } });
      return;
    }

    const adminRecord = readAdminRecord();
    if (!adminRecord) {
      res.status(409).json({ error: 'لم يتم تفعيل حساب المدير بعد. أكمل التفعيل الأول أولاً.' });
      return;
    }

    const emailOk = email === adminRecord.email.toLowerCase();
    const candidateHash = hashPasswordScrypt(password, adminRecord.salt);
    const passOk = timingSafeStringEqual(candidateHash, adminRecord.passwordHash);

    if (!emailOk || !passOk) {
      res.status(401).json({ error: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.' });
      return;
    }

    const token = signAdminToken(adminRecord.email);
    res.json({ token, admin: { email: adminRecord.email } });
  });

  app.get('/api/auth/me', requireAdmin, (req: AuthRequest, res) => {
    res.json({ email: req.adminEmail });
  });

  // --- Storage & Free-Tier Specs ---
  app.get('/api/storage-info', requireAdmin, (_req, res) => {
    const capacity = getDiskCapacity();
    res.json({
      engineName: 'VYORA Native Cloud Storage Node (HTTP Range + Resumable Chunk Engine)',
      costModel: '100% مجاني — بدون بطاقة ائتمان أو اشتراك شهري أو Firebase مدفوع',
      actualFreeCapacityBytes: capacity.effectiveQuotaBytes,
      diskTotalBytes: capacity.diskTotalBytes,
      diskFreeBytes: capacity.diskFreeBytes,
      limits: {
        maxSingleFileBytes: MAX_FILE_SIZE_BYTES,
        defaultChunkBytes: DEFAULT_CHUNK_SIZE,
        maxChunkBytes: MAX_CHUNK_SIZE,
        bandwidthLimit: 'غير محدود محلياً ضمن سعة السيرفر (بدون رسوم Egress إضافية)',
        supportedCategories: ALLOWED_CATEGORIES,
        resumableProtocol: 'Chunked Binary Upload (PATCH /api/uploads/:sessionId) مع استكمال تلقائي عند انقطاع الإنترنت',
        streamingProtocol: 'HTTP/1.1 206 Partial Content Range Streaming',
      },
      honestCloudComparison: [
        {
          provider: 'VYORA Self-Hosted Storage Engine (المُفعّل حالياً)',
          freeSpace: 'حسب قرص الاستضافة الفعلي (قابل للتوسعة مجاناً)',
          maxFileSize: 'حتى 5 GB للملف مع دعم استكمال الرفع',
          bandwidth: 'غير محدود على نفس الخادم — روابط مباشرة فورية',
          apiSupport: 'REST API + Chunked Upload + HTTP 206 Streaming + Signed URLs',
          notes: 'يعمل الآن فعلياً دون أي رسوم أو مفاتيح مدفوعة.',
        },
        {
          provider: 'Google Drive API (حساب Google مجاني)',
          freeSpace: '15 GB مجانية لكل حساب Google',
          maxFileSize: 'حتى 5 TB عبر Resumable Upload API',
          bandwidth: 'محدود بسياسة الاستخدام العادل (يُقيد مع البث الكثيف)',
          apiSupport: 'OAuth 2.0 + Drive v3 API',
          notes: 'مناسب للأرشفة أو النسخ الاحتياطي، وليس كـ CDN لبث آلاف المستخدمين.',
        },
        {
          provider: 'Backblaze B2 (طبقة مجانية)',
          freeSpace: '10 GB مجانية دائماً (بدون بطاقة ائتمان مبدئياً)',
          maxFileSize: '10 GB (أجزاء S3 Multipart حتى 10 TB)',
          bandwidth: '1 GB مجاني يومياً للتحميل المباشر (أو مجاني مع Cloudflare CDN)',
          apiSupport: 'S3-Compatible API + Native B2 API',
          notes: 'أفضل خيار خارجي مجاني صغير، لكنه 10 GB فقط وليس 1 TB.',
        },
        {
          provider: 'Cloudflare R2 (طبقة مجانية)',
          freeSpace: '10 GB شهرياً مجاناً',
          maxFileSize: '5 GB للرفع الأحادي / 5 TB متعدد الأجزاء',
          bandwidth: 'Egress مجاني غير محدود',
          apiSupport: 'S3-Compatible API',
          notes: 'يتطلب إضافة وسيلة دفع لتفعيل الحساب رغم مجانية الـ 10 GB.',
        },
        {
          provider: 'ملاحظة مهمة حول الـ 1 تيرابايت (1 TB) مجاناً',
          freeSpace: 'لا توجد خدمة سحابية موثوقة تمنح 1 TB مجاني بالكامل مع API وبث فيديو مباشر',
          maxFileSize: 'خدمات مثل TeraBox موجهة للاستخدام الشخصي فقط ولا توفر API رسمي لتطبيقات البث',
          bandwidth: 'تقييد سرعة ومنع روابط البث المباشر (Hotlinking)',
          apiSupport: 'غير مدعوم للتطبيقات الإنتاجية',
          notes: 'للوصول إلى 1 TB بدون فواتير مفاجئة يُنصح إما باستضافة ذاتية على قرص VPS كبير منخفض التكلفة أو دمج عدة مصادر S3 مجانية.',
        },
      ],
    });
  });

  app.get('/api/stats', requireAdmin, (_req, res) => {
    const db = readDb();
    const capacity = getDiskCapacity();
    const usedBytes = db.files.reduce((sum, f) => sum + f.size, 0);
    const pendingChunkBytes = db.uploadSessions.reduce((sum, s) => sum + s.uploadedBytes, 0);
    const remainingBytes = Math.max(0, capacity.effectiveQuotaBytes - usedBytes - pendingChunkBytes);

    const byCategory: Record<MediaCategory, { count: number; bytes: number }> = {
      video: { count: 0, bytes: 0 },
      image: { count: 0, bytes: 0 },
      audio: { count: 0, bytes: 0 },
      avatar: { count: 0, bytes: 0 },
      post: { count: 0, bytes: 0 },
      document: { count: 0, bytes: 0 },
    };

    for (const file of db.files) {
      if (byCategory[file.category]) {
        byCategory[file.category].count += 1;
        byCategory[file.category].bytes += file.size;
      }
    }

    res.json({
      totalFiles: db.files.length,
      usedBytes,
      pendingChunkBytes,
      remainingBytes,
      effectiveQuotaBytes: capacity.effectiveQuotaBytes,
      diskTotalBytes: capacity.diskTotalBytes,
      diskFreeBytes: capacity.diskFreeBytes,
      activeUploads: db.uploadSessions.length,
      totalApiKeys: db.apiKeys.length,
      totalBytesServed: db.stats.totalBytesServed,
      totalApiRequests: db.stats.totalApiRequests,
      byCategory,
    });
  });

  // --- API Keys Management ---
  app.get('/api/keys', requireAdmin, (_req, res) => {
    const db = readDb();
    res.json({
      keys: db.apiKeys.map((k) => ({
        id: k.id,
        name: k.name,
        prefix: k.prefix,
        scopes: k.scopes,
        createdAt: k.createdAt,
        lastUsedAt: k.lastUsedAt,
        requestsCount: k.requestsCount,
      })),
    });
  });

  app.post('/api/keys', requireAdmin, async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name || name.length > 80) {
      res.status(400).json({ error: 'أدخل اسماً واضحاً لمفتاح التطبيق (مثلاً: VYORA Android App).' });
      return;
    }

    const rawSecret = `vyora_live_${crypto.randomBytes(24).toString('hex')}`;
    const id = `key_${crypto.randomBytes(8).toString('hex')}`;
    const record: ApiKeyRecord = {
      id,
      name,
      prefix: rawSecret.slice(0, 18) + '...',
      keyHash: sha256Hex(rawSecret),
      scopes: ['upload', 'read', 'stream', 'delete'],
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      requestsCount: 0,
    };

    await mutateDb((db) => {
      db.apiKeys.unshift(record);
    });

    res.status(201).json({
      rawKey: rawSecret,
      key: {
        id: record.id,
        name: record.name,
        prefix: record.prefix,
        scopes: record.scopes,
        createdAt: record.createdAt,
        lastUsedAt: record.lastUsedAt,
        requestsCount: record.requestsCount,
      },
    });
  });

  app.delete('/api/keys/:id', requireAdmin, async (req, res) => {
    const id = String(req.params.id || '');
    if (!isValidId(id)) {
      res.status(400).json({ error: 'معرف المفتاح غير صالح.' });
      return;
    }

    const removed = await mutateDb((db) => {
      const idx = db.apiKeys.findIndex((k) => k.id === id);
      if (idx === -1) return false;
      db.apiKeys.splice(idx, 1);
      return true;
    });

    if (!removed) {
      res.status(404).json({ error: 'المفتاح غير موجود.' });
      return;
    }
    res.json({ deleted: true });
  });

  // --- Resumable Chunked Uploads ---
  app.get('/api/uploads', requireAdmin, (_req, res) => {
    const db = readDb();
    res.json({ sessions: db.uploadSessions });
  });

  app.post('/api/uploads/init', requireAdminOrApiKey, async (req, res) => {
    const rawFilename = String(req.body?.filename || '').trim();
    const mimeType = String(req.body?.mimeType || 'application/octet-stream').trim();
    const size = Number(req.body?.size);
    const categoryRaw = String(req.body?.category || 'video').trim() as MediaCategory;
    const visibilityRaw = String(req.body?.visibility || 'public').trim() as FileVisibility;
    const ownerId = String(req.body?.ownerId || 'vyora_admin').trim().slice(0, 64);
    const description = String(req.body?.description || '').trim().slice(0, 500);
    const requestedChunkSize = Number(req.body?.chunkSize || DEFAULT_CHUNK_SIZE);

    if (!rawFilename) {
      res.status(400).json({ error: 'اسم الملف مطلوب.' });
      return;
    }
    if (!Number.isFinite(size) || size <= 0 || size > MAX_FILE_SIZE_BYTES) {
      res.status(400).json({ error: 'حجم الملف غير صالح أو يتجاوز الحد الأقصى (5 GB).' });
      return;
    }
    if (!ALLOWED_CATEGORIES.includes(categoryRaw)) {
      res.status(400).json({ error: 'تصنيف الملف غير مدعوم.' });
      return;
    }
    const visibility: FileVisibility = visibilityRaw === 'private' ? 'private' : 'public';
    const chunkSize = Math.min(
      MAX_CHUNK_SIZE,
      Math.max(256 * 1024, Number.isFinite(requestedChunkSize) ? requestedChunkSize : DEFAULT_CHUNK_SIZE)
    );

    const capacity = getDiskCapacity();
    if (size > capacity.diskFreeBytes) {
      res.status(507).json({ error: 'المساحة الحرة على القرص غير كافية لهذا الملف.' });
      return;
    }

    const safeFilename = sanitizeFilename(rawFilename);
    const sessionId = `up_${crypto.randomBytes(12).toString('hex')}`;
    const partPath = path.resolve(CHUNKS_DIR, `${sessionId}.part`);
    if (!isInsideDir(CHUNKS_DIR, partPath)) {
      res.status(400).json({ error: 'مسار الجلسة غير صالح.' });
      return;
    }

    // Pre-create empty .part file
    const fd = fs.openSync(partPath, 'w');
    fs.closeSync(fd);

    const totalChunks = Math.ceil(size / chunkSize);
    const now = new Date().toISOString();
    const session: UploadSessionRecord = {
      sessionId,
      filename: rawFilename.slice(0, 180),
      safeFilename,
      mimeType: mimeType.slice(0, 120),
      size,
      category: categoryRaw,
      visibility,
      ownerId,
      description,
      chunkSize,
      totalChunks,
      receivedChunks: [],
      uploadedBytes: 0,
      status: 'uploading',
      createdAt: now,
      updatedAt: now,
    };

    await mutateDb((db) => {
      db.uploadSessions.unshift(session);
    });

    res.status(201).json(session);
  });

  app.get('/api/uploads/:sessionId', requireAdminOrApiKey, (req, res) => {
    const sessionId = String(req.params.sessionId || '');
    if (!isValidId(sessionId)) {
      res.status(400).json({ error: 'معرف جلسة الرفع غير صالح.' });
      return;
    }
    const db = readDb();
    const session = db.uploadSessions.find((s) => s.sessionId === sessionId);
    if (!session) {
      res.status(404).json({ error: 'جلسة الرفع غير موجودة.' });
      return;
    }
    res.json(session);
  });

  app.patch(
    '/api/uploads/:sessionId',
    requireAdminOrApiKey,
    express.raw({ type: 'application/octet-stream', limit: '16mb' }),
    async (req, res) => {
      const sessionId = String(req.params.sessionId || '');
      if (!isValidId(sessionId)) {
        res.status(400).json({ error: 'معرف جلسة الرفع غير صالح.' });
        return;
      }

      const chunkIndex = Number(req.headers['x-chunk-index']);
      const chunkOffset = Number(req.headers['x-chunk-offset']);
      const bodyBuffer = req.body;

      if (!Buffer.isBuffer(bodyBuffer) || bodyBuffer.length === 0) {
        res.status(400).json({ error: 'بيانات الجزء (Chunk) فارغة أو غير صالحة.' });
        return;
      }

      const dbSnap = readDb();
      const sessionSnap = dbSnap.uploadSessions.find((s) => s.sessionId === sessionId);
      if (!sessionSnap) {
        res.status(404).json({ error: 'جلسة الرفع غير موجودة.' });
        return;
      }

      if (
        !Number.isInteger(chunkIndex) ||
        chunkIndex < 0 ||
        chunkIndex >= sessionSnap.totalChunks
      ) {
        res.status(400).json({ error: 'رقم الجزء (x-chunk-index) غير صالح.' });
        return;
      }

      const expectedOffset = chunkIndex * sessionSnap.chunkSize;
      if (chunkOffset !== expectedOffset) {
        res.status(400).json({ error: 'إزاحة البايت (x-chunk-offset) لا تطابق رقم الجزء.' });
        return;
      }

      const remaining = sessionSnap.size - expectedOffset;
      const expectedLen = Math.min(sessionSnap.chunkSize, remaining);
      if (bodyBuffer.length !== expectedLen) {
        res.status(400).json({
          error: `حجم الجزء المتوقع ${expectedLen} بايت ولكن تم استلام ${bodyBuffer.length} بايت.`,
        });
        return;
      }

      const partPath = path.resolve(CHUNKS_DIR, `${sessionId}.part`);
      if (!isInsideDir(CHUNKS_DIR, partPath) || !fs.existsSync(partPath)) {
        res.status(404).json({ error: 'الملف المؤقت للرفع غير موجود.' });
        return;
      }

      const handle = await fs.promises.open(partPath, 'r+');
      try {
        await handle.write(bodyBuffer, 0, bodyBuffer.length, expectedOffset);
      } finally {
        await handle.close();
      }

      const updated = await mutateDb((db) => {
        const target = db.uploadSessions.find((s) => s.sessionId === sessionId);
        if (!target) return null;
        if (!target.receivedChunks.includes(chunkIndex)) {
          target.receivedChunks.push(chunkIndex);
          target.receivedChunks.sort((a, b) => a - b);
        }
        let bytes = 0;
        for (const idx of target.receivedChunks) {
          const off = idx * target.chunkSize;
          bytes += Math.min(target.chunkSize, Math.max(0, target.size - off));
        }
        target.uploadedBytes = bytes;
        target.updatedAt = new Date().toISOString();
        return target;
      });

      res.json(updated);
    }
  );

  app.post('/api/uploads/:sessionId/complete', requireAdminOrApiKey, async (req, res) => {
    const sessionId = String(req.params.sessionId || '');
    if (!isValidId(sessionId)) {
      res.status(400).json({ error: 'معرف جلسة الرفع غير صالح.' });
      return;
    }

    const dbSnap = readDb();
    const session = dbSnap.uploadSessions.find((s) => s.sessionId === sessionId);
    if (!session) {
      res.status(404).json({ error: 'جلسة الرفع غير موجودة.' });
      return;
    }

    if (session.receivedChunks.length !== session.totalChunks) {
      res.status(409).json({
        error: `لم تكتمل جميع الأجزاء بعد (${session.receivedChunks.length}/${session.totalChunks}).`,
        receivedChunks: session.receivedChunks,
        totalChunks: session.totalChunks,
      });
      return;
    }

    const partPath = path.resolve(CHUNKS_DIR, `${sessionId}.part`);
    if (!isInsideDir(CHUNKS_DIR, partPath) || !fs.existsSync(partPath)) {
      res.status(404).json({ error: 'الملف المؤقت مفقود.' });
      return;
    }

    const stat = fs.statSync(partPath);
    if (stat.size !== session.size) {
      res.status(409).json({
        error: `حجم الملف النهائي (${stat.size}) لا يطابق الحجم المسجل (${session.size}).`,
      });
      return;
    }

    const fileId = `vy_${crypto.randomBytes(10).toString('hex')}`;
    const ext = safeExtension(session.safeFilename, session.mimeType);
    const relativePath = path.join(session.category, `${fileId}${ext}`);
    const finalPath = path.resolve(MEDIA_DIR, relativePath);

    if (!isInsideDir(MEDIA_DIR, finalPath)) {
      res.status(400).json({ error: 'مسار التخزين غير صالح.' });
      return;
    }

    fs.mkdirSync(path.dirname(finalPath), { recursive: true });
    fs.renameSync(partPath, finalPath);
    const sha256 = await computeFileSha256(finalPath);

    const record: MediaFileRecord = {
      id: fileId,
      filename: session.filename,
      safeFilename: session.safeFilename,
      mimeType: session.mimeType,
      size: session.size,
      sha256,
      category: session.category,
      visibility: session.visibility,
      ownerId: session.ownerId,
      description: session.description,
      relativePath,
      directPath: `/cdn/${fileId}/${encodeURIComponent(session.safeFilename)}`,
      downloads: 0,
      bytesServed: 0,
      createdAt: new Date().toISOString(),
      lastAccessedAt: null,
    };

    await mutateDb((db) => {
      db.files.unshift(record);
      db.uploadSessions = db.uploadSessions.filter((s) => s.sessionId !== sessionId);
    });

    res.status(201).json({ file: record });
  });

  app.delete('/api/uploads/:sessionId', requireAdminOrApiKey, async (req, res) => {
    const sessionId = String(req.params.sessionId || '');
    if (!isValidId(sessionId)) {
      res.status(400).json({ error: 'معرف جلسة الرفع غير صالح.' });
      return;
    }
    const partPath = path.resolve(CHUNKS_DIR, `${sessionId}.part`);
    if (isInsideDir(CHUNKS_DIR, partPath) && fs.existsSync(partPath)) {
      fs.unlinkSync(partPath);
    }
    await mutateDb((db) => {
      db.uploadSessions = db.uploadSessions.filter((s) => s.sessionId !== sessionId);
    });
    res.json({ deleted: true });
  });

  // --- Direct Worker S3 / Multipart Bridge (for Android / VYORA App Integration) ---
  const multipartUpload = multer({
    dest: CHUNKS_DIR,
    limits: { fileSize: MAX_FILE_SIZE_BYTES, files: 1 },
  });

  function inferCategoryFromMime(mimeType: string, requested?: string): MediaCategory {
    if (requested && ALLOWED_CATEGORIES.includes(requested as MediaCategory)) {
      return requested as MediaCategory;
    }
    if (mimeType.startsWith('video/')) return 'video';
    if (mimeType.startsWith('audio/')) return 'audio';
    if (mimeType.startsWith('image/')) return 'image';
    return 'document';
  }

  function buildPublicOrigin(req: Request): string {
    const envUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
    if (envUrl && envUrl.startsWith('http')) return envUrl;
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    const host = req.headers['x-forwarded-host'] || req.get('host') || `localhost:${PORT}`;
    return `${proto}://${host}`;
  }

  app.post('/api/worker/upload', multipartUpload.any(), async (req: AuthRequest, res) => {
    const files = Array.isArray(req.files) ? req.files : [];
    const uploaded = files[0];

    const cleanupTemp = () => {
      for (const f of files) {
        if (f.path && fs.existsSync(f.path)) {
          fs.unlinkSync(f.path);
        }
      }
    };

    try {
      let authorized = await authenticateRequest(req);
      if (!authorized && typeof req.body?.upload_preset === 'string') {
        authorized = await verifyApiKeyString(req, req.body.upload_preset);
      }
      if (!authorized && typeof req.body?.api_key === 'string') {
        authorized = await verifyApiKeyString(req, req.body.api_key);
      }

      if (!authorized) {
        cleanupTemp();
        res.status(401).json({ error: 'غير مصرح. مرر مفتاح VYORA API صالح.' });
        return;
      }

      if (!uploaded) {
        res.status(400).json({ error: 'لم يتم إرفاق ملف في الطلب.' });
        return;
      }

      const category = inferCategoryFromMime(uploaded.mimetype, req.body?.category);
      const visibility: FileVisibility = req.body?.visibility === 'private' ? 'private' : 'public';
      const ownerId = String(req.body?.ownerId || 'vyora_android').trim().slice(0, 64);
      const description = String(req.body?.description || '').trim().slice(0, 500);

      const safeFilename = sanitizeFilename(uploaded.originalname || 'media');
      const fileId = `vy_${crypto.randomBytes(10).toString('hex')}`;
      const ext = safeExtension(safeFilename, uploaded.mimetype);
      const relativePath = path.join(category, `${fileId}${ext}`);
      const finalPath = path.resolve(MEDIA_DIR, relativePath);

      if (!isInsideDir(MEDIA_DIR, finalPath)) {
        cleanupTemp();
        res.status(400).json({ error: 'مسار التخزين غير صالح.' });
        return;
      }

      fs.mkdirSync(path.dirname(finalPath), { recursive: true });
      fs.renameSync(uploaded.path, finalPath);
      const sha256 = await computeFileSha256(finalPath);

      const record: MediaFileRecord = {
        id: fileId,
        filename: (uploaded.originalname || safeFilename).slice(0, 180),
        safeFilename,
        mimeType: uploaded.mimetype || 'application/octet-stream',
        size: uploaded.size,
        sha256,
        category,
        visibility,
        ownerId,
        description,
        relativePath,
        directPath: `/cdn/${fileId}/${encodeURIComponent(safeFilename)}`,
        downloads: 0,
        bytesServed: 0,
        createdAt: new Date().toISOString(),
        lastAccessedAt: null,
      };

      await mutateDb((db) => {
        db.files.unshift(record);
      });

      const fullUrl = `${buildPublicOrigin(req)}${record.directPath}`;
      res.status(201).json({
        ok: true,
        id: record.id,
        public_id: record.id,
        url: fullUrl,
        secure_url: fullUrl,
        directPath: record.directPath,
        bytes: record.size,
        resource_type: record.category,
        file: record,
      });
    } catch (err) {
      cleanupTemp();
      res.status(500).json({
        error: err instanceof Error ? err.message : 'فشل معالجة الملف المرفوع.',
      });
    }
  });

  app.put(
    '/api/worker/upload/:filename?',
    requireAdminOrApiKey,
    express.raw({ type: '*/*', limit: '100mb' }),
    async (req: AuthRequest, res) => {
      const bodyBuffer = req.body;
      if (!Buffer.isBuffer(bodyBuffer) || bodyBuffer.length === 0) {
        res.status(400).json({ error: 'محتوى الملف فارغ.' });
        return;
      }

      const rawName = String(
        req.params.filename || req.headers['x-file-name'] || `upload_${Date.now()}.bin`
      );
      const mimeType = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0];
      const category = inferCategoryFromMime(
        mimeType,
        typeof req.query.category === 'string' ? req.query.category : undefined
      );
      const visibility: FileVisibility = req.query.visibility === 'private' ? 'private' : 'public';
      const safeFilename = sanitizeFilename(rawName);
      const fileId = `vy_${crypto.randomBytes(10).toString('hex')}`;
      const ext = safeExtension(safeFilename, mimeType);
      const relativePath = path.join(category, `${fileId}${ext}`);
      const finalPath = path.resolve(MEDIA_DIR, relativePath);

      if (!isInsideDir(MEDIA_DIR, finalPath)) {
        res.status(400).json({ error: 'مسار التخزين غير صالح.' });
        return;
      }

      fs.mkdirSync(path.dirname(finalPath), { recursive: true });
      await fs.promises.writeFile(finalPath, bodyBuffer);
      const sha256 = await computeFileSha256(finalPath);

      const record: MediaFileRecord = {
        id: fileId,
        filename: rawName.slice(0, 180),
        safeFilename,
        mimeType,
        size: bodyBuffer.length,
        sha256,
        category,
        visibility,
        ownerId: String(req.query.ownerId || 'vyora_worker').slice(0, 64),
        description: '',
        relativePath,
        directPath: `/cdn/${fileId}/${encodeURIComponent(safeFilename)}`,
        downloads: 0,
        bytesServed: 0,
        createdAt: new Date().toISOString(),
        lastAccessedAt: null,
      };

      await mutateDb((db) => {
        db.files.unshift(record);
      });

      const fullUrl = `${buildPublicOrigin(req)}${record.directPath}`;
      res.status(201).json({
        ok: true,
        id: record.id,
        public_id: record.id,
        url: fullUrl,
        secure_url: fullUrl,
        directPath: record.directPath,
        bytes: record.size,
        resource_type: record.category,
        file: record,
      });
    }
  );

  // --- File Management API ---
  app.get('/api/files', requireAdminOrApiKey, (req, res) => {
    const category = String(req.query.category || 'all');
    const visibility = String(req.query.visibility || 'all');
    const search = String(req.query.search || '').trim().toLowerCase();
    const ownerId = String(req.query.ownerId || '').trim();

    const db = readDb();
    let files = db.files;

    if (category !== 'all' && ALLOWED_CATEGORIES.includes(category as MediaCategory)) {
      files = files.filter((f) => f.category === category);
    }
    if (visibility === 'public' || visibility === 'private') {
      files = files.filter((f) => f.visibility === visibility);
    }
    if (ownerId) {
      files = files.filter((f) => f.ownerId === ownerId);
    }
    if (search) {
      files = files.filter(
        (f) =>
          f.filename.toLowerCase().includes(search) ||
          f.description.toLowerCase().includes(search) ||
          f.ownerId.toLowerCase().includes(search) ||
          f.id.toLowerCase().includes(search)
      );
    }

    res.json({ files });
  });

  app.patch('/api/files/:id', requireAdmin, async (req, res) => {
    const id = String(req.params.id || '');
    if (!isValidId(id)) {
      res.status(400).json({ error: 'معرف الملف غير صالح.' });
      return;
    }

    const updated = await mutateDb((db) => {
      const file = db.files.find((f) => f.id === id);
      if (!file) return null;
      if (req.body?.visibility === 'public' || req.body?.visibility === 'private') {
        file.visibility = req.body.visibility;
      }
      if (typeof req.body?.description === 'string') {
        file.description = req.body.description.trim().slice(0, 500);
      }
      if (typeof req.body?.filename === 'string' && req.body.filename.trim()) {
        file.filename = req.body.filename.trim().slice(0, 180);
        file.safeFilename = sanitizeFilename(file.filename);
        file.directPath = `/cdn/${file.id}/${encodeURIComponent(file.safeFilename)}`;
      }
      return file;
    });

    if (!updated) {
      res.status(404).json({ error: 'الملف غير موجود.' });
      return;
    }
    res.json({ file: updated });
  });

  app.post('/api/files/:id/signed-url', requireAdminOrApiKey, (req, res) => {
    const id = String(req.params.id || '');
    if (!isValidId(id)) {
      res.status(400).json({ error: 'معرف الملف غير صالح.' });
      return;
    }
    const db = readDb();
    const file = db.files.find((f) => f.id === id);
    if (!file) {
      res.status(404).json({ error: 'الملف غير موجود.' });
      return;
    }
    const ttlSeconds = Math.min(
      7 * 24 * 3600,
      Math.max(60, Number(req.body?.ttlSeconds || 3600))
    );
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    const sig = signMediaUrl(file.id, exp);
    res.json({
      signedPath: `${file.directPath}?exp=${exp}&sig=${sig}`,
      expiresAt: new Date(exp * 1000).toISOString(),
    });
  });

  app.delete('/api/files/:id', requireAdminOrApiKey, async (req, res) => {
    const id = String(req.params.id || '');
    if (!isValidId(id)) {
      res.status(400).json({ error: 'معرف الملف غير صالح.' });
      return;
    }

    const removed = await mutateDb((db) => {
      const idx = db.files.findIndex((f) => f.id === id);
      if (idx === -1) return null;
      const [file] = db.files.splice(idx, 1);
      return file;
    });

    if (!removed) {
      res.status(404).json({ error: 'الملف غير موجود.' });
      return;
    }

    const fullPath = path.resolve(MEDIA_DIR, removed.relativePath);
    if (isInsideDir(MEDIA_DIR, fullPath) && fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }

    res.json({ deleted: true, freedBytes: removed.size });
  });

  app.post('/api/files/cleanup', requireAdmin, async (req, res) => {
    const mode = String(req.body?.mode || '');
    let deletedCount = 0;
    let freedBytes = 0;

    if (mode === 'stale-chunks') {
      await mutateDb((db) => {
        for (const s of db.uploadSessions) {
          const partPath = path.resolve(CHUNKS_DIR, `${s.sessionId}.part`);
          if (isInsideDir(CHUNKS_DIR, partPath) && fs.existsSync(partPath)) {
            const stat = fs.statSync(partPath);
            freedBytes += stat.size;
            fs.unlinkSync(partPath);
          }
          deletedCount += 1;
        }
        db.uploadSessions = [];
      });
      res.json({ deletedCount, freedBytes });
      return;
    }

    if (mode === 'unused') {
      const removedFiles = await mutateDb((db) => {
        const toDelete = db.files.filter((f) => f.downloads === 0);
        db.files = db.files.filter((f) => f.downloads > 0);
        return toDelete;
      });
      for (const file of removedFiles) {
        const fullPath = path.resolve(MEDIA_DIR, file.relativePath);
        if (isInsideDir(MEDIA_DIR, fullPath) && fs.existsSync(fullPath)) {
          fs.unlinkSync(fullPath);
        }
        deletedCount += 1;
        freedBytes += file.size;
      }
      res.json({ deletedCount, freedBytes });
      return;
    }

    if (mode === 'bulk-ids' && Array.isArray(req.body?.ids)) {
      const idSet = new Set(
        (req.body.ids as unknown[]).filter((x): x is string => typeof x === 'string' && isValidId(x))
      );
      const removedFiles = await mutateDb((db) => {
        const toDelete = db.files.filter((f) => idSet.has(f.id));
        db.files = db.files.filter((f) => !idSet.has(f.id));
        return toDelete;
      });
      for (const file of removedFiles) {
        const fullPath = path.resolve(MEDIA_DIR, file.relativePath);
        if (isInsideDir(MEDIA_DIR, fullPath) && fs.existsSync(fullPath)) {
          fs.unlinkSync(fullPath);
        }
        deletedCount += 1;
        freedBytes += file.size;
      }
      res.json({ deletedCount, freedBytes });
      return;
    }

    res.status(400).json({ error: 'وضع التنظيف غير مدعوم.' });
  });

  // --- Direct CDN & HTTP 206 Range Streaming ---
  app.options('/cdn/:id/:filename?', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.status(204).end();
  });

  app.get('/cdn/:id/:filename?', async (req: AuthRequest, res) => {
    const id = String(req.params.id || '');
    if (!isValidId(id)) {
      res.status(400).json({ error: 'معرف الملف غير صالح.' });
      return;
    }

    const db = readDb();
    const file = db.files.find((f) => f.id === id);
    if (!file) {
      res.status(404).json({ error: 'الملف غير موجود.' });
      return;
    }

    if (file.visibility === 'private') {
      const exp = typeof req.query.exp === 'string' ? req.query.exp : '';
      const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
      const tokenParam = typeof req.query.token === 'string' ? req.query.token : '';
      let authorized = false;

      if (exp && sig && verifyMediaSignature(file.id, exp, sig)) {
        authorized = true;
      } else if (tokenParam && verifyAdminToken(tokenParam)) {
        authorized = true;
      } else if (await authenticateRequest(req)) {
        authorized = true;
      }

      if (!authorized) {
        res.status(403).json({ error: 'هذا الملف خاص. يتطلب رابطاً موقعاً أو مصادقة صالحة.' });
        return;
      }
    } else {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }

    const fullPath = path.resolve(MEDIA_DIR, file.relativePath);
    if (!isInsideDir(MEDIA_DIR, fullPath) || !fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'تعذر العثور على الملف الفعلي على القرص.' });
      return;
    }

    const stat = fs.statSync(fullPath);
    const totalSize = stat.size;
    const isDownload = req.query.download === '1';
    const forceAttachment = isDownload || isDangerousMimeOrExt(file.mimeType, file.filename);

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', forceAttachment && !isDownload ? 'application/octet-stream' : file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `${forceAttachment ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(file.safeFilename)}`
    );
    res.setHeader('Cache-Control', file.visibility === 'public' ? 'public, max-age=86400' : 'private, no-store');

    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(range);
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
        return;
      }
      const start = Number(match[1]);
      const end = match[2] ? Math.min(totalSize - 1, Number(match[2])) : totalSize - 1;
      if (start >= totalSize || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
        return;
      }

      const chunkSize = end - start + 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', chunkSize);

      const stream = fs.createReadStream(fullPath, { start, end });
      stream.pipe(res);

      void mutateDb((draft) => {
        const target = draft.files.find((f) => f.id === file.id);
        if (target) {
          if (start === 0) target.downloads += 1;
          target.bytesServed += chunkSize;
          target.lastAccessedAt = new Date().toISOString();
        }
        draft.stats.totalBytesServed += chunkSize;
      });
      return;
    }

    res.status(200);
    res.setHeader('Content-Length', totalSize);
    const stream = fs.createReadStream(fullPath);
    stream.pipe(res);

    void mutateDb((draft) => {
      const target = draft.files.find((f) => f.id === file.id);
      if (target) {
        target.downloads += 1;
        target.bytesServed += totalSize;
        target.lastAccessedAt = new Date().toISOString();
      }
      draft.stats.totalBytesServed += totalSize;
    });
  });

  // --- Vite / Static Frontend Serving ---
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VYORA Cloud Storage Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start VYORA Cloud Storage Server:', err);
  process.exit(1);
});
