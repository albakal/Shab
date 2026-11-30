import React, { useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Trash2,
  X,
} from 'lucide-react';
import type { FileVisibility, MediaFileRecord } from '../types';
import { buildAccessUrl, formatBytes, formatDateTime, getCategoryLabel } from '../utils/format';

interface MediaPlayerModalProps {
  file: MediaFileRecord;
  authToken: string;
  onClose: () => void;
  onUpdated: (updated: MediaFileRecord) => void;
  onDeleted: (id: string) => void;
}

export function MediaPlayerModal({
  file,
  authToken,
  onClose,
  onUpdated,
  onDeleted,
}: MediaPlayerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [visibility, setVisibility] = useState<FileVisibility>(file.visibility);
  const [description, setDescription] = useState(file.description);
  const [saving, setSaving] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [signedExpiry, setSignedExpiry] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const origin = window.location.origin;
  const mediaSrc = buildAccessUrl(file, authToken);
  const fullDirectUrl = `${origin}${file.directPath}`;

  const isVideo = file.mimeType.startsWith('video/') || file.category === 'video';
  const isAudio = file.mimeType.startsWith('audio/') || file.category === 'audio';
  const isImage =
    (file.mimeType.startsWith('image/') && !file.mimeType.includes('svg')) ||
    file.category === 'image' ||
    file.category === 'avatar';

  const handleSpeedChange = (rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) {
      videoRef.current.playbackRate = rate;
    }
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      setError('تعذر النسخ التلقائي. انسخ الرابط يدوياً.');
    }
  };

  const handleSaveChanges = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/files/${file.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ visibility, description }),
      });
      const data = (await res.json()) as { file?: MediaFileRecord; error?: string };
      if (!res.ok || !data.file) {
        setError(data.error || 'تعذر تحديث بيانات الملف.');
        return;
      }
      onUpdated(data.file);
    } catch {
      setError('فشل الاتصال بالخادم أثناء التحديث.');
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateSignedUrl = async (ttlSeconds: number) => {
    setError(null);
    try {
      const res = await fetch(`/api/files/${file.id}/signed-url`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ ttlSeconds }),
      });
      const data = (await res.json()) as {
        signedPath?: string;
        expiresAt?: string;
        error?: string;
      };
      if (!res.ok || !data.signedPath) {
        setError(data.error || 'تعذر إنشاء الرابط المؤقت.');
        return;
      }
      setSignedUrl(`${origin}${data.signedPath}`);
      setSignedExpiry(data.expiresAt || null);
    } catch {
      setError('فشل إنشاء الرابط المؤقت.');
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/files/${file.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error || 'تعذر حذف الملف.');
        return;
      }
      onDeleted(file.id);
    } catch {
      setError('حدث خطأ أثناء حذف الملف.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-media-title"
    >
      <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-xl overflow-hidden my-auto">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-slate-200">
          <div className="min-w-0">
            <h2 id="modal-media-title" className="text-base font-bold text-slate-900 truncate">
              {file.filename}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {getCategoryLabel(file.category)} · {formatBytes(file.size)} ·{' '}
              {file.visibility === 'public' ? 'عام (Public)' : 'خاص (Private)'} · {file.downloads} تشغيل/تحميل
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Media Viewport */}
        <div className="bg-slate-950 flex flex-col items-center justify-center p-4 min-h-[280px]">
          {isVideo && (
            <div className="w-full space-y-3">
              <video
                ref={videoRef}
                src={mediaSrc}
                controls
                playsInline
                preload="metadata"
                className="w-full max-h-[420px] rounded-lg bg-black"
              />
              <div className="flex items-center justify-between text-xs text-slate-300 px-1">
                <span>سرعة التشغيل (HTTP 206 Seeking مدعوم):</span>
                <div className="flex items-center gap-1">
                  {[0.5, 1, 1.25, 1.5, 2].map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => handleSpeedChange(rate)}
                      className={`px-2.5 py-1 rounded text-xs font-mono tabular-nums cursor-pointer transition-colors ${
                        playbackRate === rate
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      {rate}x
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {!isVideo && isImage && (
            <img
              src={mediaSrc}
              alt={file.filename}
              referrerPolicy="no-referrer"
              className="max-h-[420px] max-w-full object-contain rounded-lg"
            />
          )}

          {!isVideo && !isImage && isAudio && (
            <div className="w-full max-w-xl py-10 px-4 flex flex-col items-center gap-4">
              <p className="text-sm text-slate-200 font-medium">{file.filename}</p>
              <audio src={mediaSrc} controls className="w-full" />
            </div>
          )}

          {!isVideo && !isImage && !isAudio && (
            <div className="py-12 text-center text-slate-300 space-y-3">
              <FileText className="w-10 h-10 mx-auto text-slate-400" />
              <p className="text-sm">ملف ({file.mimeType}) — متاح للتحميل المباشر عبر الرابط.</p>
              <a
                href={`${mediaSrc}${mediaSrc.includes('?') ? '&' : '?'}download=1`}
                className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-lg"
              >
                <Download className="w-4 h-4" />
                <span>تحميل الملف</span>
              </a>
            </div>
          )}
        </div>

        {/* Controls & Metadata */}
        <div className="p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          {/* Direct URL */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              الرابط المباشر للملف (Direct CDN URL)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                dir="ltr"
                value={fullDirectUrl}
                className="flex-1 min-h-[40px] px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
              />
              <button
                type="button"
                onClick={() => handleCopy(fullDirectUrl)}
                className="min-h-[40px] px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedUrl ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copiedUrl ? 'تم النسخ' : 'نسخ الرابط'}</span>
              </button>
              <a
                href={`${mediaSrc}${mediaSrc.includes('?') ? '&' : '?'}download=1`}
                className="min-h-[40px] px-4 py-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-medium rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="w-4 h-4" />
                <span>تنزيل</span>
              </a>
            </div>
          </div>

          {/* Signed URL generator */}
          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <KeyRound className="w-4 h-4 text-blue-700" />
                <span>إنشاء رابط مؤقت موقّع (HMAC Signed URL) للملفات المحمية</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleGenerateSignedUrl(3600)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer whitespace-nowrap"
                >
                  ساعة واحدة
                </button>
                <button
                  type="button"
                  onClick={() => handleGenerateSignedUrl(86400)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer whitespace-nowrap"
                >
                  24 ساعة
                </button>
                <button
                  type="button"
                  onClick={() => handleGenerateSignedUrl(7 * 86400)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer whitespace-nowrap"
                >
                  7 أيام
                </button>
              </div>
            </div>
            {signedUrl && (
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  readOnly
                  dir="ltr"
                  value={signedUrl}
                  className="flex-1 px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-700"
                />
                <button
                  type="button"
                  onClick={() => handleCopy(signedUrl)}
                  className="px-3 py-1.5 bg-blue-700 text-white text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
                >
                  نسخ الموقّع
                </button>
                {signedExpiry && (
                  <span className="text-xs text-slate-500 whitespace-nowrap">
                    ينتهي: {formatDateTime(signedExpiry)}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Edit Metadata & Visibility */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">صلاحية الوصول</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setVisibility('public')}
                  className={`min-h-[40px] px-3 py-2 text-xs font-medium rounded-lg border flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    visibility === 'public'
                      ? 'bg-blue-50 border-blue-600 text-blue-800'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Eye className="w-4 h-4" />
                  <span>عام (Public)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setVisibility('private')}
                  className={`min-h-[40px] px-3 py-2 text-xs font-medium rounded-lg border flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    visibility === 'private'
                      ? 'bg-amber-50 border-amber-600 text-amber-800'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <EyeOff className="w-4 h-4" />
                  <span>خاص (Private)</span>
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="file-desc-edit" className="block text-xs font-semibold text-slate-700 mb-1.5">
                الوصف / ملاحظات VYORA
              </label>
              <input
                id="file-desc-edit"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="مثال: فيديو منشور للمستخدم #402"
                className="w-full min-h-[40px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="text-xs text-slate-500 font-mono grid grid-cols-1 md:grid-cols-2 gap-2 pt-2 border-t border-slate-200">
            <div className="truncate">ID: {file.id} · Owner: {file.ownerId}</div>
            <div className="truncate">SHA-256: {file.sha256}</div>
          </div>

          {/* Footer Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
            <div>
              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="min-h-[40px] px-4 py-2 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>حذف الملف نهائياً</span>
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={handleDelete}
                    className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    {deleting ? 'جارٍ الحذف...' : 'تأكيد الحذف وتوفير المساحة'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="min-h-[40px] px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                  >
                    إلغاء
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer whitespace-nowrap"
              >
                إغلاق
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveChanges}
                className="min-h-[40px] px-5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg cursor-pointer whitespace-nowrap"
              >
                {saving ? 'جارٍ الحفظ...' : 'حفظ التعديلات'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
