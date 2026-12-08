import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../lib/api';

interface CaptchaChallengeProps {
  refreshSignal?: number;
  onChange: (token: string, answer: string) => void;
}

export function CaptchaChallenge({ refreshSignal = 0, onChange }: CaptchaChallengeProps) {
  const [captchaToken, setCaptchaToken] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState('');
  const [answer, setAnswer] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadChallenge = useCallback(async () => {
    setLoading(true);
    setError(null);
    setAnswer('');
    try {
      const data = await apiFetch<{ captchaToken: string; imageDataUrl: string }>(
        '/api/auth/captcha',
      );
      setCaptchaToken(data.captchaToken);
      setImageDataUrl(data.imageDataUrl);
      onChange(data.captchaToken, '');
    } catch {
      setError('Unable to load security check. Click refresh.');
    } finally {
      setLoading(false);
    }
  }, [onChange]);

  useEffect(() => {
    loadChallenge();
  }, [loadChallenge, refreshSignal]);

  return (
    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
          <ShieldCheck className="w-3.5 h-3.5 text-[#8B5CF6]" />
          Security Check (CAPTCHA)
        </span>
        <button
          type="button"
          onClick={loadChallenge}
          disabled={loading}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#3B82F6] hover:underline disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          New code
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {imageDataUrl ? (
          <img
            src={imageDataUrl}
            alt="CAPTCHA security code"
            className="h-[58px] w-[182px] rounded-lg border border-slate-700/60 select-none shrink-0 bg-[#0F131D]"
          />
        ) : (
          <div className="h-[58px] w-[182px] rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse shrink-0" />
        )}

        <input
          type="text"
          required
          maxLength={8}
          autoComplete="off"
          spellCheck={false}
          value={answer}
          onChange={(e) => {
            const val = e.target.value.toUpperCase();
            setAnswer(val);
            onChange(captchaToken, val);
          }}
          placeholder="Enter 5-char code"
          aria-label="CAPTCHA verification code"
          className="flex-1 min-w-[140px] px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-sm font-mono font-bold tracking-widest uppercase focus:outline-none focus:border-[#8B5CF6]"
        />
      </div>

      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
}
