import React from 'react';
import { AlertCircle, CheckCircle2, Server } from 'lucide-react';
import type { StorageInfoResponse } from '../types';
import { formatBytes } from '../utils/format';

interface FreeArchitecturePanelProps {
  storageInfo: StorageInfoResponse | null;
}

export function FreeArchitecturePanel({ storageInfo }: FreeArchitecturePanelProps) {
  if (!storageInfo) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
        جارٍ تحميل المواصفات الفنية الفعلية...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Active System Specs */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 flex items-center justify-center shrink-0">
            <Server className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900">المواصفات الفعلية للنظام المُفعّل لتطبيق VYORA</h2>
            <p className="text-sm text-slate-600 mt-0.5">{storageInfo.engineName}</p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
            <div className="text-xs text-slate-500">نموذج التكلفة</div>
            <div className="text-sm font-bold text-green-700 mt-1 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>مجاني 100%</span>
            </div>
            <div className="text-xs text-slate-600 mt-1">{storageInfo.costModel}</div>
          </div>

          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
            <div className="text-xs text-slate-500">المساحة الفعلية المتاحة الآن</div>
            <div className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-1" dir="ltr">
              {formatBytes(storageInfo.actualFreeCapacityBytes)}
            </div>
            <div className="text-xs text-slate-600 mt-1 tabular-nums">
              الحر على القرص: {formatBytes(storageInfo.diskFreeBytes)} من إجمالي{' '}
              {formatBytes(storageInfo.diskTotalBytes)}
            </div>
          </div>

          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
            <div className="text-xs text-slate-500">الحد الأقصى لحجم الملف</div>
            <div className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-1" dir="ltr">
              {formatBytes(storageInfo.limits.maxSingleFileBytes)}
            </div>
            <div className="text-xs text-slate-600 mt-1">
              تقسيم تلقائي {formatBytes(storageInfo.limits.defaultChunkBytes)} مع استكمال الرفع
            </div>
          </div>

          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
            <div className="text-xs text-slate-500">نقل البيانات والبث (Bandwidth)</div>
            <div className="text-sm font-bold text-slate-900 mt-1">غير محدود محلياً</div>
            <div className="text-xs text-slate-600 mt-1">{storageInfo.limits.streamingProtocol}</div>
          </div>
        </div>
      </div>

      {/* Honest 1TB & External Free Cloud Comparison */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-start gap-2.5 p-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
          <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="text-xs leading-relaxed">
            <p className="font-bold text-sm mb-1">توضيح شفاف حول مساحة 1 تيرابايت (1 TB) المجانية:</p>
            <p>
              لا توجد حالياً خدمة سحابية موثوقة تمنح 1 TB مجاني بالكامل مع API رسمي وبث فيديو مباشر بدون رسوم أو بطاقة ائتمان. لذلك يعتمد نظام VYORA هنا على محرك تخزين ذاتي يعمل مباشرة على مساحة الخادم الحالية دون أي اشتراكات، مع إظهار مقارنة صادقة للبدائل المجانية الخارجية أدناه قبل ربط أي خدمة خارجية.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-right text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="py-3 px-4 font-semibold">الخدمة</th>
                <th className="py-3 px-4 font-semibold">المساحة المجانية الفعلية</th>
                <th className="py-3 px-4 font-semibold">حد حجم الملف</th>
                <th className="py-3 px-4 font-semibold">حد نقل البيانات</th>
                <th className="py-3 px-4 font-semibold">الملاحظات الفنية</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {storageInfo.honestCloudComparison.map((item) => (
                <tr key={item.provider} className="hover:bg-slate-50">
                  <td className="py-3.5 px-4 font-bold text-slate-900">{item.provider}</td>
                  <td className="py-3.5 px-4 text-slate-700">{item.freeSpace}</td>
                  <td className="py-3.5 px-4 text-slate-700">{item.maxFileSize}</td>
                  <td className="py-3.5 px-4 text-slate-700">{item.bandwidth}</td>
                  <td className="py-3.5 px-4 text-slate-600 leading-relaxed">{item.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
