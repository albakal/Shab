import React, { useState } from 'react';
import { Eye, EyeOff, HardDrive, Lock, ShieldCheck } from 'lucide-react';
import type { AuthStatus } from '../types';

interface AuthGateProps {
  authStatus: AuthStatus;
  onAuthenticated: (token: string, email: string) => void;
}

export function AuthGate({ authStatus, onAuthenticated }: AuthGateProps) {
  const isSetupMode = !authStatus.initialized;
  const [email, setEmail] = useState(authStatus.adminEmail || 'mahmoudomran324@gmail.com');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isSetupMode && password !== confirmPassword) {
      setError('كلمتا المرور غير متطابقتين.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = isSetupMode ? '/api/auth/setup' : '/api/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = (await res.json()) as {
        token?: string;
        admin?: { email: string };
        error?: string;
      };
      if (!res.ok || !data.token || !data.admin) {
        setError(data.error || 'تعذر التحقق من البيانات.');
        return;
      }
      onAuthenticated(data.token, data.admin.email);
    } catch {
      setError('حدث خطأ في الاتصال بالخادم. حاول مرة أخرى.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center p-6">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-lg bg-blue-700 text-white flex items-center justify-center shrink-0">
            <HardDrive className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">VYORA Cloud Storage</h1>
            <p className="text-xs text-slate-500">
              {isSetupMode ? 'تفعيل حساب المدير لأول مرة' : 'بوابة إدارة التخزين السحابي والوسائط'}
            </p>
          </div>
        </div>

        {isSetupMode && (
          <div className="mb-6 p-4 rounded-lg bg-slate-50 border border-slate-200 text-sm text-slate-700 leading-relaxed">
            <div className="flex items-center gap-2 font-semibold text-slate-900 mb-1">
              <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
              <span>الإعداد الأمني الأولي</span>
            </div>
            <p className="text-xs text-slate-600">
              عيّن كلمة مرور لوحة التحكم الآن لتأمين خادم VYORA. يتم تشفير كلمة المرور على الخادم بواسطة{' '}
              <span className="font-mono">scrypt</span> ولن تُحفظ بصورة نصية.
            </p>
          </div>
        )}

        {!isSetupMode && authStatus.envConfigured && (
          <div className="mb-5 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
            {authStatus.envEmailInvalid ? (
              <span>
                تنبيه: قيمة <span className="font-mono">ADMIN_EMAIL</span> في إعدادات الأسرار (Secrets) لا تحتوي على بريد إلكتروني صحيح. يرجى تصحيحها إلى{' '}
                <span className="font-mono" dir="ltr">mahmoudomran324@gmail.com</span> أو حذف{' '}
                <span className="font-mono">ADMIN_PASSWORD</span> لإعادة تعيين كلمة المرور من هنا.
              </span>
            ) : (
              <span>
                يتم التحقق حالياً عبر <span className="font-mono">ADMIN_PASSWORD</span> المضبوط في إعدادات الأسرار (Secrets). لإعادة التعيين من الواجهة، احذف{' '}
                <span className="font-mono">ADMIN_PASSWORD</span> من الأسرار ثم أعد فتح الصفحة.
              </span>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="admin-email" className="block text-sm font-medium text-slate-700 mb-1.5">
              البريد الإلكتروني للإدارة
            </label>
            <input
              id="admin-email"
              type="email"
              dir="ltr"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 font-mono"
            />
          </div>

          <div>
            <label htmlFor="admin-password" className="block text-sm font-medium text-slate-700 mb-1.5">
              {isSetupMode ? 'كلمة المرور الجديدة (8 أحرف على الأقل)' : 'كلمة المرور'}
            </label>
            <div className="relative">
              <input
                id="admin-password"
                type={showPassword ? 'text' : 'password'}
                dir="ltr"
                required
                minLength={isSetupMode ? 8 : 1}
                autoComplete={isSetupMode ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full min-h-[42px] pl-10 pr-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 font-mono"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {isSetupMode && (
            <div>
              <label htmlFor="admin-confirm" className="block text-sm font-medium text-slate-700 mb-1.5">
                تأكيد كلمة المرور
              </label>
              <input
                id="admin-confirm"
                type={showPassword ? 'text' : 'password'}
                dir="ltr"
                required
                minLength={8}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 font-mono"
              />
            </div>
          )}

          {error && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[44px] px-4 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            <Lock className="w-4 h-4 shrink-0" />
            <span>{submitting ? 'جارٍ التحقق...' : isSetupMode ? 'تفعيل وحفظ كلمة المرور' : 'دخول إلى لوحة التحكم'}</span>
          </button>
        </form>

        <p className="mt-6 pt-4 border-t border-slate-200 text-xs text-slate-500 text-center">
          جلسات الدخول محمية برمز توقيع مؤقت في الذاكرة فقط ولا تُخزن في المتصفح.
        </p>
      </div>
    </div>
  );
}
