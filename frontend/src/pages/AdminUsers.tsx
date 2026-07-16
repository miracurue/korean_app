import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../lib/auth';
import { apiFetch } from '../lib/api';
import { ApiRequestError } from '../types/api';
import type { AdminUserWithVocab, AdminUsersResponse } from '../types/api';
import {
  ShieldCheck,
  ShieldAlert,
  Ban,
  CheckCircle,
  Trash2,
  RefreshCw,
  Mail,
  Book,
} from 'lucide-react';
import { cn } from '../lib/utils';

export default function AdminUsers() {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState<AdminUserWithVocab[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<AdminUsersResponse>('/admin/users');
      setUsers(data.items);
    } catch (err) {
      const msg =
        err instanceof ApiRequestError ? err.message : 'Не удалось загрузить пользователей';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // intentional: load the user list once on mount
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchUsers();
  }, [fetchUsers]);

  const handleRoleToggle = async (userId: string, currentRole: 'admin' | 'user') => {
    const newRole = currentRole === 'admin' ? 'user' : 'admin';
    setActionLoading(`role-${userId}`);
    try {
      await apiFetch(`/admin/users/${userId}/role`, {
        method: 'PATCH',
        body: { role: newRole },
      });
      await fetchUsers();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Ошибка смены роли');
    } finally {
      setActionLoading(null);
    }
  };

  const handleBanToggle = async (userId: string, isBanned: boolean) => {
    setActionLoading(`ban-${userId}`);
    try {
      await apiFetch(`/admin/users/${userId}/ban`, {
        method: 'PATCH',
        body: { isBanned: !isBanned },
      });
      await fetchUsers();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Ошибка бана');
    } finally {
      setActionLoading(null);
    }
  };

  const handleDelete = async (userId: string, email: string) => {
    if (!confirm(`Удалить пользователя ${email}? Это действие необратимо.`)) return;
    setActionLoading(`delete-${userId}`);
    try {
      await apiFetch(`/admin/users/${userId}`, { method: 'DELETE' });
      await fetchUsers();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Ошибка удаления');
    } finally {
      setActionLoading(null);
    }
  };

  return (
    <div className="p-8 max-w-6xl mx-auto">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-text-main-dark">
            Управление пользователями
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Роли, баны и удаление аккаунтов
          </p>
        </div>
        <button
          onClick={fetchUsers}
          disabled={loading}
          className="p-2.5 rounded-xl bg-white dark:bg-card-dark/80 border border-slate-200 dark:border-border-dark text-slate-500 hover:text-brand-cyan transition-colors disabled:opacity-50"
          title="Обновить"
        >
          <RefreshCw className={cn('w-5 h-5', loading && 'animate-spin')} />
        </button>
      </div>

      {error && (
        <div className="mb-6 p-4 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 text-sm">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <div className="w-8 h-8 rounded-full border-2 border-slate-200 dark:border-slate-700 border-t-brand-cyan animate-spin" />
        </div>
      ) : (
        <div className="bg-white dark:bg-card-dark/40 rounded-2xl border border-slate-200 dark:border-border-dark overflow-hidden">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200 dark:border-border-dark text-left text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="px-6 py-4 font-semibold">Email</th>
                <th className="px-6 py-4 font-semibold">Роль</th>
                <th className="px-6 py-4 font-semibold">Статус</th>
                <th className="px-6 py-4 font-semibold">Словарь</th>
                <th className="px-6 py-4 font-semibold text-right">Действия</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const isSelf = u.id === currentUser?.id;
                const roleLoading = actionLoading === `role-${u.id}`;
                const banLoading = actionLoading === `ban-${u.id}`;
                const deleteLoading = actionLoading === `delete-${u.id}`;

                return (
                  <tr
                    key={u.id}
                    className="border-b border-slate-100 dark:border-border-dark/50 last:border-0 hover:bg-slate-50 dark:hover:bg-card-dark/20 transition-colors"
                  >
                    {/* Email */}
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-gradient-to-br from-brand-cyan to-brand-pink flex items-center justify-center text-white text-sm font-bold shrink-0">
                          {u.email[0]?.toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-text-main-dark truncate">
                            {u.email}
                          </p>
                          {isSelf && (
                            <span className="text-xs text-brand-cyan font-medium">это вы</span>
                          )}
                        </div>
                      </div>
                    </td>

                    {/* Role */}
                    <td className="px-6 py-4">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold',
                          u.role === 'admin'
                            ? 'bg-brand-cyan/10 text-brand-cyan'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400',
                        )}
                      >
                        {u.role === 'admin' ? (
                          <ShieldCheck className="w-3.5 h-3.5" />
                        ) : (
                          <ShieldAlert className="w-3.5 h-3.5" />
                        )}
                        {u.role === 'admin' ? 'Админ' : 'Юзер'}
                      </span>
                    </td>

                    {/* Ban status */}
                    <td className="px-6 py-4">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold',
                          u.isBanned
                            ? 'bg-rose-500/10 text-rose-500'
                            : 'bg-emerald-500/10 text-emerald-500',
                        )}
                      >
                        {u.isBanned ? (
                          <Ban className="w-3.5 h-3.5" />
                        ) : (
                          <CheckCircle className="w-3.5 h-3.5" />
                        )}
                        {u.isBanned ? 'Забанен' : 'Активен'}
                      </span>
                    </td>

                    {/* Vocabulary count */}
                    <td className="px-6 py-4">
                      <span className="inline-flex items-center gap-1.5 text-sm text-slate-600 dark:text-slate-400">
                        <Book className="w-4 h-4" />
                        {u.vocabularyCount}
                      </span>
                    </td>

                    {/* Actions */}
                    <td className="px-6 py-4">
                      <div className="flex items-center justify-end gap-2">
                        {/* Toggle role */}
                        <button
                          onClick={() => handleRoleToggle(u.id, u.role)}
                          disabled={isSelf || roleLoading}
                          className="p-2 rounded-lg text-slate-400 hover:text-brand-cyan hover:bg-brand-cyan/10 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                          title={
                            isSelf
                              ? 'Нельзя менять свою роль'
                              : u.role === 'admin'
                                ? 'Снять админа'
                                : 'Сделать админом'
                          }
                        >
                          {roleLoading ? (
                            <RefreshCw className="w-4 h-4 animate-spin" />
                          ) : (
                            <ShieldCheck className="w-4 h-4" />
                          )}
                        </button>

                        {/* Toggle ban */}
                        <button
                          onClick={() => handleBanToggle(u.id, u.isBanned)}
                          disabled={isSelf || banLoading}
                          className={cn(
                            'p-2 rounded-lg transition-colors disabled:opacity-30 disabled:cursor-not-allowed',
                            u.isBanned
                              ? 'text-emerald-500 hover:bg-emerald-500/10'
                              : 'text-slate-400 hover:text-rose-500 hover:bg-rose-500/10',
                          )}
                          title={
                            isSelf ? 'Нельзя забанить себя' : u.isBanned ? 'Разбанить' : 'Забанить'
                          }
                        >
                          {banLoading ? (
                            <RefreshCw className="w-4 h-4 animate-spin" />
                          ) : (
                            <Ban className="w-4 h-4" />
                          )}
                        </button>

                        {/* Delete */}
                        <button
                          onClick={() => handleDelete(u.id, u.email)}
                          disabled={isSelf || deleteLoading}
                          className="p-2 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                          title={isSelf ? 'Нельзя удалить себя' : 'Удалить аккаунт'}
                        >
                          {deleteLoading ? (
                            <RefreshCw className="w-4 h-4 animate-spin" />
                          ) : (
                            <Trash2 className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {users.length === 0 && (
            <div className="py-20 text-center">
              <Mail className="w-12 h-12 mx-auto text-slate-300 dark:text-slate-700 mb-4" />
              <p className="text-slate-500 dark:text-slate-400">
                Нет зарегистрированных пользователей
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
