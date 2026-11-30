export type MediaCategory = 'video' | 'image' | 'audio' | 'avatar' | 'post' | 'document';
export type FileVisibility = 'public' | 'private';

export interface MediaFileRecord {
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

export interface UploadSessionRecord {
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

export interface ApiKeyInfo {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  requestsCount: number;
}

export interface StorageStats {
  totalFiles: number;
  usedBytes: number;
  pendingChunkBytes: number;
  remainingBytes: number;
  effectiveQuotaBytes: number;
  diskTotalBytes: number;
  diskFreeBytes: number;
  activeUploads: number;
  totalApiKeys: number;
  totalBytesServed: number;
  totalApiRequests: number;
  byCategory: Record<MediaCategory, { count: number; bytes: number }>;
}

export interface CloudComparisonItem {
  provider: string;
  freeSpace: string;
  maxFileSize: string;
  bandwidth: string;
  apiSupport: string;
  notes: string;
}

export interface StorageInfoResponse {
  engineName: string;
  costModel: string;
  actualFreeCapacityBytes: number;
  diskTotalBytes: number;
  diskFreeBytes: number;
  limits: {
    maxSingleFileBytes: number;
    defaultChunkBytes: number;
    maxChunkBytes: number;
    bandwidthLimit: string;
    supportedCategories: MediaCategory[];
    resumableProtocol: string;
    streamingProtocol: string;
  };
  honestCloudComparison: CloudComparisonItem[];
}

export interface AuthStatus {
  initialized: boolean;
  envConfigured: boolean;
  envEmailInvalid?: boolean;
  adminEmail: string;
}
