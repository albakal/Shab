import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  FileText,
  Film,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  LayoutDashboard,
  LogOut,
  Menu,
  Music,
  Play,
  RefreshCw,
  Search,
  Server,
  Trash2,
  UploadCloud,
  UserCircle,
  X,
} from 'lucide-react';
import { ApiIntegrationPanel } from './components/ApiIntegrationPanel';
import { AuthGate } from './components/AuthGate';
import { FreeArchitecturePanel } from './components/FreeArchitecturePanel';
import { MediaPlayerModal } from './components/MediaPlayerModal';
import { ResumableUploader } from './components/ResumableUploader';
import type {
  ApiKeyInfo,
  AuthStatus,
  FileVisibility,
  MediaCategory,
  MediaFileRecord,
  StorageInfoResponse,
  StorageStats,
  UploadSessionRecord,
} from './types';
import { buildAccessUrl, formatBytes, formatDateTime, getCategoryLabel } from './utils/format';

type ActiveTab = 'overview' | 'library' | 'upload' | 'api' | 'architecture';

const CATEGORY_OPTIONS: Array<{ id: 'all' | MediaCategory; label: string }> = [
  { id: 'all', label: 'الكل' },
  { id: 'video', label: 'فيديوهات' },
  { id: 'image', label: 'صور' },
  { id: 'audio', label: 'صوتيات' },
  { id: 'avatar', label: 'صور الحسابات' },
  { id: 'post', label: 'منشورات' },
  { id: 'document', label: 'ملفات' },
];

