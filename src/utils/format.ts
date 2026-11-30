import type { MediaCategory, MediaFileRecord } from '../types';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, exp);
  return `${value.toFixed(exp === 0 ? 0 : 2)} ${units[exp]}`;
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('ar-EG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function getCategoryLabel(category: MediaCategory): string {
  switch (category) {
    case 'video':
      return 'فيديو';
    case 'image':
      return 'صورة';
    case 'audio':
      return 'ملف صوتي';
    case 'avatar':
      return 'صورة حساب';
    case 'post':
      return 'منشور';
    case 'document':
      return 'مستند / ملف';
  }
}

export function buildAccessUrl(file: MediaFileRecord, authToken: string | null): string {
  if (file.visibility === 'private' && authToken) {
    return `${file.directPath}?token=${encodeURIComponent(authToken)}`;
  }
  return file.directPath;
}
