import React, { useState } from 'react';
import { Check, Copy, KeyRound, Plus, Trash2 } from 'lucide-react';
import type { ApiKeyInfo } from '../types';
import { formatDateTime } from '../utils/format';

interface ApiIntegrationPanelProps {
  authToken: string;
  apiKeys: ApiKeyInfo[];
  onKeysChanged: () => void;
}

export function ApiIntegrationPanel({
  authToken,
  apiKeys,
  onKeysChanged,
}: ApiIntegrationPanelProps) {
  const [newKeyName, setNewKeyName] = useState('');
  const [creating, setCreating] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const baseUrl = window.location.origin;

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyName.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await fetch('/api/keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ name: newKeyName.trim() }),
      });
      const data = (await res.json()) as { rawKey?: string; error?: string };
      if (!res.ok || !data.rawKey) {
        setError(data.error || 'تعذر إنشاء مفتاح API.');
        return;
      }
      setRevealedKey(data.rawKey);
      setNewKeyName('');
      onKeysChanged();
    } catch {
      setError('فشل الاتصال بالخادم.');
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteKey = async (id: string) => {
    await fetch(`/api/keys/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    onKeysChanged();
  };

  const copyText = async (text: string, id: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const snippetJs = `// ربط تطبيق VYORA بالرفع والاسترجاع عبر API
const VYORA_STORAGE_URL = "${baseUrl}";
const VYORA_API_KEY = "YOUR_VYORA_API_KEY";

// 1) تهيئة رفع فيديو أو صورة (Resumable Init)
const initRes = await fetch(\`\${VYORA_STORAGE_URL}/api/uploads/init\`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-VYORA-API-Key": VYORA_API_KEY,
  },
  body: JSON.stringify({
    filename: file.name,
    mimeType: file.type,
    size: file.size,
    category: "video", // video | image | audio | avatar | post | document
    visibility: "public",
    ownerId: "user_123",
  }),
});
const session = await initRes.json();

// 2) إرسال كل جزء (Chunk) مع دعم استكمال الرفع
for (let idx = 0; idx < session.totalChunks; idx++) {
  const start = idx * session.chunkSize;
  const chunk = await file.slice(start, start + session.chunkSize).arrayBuffer();
  await fetch(\`\${VYORA_STORAGE_URL}/api/uploads/\${session.sessionId}\`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-VYORA-API-Key": VYORA_API_KEY,
      "x-chunk-index": String(idx),
      "x-chunk-offset": String(start),
    },
    body: chunk,
  });
}

// 3) إنهاء الرفع والحصول على الرابط المباشر
const doneRes = await fetch(\`\${VYORA_STORAGE_URL}/api/uploads/\${session.sessionId}/complete\`, {
  method: "POST",
  headers: { "X-VYORA-API-Key": VYORA_API_KEY },
});
const { file: saved } = await doneRes.json();
console.log("Direct URL:", \`\${VYORA_STORAGE_URL}\${saved.directPath}\`);`;

  return (
    <div className="space-y-6">
      {/* Create API Key */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div>
          <h2 className="text-lg font-bold text-slate-900">مفاتيح ربط تطبيق VYORA عبر API</h2>
          <p className="text-sm text-slate-500 mt-1">
            أنشئ مفتاح API خاصاً بتطبيق VYORA (موبايل أو ويب) لرفع الفيديوهات والصور، جلب الروابط المباشرة، وحذف الملفات بشكل آمن. تُخزن المفاتيح مشفرة بـ SHA-256 على الخادم.
          </p>
        </div>

        <form onSubmit={handleCreateKey} className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[240px]">
            <label htmlFor="api-key-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
              اسم التطبيق أو البيئة
            </label>
            <input
              id="api-key-name"
              type="text"
              required
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              placeholder="مثال: VYORA Android Production"
              className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          <button
            type="submit"
            disabled={creating}
            className="min-h-[42px] px-5 py-2 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg flex items-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{creating ? 'جارٍ الإنشاء...' : 'إنشاء مفتاح API جديد'}</span>
          </button>
        </form>

        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
        )}

        {revealedKey && (
          <div className="p-4 rounded-lg bg-green-50 border border-green-200 space-y-2">
            <p className="text-xs font-bold text-green-900">
              تم إنشاء المفتاح بنجاح — انسخه الآن لأن الخادم لا يحتفظ بالنص الأصلي بعد الإغلاق:
            </p>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                dir="ltr"
                value={revealedKey}
                className="flex-1 px-3 py-2 text-xs font-mono bg-white border border-green-300 rounded-lg text-slate-900"
              />
              <button
                type="button"
                onClick={() => copyText(revealedKey, 'new-key')}
                className="min-h-[38px] px-4 py-1.5 bg-green-700 hover:bg-green-800 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {copiedId === 'new-key' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copiedId === 'new-key' ? 'تم النسخ' : 'نسخ المفتاح'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Key List */}
        {apiKeys.length === 0 ? (
          <div className="p-6 text-center border border-dashed border-slate-200 rounded-lg text-xs text-slate-500">
            لم يتم إنشاء مفاتيح ربط لتطبيق VYORA بعد.
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-right text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="py-3 px-4 font-semibold">الاسم</th>
                  <th className="py-3 px-4 font-semibold">بادئة المفتاح</th>
                  <th className="py-3 px-4 font-semibold">الطلبات</th>
                  <th className="py-3 px-4 font-semibold">آخر استخدام</th>
                  <th className="py-3 px-4 font-semibold">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {apiKeys.map((k) => (
                  <tr key={k.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-medium text-slate-900">
                      <span className="inline-flex items-center gap-2">
                        <KeyRound className="w-4 h-4 text-slate-400" />
                        <span>{k.name}</span>
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600" dir="ltr">
                      {k.prefix}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-700">
                      {k.requestsCount}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500">
                      {formatDateTime(k.lastUsedAt)}
                    </td>
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => handleDeleteKey(k.id)}
                        className="px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 rounded inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>إلغاء</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Android Worker S3 / Direct Multipart Bridge */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            ربط تطبيق VYORA Android (بوابة الرفع المباشر / Worker S3)
          </h3>
          <p className="text-xs text-slate-600 mt-1 leading-relaxed">
            يدعم الخادم الآن الرفع المباشر بصيغة <span className="font-mono">multipart/form-data</span> أو{' '}
            <span className="font-mono">PUT</span> عبر نقطة النهاية أدناه، مع إرجاع{' '}
            <span className="font-mono">url</span> و<span className="font-mono">secure_url</span> مباشرة:
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
            <div className="text-xs font-semibold text-slate-700">رابط نقطة الرفع المباشر (Worker / Multipart URL)</div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                dir="ltr"
                value={`${baseUrl}/api/worker/upload`}
                className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded text-slate-800"
              />
              <button
                type="button"
                onClick={() => copyText(`${baseUrl}/api/worker/upload`, 'worker-url')}
                className="px-3 py-1.5 bg-slate-900 text-white text-xs font-medium rounded cursor-pointer whitespace-nowrap"
              >
                {copiedId === 'worker-url' ? 'تم النسخ' : 'نسخ'}
              </button>
            </div>
          </div>

          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
            <div className="text-xs font-semibold text-slate-700">الرابط الأساسي للخادم (Base URL)</div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                dir="ltr"
                value={baseUrl}
                className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded text-slate-800"
              />
              <button
                type="button"
                onClick={() => copyText(baseUrl, 'base-url')}
                className="px-3 py-1.5 bg-slate-900 text-white text-xs font-medium rounded cursor-pointer whitespace-nowrap"
              >
                {copiedId === 'base-url' ? 'تم النسخ' : 'نسخ'}
              </button>
            </div>
          </div>
        </div>

        <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed space-y-1.5">
          <p className="font-bold text-slate-900">توضيح نافذة &quot;إضافة قاعدة تخزين مجانية جديدة&quot; في تطبيقك:</p>
          <p>
            • إذا اخترت <strong>Worker S3</strong> في التطبيق: أدخل رابط <span className="font-mono" dir="ltr">{baseUrl}/api/worker/upload</span> مع مفتاح <span className="font-mono">vyora_live_...</span> في خانة المفتاح/السر (Header: <span className="font-mono">X-VYORA-API-Key</span> أو <span className="font-mono">Authorization: Bearer</span>).
          </p>
          <p>
            • أما خانات <strong>Cloud Name</strong> و<strong>Upload Preset</strong> الظاهرة في النافذة فهي خاصة بخدمة <strong>Cloudinary</strong> الخارجية؛ لكي يرفع تطبيق VYORA مباشرة إلى هذه السحابة بدلاً من Cloudinary، وجّه طلب الرفع في كود التطبيق إلى <span className="font-mono" dir="ltr">{baseUrl}/api/worker/upload</span> مع إرسال <span className="font-mono">upload_preset = &lt;VYORA_API_KEY&gt;</span>.
          </p>
        </div>
      </div>

      {/* API Endpoints & Code Snippet */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">توثيق نقاط النهاية (REST API)</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              مرر الترويسة <span className="font-mono">X-VYORA-API-Key</span> في طلبات تطبيق VYORA.
            </p>
          </div>
          <button
            type="button"
            onClick={() => copyText(snippetJs, 'snippet')}
            className="min-h-[38px] px-4 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            {copiedId === 'snippet' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            <span>{copiedId === 'snippet' ? 'تم نسخ الكود' : 'نسخ كود التكامل'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono" dir="ltr">
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-semibold text-blue-700">POST /api/worker/upload</div>
            <div className="text-slate-600 mt-1">Direct multipart/form-data upload (Android / OkHttp)</div>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-semibold text-blue-700">PUT /api/worker/upload/:filename</div>
            <div className="text-slate-600 mt-1">Direct binary Worker S3 style upload</div>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-semibold text-blue-700">POST /api/uploads/init</div>
            <div className="text-slate-600 mt-1">Start resumable chunked upload session</div>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-semibold text-blue-700">PATCH /api/uploads/:sessionId</div>
            <div className="text-slate-600 mt-1">Upload binary chunk &amp; resume offset</div>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-semibold text-green-700">GET /cdn/:id/:filename</div>
            <div className="text-slate-600 mt-1">Direct media &amp; HTTP 206 video streaming</div>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-semibold text-red-700">DELETE /api/files/:id</div>
            <div className="text-slate-600 mt-1">Delete media &amp; free storage space</div>
          </div>
        </div>

        <pre
          dir="ltr"
          className="p-4 rounded-lg bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto leading-relaxed"
        >
          {snippetJs}
        </pre>
      </div>
    </div>
  );
}