function CategoryIcon({ category }: { category: MediaCategory }) {
  switch (category) {
    case 'video':
      return <Film className="w-4 h-4 text-blue-700" />;
    case 'image':
    case 'post':
      return <ImageIcon className="w-4 h-4 text-slate-600" />;
    case 'audio':
      return <Music className="w-4 h-4 text-slate-600" />;
    case 'avatar':
      return <UserCircle className="w-4 h-4 text-slate-600" />;
    case 'document':
      return <FileText className="w-4 h-4 text-slate-600" />;
  }
}

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [adminEmail, setAdminEmail] = useState<string>('');
  const [bootError, setBootError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [stats, setStats] = useState<StorageStats | null>(null);
  const [files, setFiles] = useState<MediaFileRecord[]>([]);
  const [sessions, setSessions] = useState<UploadSessionRecord[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyInfo[]>([]);
  const [storageInfo, setStorageInfo] = useState<StorageInfoResponse | null>(null);
  const [loadingData, setLoadingData] = useState(false);

  // Library filters
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MediaCategory>('all');
  const [visibilityFilter, setVisibilityFilter] = useState<'all' | FileVisibility>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedFile, setSelectedFile] = useState<MediaFileRecord | null>(null);
  const [copiedFileId, setCopiedFileId] = useState<string | null>(null);

  // Cleanup feedback
  const [cleanupNotice, setCleanupNotice] = useState<string | null>(null);
  const [confirmCleanupMode, setConfirmCleanupMode] = useState<'stale-chunks' | 'unused' | 'bulk-ids' | null>(
    null
  );

  useEffect(() => {
    fetch('/api/auth/status')
      .then((res) => res.json())
      .then((data: AuthStatus) => setAuthStatus(data))
      .catch(() => setBootError('تعذر الاتصال بخادم VYORA Storage.'));
  }, []);

  const fetchDashboardData = useCallback(async (token: string) => {
    setLoadingData(true);
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [statsRes, filesRes, sessionsRes, keysRes, infoRes] = await Promise.all([
        fetch('/api/stats', { headers }),
        fetch('/api/files', { headers }),
        fetch('/api/uploads', { headers }),
        fetch('/api/keys', { headers }),
        fetch('/api/storage-info', { headers }),
      ]);

      if (statsRes.status === 401) {
        setAuthToken(null);
        return;
      }

      const [statsJson, filesJson, sessionsJson, keysJson, infoJson] = await Promise.all([
        statsRes.json() as Promise<StorageStats>,
        filesRes.json() as Promise<{ files: MediaFileRecord[] }>,
        sessionsRes.json() as Promise<{ sessions: UploadSessionRecord[] }>,
        keysRes.json() as Promise<{ keys: ApiKeyInfo[] }>,
        infoRes.json() as Promise<StorageInfoResponse>,
      ]);

      setStats(statsJson);
      setFiles(filesJson.files || []);
      setSessions(sessionsJson.sessions || []);
      setApiKeys(keysJson.keys || []);
      setStorageInfo(infoJson);
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (authToken) {
      void fetchDashboardData(authToken);
    }
  }, [authToken, fetchDashboardData]);

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return files.filter((file) => {
      if (categoryFilter !== 'all' && file.category !== categoryFilter) return false;
      if (visibilityFilter !== 'all' && file.visibility !== visibilityFilter) return false;
      if (
        q &&
        !file.filename.toLowerCase().includes(q) &&
        !file.description.toLowerCase().includes(q) &&
        !file.ownerId.toLowerCase().includes(q) &&
        !file.id.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [files, categoryFilter, visibilityFilter, searchQuery]);

  const handleCopyDirectUrl = async (file: MediaFileRecord) => {
    const url = `${window.location.origin}${file.directPath}`;
    await navigator.clipboard.writeText(url);
    setCopiedFileId(file.id);
    setTimeout(() => setCopiedFileId(null), 1600);
  };

  const handleRunCleanup = async (mode: 'stale-chunks' | 'unused' | 'bulk-ids') => {
    if (!authToken) return;
    setConfirmCleanupMode(null);
    const body =
      mode === 'bulk-ids' ? { mode: 'bulk-ids', ids: selectedIds } : { mode };

    const res = await fetch('/api/files/cleanup', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as { deletedCount?: number; freedBytes?: number };
    setSelectedIds([]);
    setCleanupNotice(
      `تم حذف ${data.deletedCount ?? 0} عنصر وتوفير ${formatBytes(data.freedBytes ?? 0)} من المساحة.`
    );
    setTimeout(() => setCleanupNotice(null), 4000);
    await fetchDashboardData(authToken);
  };

  const handleLogout = () => {
    setAuthToken(null);
    setAdminEmail('');
    setStats(null);
    setFiles([]);
    fetch('/api/auth/status')
      .then((res) => res.json())
      .then((data: AuthStatus) => setAuthStatus(data))
      .catch(() => undefined);
  };

  if (bootError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50">
        <div className="bg-white border border-red-200 rounded-xl p-6 max-w-md text-center space-y-2">
          <p className="text-sm font-bold text-red-700">{bootError}</p>
          <p className="text-xs text-slate-600">تأكد من تشغيل خادم Node.js / Express على المنفذ 3000.</p>
        </div>
      </div>
    );
  }

  if (!authStatus) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50 text-sm text-slate-500">
        جارٍ تهيئة نظام VYORA Cloud Storage...
      </div>
    );
  }

  if (!authToken) {
    return (
      <AuthGate
        authStatus={authStatus}
        onAuthenticated={(token, email) => {
          setAuthToken(token);
          setAdminEmail(email);
        }}
      />
    );
  }

  const usedPercent =
    stats && stats.effectiveQuotaBytes > 0
      ? Math.min(100, ((stats.usedBytes + stats.pendingChunkBytes) / stats.effectiveQuotaBytes) * 100)
      : 0;

  const navItems: Array<{ id: ActiveTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'نظرة عامة والمساحة', icon: <LayoutDashboard className="w-4 h-4 shrink-0" /> },
    { id: 'library', label: 'إدارة الوسائط والفيديوهات', icon: <FolderOpen className="w-4 h-4 shrink-0" /> },
    { id: 'upload', label: 'الرفع واستكمال الرفع', icon: <UploadCloud className="w-4 h-4 shrink-0" /> },
    { id: 'api', label: 'ربط API لتطبيق VYORA', icon: <Code2 className="w-4 h-4 shrink-0" /> },
    { id: 'architecture', label: 'المواصفات والحدود المجانية', icon: <Server className="w-4 h-4 shrink-0" /> },
  ];

  const activeLabel = navItems.find((item) => item.id === activeTab)?.label || '';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-[260px] lg:shrink-0 bg-white border-l border-slate-200 flex-col justify-between">
        <div>
          <div className="h-16 px-6 flex items-center gap-3 border-b border-slate-200">
            <div className="w-8 h-8 rounded-lg bg-blue-700 text-white flex items-center justify-center shrink-0">
              <HardDrive className="w-4 h-4" />
            </div>
            <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
              VYORA Cloud
            </span>
          </div>

          <nav className="p-4 space-y-1">
            {navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full min-h-[42px] px-3.5 py-2 rounded-lg text-sm font-medium flex items-center gap-3 transition-colors cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'bg-blue-50 text-blue-800 font-semibold'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-slate-200 space-y-3">
          {stats && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-600">المساحة المستخدمة</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {usedPercent.toFixed(1)}%
                </span>
              </div>
              <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                <div className="h-full bg-blue-700" style={{ width: `${usedPercent}%` }} />
              </div>
              <p className="text-xs text-slate-500 font-mono tabular-nums" dir="ltr">
                {formatBytes(stats.usedBytes)} / {formatBytes(stats.effectiveQuotaBytes)}
              </p>
            </div>
          )}
          <div className="pt-2 border-t border-slate-100 text-xs text-slate-500 truncate font-mono" dir="ltr">
            {adminEmail}
          </div>
        </div>
      </aside>

      {/* Mobile Nav Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden bg-slate-900/50 flex">
          <div className="w-72 bg-white h-full p-4 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-4 mb-4 border-b border-slate-200">
                <span className="font-bold text-slate-900">VYORA Cloud</span>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  aria-label="إغلاق القائمة"
                  className="p-1.5 text-slate-500 hover:text-slate-900"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="space-y-1">
                {navItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full min-h-[44px] px-3.5 py-2 rounded-lg text-sm font-medium flex items-center gap-3 ${
                      activeTab === item.id
                        ? 'bg-blue-50 text-blue-800 font-semibold'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                ))}
              </nav>
            </div>
            <div className="text-xs text-slate-500 font-mono truncate" dir="ltr">
              {adminEmail}
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="فتح القائمة"
              className="lg:hidden p-2 text-slate-600 hover:text-slate-900 rounded-lg"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-500 truncate">
              <span className="font-semibold text-slate-900">VYORA Cloud</span>
              <span className="mx-2">/</span>
              <span>{activeLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('upload')}
              className="min-h-[40px] px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              <UploadCloud className="w-4 h-4 shrink-0" />
              <span>رفع ملف جديد</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              aria-label="تسجيل الخروج"
              className="min-h-[40px] px-3 py-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-medium rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">خروج</span>
            </button>
          </div>
        </header>

        {/* Viewport Body */}
        <main className="flex-1 p-4 lg:p-8 max-w-[1280px] w-full mx-auto space-y-6">
          {cleanupNotice && (
            <div className="p-3.5 rounded-lg bg-green-50 border border-green-200 text-xs font-medium text-green-800 flex items-center justify-between">
              <span>{cleanupNotice}</span>
              <button
                type="button"
                onClick={() => setCleanupNotice(null)}
                className="text-green-700 hover:text-green-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* TAB 1: OVERVIEW */}
          {activeTab === 'overview' && (
            <div className="space-y-6">
              {/* 4 KPI Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">المساحة المستخدمة فعلياً</div>
                  <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-2" dir="ltr">
                    {stats ? formatBytes(stats.usedBytes) : '—'}
                  </div>
                  <div className="text-xs text-slate-500 mt-1 tabular-nums">
                    إجمالي الملفات: {stats?.totalFiles ?? 0}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">المساحة المتبقية المتاحة</div>
                  <div className="text-2xl font-bold text-green-700 font-mono tabular-nums mt-2" dir="ltr">
                    {stats ? formatBytes(stats.remainingBytes) : '—'}
                  </div>
                  <div className="text-xs text-slate-500 mt-1 tabular-nums">
                    السعة الكلية: {stats ? formatBytes(stats.effectiveQuotaBytes) : '—'}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">إجمالي البث ونقل البيانات</div>
                  <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-2" dir="ltr">
                    {stats ? formatBytes(stats.totalBytesServed) : '—'}
                  </div>
                  <div className="text-xs text-slate-500 mt-1 tabular-nums">
                    طلبات API المسجلة: {stats?.totalApiRequests ?? 0}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">جلسات الاستكمال والمفاتيح</div>
                  <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-2" dir="ltr">
                    {stats?.activeUploads ?? 0} / {stats?.totalApiKeys ?? 0}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    رفع معلّق · مفاتيح VYORA نشطة
                  </div>
                </div>
              </div>

              {/* Category Breakdown & Cleanup */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-bold text-slate-900">توزيع المساحة حسب نوع المحتوى</h2>
                    <button
                      type="button"
                      onClick={() => fetchDashboardData(authToken)}
                      className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
                      <span>تحديث</span>
                    </button>
                  </div>

                  <div className="space-y-3">
                    {(['video', 'image', 'audio', 'avatar', 'post', 'document'] as MediaCategory[]).map(
                      (cat) => {
                        const info = stats?.byCategory[cat] || { count: 0, bytes: 0 };
                        const pct =
                          stats && stats.usedBytes > 0 ? Math.round((info.bytes / stats.usedBytes) * 100) : 0;
                        return (
                          <div key={cat} className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-slate-800 flex items-center gap-2">
                                <CategoryIcon category={cat} />
                                <span>{getCategoryLabel(cat)}</span>
                              </span>
                              <span className="font-mono tabular-nums text-slate-600" dir="ltr">
                                {info.count} files · {formatBytes(info.bytes)} ({pct}%)
                              </span>
                            </div>
                            <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                              <div className="h-full bg-blue-700" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        );
                      }
                    )}
                  </div>
                </div>

                {/* Space Optimization Controls */}
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 flex flex-col justify-between">
                  <div className="space-y-2">
                    <h2 className="text-base font-bold text-slate-900">توفير المساحة والتنظيف</h2>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      أزل جلسات الرفع غير المكتملة أو الملفات التي لم تُستخدم لتفريغ مساحة القرص فوراً.
                    </p>
                  </div>

                  <div className="space-y-3 pt-2">
                    {confirmCleanupMode === 'stale-chunks' ? (
                      <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 space-y-2">
                        <p className="text-xs text-amber-900 font-medium">
                          حذف جميع أجزاء الرفع المعلّقة ({sessions.length})؟
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleRunCleanup('stale-chunks')}
                            className="px-3 py-1.5 bg-amber-700 text-white text-xs font-semibold rounded-md cursor-pointer"
                          >
                            تأكيد الحذف
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmCleanupMode(null)}
                            className="px-3 py-1.5 text-xs text-slate-700 cursor-pointer"
                          >
                            إلغاء
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={!stats || stats.activeUploads === 0}
                        onClick={() => setConfirmCleanupMode('stale-chunks')}
                        className="w-full min-h-[40px] px-4 py-2 text-xs font-medium text-slate-800 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 border border-slate-200 rounded-lg text-right flex items-center justify-between cursor-pointer"
                      >
                        <span>تنظيف الأجزاء المؤقتة المعلّقة</span>
                        <span className="font-mono tabular-nums text-slate-500">
                          {stats ? formatBytes(stats.pendingChunkBytes) : '0 B'}
                        </span>
                      </button>
                    )}

                    {confirmCleanupMode === 'unused' ? (
                      <div className="p-3 rounded-lg bg-red-50 border border-red-200 space-y-2">
                        <p className="text-xs text-red-900 font-medium">
                          سيتم حذف جميع الملفات ذات عدد التحميلات 0 نهائياً. هل أنت متأكد؟
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleRunCleanup('unused')}
                            className="px-3 py-1.5 bg-red-600 text-white text-xs font-semibold rounded-md cursor-pointer"
                          >
                            نعم، احذف غير المستخدمة
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmCleanupMode(null)}
                            className="px-3 py-1.5 text-xs text-slate-700 cursor-pointer"
                          >
                            إلغاء
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={!files.some((f) => f.downloads === 0)}
                        onClick={() => setConfirmCleanupMode('unused')}
                        className="w-full min-h-[40px] px-4 py-2 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 disabled:opacity-50 border border-red-200 rounded-lg text-right flex items-center justify-between cursor-pointer"
                      >
                        <span>حذف الملفات غير المستخدمة (0 مشاهدة)</span>
                        <Trash2 className="w-4 h-4 shrink-0" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Recent Videos & Media */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">أحدث الفيديوهات والملفات المرفوعة</h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('library')}
                    className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                  >
                    عرض جميع الملفات
                  </button>
                </div>

                {files.length === 0 ? (
                  <div className="py-10 text-center border border-dashed border-slate-200 rounded-lg space-y-3">
                    <p className="text-sm text-slate-600">لا توجد ملفات أو فيديوهات مرفوعة بعد.</p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('upload')}
                      className="min-h-[40px] px-5 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      رفع أول فيديو أو ملف الآن
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
                    {files.slice(0, 5).map((file) => (
                      <div
                        key={file.id}
                        className="p-4 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0 overflow-hidden">
                            {file.mimeType.startsWith('image/') && !file.mimeType.includes('svg') ? (
                              <img
                                src={buildAccessUrl(file, authToken)}
                                alt={file.filename}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <CategoryIcon category={file.category} />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 truncate">{file.filename}</p>
                            <p className="text-xs text-slate-500 tabular-nums">
                              {getCategoryLabel(file.category)} · {formatBytes(file.size)} ·{' '}
                              {file.visibility === 'public' ? 'عام' : 'خاص'} · {formatDateTime(file.createdAt)}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setSelectedFile(file)}
                            className="min-h-[36px] px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <Play className="w-3.5 h-3.5" />
                            <span>تشغيل وتحكم</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopyDirectUrl(file)}
                            className="min-h-[36px] px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-medium rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            {copiedFileId === file.id ? (
                              <Check className="w-3.5 h-3.5 text-green-700" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>{copiedFileId === file.id ? 'نُسخ' : 'الرابط'}</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: MEDIA LIBRARY */}
          {activeTab === 'library' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">مكتبة الوسائط والفيديوهات المرفوعة</h2>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    إجمالي النتائج: {filteredFiles.length} ملف من أصل {files.length}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {selectedIds.length > 0 && (
                    confirmCleanupMode === 'bulk-ids' ? (
                      <div className="flex items-center gap-2 bg-red-50 border border-red-200 px-3 py-1.5 rounded-lg">
                        <span className="text-xs text-red-800">حذف {selectedIds.length} ملف؟</span>
                        <button
                          type="button"
                          onClick={() => handleRunCleanup('bulk-ids')}
                          className="px-2.5 py-1 bg-red-600 text-white text-xs font-semibold rounded cursor-pointer"
                        >
                          تأكيد
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmCleanupMode(null)}
                          className="px-2 py-1 text-xs text-slate-700 cursor-pointer"
                        >
                          إلغاء
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmCleanupMode('bulk-ids')}
                        className="min-h-[38px] px-3.5 py-1.5 bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف المحدد ({selectedIds.length})</span>
                      </button>
                    )
                  )}

                  <button
                    type="button"
                    onClick={() => setActiveTab('upload')}
                    className="min-h-[38px] px-4 py-1.5 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <UploadCloud className="w-4 h-4" />
                    <span>رفع جديد</span>
                  </button>
                </div>
              </div>

              {/* Filter & Search Bar */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="ابحث باسم الملف أو المعرف أو المالك..."
                    className="w-full min-h-[40px] pr-9 pl-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <select
                  value={visibilityFilter}
                  onChange={(e) => setVisibilityFilter(e.target.value as 'all' | FileVisibility)}
                  aria-label="تصفية الخصوصية"
                  className="min-h-[40px] px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800"
                >
                  <option value="all">جميع الصلاحيات</option>
                  <option value="public">عام (Public)</option>
                  <option value="private">خاص (Private)</option>
                </select>
              </div>

              {/* Segmented Category Tabs */}
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
                {CATEGORY_OPTIONS.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCategoryFilter(cat.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      categoryFilter === cat.id
                        ? 'bg-white text-slate-900 shadow-sm font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              {/* Data Table */}
              {loadingData && files.length === 0 ? (
                <div className="space-y-2">
                  {[1, 2, 3].map((row) => (
                    <div key={row} className="h-12 bg-slate-100 rounded-lg animate-pulse" />
                  ))}
                </div>
              ) : filteredFiles.length === 0 ? (
                <div className="py-12 text-center border border-dashed border-slate-200 rounded-lg space-y-3">
                  <p className="text-sm text-slate-600">
                    {files.length === 0
                      ? 'مساحة التخزين فارغة حالياً. ارفع أول فيديو أو ملف لتطبيق VYORA.'
                      : 'لا توجد ملفات مطابقة لبحثك.'}
                  </p>
                  {files.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('upload')}
                      className="min-h-[40px] px-5 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      رفع أول ملف
                    </button>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-right text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                      <tr>
                        <th className="py-3 px-3 w-10">
                          <input
                            type="checkbox"
                            aria-label="تحديد الكل"
                            checked={
                              filteredFiles.length > 0 &&
                              filteredFiles.every((f) => selectedIds.includes(f.id))
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedIds(filteredFiles.map((f) => f.id));
                              } else {
                                setSelectedIds([]);
                              }
                            }}
                          />
                        </th>
                        <th className="py-3 px-4 font-semibold">الملف</th>
                        <th className="py-3 px-4 font-semibold">التصنيف والحالة</th>
                        <th className="py-3 px-4 font-semibold">الحجم</th>
                        <th className="py-3 px-4 font-semibold">التشغيل</th>
                        <th className="py-3 px-4 font-semibold">التاريخ</th>
                        <th className="py-3 px-4 font-semibold">تحكم</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {filteredFiles.map((file) => {
                        const checked = selectedIds.includes(file.id);
                        return (
                          <tr key={file.id} className="hover:bg-slate-50">
                            <td className="py-3 px-3">
                              <input
                                type="checkbox"
                                aria-label={`تحديد ${file.filename}`}
                                checked={checked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedIds((prev) => [...prev, file.id]);
                                  } else {
                                    setSelectedIds((prev) => prev.filter((id) => id !== file.id));
                                  }
                                }}
                              />
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-3 max-w-xs">
                                <div className="w-9 h-9 rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0 overflow-hidden">
                                  {file.mimeType.startsWith('image/') && !file.mimeType.includes('svg') ? (
                                    <img
                                      src={buildAccessUrl(file, authToken)}
                                      alt={file.filename}
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <CategoryIcon category={file.category} />
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedFile(file)}
                                    className="text-sm font-semibold text-slate-900 hover:text-blue-700 truncate block text-right cursor-pointer"
                                  >
                                    {file.filename}
                                  </button>
                                  <div className="text-xs text-slate-500 font-mono truncate" dir="ltr">
                                    {file.ownerId} · {file.id}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                              {getCategoryLabel(file.category)} ·{' '}
                              <span
                                className={
                                  file.visibility === 'public' ? 'text-green-700 font-medium' : 'text-amber-700 font-medium'
                                }
                              >
                                {file.visibility === 'public' ? 'عام' : 'خاص'}
                              </span>
                            </td>
                            <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-800 whitespace-nowrap" dir="ltr">
                              {formatBytes(file.size)}
                            </td>
                            <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                              {file.downloads}
                            </td>
                            <td className="py-3 px-4 text-xs text-slate-500 whitespace-nowrap">
                              {formatDateTime(file.createdAt)}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedFile(file)}
                                  className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-md inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Play className="w-3 h-3" />
                                  <span>تشغيل</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleCopyDirectUrl(file)}
                                  className="px-2.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-medium rounded-md inline-flex items-center gap-1 cursor-pointer"
                                >
                                  {copiedFileId === file.id ? (
                                    <Check className="w-3 h-3 text-green-700" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                  <span>رابط</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: RESUMABLE UPLOADER */}
          {activeTab === 'upload' && (
            <ResumableUploader
              authToken={authToken}
              serverSessions={sessions}
              onUploadCompleted={() => {
                void fetchDashboardData(authToken);
              }}
              onSessionsChanged={() => {
                void fetchDashboardData(authToken);
              }}
            />
          )}

          {/* TAB 4: API INTEGRATION */}
          {activeTab === 'api' && (
            <ApiIntegrationPanel
              authToken={authToken}
              apiKeys={apiKeys}
              onKeysChanged={() => {
                void fetchDashboardData(authToken);
              }}
            />
          )}

          {/* TAB 5: FREE ARCHITECTURE & LIMITS */}
          {activeTab === 'architecture' && <FreeArchitecturePanel storageInfo={storageInfo} />}
        </main>
      </div>

      {/* Video / Media Control Modal */}
      {selectedFile && (
        <MediaPlayerModal
          file={selectedFile}
          authToken={authToken}
          onClose={() => setSelectedFile(null)}
          onUpdated={(updated) => {
            setSelectedFile(updated);
            setFiles((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
            void fetchDashboardData(authToken);
          }}
          onDeleted={(deletedId) => {
            setSelectedFile(null);
            setFiles((prev) => prev.filter((f) => f.id !== deletedId));
            void fetchDashboardData(authToken);
          }}
        />
      )}
    </div>
  );
}
