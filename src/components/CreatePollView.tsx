import { useState, type FormEvent } from 'react';
import { AlertCircle, Image as ImageIcon, Lock, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AuthUser, PollItem } from '../types/coinpoll';

interface CreatePollViewProps {
  currentUser: AuthUser;
  onCreated: (poll: PollItem) => void;
}

const CATEGORIES = [
  'Food',
  'Gaming',
  'Technology',
  'Sports',
  'Entertainment',
  'Lifestyle',
  'Music',
  'General',
];

const DURATION_PRESETS = [
  { label: '1 Hour', minutes: 60 },
  { label: '6 Hours', minutes: 360 },
  { label: '24 Hours', minutes: 1440 },
  { label: '3 Days', minutes: 4320 },
  { label: '7 Days', minutes: 10080 },
];

const COVER_PRESETS = [
  { label: 'None', url: '' },
  { label: 'Food & Dining', url: '/src/assets/images/poll_food_gourmet_1796582548642.jpg' },
  { label: 'Gaming Arena', url: '/src/assets/images/poll_gaming_arena_1796582549574.jpg' },
  { label: 'Tech Hardware', url: '/src/assets/images/poll_tech_hardware_1796582550327.jpg' },
  { label: 'Music Studio', url: '/src/assets/images/poll_music_studio_1796582550413.jpg' },
];

export function CreatePollView({ currentUser, onCreated }: CreatePollViewProps) {
  const [question, setQuestion] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Food');
  const [imageUrl, setImageUrl] = useState('');
  const [options, setOptions] = useState(['Yes', 'No']);
  const [durationMinutes, setDurationMinutes] = useState<number>(1440);
  const [customCloseDate, setCustomCloseDate] = useState('');
  const [useCustomDate, setUseCustomDate] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!currentUser.emailVerified) {
    return (
      <div className="max-w-2xl mx-auto bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center">
        <Lock className="w-10 h-10 text-amber-400 mx-auto mb-3" />
        <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          Email Verification Required
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-2">
          Verify your email address using the banner above before creating polls on CoinPoll.
        </p>
      </div>
    );
  }

  function addOption() {
    if (options.length < 8) {
      setOptions([...options, '']);
    }
  }

  function removeOption(idx: number) {
    if (options.length > 2) {
      setOptions(options.filter((_, i) => i !== idx));
    }
  }

  function updateOption(idx: number, val: string) {
    setOptions(options.map((o, i) => (i === idx ? val : o)));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const cleanedOptions = options.map((o) => o.trim()).filter(Boolean);
    if (cleanedOptions.length < 2) {
      setError('Please provide at least two answer options.');
      return;
    }

    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        question,
        description,
        category,
        imageUrl,
        options: cleanedOptions,
      };
      if (useCustomDate) {
        const parsedClose = customCloseDate ? new Date(customCloseDate) : null;
        if (!parsedClose || Number.isNaN(parsedClose.getTime())) {
          setError('Please pick a valid closing date and time.');
          setSubmitting(false);
          return;
        }
        if (parsedClose.getTime() <= Date.now() + 90_000) {
          setError('Closing time must be at least 2 minutes in the future.');
          setSubmitting(false);
          return;
        }
        payload.closesAt = parsedClose.toISOString();
      } else {
        payload.durationMinutes = durationMinutes;
      }

      const data = await apiFetch<{ poll: PollItem }>('/api/polls', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onCreated(data.poll);
    } catch (err: any) {
      setError(err.message || 'Unable to create poll.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-3xl mx-auto">
      <div className="mb-6">
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
          Create a Poll
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Ask a clear question, pick a category, and let the community stake coins on the outcome.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6"
      >
        {error && (
          <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-500 text-sm">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-2">
            Poll Question
          </label>
          <input
            type="text"
            required
            minLength={5}
            maxLength={220}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g. Is KFC better than McDonald's?"
            className="w-full px-4 py-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-2">
            Description (Optional)
          </label>
          <textarea
            rows={3}
            maxLength={1000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Add context or criteria for how voters should evaluate the options..."
            className="w-full px-4 py-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
          />
        </div>

        <div className="grid sm:grid-cols-2 gap-6">
          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-2">
              Category
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-4 py-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-2">
              Poll Duration / Closing Date
            </label>
            <div className="flex flex-wrap gap-1.5">
              {DURATION_PRESETS.map((d) => (
                <button
                  key={d.minutes}
                  type="button"
                  onClick={() => {
                    setUseCustomDate(false);
                    setDurationMinutes(d.minutes);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                    !useCustomDate && durationMinutes === d.minutes
                      ? 'bg-[#8B5CF6] text-white'
                      : 'bg-slate-100 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {d.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setUseCustomDate(true)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                  useCustomDate
                    ? 'bg-[#8B5CF6] text-white'
                    : 'bg-slate-100 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                Custom
              </button>
            </div>
            {useCustomDate && (
              <input
                type="datetime-local"
                required
                min={new Date(Date.now() + 2 * 60_000 - new Date().getTimezoneOffset() * 60_000)
                  .toISOString()
                  .slice(0, 16)}
                value={customCloseDate}
                onChange={(e) => setCustomCloseDate(e.target.value)}
                className="mt-2.5 w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
              />
            )}
          </div>
        </div>

        {/* Cover Image */}
        <div>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-2">
            Cover Image (Optional)
          </label>
          <div className="flex flex-wrap gap-2 mb-3">
            {COVER_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => setImageUrl(preset.url)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                  imageUrl === preset.url
                    ? 'bg-[#3B82F6] text-white'
                    : 'bg-slate-100 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="relative">
            <ImageIcon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="Or paste an image URL (https://...)"
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
            />
          </div>
        </div>

        {/* Answer Options */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="text-sm font-medium text-slate-700 dark:text-slate-200">
              Answer Options (min. 2)
            </label>
            {options.length < 8 && (
              <button
                type="button"
                onClick={addOption}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#8B5CF6] hover:underline cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Option
              </button>
            )}
          </div>
          <div className="space-y-2.5">
            {options.map((opt, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={opt}
                  onChange={(e) => updateOption(idx, e.target.value)}
                  placeholder={`Option ${idx + 1}`}
                  className="flex-1 px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
                />
                {options.length > 2 && (
                  <button
                    type="button"
                    onClick={() => removeOption(idx)}
                    className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-400 hover:text-red-500 cursor-pointer"
                    aria-label="Remove option"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="pt-2 flex justify-end">
          <button
            type="submit"
            disabled={submitting}
            className="px-6 py-3 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm disabled:opacity-50 transition-colors cursor-pointer"
          >
            {submitting ? 'Publishing Poll...' : 'Publish Poll'}
          </button>
        </div>
      </form>
    </div>
  );
}
