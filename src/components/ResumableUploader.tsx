import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  UploadCloud,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  FileVisibility,
  MediaCategory,
  MediaFileRecord,
  UploadSessionRecord,
} from '../types';
import { formatBytes, formatDateTime, getCategoryLabel } from '../utils/format';

interface ResumableUploaderProps {
  authToken: string;
  serverSessions: UploadSessionRecord[];
  onUploadCompleted: (file: MediaFileRecord) => void;
  onSessionsChanged: () => void;
}

interface LocalUploadTask {
  localId: string;
  file: File;
  category: MediaCategory;
  visibility: FileVisibility;
  ownerId: string;
  description: string;
  sessionId: string | null;
  chunkSize: number;
  totalChunks: number;
  receivedChunks: number[];
  uploadedBytes: number;
  status: 'queued' | 'uploading' | 'paused' | 'error' | 'completed';
  errorMessage?: string;
  completedFile?: MediaFileRecord;
}

function detectCategory(file: File): MediaCategory {
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('audio/')) return 'audio';
  if (file.type.startsWith('image/')) return 'image';
  return 'document';
}

export function ResumableUploader({
  authToken,
  serverSessions,
  onUploadCompleted,
  onSessionsChanged,
}: ResumableUploaderProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const resumeInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const pausedFlagsRef = useRef<Map<string, boolean>>(new Map());

  const [category, setCategory] = useState<MediaCategory>('video');
  const [visibility, setVisibility] = useState<FileVisibility>('public');
  const [ownerId, setOwnerId] = useState('vyora_app');
  const [description, setDescription] = useState('');
  const [tasks, setTasks] = useState<LocalUploadTask[]>([]);
  const [resumeTargetSession, setResumeTargetSession] = useState<UploadSessionRecord | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const updateTask = (localId: string, updater: (prev: LocalUploadTask) => LocalUploadTask) => {
    setTasks((prev) => prev.map((t) => (t.localId === localId ? updater(t) : t)));
  };

  const runChunkUpload = async (taskSnapshot: LocalUploadTask) => {
    const { localId, file } = taskSnapshot;
    pausedFlagsRef.current.set(localId, false);
    const controller = new AbortController();
    abortControllersRef.current.set(localId, controller);

    updateTask(localId, (t) => ({ ...t, status: 'uploading', errorMessage: undefined }));

    try {
      let sessionId = taskSnapshot.sessionId;
      let chunkSize = taskSnapshot.chunkSize;
      let totalChunks = taskSnapshot.totalChunks;
      let receivedSet = new Set<number>(taskSnapshot.receivedChunks);

      if (!sessionId) {
        const initRes = await fetch('/api/uploads/init', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            filename: file.name,
            mimeType: file.type || 'application/octet-stream',
            size: file.size,
            category: taskSnapshot.category,
            visibility: taskSnapshot.visibility,
            ownerId: taskSnapshot.ownerId || 'vyora_app',
            description: taskSnapshot.description,
          }),
          signal: controller.signal,
        });

        const sessionData = (await initRes.json()) as UploadSessionRecord & { error?: string };
        if (!initRes.ok) {
          throw new Error(sessionData.error || 'فشل تهيئة جلسة الرفع.');
        }

        sessionId = sessionData.sessionId;
        chunkSize = sessionData.chunkSize;
        totalChunks = sessionData.totalChunks;
        receivedSet = new Set(sessionData.receivedChunks);

        updateTask(localId, (t) => ({
          ...t,
          sessionId,
          chunkSize,
          totalChunks,
          receivedChunks: sessionData.receivedChunks,
          uploadedBytes: sessionData.uploadedBytes,
        }));
        onSessionsChanged();
      } else {
        // Query server for exact received chunks before resuming
        const checkRes = await fetch(`/api/uploads/${sessionId}`, {
          headers: { Authorization: `Bearer ${authToken}` },
          signal: controller.signal,
        });
        if (checkRes.ok) {
          const checkData = (await checkRes.json()) as UploadSessionRecord;
          chunkSize = checkData.chunkSize;
          totalChunks = checkData.totalChunks;
          receivedSet = new Set(checkData.receivedChunks);
          updateTask(localId, (t) => ({
            ...t,
            chunkSize,
            totalChunks,
            receivedChunks: checkData.receivedChunks,
            uploadedBytes: checkData.uploadedBytes,
          }));
        }
      }

      for (let idx = 0; idx < totalChunks; idx += 1) {
        if (pausedFlagsRef.current.get(localId)) {
          updateTask(localId, (t) => ({ ...t, status: 'paused' }));
          return;
        }
        if (receivedSet.has(idx)) continue;

        const start = idx * chunkSize;
        const end = Math.min(file.size, start + chunkSize);
        const blobSlice = file.slice(start, end);
        const arrayBuf = await blobSlice.arrayBuffer();

        // Retry loop for transient network hiccups
        let attempt = 0;
        let uploaded = false;
        while (!uploaded && attempt < 3) {
          if (pausedFlagsRef.current.get(localId)) {
            updateTask(localId, (t) => ({ ...t, status: 'paused' }));
            return;
          }
          try {
            const patchRes = await fetch(`/api/uploads/${sessionId}`, {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/octet-stream',
                Authorization: `Bearer ${authToken}`,
                'x-chunk-index': String(idx),
                'x-chunk-offset': String(start),
              },
              body: arrayBuf,
              signal: controller.signal,
            });
            const patchData = (await patchRes.json()) as UploadSessionRecord & { error?: string };
            if (!patchRes.ok) {
              throw new Error(patchData.error || 'فشل إرسال جزء الملف.');
            }
            receivedSet = new Set(patchData.receivedChunks);
            updateTask(localId, (t) => ({
              ...t,
              receivedChunks: patchData.receivedChunks,
              uploadedBytes: patchData.uploadedBytes,
            }));
            uploaded = true;
          } catch (err) {
            if (controller.signal.aborted || pausedFlagsRef.current.get(localId)) {
              updateTask(localId, (t) => ({ ...t, status: 'paused' }));
              return;
            }
            attempt += 1;
            if (attempt >= 3) throw err;
            await new Promise((r) => setTimeout(r, 1000 * attempt));
          }
        }
      }

      const completeRes = await fetch(`/api/uploads/${sessionId}/complete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const completeData = (await completeRes.json()) as {
        file?: MediaFileRecord;
        error?: string;
      };
      if (!completeRes.ok || !completeData.file) {
        throw new Error(completeData.error || 'فشل دمج الملف بعد اكتمال الأجزاء.');
      }

      updateTask(localId, (t) => ({
        ...t,
        status: 'completed',
        uploadedBytes: file.size,
        completedFile: completeData.file,
      }));
      onUploadCompleted(completeData.file);
      onSessionsChanged();
    } catch (err) {
      if (pausedFlagsRef.current.get(localId)) {
        updateTask(localId, (t) => ({ ...t, status: 'paused' }));
        return;
      }
      const message = err instanceof Error ? err.message : 'انقطع الاتصال أثناء الرفع.';
      updateTask(localId, (t) => ({ ...t, status: 'error', errorMessage: message }));
      onSessionsChanged();
    } finally {
      abortControllersRef.current.delete(localId);
    }
  };

  const enqueueFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const newTasks: LocalUploadTask[] = Array.from(fileList).map((file) => ({
      localId: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      file,
      category: category || detectCategory(file),
      visibility,
      ownerId: ownerId.trim() || 'vyora_app',
      description: description.trim(),
      sessionId: null,
      chunkSize: 2 * 1024 * 1024,
      totalChunks: Math.max(1, Math.ceil(file.size / (2 * 1024 * 1024))),
      receivedChunks: [],
      uploadedBytes: 0,
      status: 'queued',
    }));

    setTasks((prev) => [...newTasks, ...prev]);
    for (const task of newTasks) {
      void runChunkUpload(task);
    }
  };

  const handlePauseTask = (localId: string) => {
    pausedFlagsRef.current.set(localId, true);
    abortControllersRef.current.get(localId)?.abort();
    updateTask(localId, (t) => ({ ...t, status: 'paused' }));
  };

  const handleResumeTask = (task: LocalUploadTask) => {
    void runChunkUpload(task);
  };

  const handleCancelServerSession = async (sessionId: string) => {
    await fetch(`/api/uploads/${sessionId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    onSessionsChanged();
  };

  const handleAttachFileForSession = (session: UploadSessionRecord) => {
    setResumeTargetSession(session);
    resumeInputRef.current?.click();
  };

  const handleResumePickedFile = (fileList: FileList | null) => {
    const file = fileList?.[0];
    const target = resumeTargetSession;
    setResumeTargetSession(null);
    if (!file || !target) return;

    if (file.size !== target.size) {
      alert(`حجم الملف المختار (${formatBytes(file.size)}) لا يطابق الجلسة المتوقفة (${formatBytes(target.size)}).`);
      return;
    }

    const resumedTask: LocalUploadTask = {
      localId: `resume_${target.sessionId}`,
      file,
      category: target.category,
      visibility: target.visibility,
      ownerId: target.ownerId,
      description: target.description,
      sessionId: target.sessionId,
      chunkSize: target.chunkSize,
      totalChunks: target.totalChunks,
      receivedChunks: target.receivedChunks,
      uploadedBytes: target.uploadedBytes,
      status: 'queued',
    };
    setTasks((prev) => [resumedTask, ...prev]);
    void runChunkUpload(resumedTask);
  };

  return (
    <div className="space-y-6">
      {/* Upload Configuration */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div>
          <h2 className="text-lg font-bold text-slate-900">رفع الملفات والفيديوهات الكبيرة (مع استكمال الرفع)</h2>
          <p className="text-sm text-slate-500 mt-1">
            يُقسّم الملف تلقائياً إلى أجزاء بحجم 2 MB ويُرفع مباشرة إلى التخزين السحابي لـ VYORA. عند انقطاع الإنترنت أو إيقاف الرفع مؤقتاً، يُستكمل الرفع من آخر جزء وصل للخادم.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <label htmlFor="upload-category" className="block text-xs font-semibold text-slate-700 mb-1.5">
              تصنيف المحتوى
            </label>
            <select
              id="upload-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as MediaCategory)}
              className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="video">فيديوهات (Videos)</option>
              <option value="image">صور (Images)</option>
              <option value="audio">صوتيات (Audio)</option>
              <option value="avatar">صور الحسابات (Avatars)</option>
              <option value="post">منشورات التطبيق (Posts)</option>
              <option value="document">ملفات ومستندات (Documents)</option>
            </select>
          </div>

          <div>
            <label htmlFor="upload-visibility" className="block text-xs font-semibold text-slate-700 mb-1.5">
              الخصوصية والرابط المباشر
            </label>
            <select
              id="upload-visibility"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as FileVisibility)}
              className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="public">عام — رابط مباشر فوري (Public CDN)</option>
              <option value="private">خاص — محمي بتوقيع أو API Key</option>
            </select>
          </div>

          <div>
            <label htmlFor="upload-owner" className="block text-xs font-semibold text-slate-700 mb-1.5">
              معرف الحساب / المصدر
            </label>
            <input
              id="upload-owner"
              type="text"
              dir="ltr"
              value={ownerId}
              onChange={(e) => setOwnerId(e.target.value)}
              placeholder="vyora_user_101"
              className="w-full min-h-[40px] px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label htmlFor="upload-desc" className="block text-xs font-semibold text-slate-700 mb-1.5">
              وصف اختياري
            </label>
            <input
              id="upload-desc"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="مثال: فيديو تعريفي للتطبيق"
              className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            enqueueFiles(e.dataTransfer.files);
          }}
          className={`border-2 border-dashed rounded-xl p-10 text-center transition-colors ${
            isDragging ? 'border-blue-600 bg-blue-50' : 'border-slate-300 bg-slate-50 hover:bg-slate-100/70'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              enqueueFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={resumeInputRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              handleResumePickedFile(e.target.files);
              e.target.value = '';
            }}
          />
          <UploadCloud className="w-10 h-10 text-blue-700 mx-auto mb-3" />
          <p className="text-base font-semibold text-slate-900">
            اسحب الفيديوهات أو الصور أو الصوتيات وأفلتها هنا
          </p>
          <p className="text-xs text-slate-500 mt-1 mb-4">
            يدعم الملفات الكبيرة حتى 5 GB للملف الواحد مع الاستكمال عند انقطاع الشبكة
          </p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[42px] px-6 py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            اختيار ملفات من الجهاز
          </button>
        </div>
      </div>

      {/* Active Local Queue */}
      {tasks.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
          <div className="px-6 py-4 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">عمليات الرفع الحالية ({tasks.length})</h3>
            <button
              type="button"
              onClick={() => setTasks((prev) => prev.filter((t) => t.status === 'uploading' || t.status === 'paused'))}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              مسح المكتملة
            </button>
          </div>
          {tasks.map((task) => {
            const pct = task.file.size > 0 ? Math.min(100, Math.round((task.uploadedBytes / task.file.size) * 100)) : 0;
            return (
              <div key={task.localId} className="p-5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">{task.file.name}</p>
                    <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                      {getCategoryLabel(task.category)} · {formatBytes(task.uploadedBytes)} / {formatBytes(task.file.size)} ·{' '}
                      الأجزاء {task.receivedChunks.length}/{task.totalChunks}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {task.status === 'uploading' && (
                      <button
                        type="button"
                        onClick={() => handlePauseTask(task.localId)}
                        className="min-h-[36px] px-3 py-1.5 text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Pause className="w-3.5 h-3.5" />
                        <span>إيقاف مؤقت</span>
                      </button>
                    )}

                    {(task.status === 'paused' || task.status === 'error') && (
                      <button
                        type="button"
                        onClick={() => handleResumeTask(task)}
                        className="min-h-[36px] px-3 py-1.5 text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>استكمال الرفع</span>
                      </button>
                    )}

                    {task.status === 'completed' && (
                      <span className="text-xs font-semibold text-green-700 flex items-center gap-1">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>اكتمل الرفع</span>
                      </span>
                    )}

                    {task.status !== 'uploading' && (
                      <button
                        type="button"
                        onClick={() => setTasks((prev) => prev.filter((t) => t.localId !== task.localId))}
                        aria-label="إزالة من القائمة"
                        className="p-1.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-150 ${
                      task.status === 'error'
                        ? 'bg-red-600'
                        : task.status === 'paused'
                        ? 'bg-amber-500'
                        : task.status === 'completed'
                        ? 'bg-green-600'
                        : 'bg-blue-600'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                {task.errorMessage && (
                  <p className="text-xs text-red-700 flex items-center gap-1.5">
                    <WifiOff className="w-3.5 h-3.5 shrink-0" />
                    <span>{task.errorMessage} — اضغط &quot;استكمال الرفع&quot; للمتابعة من نفس النقطة.</span>
                  </p>
                )}

                {task.completedFile && (
                  <p className="text-xs font-mono text-slate-600 truncate" dir="ltr">
                    Direct URL: {window.location.origin}
                    {task.completedFile.directPath}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Unfinished Server Sessions (Cross-session Resume) */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900">جلسات الرفع غير المكتملة على الخادم</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              إذا انقطع الاتصال أو أُغلق المتصفح أثناء رفع فيديو كبير، يمكنك إعادة تحديد نفس الملف لاستكمال الأجزاء المتبقية فوراً أو حذفه لتفريغ المساحة.
            </p>
          </div>
          <button
            type="button"
            onClick={onSessionsChanged}
            className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>تحديث</span>
          </button>
        </div>

        {serverSessions.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-lg">
            لا توجد جلسات رفع معلّقة حالياً.
          </p>
        ) : (
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
            {serverSessions.map((session) => {
              const pct = session.size > 0 ? Math.round((session.uploadedBytes / session.size) * 100) : 0;
              return (
                <div key={session.sessionId} className="p-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">{session.filename}</p>
                    <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                      مرفوع {formatBytes(session.uploadedBytes)} من {formatBytes(session.size)} ({pct}%) · الأجزاء{' '}
                      {session.receivedChunks.length}/{session.totalChunks} · آخر تحديث {formatDateTime(session.updatedAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleAttachFileForSession(session)}
                      className="min-h-[36px] px-3 py-1.5 text-xs font-semibold bg-blue-700 hover:bg-blue-800 text-white rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      إرفاق الملف واستكمال الرفع
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCancelServerSession(session.sessionId)}
                      className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>إلغاء وحذف</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
