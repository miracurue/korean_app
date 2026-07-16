import { useState, useEffect, useCallback } from 'react';
import {
  Book,
  Search,
  Filter,
  ChevronLeft,
  ChevronRight,
  Plus,
  Check,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { DictionaryEntry, PaginatedResponse } from '../types/api';

const PARTS_OF_SPEECH = [
  'noun',
  'verb',
  'adjective',
  'adverb',
  'particle',
  'phrase',
  'pronoun',
  'number',
  'determiner',
  'suffix',
];

const PAGE_SIZE = 20;

export default function Dictionary() {
  const { user } = useAuth();

  // Filters
  const [search, setSearch] = useState('');
  const [topik, setTopik] = useState<string>('');
  const [pos, setPos] = useState<string>('');

  // Results
  const [entries, setEntries] = useState<DictionaryEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Track which words the current user already added (client-side feedback)
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set());
  const [addingId, setAddingId] = useState<string | null>(null);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const fetchEntries = useCallback(
    async (currentPage: number, q: string, topikVal: string, posVal: string) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (q.trim()) params.set('q', q.trim());
        params.set('page', String(currentPage));
        params.set('limit', String(PAGE_SIZE));
        if (topikVal) params.set('topik', topikVal);
        if (posVal) params.set('pos', posVal);

        const query = params.toString();
        const data = await apiFetch<PaginatedResponse<DictionaryEntry>>(
          `/dictionary${query ? `?${query}` : ''}`,
        );
        setEntries(data.items);
        setTotal(data.total);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Не удалось загрузить словарь');
        setEntries([]);
        setTotal(0);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  // Initial load
  useEffect(() => {
    // intentional: load the first page once on mount
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchEntries(1, '', '', '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounced search + filter change
  useEffect(() => {
    const timer = setTimeout(() => {
      setPage(1);
      fetchEntries(1, search, topik, pos);
    }, 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, topik, pos]);

  const handlePageChange = (newPage: number) => {
    const clamped = Math.min(Math.max(1, newPage), totalPages);
    setPage(clamped);
    fetchEntries(clamped, search, topik, pos);
  };

  const handleAdd = async (entry: DictionaryEntry) => {
    if (!user) return;
    setAddingId(entry.id);
    try {
      await apiFetch(`/vocabulary/${entry.id}`, { method: 'POST', body: { status: 'learning' } });
      setAddedIds((prev) => new Set(prev).add(entry.id));
    } catch {
      // Silently ignore — the word may already be in vocab (upsert on backend)
      setAddedIds((prev) => new Set(prev).add(entry.id));
    } finally {
      setAddingId(null);
    }
  };

  return (
    <div className="p-4 md:p-8 space-y-8 relative max-w-5xl mx-auto font-sans selection:bg-brand-cyan/20">
      {/* Header */}
      <div className="relative z-10">
        <h1 className="text-3xl font-bold text-slate-900 dark:text-white mb-2">
          Корейский словарь
        </h1>
        <p className="text-slate-500 dark:text-slate-400">
          {total > 0
            ? `${total.toLocaleString('ru-RU')} слов в базе`
            : 'Поиск по корейским словам и переводам'}
        </p>
      </div>

      {/* Search & Filters */}
      <div className="bg-white/60 dark:bg-slate-900/50 backdrop-blur-xl border border-white/40 dark:border-slate-800/50 rounded-2xl overflow-hidden shadow-sm relative z-10">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-4 items-center bg-slate-50/50 dark:bg-slate-700/20">
          <div className="relative w-full sm:flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
            <input
              type="text"
              placeholder="Поиск по корейскому слову..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-cyan/50 transition-all shadow-sm"
            />
          </div>
          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
            <select
              value={topik}
              onChange={(e) => setTopik(e.target.value)}
              className="px-3 py-2 bg-white/80 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-cyan/50 transition-all cursor-pointer"
            >
              <option value="">Все TOPIK</option>
              {[1, 2, 3, 4, 5, 6].map((lvl) => (
                <option key={lvl} value={String(lvl)}>
                  TOPIK {lvl}
                </option>
              ))}
            </select>
            <select
              value={pos}
              onChange={(e) => setPos(e.target.value)}
              className="px-3 py-2 bg-white/80 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-cyan/50 transition-all cursor-pointer"
            >
              <option value="">Все части речи</option>
              {PARTS_OF_SPEECH.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
        </div>

        {error && (
          <div className="flex items-start gap-2 m-4 p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-rose-600 dark:text-rose-400 text-sm">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {loading && (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="w-6 h-6 text-brand-cyan animate-spin" />
          </div>
        )}

        {/* Results table */}
        {!loading && !error && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[600px]">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-xs uppercase tracking-[--letter-spacing-wide]">
                  <th className="p-5 font-semibold w-1/5">Слово</th>
                  <th className="p-5 font-semibold w-2/5">Перевод</th>
                  <th className="p-5 font-semibold">Часть речи</th>
                  <th className="p-5 font-semibold">TOPIK</th>
                  <th className="p-5 font-semibold text-right">Действие</th>
                </tr>
              </thead>
              <tbody className="text-sm divide-y divide-slate-100 dark:divide-slate-800/50">
                {entries.length > 0 ? (
                  entries.map((entry) => (
                    <tr
                      key={entry.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors group"
                    >
                      <td className="p-5">
                        <div className="flex flex-col">
                          <span className="text-lg font-bold text-slate-900 dark:text-white font-korean">
                            {entry.base_word}
                          </span>
                          {entry.frequency_rank != null && (
                            <span className="text-xs font-mono text-brand-cyan/60">
                              #{entry.frequency_rank}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-5 text-slate-600 dark:text-slate-300 font-medium">
                        {entry.translations_ru?.length > 0 ? (
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-2">
                              <span className="text-slate-800 dark:text-white font-semibold">
                                {entry.translations_ru.join('; ')}
                              </span>
                              {entry.ru_source === 'krdict' ? (
                                <span
                                  title="Национальный институт корейского языка (한국어기초사전) — проверенный перевод"
                                  className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400"
                                >
                                  словарь
                                </span>
                              ) : entry.ru_source === 'ai' ? (
                                <span
                                  title="Автоматический перевод (не проверен человеком)"
                                  className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400"
                                >
                                  AI
                                </span>
                              ) : null}
                            </div>
                            {entry.definition_ru && (
                              <span className="text-xs text-slate-400 dark:text-slate-500">
                                {entry.definition_ru}
                              </span>
                            )}
                            {entry.translations?.length > 0 && (
                              <span className="text-xs text-slate-400 dark:text-slate-500 italic">
                                {entry.translations.join('; ')}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span>{entry.translations?.join('; ') || '—'}</span>
                        )}
                      </td>
                      <td className="p-5 text-slate-500 dark:text-slate-400">
                        {entry.part_of_speech ? (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-xs font-medium capitalize">
                            {entry.part_of_speech}
                          </span>
                        ) : (
                          <span className="text-slate-300 dark:text-slate-600">—</span>
                        )}
                      </td>
                      <td className="p-5">
                        {entry.topik_level != null ? (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-brand-cyan/10 text-brand-cyan text-xs font-bold">
                            {entry.topik_level}
                          </span>
                        ) : (
                          <span className="text-slate-300 dark:text-slate-600">—</span>
                        )}
                      </td>
                      <td className="p-5 text-right">
                        {user ? (
                          addedIds.has(entry.id) ? (
                            <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold text-emerald-500">
                              <Check className="w-3.5 h-3.5" /> Добавлено
                            </span>
                          ) : (
                            <button
                              onClick={() => handleAdd(entry)}
                              disabled={addingId === entry.id}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold bg-brand-cyan/10 text-brand-cyan hover:bg-brand-cyan hover:text-white transition-colors disabled:opacity-50"
                            >
                              {addingId === entry.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Plus className="w-3.5 h-3.5" />
                              )}
                              В словарь
                            </button>
                          )
                        ) : (
                          <span className="text-xs text-slate-400">Войдите, чтобы добавить</span>
                        )}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5} className="p-12 text-center text-slate-500 dark:text-slate-400">
                      <Book className="w-10 h-10 mx-auto mb-3 opacity-40" />
                      {search || topik || pos
                        ? 'Ничего не найдено. Попробуйте изменить запрос.'
                        : 'Словарь пуст.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {!loading && !error && entries.length > 0 && (
          <div className="flex items-center justify-between p-4 border-t border-slate-200 dark:border-slate-800">
            <span className="text-sm text-slate-500 dark:text-slate-400">
              Страница {page} из {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => handlePageChange(page - 1)}
                disabled={page <= 1}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-4 h-4" /> Назад
              </button>
              <button
                onClick={() => handlePageChange(page + 1)}
                disabled={page >= totalPages}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
              >
                Далее <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
