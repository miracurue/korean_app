/**
 * Shared TypeScript types for the REST API surface.
 *
 * These mirror the JSON contracts published by the backend (auth, dictionary,
 * vocabulary). See docs/API_CONTRACTS.md for the full reference.
 */

// ─── Auth ────────────────────────────────────────────────────────────────

export type UserRole = 'admin' | 'user';

/** The user shape exposed to the client (no password hash, ever). */
export interface User {
  id: string;
  email: string;
  role: UserRole;
}

/** Response from POST /api/auth/login and POST /api/auth/register. */
export interface AuthResponse {
  token: string;
  user: User;
}

/** Response from GET /api/auth/me. */
export interface MeResponse {
  user: User;
  vocabularyCount: number;
}

// ─── Dictionary (public, no auth) ────────────────────────────────────────

/** Provenance of translations_ru: krdict = official NIKL dictionary (human-translated), ai = unverified LLM pass. */
export type RuSource = 'krdict' | 'ai' | null;

export interface DictionaryEntry {
  id: string;
  base_word: string;
  translations: string[];
  translations_ru: string[];
  pronunciation: string | null;
  definition_ko: string | null;
  definition_ru: string | null;
  ru_source: RuSource;
  part_of_speech: string | null;
  topik_level: number | null;
  frequency_rank: number | null;
  source: string;
}

/** Query parameters accepted by GET /api/dictionary. */
export interface DictionaryQuery {
  q?: string;
  page?: number;
  limit?: number;
  topik?: number;
  pos?: string;
}

// ─── Vocabulary (auth required) ──────────────────────────────────────────

export type VocabStatus = 'learning' | 'known' | 'ignored';

export interface VocabularyItem {
  id: number; // user_vocabulary.id (used for PATCH/DELETE)
  dictionary_id: string;
  base_word: string;
  translations: string[];
  translations_ru: string[];
  part_of_speech: string | null;
  topik_level: number | null;
  frequency_rank: number | null;
  status: VocabStatus;
  next_review_date: string | null;
  updated_at: string;
}

/** Row shape returned by POST /api/vocabulary/:dictionaryId and PATCH /api/vocabulary/:id. */
export interface VocabRow {
  id: number;
  user_id: string;
  dictionary_id: string;
  status: VocabStatus;
  next_review_date: string | null;
  updated_at: string;
}

// ─── Generic helpers ─────────────────────────────────────────────────────

/** Paginated envelope returned by list endpoints (e.g. /api/dictionary). */
export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

/** Standard error envelope: { "error": "message", "details"?: "..." }. */
export interface ApiError {
  error: string;
  details?: string;
}

/** Thrown by apiFetch() whenever the server responds with !ok. */
export class ApiRequestError extends Error {
  public readonly status: number;
  public readonly details?: string;

  constructor(message: string, status: number, details?: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.details = details;
  }
}

// ─── Music / Tracks (public, no auth) ────────────────────────────────────
// GET /api/music, GET /api/music/:id. Audio files live on disk (served via /media).

/** A single music track. Returned by GET /api/music and GET /api/music/:id. */
export interface Track {
  id: number;
  title: string;
  artist: string | null;
  year: number | null;
  tags: string[];
  image: string | null;
  audioUrl: string;
  /** Path to the .lrc synced-lyrics file, or null when absent. */
  lrcUrl: string | null;
}

// ─── Poems (public, no auth) ──────────────────────────────────────────────
// GET /api/poems (metadata only), GET /api/poems/:id (full nested breakdown).

export interface PoemWord {
  text: string;
  baseForm?: string | null;
  particles?: string | null;
  translation: string | null;
  grammar?: string | null;
}

export interface PoemLine {
  id: number;
  translation: string | null;
  words: PoemWord[];
}

export interface PoemStanza {
  id: number;
  lines: PoemLine[];
}

/** Metadata shared by list and detail responses. */
export interface PoemBase {
  id: number;
  title: string | null;
  koreanTitle: string | null;
  author: string | null;
  tags: string[];
  hasAudio: boolean;
  image: string | null;
  artisticTranslation: string | null;
}

/** List item (GET /api/poems) — metadata only, no nested breakdown. */
export type PoemListItem = PoemBase;

/** Full poem (GET /api/poems/:id) — metadata + stanzas → lines → words. */
export interface Poem extends PoemBase {
  stanzas: PoemStanza[];
}

// ─── Quotes (public, no auth; likes are a stub in Phase 1) ────────────────
// GET /api/quotes, GET /api/quotes/:id, GET /api/quotes/:id/likes,
// POST /api/quotes/:id/like.

/** A single quote card. createdAt is a unix timestamp in ms. */
export interface Quote {
  id: string;
  originalCreatorId: string | null;
  currentOwnerId: string | null;
  isPublic: boolean;
  textKor: string;
  textRus: string | null;
  audioUrl?: string;
  bgImage?: string;
  source: string | null;
  likesCount: number;
  clonesCount: number;
  tags: string[];
  /** Unix timestamp (ms) — server converts the DB TIMESTAMPTZ. */
  createdAt: number;
}

/** Response from GET /api/quotes/:id/likes. */
export interface QuoteLikesResponse {
  likesCount: number;
  explicitLikes: number;
}

/** Response from POST /api/quotes/:id/like (toggles the like). */
export interface QuoteLikeToggleResponse {
  liked: boolean;
  likesCount: number;
}

// ─── Content list envelopes ───────────────────────────────────────────────
// Music is paginated (page + limit); poems & quotes return { items, total } only.

// ============================================================
// Admin — User Management
// ============================================================

/** User shape returned by admin endpoints (includes ban status & metadata). */
export interface AdminUser {
  id: string;
  email: string;
  role: UserRole;
  isBanned: boolean;
  createdAt: string;
}

/** Admin user with vocabulary count (from GET /api/admin/users list). */
export interface AdminUserWithVocab extends AdminUser {
  vocabularyCount: number;
}

/** Response from GET /api/admin/users. */
export interface AdminUsersResponse {
  items: AdminUserWithVocab[];
}

/** Response from PATCH /api/admin/users/:id/role and /ban. */
export interface AdminUserUpdateResponse {
  user: AdminUser;
}

/** Response from DELETE /api/admin/users/:id. */
export interface AdminUserDeleteResponse {
  success: boolean;
  deleted: { id: string; email: string };
}

export type MusicListResponse = PaginatedResponse<Track>;

export interface PoemListResponse {
  items: PoemListItem[];
  total: number;
}

export interface QuoteListResponse {
  items: Quote[];
  total: number;
}
