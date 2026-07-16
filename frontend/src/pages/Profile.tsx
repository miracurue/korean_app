import { ElementType, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  BookOpen,
  CheckCircle,
  Clock,
  Mail,
  Shield,
  CalendarClock,
  ArrowLeft,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { apiFetch } from '../lib/api';
import type { VocabularyItem, VocabStatus } from '../types/api';
import { cn } from '../lib/utils';

const STATUS_LABELS: Record<VocabStatus, string> = {
  learning: 'Учу',
  known: 'Изучено',
  ignored: 'Пропущено',
};

const STATUS_COLORS: Record<VocabStatus, string> = {
  learning: 'bg-amber-100 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400',
  known: 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400',
  ignored: 'bg-slate-100 dark:bg-slate-700/40 text-slate-500 dark:text-slate-400',
};

/** Renders one row in the stats section */
function StatBadge({
  icon: Icon,
  label,
  value,
}: {
  icon: ElementType;
  label: string;
  value: number | string;
}) {
  return (
    <div className="flex flex-col items-center gap-1 bg-white/60 dark:bg-slate-800/50 border border-white/40 dark:border-slate-700/50 rounded-2xl px-6 py-4 shadow-sm">
      <Icon className="w-5 h-5 text-brand-cyan mb-0.5" />
      <span className="text-2xl font-bold text-slate-900 dark:text-white">{value}</span>
      <span className="text-xs text-slate-500 dark:text-slate-400">{label}</span>
    </div>
  );
}

export default function Profile() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();

  const [vocab, setVocab] = useState<VocabularyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadVocab = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ items: VocabularyItem[] }>('/vocabulary');
      setVocab(data.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить словарь');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!user) return;
    // intentional: load the user's vocabulary once the user is known
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadVocab();
  }, [user]);

  // Auth bootstrap in flight
  if (authLoading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="w-8 h-8 rounded-full border-2 border-slate-200 dark:border-slate-700 border-t-brand-cyan animate-spin" />
      </div>
    );
  }

  // Not logged in
  if (!user) {
    return (
      <div className="p-8 flex flex-col items-center justify-center min-h-[60vh] text-center relative max-w-3xl mx-auto">
        <div className="w-16 h-16 rounded-2xl bg-brand-cyan/10 flex items-center justify-center mb-4">
          <BookOpen className="w-8 h-8 text-brand-cyan" />
        </div>
        <h2 className="text-2xl font-bold text-slate-900 dark:text-white mb-2">
          Войдите в аккаунт
        </h2>
        <p className="text-slate-500 dark:text-slate-400 mb-6">
          Личный словарь и прогресс доступны после входа.
        </p>
        <button
          onClick={() => navigate('/login')}
          className="px-6 py-3 rounded-xl bg-brand-cyan text-white text-sm font-bold hover:bg-brand-cyan/90 transition-colors"
        >
          Войти
        </button>
      </div>
    );
  }

  // Derived stats
  const learningWords = vocab.filter((v) => v.status === 'learning');
  const knownWords = vocab.filter((v) => v.status === 'known');
  const dueForReview = vocab.filter(
    (v) => v.next_review_date && new Date(v.next_review_date) <= new Date(),
  );

  // Avatar initials from email
  const initials = user.email.slice(0, 2).toUpperCase();

  return (
    <div className="p-8 space-y-8 relative max-w-3xl mx-auto">
      {/* Ambient blobs */}
      <div className="absolute top-10 right-10 w-64 h-64 bg-transparent dark:bg-brand-cyan/10 rounded-full blur-3xl pointer-events-none" />

      {/* Back link */}
      <Link
        to="/"
        className="inline-flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400 hover:text-brand-cyan transition-colors group relative z-10"
      >
        <ArrowLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
        На главную
      </Link>

      {/* Profile card */}
      <div className="bg-white/60 dark:bg-slate-900/50 backdrop-blur-xl border border-white/40 dark:border-slate-800/50 rounded-2xl p-8 shadow-sm relative z-10">
        <div className="flex flex-col sm:flex-row gap-6 items-start sm:items-center">
          <div className="w-20 h-20 rounded-2xl flex items-center justify-center text-2xl font-black text-white bg-gradient-to-br from-brand-cyan to-brand-pink border-2 border-white dark:border-slate-700 shadow-lg shrink-0">
            {initials}
          </div>
          <div className="flex-1 min-w-0">
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white truncate">
              {user.email}
            </h1>
            <div className="flex flex-wrap items-center gap-2 mt-2">
              <span
                className={cn(
                  'flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium',
                  user.role === 'admin'
                    ? 'bg-brand-pink/10 text-brand-pink border border-brand-pink/20'
                    : 'bg-brand-cyan/10 text-brand-cyan border border-brand-cyan/20',
                )}
              >
                {user.role === 'admin' ? (
                  <Shield className="w-3 h-3" />
                ) : (
                  <BookOpen className="w-3 h-3" />
                )}
                {user.role === 'admin' ? 'Администратор' : 'Пользователь'}
              </span>
              <span className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                <Mail className="w-3 h-3" /> ID: {user.id.slice(0, 8)}…
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Karma stats */}
      <div className="grid grid-cols-3 gap-4 relative z-10">
        <StatBadge icon={BookOpen} label="Всего слов" value={vocab.length} />
        <StatBadge icon={Clock} label="Учу сейчас" value={learningWords.length} />
        <StatBadge icon={CheckCircle} label="Изучено" value={knownWords.length} />
      </div>

      {/* SRS review banner */}
      {dueForReview.length > 0 && (
        <div className="flex items-center gap-3 p-4 rounded-2xl bg-brand-gold/10 border border-brand-gold/20 relative z-10">
          <CalendarClock className="w-5 h-5 text-brand-gold shrink-0" />
          <p className="text-sm text-slate-700 dark:text-slate-300">
            <span className="font-bold text-brand-gold">{dueForReview.length}</span> слов ждут
            повторения сегодня.
          </p>
        </div>
      )}

      {/* Refresh + error */}
      <div className="flex items-center justify-between relative z-10">
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">Личный словарь</h2>
        <button
          onClick={loadVocab}
          disabled={loading}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-brand-cyan hover:bg-brand-cyan/10 transition-colors disabled:opacity-50"
        >
          <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
          Обновить
        </button>
      </div>

      {/* Error state */}
      {error && (
        <div className="flex items-start gap-2 p-4 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-rose-600 dark:text-rose-400 text-sm relative z-10">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Loading state */}
      {loading && (
        <div className="flex items-center justify-center py-12 relative z-10">
          <div className="w-8 h-8 rounded-full border-2 border-slate-200 dark:border-slate-700 border-t-brand-cyan animate-spin" />
        </div>
      )}

      {/* Vocabulary list */}
      {!loading && !error && (
        <div className="relative z-10 space-y-3">
          {vocab.length === 0 ? (
            <div className="text-center py-12 text-slate-400 dark:text-slate-600">
              <BookOpen className="w-12 h-12 mx-auto mb-3 opacity-50" />
              <p>Ваш словарь пока пуст.</p>
              <p className="text-sm mt-1">
                Добавляйте слова из{' '}
                <Link to="/dictionary" className="text-brand-cyan hover:underline">
                  словаря
                </Link>{' '}
                или при просмотре контента.
              </p>
            </div>
          ) : (
            vocab.map((item) => (
              <div
                key={item.id}
                className="bg-white/60 dark:bg-slate-900/50 backdrop-blur-xl border border-white/40 dark:border-slate-800/50 rounded-2xl p-5 shadow-sm hover:border-brand-cyan/20 transition-all"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-3 mb-1">
                      <span className="text-lg font-bold text-slate-900 dark:text-white font-korean">
                        {item.base_word}
                      </span>
                      {item.part_of_speech && (
                        <span className="text-xs text-slate-400">{item.part_of_speech}</span>
                      )}
                    </div>
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                      {item.translations.join('; ')}
                    </p>
                    {item.next_review_date && (
                      <p className="text-xs text-slate-400 mt-2 flex items-center gap-1">
                        <CalendarClock className="w-3 h-3" />
                        Повторение: {new Date(item.next_review_date).toLocaleDateString('ru-RU')}
                      </p>
                    )}
                  </div>
                  <span
                    className={cn(
                      'shrink-0 px-2.5 py-1 rounded-full text-xs font-medium',
                      STATUS_COLORS[item.status],
                    )}
                  >
                    {STATUS_LABELS[item.status]}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
