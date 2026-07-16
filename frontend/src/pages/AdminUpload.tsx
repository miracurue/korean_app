import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import {
  FileVideo,
  FileText,
  Languages,
  Save,
  Upload,
  Loader2,
  CheckCircle,
  AlertCircle,
  X,
  Plus,
  Subtitles,
  Database,
  Trash2,
  RefreshCw,
  Play,
  Edit3,
  Send,
  Image,
} from 'lucide-react';
import { parseSrtVtt } from '../lib/subtitleParser';
import { apiFetch } from '../lib/api';
import type { SubtitleBlock } from '../types/media';

// ============================================================
// Types
// ============================================================
interface VocabWord {
  word_in_text: string;
  base_form: string;
  particles_changes?: string;
  position?: string;
  idiom?: string | null;
  cultural_context?: string | null;
}

interface TranslationResult {
  character?: string;
  original_text?: string[];
  vocabulary_analysis?: VocabWord[];
  literary_translation?: string;
  raw?: string;
  error?: string;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    completion_tokens_details?: {
      reasoning_tokens?: number;
    };
  };
}

interface DbEpisode {
  id: string;
  episodeNumber: string;
  videoUrl: string;
  thumbnailUrl: string | null;
  fragmentCount: number;
  wordCount: number;
  translatedCount: number;
  createdAt: string | null;
}

interface DbSeries {
  title: string;
  episodes: DbEpisode[];
  totals: { fragments: number; words: number; translated: number };
}

type EpisodeStatus = 'in_db' | 'partial';

interface MergedEpisode {
  episodeNumber: string;
  status: EpisodeStatus;
  dbId?: string;
  videoUrl?: string;
  thumbnailUrl?: string | null;
  fragmentCount: number;
  wordCount: number;
  translatedCount: number;
}

// ============================================================
// Form cache: interface for localStorage persistence
// ============================================================
interface FormCache {
  seriesTitle: string;
  episodeNumber: string;
  mp4FileName: string;
  mp4FilePath: string;
  srtFileName: string;
  srtBlocks: SubtitleBlock[];
  contextContent: string;
  currentVideoId: string;
  isNewSeries?: boolean;
  isNewEpisode?: boolean;
  isNewScene?: boolean;
  translationResult: TranslationResult | null;
  editableTranslation: string;
  editableVocabulary: VocabWord[];
  translationError: string;
  tags: string[];
  thumbnailUrl: string | null;
  selectedScreenshot: string | null;
}

// ============================================================
// Preset tags for quick selection
// ============================================================
const PRESET_TAGS = [
  'в ресторане',
  'встреча',
  'прощание',
  'любовь',
  'конфликт',
  'работа',
  'семья',
  'дружба',
  'путешествие',
  'учёба',
  'формальная речь',
  'вежливая речь',
  'панмаль',
  'сленг',
  'идиома',
  'исторический',
  'фэнтези',
];

// ============================================================
// Helper: format seconds → HH:MM:SS
// ============================================================
function formatSeconds(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// ============================================================
// Status badge component
// ============================================================
function StatusBadge({ status }: { status: EpisodeStatus }) {
  const config = {
    in_db: {
      icon: '✅',
      label: 'В БД',
      color:
        'text-green-600 dark:text-green-400 bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800',
    },
    partial: {
      icon: '⏳',
      label: 'Частично',
      color:
        'text-yellow-600 dark:text-yellow-400 bg-yellow-50 dark:bg-yellow-900/20 border-yellow-200 dark:border-yellow-800',
    },
  };
  const c = config[status];
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border ${c.color}`}
    >
      <span>{c.icon}</span>
      {c.label}
    </span>
  );
}

// ============================================================
// Main Component
// ============================================================
export default function AdminUpload() {
  // Tab mode
  const [activeTab, setActiveTab] = useState<'status' | 'upload'>('status');

  // Status data
  const [dbStatus, setDbStatus] = useState<Record<string, DbSeries>>({});
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [selectedSeries, setSelectedSeries] = useState<string | null>(null);

  // Upload form state
  const [mp4FileName, setMp4FileName] = useState<string>('');
  const [mp4FilePath, setMp4FilePath] = useState<string>('');
  const [mp4File, setMp4File] = useState<File | null>(null);
  const mp4InputRef = useRef<HTMLInputElement>(null);

  const [srtFileName, setSrtFileName] = useState<string>('');
  const [srtBlocks, setSrtBlocks] = useState<SubtitleBlock[]>([]);
  const [srtLoading, setSrtLoading] = useState(false);
  const srtInputRef = useRef<HTMLInputElement>(null);

  const [contextContent, setContextContent] = useState<string>('');
  const contextInputRef = useRef<HTMLInputElement>(null);

  const [seriesTitle, setSeriesTitle] = useState('');
  const [episodeNumber, setEpisodeNumber] = useState('');

  // Tags
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');

  // Video ID — links raw save → translation save
  const [currentVideoId, setCurrentVideoId] = useState<string>('');

  // Dropdown mode flags
  const [isNewSeries, setIsNewSeries] = useState(false);
  const [isNewEpisode, setIsNewEpisode] = useState(false);
  const [isNewScene, setIsNewScene] = useState(false);

  // Translation state
  const [translating, setTranslating] = useState(false);
  const [translationResult, setTranslationResult] = useState<TranslationResult | null>(null);
  const [translationError, setTranslationError] = useState<string>('');

  // Editable translation fields
  const [editableTranslation, setEditableTranslation] = useState<string>('');
  const [editableVocabulary, setEditableVocabulary] = useState<VocabWord[]>([]);

  // Save state
  const [savingRaw, setSavingRaw] = useState(false);
  const [savingTranslation, setSavingTranslation] = useState(false);
  const [saveResult, setSaveResult] = useState<{ success: boolean; message: string } | null>(null);

  // Delete state
  const [deleting, setDeleting] = useState<string | null>(null);

  // --- Screenshot/thumbnail state ---
  const [screenshots, setScreenshots] = useState<string[]>([]);
  const [selectedScreenshot, setSelectedScreenshot] = useState<string | null>(null);
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const [generatingShots, setGeneratingShots] = useState(false);
  const [screenshotError, setScreenshotError] = useState('');

  /** Prepend /media/ prefix to relative paths returned by backend */
  const toMediaUrl = (p: string) =>
    p.startsWith('/media/') || p.startsWith('http') ? p : `/media/${p}`;

  // Ref to skip sync effect when restoring from cache
  const isRestoringRef = useRef(false);

  // ============================================================
  // localStorage cache: load on mount
  // ============================================================
  const CACHE_KEY = 'admin_upload_form_cache';

  useEffect(() => {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return;
      const cache: FormCache = JSON.parse(raw);
      // Only restore if there's meaningful data
      if (
        !cache.seriesTitle &&
        !cache.srtFileName &&
        !cache.currentVideoId &&
        !cache.translationResult
      )
        return;

      isRestoringRef.current = true;
      // intentional: restore many interdependent form fields from a single
      // cached blob on mount — splitting into per-field lazy initializers
      // would require duplicating the cache-parsing logic across ~15 useState
      // calls, which is out of scope for a lint cleanup.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSeriesTitle(cache.seriesTitle || '');
      setEpisodeNumber(cache.episodeNumber || '');
      setMp4FileName(cache.mp4FileName || '');
      setMp4FilePath(cache.mp4FilePath || '');
      setSrtFileName(cache.srtFileName || '');
      setSrtBlocks(cache.srtBlocks || []);
      setContextContent(cache.contextContent || '');
      setCurrentVideoId(cache.currentVideoId || '');
      setIsNewSeries(cache.isNewSeries || false);
      setIsNewEpisode(cache.isNewEpisode || false);
      setIsNewScene(cache.isNewScene || false);
      setTranslationResult(cache.translationResult || null);
      setEditableTranslation(cache.editableTranslation || '');
      setEditableVocabulary(cache.editableVocabulary || []);
      setTranslationError(cache.translationError || '');
      setTags(cache.tags || []);
      // Restore thumbnail state
      if (cache.thumbnailUrl) {
        setThumbnailUrl(cache.thumbnailUrl);
        setSelectedScreenshot(cache.selectedScreenshot || null);
      }
      // Clear ref after a tick so the sync effect doesn't fire
      requestAnimationFrame(() => {
        isRestoringRef.current = false;
      });
    } catch {
      // Corrupted cache — ignore
    }
  }, []);

  // ============================================================
  // localStorage cache: save on state changes
  // ============================================================
  useEffect(() => {
    // Don't save during initial restoration
    if (isRestoringRef.current) return;
    try {
      const cache: FormCache = {
        seriesTitle,
        episodeNumber,
        mp4FileName,
        mp4FilePath,
        srtFileName,
        srtBlocks,
        contextContent,
        currentVideoId,
        isNewSeries,
        isNewEpisode,
        isNewScene,
        translationResult,
        editableTranslation,
        editableVocabulary,
        translationError,
        tags,
        thumbnailUrl,
        selectedScreenshot,
      };
      localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
    } catch {
      // localStorage quota exceeded — ignore
    }
  }, [
    seriesTitle,
    episodeNumber,
    mp4FileName,
    mp4FilePath,
    srtFileName,
    srtBlocks,
    contextContent,
    currentVideoId,
    isNewSeries,
    isNewEpisode,
    isNewScene,
    translationResult,
    editableTranslation,
    editableVocabulary,
    translationError,
    tags,
    thumbnailUrl,
    selectedScreenshot,
  ]);

  // ============================================================
  // Clear cache helper
  // ============================================================
  const clearFormCache = useCallback(() => {
    localStorage.removeItem(CACHE_KEY);
    setSeriesTitle('');
    setEpisodeNumber('');
    setMp4FileName('');
    setMp4FilePath('');
    setSrtFileName('');
    setSrtBlocks([]);
    setContextContent('');
    setCurrentVideoId('');
    setIsNewSeries(false);
    setIsNewEpisode(false);
    setIsNewScene(false);
    setTranslationResult(null);
    setEditableTranslation('');
    setEditableVocabulary([]);
    setTranslationError('');
    setSaveResult(null);
    setTags([]);
    setTagInput('');
    setScreenshots([]);
    setSelectedScreenshot(null);
    setThumbnailUrl(null);
    setScreenshotError('');
  }, []);

  // ============================================================
  // Fetch status data on mount — DB only
  // ============================================================
  const fetchStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const dbData = await apiFetch<Record<string, DbSeries>>('/admin/videos/status');
      setDbStatus(dbData);
    } catch (err) {
      console.error('Failed to fetch status:', err);
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    // intentional: fetch status data once on mount
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchStatus();
  }, [fetchStatus]);

  // ============================================================
  // Get episodes for selected series (DB only)
  // ============================================================
  const getMergedEpisodes = useCallback((): MergedEpisode[] => {
    if (!selectedSeries) return [];

    const dbSeries = dbStatus[selectedSeries];
    if (!dbSeries) return [];

    const episodes: MergedEpisode[] = [];

    for (const dbEp of dbSeries.episodes) {
      let status: EpisodeStatus = 'in_db';
      if (dbEp.translatedCount > 0 && dbEp.translatedCount < dbEp.fragmentCount) {
        status = 'partial';
      }

      episodes.push({
        episodeNumber: dbEp.episodeNumber,
        status,
        dbId: dbEp.id,
        videoUrl: dbEp.videoUrl,
        thumbnailUrl: dbEp.thumbnailUrl,
        fragmentCount: dbEp.fragmentCount,
        wordCount: dbEp.wordCount,
        translatedCount: dbEp.translatedCount,
      });
    }

    return episodes;
  }, [selectedSeries, dbStatus]);

  // ============================================================
  // Dropdown data (upload tab) — all known series, episodes, scenes
  // ============================================================
  const allKnownSeries = useMemo(() => {
    return Object.keys(dbStatus).sort();
  }, [dbStatus]);

  const availableEpisodes = useMemo(() => {
    if (!seriesTitle || isNewSeries) return [];
    const epMap = new Map<string, number>();
    // From DB only
    const dbSeries = dbStatus[seriesTitle];
    if (dbSeries) {
      dbSeries.episodes.forEach((ep) => {
        epMap.set(ep.episodeNumber, (epMap.get(ep.episodeNumber) || 0) + 1);
      });
    }
    return Array.from(epMap.entries())
      .map(([num, count]) => ({ episodeNumber: num, sceneCount: count }))
      .sort((a, b) => a.episodeNumber.localeCompare(b.episodeNumber, undefined, { numeric: true }));
  }, [seriesTitle, isNewSeries, dbStatus]);

  const availableScenes = useMemo(() => {
    if (!seriesTitle || !episodeNumber || isNewSeries || isNewEpisode) return [];
    const dbSeries = dbStatus[seriesTitle];
    if (!dbSeries) return [];
    return dbSeries.episodes
      .filter((ep) => ep.episodeNumber === episodeNumber)
      .map((ep) => ({
        id: ep.id,
        videoUrl: ep.videoUrl,
        thumbnailUrl: ep.thumbnailUrl,
        fragmentCount: ep.fragmentCount,
        wordCount: ep.wordCount,
        translatedCount: ep.translatedCount,
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }, [seriesTitle, episodeNumber, isNewSeries, isNewEpisode, dbStatus]);

  // Currently selected scene info (for indicator)
  const selectedSceneInfo = useMemo(() => {
    if (!currentVideoId || isNewScene) return null;
    return availableScenes.find((s) => s.id === currentVideoId) || null;
  }, [currentVideoId, isNewScene, availableScenes]);

  // ============================================================
  // Dropdown handlers
  // ============================================================
  const handleSeriesSelect = useCallback((value: string) => {
    if (value === '__new__') {
      setIsNewSeries(true);
      setSeriesTitle('');
    } else {
      setIsNewSeries(false);
      setSeriesTitle(value);
    }
    // Reset downstream selections
    setEpisodeNumber('');
    setCurrentVideoId('');
    setIsNewEpisode(false);
    setIsNewScene(false);
    setSrtBlocks([]);
    setSrtFileName('');
    setMp4FileName('');
    setMp4FilePath('');
    setSaveResult(null);
    setTranslationResult(null);
    // Reset thumbnail state
    setScreenshots([]);
    setSelectedScreenshot(null);
    setThumbnailUrl(null);
  }, []);

  const handleEpisodeSelect = useCallback(async (value: string) => {
    if (value === '__new__') {
      setIsNewEpisode(true);
      setEpisodeNumber('');
      setCurrentVideoId('');
      setIsNewScene(false);
      setSrtBlocks([]);
      setSrtFileName('');
      setMp4FileName('');
      setMp4FilePath('');
      setSaveResult(null);
      setTranslationResult(null);
      setScreenshots([]);
      setSelectedScreenshot(null);
      setThumbnailUrl(null);
      return;
    }

    setIsNewEpisode(false);
    setEpisodeNumber(value);
    setCurrentVideoId('');
    setIsNewScene(false);
    setSaveResult(null);
    setTranslationResult(null);

    // Clear file selection state — no auto-loading from disk
    setSrtBlocks([]);
    setSrtFileName('');
    setMp4FileName('');
    setMp4FilePath('');
    setScreenshots([]);
    setSelectedScreenshot(null);
    setThumbnailUrl(null);
  }, []);

  const handleSceneSelect = useCallback(
    (value: string) => {
      if (value === '__new__') {
        setIsNewScene(true);
        setCurrentVideoId('');
        setThumbnailUrl(null);
        setSelectedScreenshot(null);
        setScreenshots([]);
        setMp4FileName('');
        setMp4FilePath('');
        setMp4File(null);
      } else {
        setIsNewScene(false);
        setCurrentVideoId(value);
        // Load thumbnail and video info from the selected scene
        const scene = availableScenes.find((s) => s.id === value);
        if (scene) {
          setThumbnailUrl(scene.thumbnailUrl ? toMediaUrl(scene.thumbnailUrl) : null);
          const videoName = scene.videoUrl ? scene.videoUrl.split('/').pop() || scene.videoUrl : '';
          setMp4FileName(videoName);
          setMp4FilePath(scene.videoUrl || '');
        } else {
          setThumbnailUrl(null);
          setMp4FileName('');
          setMp4FilePath('');
        }
        setMp4File(null);
        setSelectedScreenshot(null);
        setScreenshots([]);
      }
      setSaveResult(null);
      setTranslationResult(null);
    },
    [availableScenes],
  );

  // ============================================================
  // Handle episode click → auto-fill upload form (from status tab)
  // ============================================================
  const handleEpisodeProcess = useCallback(
    async (ep: MergedEpisode) => {
      if (!selectedSeries) return;

      setSeriesTitle(selectedSeries);
      setEpisodeNumber(ep.episodeNumber);
      setIsNewSeries(false);
      setIsNewEpisode(false);
      setIsNewScene(false);
      // Load video path and thumbnail from DB data
      const videoName = ep.videoUrl ? ep.videoUrl.split('/').pop() || ep.videoUrl : '';
      setMp4FileName(videoName);
      setMp4FilePath(ep.videoUrl || '');
      setMp4File(null);
      setThumbnailUrl(ep.thumbnailUrl ? toMediaUrl(ep.thumbnailUrl) : null);
      setScreenshots([]);
      setSelectedScreenshot(null);
      setTranslationResult(null);
      setTranslationError('');
      setSaveResult(null);
      setContextContent('');
      setCurrentVideoId(ep.dbId || '');

      setSrtBlocks([]);
      setSrtFileName('');

      setActiveTab('upload');
    },
    [selectedSeries],
  );

  // ============================================================
  // Handle episode delete
  // ============================================================
  const handleEpisodeDelete = useCallback(
    async (ep: MergedEpisode) => {
      if (!ep.dbId) return;
      if (!confirm(`Удалить эпизод ${ep.episodeNumber} из БД?`)) return;

      setDeleting(ep.dbId);
      try {
        await apiFetch(`/admin/videos/${ep.dbId}`, { method: 'DELETE' });
        await fetchStatus();
      } catch (err) {
        alert(err instanceof Error ? err.message : 'Ошибка сети');
      } finally {
        setDeleting(null);
      }
    },
    [fetchStatus],
  );

  // ============================================================
  // MP4 file handler
  // ============================================================
  const handleMp4Select = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setMp4FileName(file.name);
      setMp4FilePath('');
      setMp4File(file);
      // Clear old screenshots when new video is selected
      setScreenshots([]);
      setSelectedScreenshot(null);
      setThumbnailUrl(null);
      setScreenshotError('');
    }
  }, []);

  // ============================================================
  // SRT file handler
  // ============================================================
  const handleSrtSelect = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setSrtLoading(true);
    try {
      const text = await file.text();
      const blocks = parseSrtVtt(text);
      setSrtBlocks(blocks);
      setSrtFileName(file.name);
      setTranslationResult(null);
      setTranslationError('');
      setSaveResult(null);
    } catch {
      setTranslationError('Ошибка чтения SRT файла');
    } finally {
      setSrtLoading(false);
    }
  }, []);

  // ============================================================
  // Context file handler
  // ============================================================
  const handleContextFile = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setContextContent(text);
    } catch {
      console.error('Failed to read context file');
    }
  }, []);

  // ============================================================
  // STEP 1: Save raw fragments (no translation)
  // ============================================================
  // Helper: upload a local video file to the server, return server-relative path
  const uploadVideoToServer = useCallback(
    async (file: File): Promise<string> => {
      const formData = new FormData();
      formData.append('video', file);
      formData.append('series_title', seriesTitle);

      const token = localStorage.getItem('korean_app_token');
      const response = await fetch('/api/admin/upload/video', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || `Ошибка загрузки видео: HTTP ${response.status}`);
      }

      const result = await response.json();
      return result.videoPath as string;
    },
    [seriesTitle],
  );

  const handleSaveRaw = useCallback(async () => {
    if (srtBlocks.length === 0) {
      setSaveResult({ success: false, message: 'Загрузите SRT файл с субтитрами' });
      return;
    }
    if (!seriesTitle.trim()) {
      setSaveResult({ success: false, message: 'Укажите название сериала' });
      return;
    }
    if (!episodeNumber.trim()) {
      setSaveResult({ success: false, message: 'Укажите номер эпизода' });
      return;
    }

    const videoId = currentVideoId || `V${Date.now().toString(36).toUpperCase()}`;

    setSavingRaw(true);
    setSaveResult(null);

    try {
      // If there's a local file, upload it to the server first
      let finalVideoUrl = mp4FilePath || mp4FileName;
      if (mp4File) {
        try {
          const serverPath = await uploadVideoToServer(mp4File);
          finalVideoUrl = serverPath;
          setMp4FilePath(serverPath);
          setMp4File(null); // Clear local file state after successful upload
        } catch (uploadErr) {
          setSaveResult({
            success: false,
            message: `Ошибка загрузки видеофайла на сервер: ${uploadErr instanceof Error ? uploadErr.message : 'неизвестная'}`,
          });
          return;
        }
      }

      // If a screenshot is selected but not yet uploaded to the server,
      // upload it now using the proper videoId
      let finalThumbnailUrl = thumbnailUrl;
      if (selectedScreenshot && !finalThumbnailUrl) {
        try {
          if (selectedScreenshot.startsWith('data:')) {
            // Client-generated screenshot (data: URL) → upload via multipart
            const thumbRes = await fetch(selectedScreenshot);
            const blob = await thumbRes.blob();
            const thumbFile = new File([blob], 'thumbnail.jpg', { type: 'image/jpeg' });
            const formData = new FormData();
            formData.append('thumbnail', thumbFile);
            formData.append('videoId', videoId);
            if (seriesTitle) formData.append('series_title', seriesTitle);

            const token = localStorage.getItem('korean_app_token');
            const response = await fetch('/api/admin/upload-thumbnail', {
              method: 'POST',
              headers: token ? { Authorization: `Bearer ${token}` } : {},
              body: formData,
            });
            if (response.ok) {
              const thumbResult = await response.json();
              finalThumbnailUrl = toMediaUrl(thumbResult.thumbnailUrl);
              setThumbnailUrl(finalThumbnailUrl);
            }
          } else {
            // Server-generated screenshot → copy to permanent location
            const thumbResult = await apiFetch<{ success: boolean; thumbnailUrl: string }>(
              '/admin/select-thumbnail',
              {
                method: 'POST',
                body: {
                  screenshotPath: selectedScreenshot.replace(/^\/media\//, ''),
                  videoId,
                },
              },
            );
            finalThumbnailUrl = toMediaUrl(thumbResult.thumbnailUrl);
            setThumbnailUrl(finalThumbnailUrl);
          }
        } catch (thumbErr) {
          console.warn('Thumbnail upload failed during save:', thumbErr);
        }
      }

      const fragments = srtBlocks.map((block) => ({
        original_text: block.text,
        time_start: formatSeconds(block.start),
        time_end: formatSeconds(block.end),
      }));

      const result = await apiFetch<{
        success: boolean;
        video_id: string;
        fragments_saved: number;
      }>('/admin/fragments/save-raw', {
        method: 'POST',
        body: {
          video_id: videoId,
          series_title: seriesTitle,
          episode_number: episodeNumber,
          video_url: finalVideoUrl,
          thumbnail_url: finalThumbnailUrl?.replace(/^\/media\//, '') || null,
          tags,
          fragments,
        },
      });

      setCurrentVideoId(result.video_id || videoId);
      setSaveResult({
        success: true,
        message: `Сохранено ${result.fragments_saved || 0} фрагментов (без перевода). Video ID: ${result.video_id || videoId}`,
      });
      await fetchStatus();
    } catch (err) {
      setSaveResult({
        success: false,
        message: err instanceof Error ? err.message : 'Ошибка сети',
      });
    } finally {
      setSavingRaw(false);
    }
  }, [
    srtBlocks,
    seriesTitle,
    episodeNumber,
    mp4FilePath,
    mp4FileName,
    mp4File,
    thumbnailUrl,
    selectedScreenshot,
    currentVideoId,
    tags,
    fetchStatus,
    uploadVideoToServer,
  ]);

  // ============================================================
  // STEP 2: Generate translation
  // ============================================================
  const handleTranslate = useCallback(async () => {
    if (srtBlocks.length === 0) {
      setTranslationError('Загрузите SRT файл с субтитрами');
      return;
    }
    if (!seriesTitle.trim()) {
      setTranslationError('Укажите название сериала');
      return;
    }
    if (!episodeNumber.trim()) {
      setTranslationError('Укажите номер эпизода');
      return;
    }

    setTranslating(true);
    setTranslationError('');
    setTranslationResult(null);
    setSaveResult(null);

    try {
      const fragments = srtBlocks.map((block) => ({
        original_text: block.text,
        vocabulary_analysis: [],
      }));

      const result = await apiFetch<TranslationResult>('/admin/translate', {
        method: 'POST',
        body: {
          fragments,
          context_prompt: contextContent || undefined,
          series_title: seriesTitle,
          episode_number: episodeNumber,
        },
      });

      setTranslationResult(result);
      // Sync editable fields from the freshly received translation result.
      // (translationResult is only ever set to a non-null value here, so
      // this replaces the previous separate "sync on change" effect.)
      setEditableTranslation(result.literary_translation || '');
      setEditableVocabulary(result.vocabulary_analysis ? [...result.vocabulary_analysis] : []);
    } catch (err) {
      setTranslationError(err instanceof Error ? err.message : 'Ошибка перевода');
    } finally {
      setTranslating(false);
    }
  }, [srtBlocks, contextContent, seriesTitle, episodeNumber]);

  // ============================================================
  // STEP 3: Save translation to DB
  // ============================================================
  const handleSaveTranslation = useCallback(async () => {
    if (!editableTranslation && editableVocabulary.length === 0) {
      setSaveResult({ success: false, message: 'Нет данных для сохранения' });
      return;
    }

    // If no video_id yet, save raw first
    let videoId = currentVideoId;
    if (!videoId) {
      if (srtBlocks.length === 0) {
        setSaveResult({ success: false, message: 'Сначала загрузите SRT и сохраните фрагменты' });
        return;
      }
      // Auto-save raw, then save translation
      videoId = `V${Date.now().toString(36).toUpperCase()}`;
      setCurrentVideoId(videoId);

      try {
        await apiFetch('/admin/fragments/save-raw', {
          method: 'POST',
          body: {
            video_id: videoId,
            series_title: seriesTitle,
            episode_number: episodeNumber,
            video_url: mp4FilePath || mp4FileName,
            tags,
            fragments: srtBlocks.map((block) => ({
              original_text: block.text,
              time_start: formatSeconds(block.start),
              time_end: formatSeconds(block.end),
            })),
          },
        });
      } catch (err) {
        setSaveResult({
          success: false,
          message: err instanceof Error ? err.message : 'Ошибка сети',
        });
        return;
      }
    }

    setSavingTranslation(true);
    setSaveResult(null);

    try {
      const transLines = editableTranslation.split('\n').filter((l) => l.trim());
      const originalTexts = translationResult?.original_text || srtBlocks.map((b) => b.text);
      const fragmentCount = Math.max(originalTexts.length, srtBlocks.length);

      const fragmentsData = [];
      for (let i = 0; i < fragmentCount; i++) {
        fragmentsData.push({
          fragment_index: i,
          translated_text: transLines[i] || '',
          cultural_comment: '',
          idioma: '',
          vocabulary_analysis: i === 0 ? editableVocabulary : [],
        });
      }

      const result = await apiFetch<{
        success: boolean;
        fragments_updated: number;
        words_saved: number;
      }>('/admin/fragments/save-translation', {
        method: 'POST',
        body: {
          video_id: videoId,
          fragments_data: fragmentsData,
        },
      });

      setSaveResult({
        success: true,
        message: `Перевод сохранён: ${result.fragments_updated || 0} фрагментов, ${result.words_saved || 0} слов`,
      });
      await fetchStatus();
    } catch (err) {
      setSaveResult({
        success: false,
        message: err instanceof Error ? err.message : 'Ошибка сети',
      });
    } finally {
      setSavingTranslation(false);
    }
  }, [
    currentVideoId,
    editableTranslation,
    editableVocabulary,
    translationResult,
    srtBlocks,
    seriesTitle,
    episodeNumber,
    mp4FilePath,
    mp4FileName,
    tags,
    fetchStatus,
  ]);

  // ============================================================
  // Update single vocabulary word
  // ============================================================
  const updateVocabWord = useCallback((index: number, field: keyof VocabWord, value: string) => {
    setEditableVocabulary((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], [field]: value };
      return updated;
    });
  }, []);

  // ============================================================
  // Helper: generate screenshots client-side from a local File object
  // Uses a hidden <video> element + <canvas> to capture frames
  // Returns array of data: URLs (JPEG)
  // ============================================================
  const generateClientScreenshots = useCallback(async (file: File): Promise<string[]> => {
    const videoUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    video.src = videoUrl;
    video.crossOrigin = 'anonymous';

    try {
      // Wait for metadata to load so we know the duration
      await new Promise<void>((resolve, reject) => {
        video.onloadedmetadata = () => resolve();
        video.onerror = () => reject(new Error('Не удалось загрузить видеофайл'));
      });

      const duration = video.duration;
      if (!duration || duration <= 0 || !isFinite(duration)) {
        throw new Error('Не удалось определить длительность видео');
      }

      // 6 timestamps: 2 from beginning, 2 from middle, 2 from end
      const sections = [
        [0.05, 0.15],
        [0.4, 0.6],
        [0.8, 0.95],
      ];
      const timestamps: number[] = [];
      for (const [lo, hi] of sections) {
        const loSec = duration * lo;
        const hiSec = duration * hi;
        timestamps.push(loSec + Math.random() * (hiSec - loSec));
        timestamps.push(loSec + Math.random() * (hiSec - loSec));
      }

      const screenshots: string[] = [];
      const canvas = document.createElement('canvas');

      for (const ts of timestamps) {
        // Seek to timestamp
        await new Promise<void>((resolve, reject) => {
          const onSeeked = () => {
            video.removeEventListener('seeked', onSeeked);
            resolve();
          };
          video.addEventListener('seeked', onSeeked);
          video.onerror = () => {
            video.removeEventListener('seeked', onSeeked);
            reject(new Error(`Не удалось перемотать на ${ts.toFixed(1)}s`));
          };
          video.currentTime = Math.min(ts, duration - 0.1);
        });

        // Draw frame to canvas
        const targetWidth = 480;
        const ratio = video.videoWidth / video.videoHeight || 16 / 9;
        canvas.width = targetWidth;
        canvas.height = Math.round(targetWidth / ratio);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D context unavailable');
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

        screenshots.push(canvas.toDataURL('image/jpeg', 0.8));
      }

      return screenshots;
    } finally {
      URL.revokeObjectURL(videoUrl);
    }
  }, []);

  // ============================================================
  // STEP: Generate screenshots from video file
  // If mp4File (local) → client-side generation via <video>+<canvas>
  // If mp4FilePath (server) → server-side ffmpeg via API
  // ============================================================
  const handleGenerateScreenshots = useCallback(async () => {
    // Local file → client-side generation
    if (mp4File) {
      setGeneratingShots(true);
      setScreenshotError('');
      setScreenshots([]);
      setSelectedScreenshot(null);

      try {
        const shots = await generateClientScreenshots(mp4File);
        if (shots.length === 0) {
          setScreenshotError('Не удалось создать скриншоты из локального файла.');
        } else {
          setScreenshots(shots);
        }
      } catch (err) {
        setScreenshotError(err instanceof Error ? err.message : 'Ошибка генерации скриншотов');
      } finally {
        setGeneratingShots(false);
      }
      return;
    }

    // Server file → API call with ffmpeg
    if (!mp4FilePath) {
      setScreenshotError('Сначала выберите видеофайл (.mp4)');
      return;
    }

    setGeneratingShots(true);
    setScreenshotError('');
    setScreenshots([]);
    setSelectedScreenshot(null);

    try {
      const result = await apiFetch<{ screenshots: string[] }>('/admin/generate-screenshots', {
        method: 'POST',
        body: { videoPath: mp4FilePath },
      });
      if (!result.screenshots || result.screenshots.length === 0) {
        setScreenshotError(
          'Не удалось создать скриншоты. Проверьте, что ffmpeg установлен и путь к видео корректен.',
        );
      } else {
        setScreenshots(result.screenshots.map(toMediaUrl));
      }
    } catch (err) {
      setScreenshotError(err instanceof Error ? err.message : 'Ошибка генерации скриншотов');
    } finally {
      setGeneratingShots(false);
    }
  }, [mp4File, mp4FilePath, generateClientScreenshots]);

  // ============================================================
  // STEP: Select a screenshot as thumbnail (visual only — no upload yet)
  // The actual upload happens in handleSaveRaw, after a videoId is generated,
  // so the thumbnail can be linked to the correct video record.
  // ============================================================
  const handleSelectThumbnail = useCallback((screenshotPath: string) => {
    setSelectedScreenshot(screenshotPath);
    setScreenshotError('');
    setThumbnailUrl(null); // Clear previous persisted thumbnail — will be set after save
  }, []);

  // ============================================================
  // Derived data — primary source is DB
  // ============================================================
  const allSeriesNames = Object.keys(dbStatus);
  const mergedEpisodes = getMergedEpisodes();
  const selectedDbSeries = selectedSeries ? dbStatus[selectedSeries] : null;
  // (disk file scanning removed — data comes from DB only)

  const statusSummary = mergedEpisodes.reduce(
    (acc, ep) => {
      acc[ep.status] = (acc[ep.status] || 0) + 1;
      return acc;
    },
    {} as Record<EpisodeStatus, number>,
  );

  // ============================================================
  // Render
  // ============================================================
  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <div className="w-14 h-14 rounded-2xl bg-brand-cyan/10 flex items-center justify-center">
          <Upload className="w-7 h-7 text-brand-cyan" />
        </div>
        <div className="flex-1">
          <h1 className="text-3xl font-bold text-slate-900 dark:text-white">Загрузка медиа</h1>
          <p className="text-slate-500 dark:text-slate-400">
            Управление видео, субтитрами и ИИ-переводом
          </p>
        </div>
        <button
          onClick={clearFormCache}
          title="Сбросить форму и очистить кэш"
          className="flex items-center gap-1.5 px-3 py-2 text-sm bg-slate-100 dark:bg-slate-800 rounded-xl hover:bg-red-50 dark:hover:bg-red-900/20 hover:text-red-500 transition-colors text-slate-500 dark:text-slate-400"
        >
          <Trash2 className="w-4 h-4" />
          <span className="hidden sm:inline">Сбросить</span>
        </button>
      </div>

      {/* Tab Switcher */}
      <div className="flex gap-2">
        <button
          onClick={() => setActiveTab('status')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-xl font-medium transition-colors ${
            activeTab === 'status'
              ? 'bg-brand-cyan text-white'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
          }`}
        >
          <Database className="w-4 h-4" />
          Статус загрузки
        </button>
        <button
          onClick={() => setActiveTab('upload')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-xl font-medium transition-colors ${
            activeTab === 'upload'
              ? 'bg-brand-cyan text-white'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
          }`}
        >
          <Plus className="w-4 h-4" />
          Новая загрузка
        </button>
      </div>

      {/* ============================================================ */}
      {/* TAB: Status                                                   */}
      {/* ============================================================ */}
      {activeTab === 'status' && (
        <div className="space-y-4">
          {/* Refresh */}
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Database className="w-5 h-5 text-brand-cyan" />
              Обзор дорам
            </h2>
            <button
              onClick={fetchStatus}
              disabled={loadingStatus}
              className="flex items-center gap-2 px-4 py-2 text-sm bg-slate-100 dark:bg-slate-800 rounded-xl hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors text-slate-600 dark:text-slate-300"
            >
              <RefreshCw className={`w-4 h-4 ${loadingStatus ? 'animate-spin' : ''}`} />
              Обновить
            </button>
          </div>

          {/* Series Selector */}
          <div className="flex flex-wrap gap-2">
            {allSeriesNames.length === 0 && !loadingStatus && (
              <p className="text-slate-500 dark:text-slate-400 text-sm">Нет сериалов в БД</p>
            )}
            {allSeriesNames.map((name) => {
              const isSelected = selectedSeries === name;
              return (
                <button
                  key={name}
                  onClick={() => setSelectedSeries(isSelected ? null : name)}
                  className={`px-4 py-2 rounded-xl text-sm font-medium transition-colors ${
                    isSelected
                      ? 'bg-brand-cyan text-white'
                      : 'bg-white/60 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-brand-cyan'
                  }`}
                >
                  {name}
                </button>
              );
            })}
          </div>

          {/* Loading */}
          {loadingStatus && (
            <div className="flex items-center justify-center py-10">
              <Loader2 className="w-6 h-6 animate-spin text-brand-cyan" />
              <span className="ml-2 text-slate-500 dark:text-slate-400">Загрузка...</span>
            </div>
          )}

          {/* Episode List for Selected Series */}
          {selectedSeries && !loadingStatus && (
            <div className="bg-white/60 dark:bg-slate-900/50 backdrop-blur-xl border border-slate-200 dark:border-slate-700 rounded-2xl p-5">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  📺 {selectedSeries}
                </h3>
                {selectedDbSeries && (
                  <div className="text-xs text-slate-500 dark:text-slate-400 flex gap-4">
                    <span>📊 {selectedDbSeries.totals.fragments} фраз</span>
                    <span>📝 {selectedDbSeries.totals.words} слов</span>
                    <span>✅ {selectedDbSeries.totals.translated} переведено</span>
                  </div>
                )}
              </div>

              {/* Summary bar */}
              {mergedEpisodes.length > 0 && (
                <div className="flex gap-3 mb-4 flex-wrap">
                  {statusSummary.in_db ? (
                    <span className="text-xs px-2 py-1 bg-green-50 dark:bg-green-900/20 text-green-600 dark:text-green-400 rounded-lg border border-green-200 dark:border-green-800">
                      ✅ В БД: {statusSummary.in_db}
                    </span>
                  ) : null}
                  {statusSummary.partial ? (
                    <span className="text-xs px-2 py-1 bg-yellow-50 dark:bg-yellow-900/20 text-yellow-600 dark:text-yellow-400 rounded-lg border border-yellow-200 dark:border-yellow-800">
                      ⏳ Частично: {statusSummary.partial}
                    </span>
                  ) : null}
                </div>
              )}

              {/* Episode rows */}
              <div className="space-y-2">
                {mergedEpisodes.map((ep) => (
                  <div
                    key={ep.dbId || ep.episodeNumber}
                    className={`flex items-center justify-between px-4 py-3 rounded-xl border transition-colors bg-slate-50/50 dark:bg-slate-800/30 border-slate-100 dark:border-slate-800`}
                  >
                    <div className="flex items-center gap-4">
                      {/* Thumbnail preview */}
                      {ep.thumbnailUrl ? (
                        <img
                          src={toMediaUrl(ep.thumbnailUrl)}
                          alt={`Ep ${ep.episodeNumber}`}
                          className="w-20 h-12 object-cover rounded-lg border border-slate-200 dark:border-slate-700 shrink-0"
                          loading="lazy"
                        />
                      ) : (
                        <div className="w-20 h-12 flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 shrink-0">
                          <FileVideo className="w-5 h-5 text-slate-300 dark:text-slate-600" />
                        </div>
                      )}
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        Ep {ep.episodeNumber}
                      </span>
                      <StatusBadge status={ep.status} />
                      {ep.status === 'in_db' || ep.status === 'partial' ? (
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {ep.fragmentCount} фраз · {ep.wordCount} слов
                          {ep.translatedCount < ep.fragmentCount && (
                            <span className="text-yellow-500 ml-1">
                              ({ep.translatedCount}/{ep.fragmentCount} переведено)
                            </span>
                          )}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2">
                      {ep.status === 'partial' && (
                        <button
                          onClick={() => handleEpisodeProcess(ep)}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-brand-cyan/10 text-brand-cyan rounded-lg text-sm font-medium hover:bg-brand-cyan/20 transition-colors"
                        >
                          <Play className="w-3.5 h-3.5" />
                          Обработать
                        </button>
                      )}
                      {ep.status === 'in_db' && (
                        <button
                          onClick={() => handleEpisodeProcess(ep)}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-purple-50 dark:bg-purple-900/20 text-purple-600 dark:text-purple-400 rounded-lg text-sm font-medium hover:bg-purple-100 dark:hover:bg-purple-900/30 transition-colors"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Редактировать
                        </button>
                      )}
                      {(ep.status === 'in_db' || ep.status === 'partial') && ep.dbId && (
                        <button
                          onClick={() => handleEpisodeDelete(ep)}
                          disabled={deleting === ep.dbId}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-red-50 dark:bg-red-900/20 text-red-500 rounded-lg text-sm font-medium hover:bg-red-100 dark:hover:bg-red-900/30 transition-colors disabled:opacity-50"
                        >
                          {deleting === ep.dbId ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                          Удалить
                        </button>
                      )}
                    </div>
                  </div>
                ))}

                {mergedEpisodes.length === 0 && (
                  <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-6">
                    Нет эпизодов для выбранной дорамы
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Empty state */}
          {!selectedSeries && !loadingStatus && allSeriesNames.length > 0 && (
            <div className="flex flex-col items-center justify-center py-10 text-slate-500 dark:text-slate-400 bg-white/60 dark:bg-slate-900/50 backdrop-blur-xl border border-slate-200 dark:border-slate-700 rounded-2xl">
              <Database className="w-12 h-12 mb-3 opacity-30" />
              <p className="text-sm font-medium">Выберите дораму для просмотра статуса</p>
            </div>
          )}
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB: Upload                                                   */}
      {/* ============================================================ */}
      {activeTab === 'upload' && (
        <div className="space-y-6">
          {/* Auto-fill notice */}
          {srtFileName && seriesTitle && (
            <div className="flex items-center gap-3 p-3 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-xl">
              <CheckCircle className="w-4 h-4 text-blue-500 shrink-0" />
              <p className="text-sm text-blue-700 dark:text-blue-300">
                Форма заполнена автоматически из файлов дорамы «{seriesTitle}», эпизод{' '}
                {episodeNumber}
                {currentVideoId && (
                  <span className="ml-2 text-blue-500">(video_id: {currentVideoId})</span>
                )}
              </p>
              <button
                onClick={() => {
                  setSeriesTitle('');
                  setEpisodeNumber('');
                  setMp4FileName('');
                  setMp4FilePath('');
                  setSrtFileName('');
                  setSrtBlocks([]);
                  setTranslationResult(null);
                  setTranslationError('');
                  setSaveResult(null);
                  setContextContent('');
                  setCurrentVideoId('');
                  setIsNewSeries(false);
                  setIsNewEpisode(false);
                  setIsNewScene(false);
                  setTags([]);
                  setTagInput('');
                }}
                className="ml-auto text-blue-400 hover:text-blue-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* ============================================================ */}
          {/* BLOCK A: Исходные данные                                      */}
          {/* ============================================================ */}
          <div className="border-2 border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden">
            <div className="bg-slate-50 dark:bg-slate-800/50 px-5 py-3 flex items-center gap-3">
              <Database className="w-5 h-5 text-brand-cyan" />
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Шаг 1: Исходные данные
              </h2>
              {currentVideoId && (
                <span className="ml-auto text-xs px-2 py-1 bg-green-50 dark:bg-green-900/20 text-green-600 dark:text-green-400 rounded-lg border border-green-200 dark:border-green-800">
                  ✓ В БД: {currentVideoId}
                </span>
              )}
            </div>

            <div className="p-5 space-y-4">
              {/* Meta fields — Series / Episode / Scene dropdowns */}
              <div className="space-y-4">
                {/* Row 1: Series + Episode */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Series select / input */}
                  <div>
                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Название сериала
                    </label>
                    {isNewSeries ? (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={seriesTitle}
                          onChange={(e) => setSeriesTitle(e.target.value)}
                          placeholder="Введите название нового сериала"
                          className="flex-1 px-4 py-2.5 bg-white/60 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:border-brand-cyan transition-colors"
                        />
                        <button
                          onClick={() => handleSeriesSelect('')}
                          className="px-3 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 rounded-xl text-sm hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
                        >
                          ← К списку
                        </button>
                      </div>
                    ) : (
                      <select
                        value={seriesTitle}
                        onChange={(e) => handleSeriesSelect(e.target.value)}
                        className="w-full px-4 py-2.5 bg-white/60 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:border-brand-cyan transition-colors"
                      >
                        <option value="">— Выберите сериал —</option>
                        {allKnownSeries.map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                        <option value="__new__">➕ Новый сериал...</option>
                      </select>
                    )}
                  </div>

                  {/* Episode select / input — shown whenever series is chosen */}
                  {seriesTitle && (
                    <div>
                      <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Номер эпизода
                      </label>
                      {isNewSeries || isNewEpisode ? (
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={episodeNumber}
                            onChange={(e) => setEpisodeNumber(e.target.value)}
                            placeholder="01"
                            className="flex-1 px-4 py-2.5 bg-white/60 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:border-brand-cyan transition-colors"
                          />
                          {!isNewSeries && (
                            <button
                              onClick={() => handleEpisodeSelect('')}
                              className="px-3 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 rounded-xl text-sm hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
                            >
                              ← К списку
                            </button>
                          )}
                        </div>
                      ) : (
                        <select
                          value={episodeNumber}
                          onChange={(e) => handleEpisodeSelect(e.target.value)}
                          className="w-full px-4 py-2.5 bg-white/60 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:border-brand-cyan transition-colors"
                        >
                          <option value="">— Выберите эпизод —</option>
                          {availableEpisodes.map((ep) => (
                            <option key={ep.episodeNumber} value={ep.episodeNumber}>
                              Ep {ep.episodeNumber}
                              {ep.sceneCount > 0 ? ` (${ep.sceneCount} сцен)` : ' (только файлы)'}
                            </option>
                          ))}
                          <option value="__new__">➕ Новый эпизод...</option>
                        </select>
                      )}
                    </div>
                  )}
                </div>

                {/* Row 2: Scene select — only when episode is chosen */}
                {episodeNumber && !isNewSeries && !isNewEpisode && (
                  <div>
                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Мини-сцена
                    </label>
                    {availableScenes.length > 0 ? (
                      <select
                        value={isNewScene ? '__new__' : currentVideoId}
                        onChange={(e) => handleSceneSelect(e.target.value)}
                        className="w-full md:w-1/2 px-4 py-2.5 bg-white/60 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:border-brand-cyan transition-colors"
                      >
                        <option value="">— Выберите сцену —</option>
                        {availableScenes.map((scene) => (
                          <option key={scene.id} value={scene.id}>
                            {scene.id} ({scene.fragmentCount} фраз
                            {scene.translatedCount > 0
                              ? `, ✅${scene.translatedCount} переведено`
                              : ''}
                            )
                          </option>
                        ))}
                        <option value="__new__">➕ Новая сцена...</option>
                      </select>
                    ) : (
                      <p className="text-sm text-slate-500 dark:text-slate-400">
                        Нет существующих сцен в БД для этого эпизода. Будет создана новая запись.
                      </p>
                    )}
                  </div>
                )}

                {/* Status indicator: update vs create */}
                {seriesTitle &&
                  episodeNumber &&
                  !isNewSeries &&
                  !isNewEpisode &&
                  (currentVideoId && !isNewScene && selectedSceneInfo ? (
                    <div className="flex items-center gap-2 px-3 py-2 bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-xl">
                      <CheckCircle className="w-4 h-4 text-green-500 shrink-0" />
                      <span className="text-sm text-green-700 dark:text-green-300">
                        ✓ Будет обновлена запись: <strong>{currentVideoId}</strong> (
                        {selectedSceneInfo.fragmentCount} фраз, {selectedSceneInfo.wordCount} слов)
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 px-3 py-2 bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-800 rounded-xl">
                      <AlertCircle className="w-4 h-4 text-yellow-500 shrink-0" />
                      <span className="text-sm text-yellow-700 dark:text-yellow-300">
                        ⚠ Будет создана новая запись (ID сгенерируется автоматически)
                      </span>
                    </div>
                  ))}
              </div>

              {/* Tags */}
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
                  Теги
                </label>
                {/* Input + add button */}
                <div className="flex gap-2 mb-2">
                  <input
                    type="text"
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && tagInput.trim()) {
                        e.preventDefault();
                        const val = tagInput.trim();
                        if (!tags.includes(val)) {
                          setTags((prev) => [...prev, val]);
                        }
                        setTagInput('');
                      }
                    }}
                    placeholder="Ввести тег и нажать Enter..."
                    className="flex-1 px-4 py-2 bg-white/60 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:border-brand-cyan transition-colors text-sm"
                  />
                  <button
                    onClick={() => {
                      const val = tagInput.trim();
                      if (val && !tags.includes(val)) {
                        setTags((prev) => [...prev, val]);
                      }
                      setTagInput('');
                    }}
                    disabled={!tagInput.trim()}
                    className="px-3 py-2 bg-brand-cyan/10 text-brand-cyan rounded-xl text-sm font-medium hover:bg-brand-cyan/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
                {/* Selected tags (chips) */}
                {tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {tags.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-brand-cyan/10 text-brand-cyan border border-brand-cyan/20 rounded-full text-xs font-medium"
                      >
                        {tag}
                        <button
                          onClick={() => setTags((prev) => prev.filter((t) => t !== tag))}
                          className="text-brand-cyan/60 hover:text-red-500 transition-colors"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                {/* Preset tags */}
                <div className="flex flex-wrap gap-1.5">
                  {PRESET_TAGS.filter((pt) => !tags.includes(pt)).map((pt) => (
                    <button
                      key={pt}
                      onClick={() => setTags((prev) => [...prev, pt])}
                      className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 rounded-full text-xs hover:border-brand-cyan hover:text-brand-cyan transition-colors"
                    >
                      + {pt}
                    </button>
                  ))}
                </div>
              </div>

              {/* File upload areas — MP4 + SRT side by side */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* MP4 upload area */}
                <div className="bg-white/60 dark:bg-slate-900/50 backdrop-blur-xl border border-slate-200 dark:border-slate-700 rounded-2xl p-5">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-3">
                      <FileVideo className="w-5 h-5 text-brand-cyan" />
                      <h3 className="text-base font-bold text-slate-900 dark:text-white">Видео</h3>
                    </div>
                    <button
                      onClick={() => mp4InputRef.current?.click()}
                      className="px-3 py-1.5 bg-brand-cyan/10 text-brand-cyan rounded-xl text-sm font-medium hover:bg-brand-cyan/20 transition-colors flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Выбрать
                    </button>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Файл .mp4 на сервере или локально (используется только имя).
                  </p>
                  <input
                    ref={mp4InputRef}
                    type="file"
                    accept=".mp4"
                    className="hidden"
                    onChange={handleMp4Select}
                  />
                  {mp4FileName && (
                    <div className="mt-3 flex items-center justify-between px-3 py-2 bg-slate-50 dark:bg-slate-800/50 rounded-lg border border-slate-100 dark:border-slate-800">
                      <div className="flex items-center gap-2">
                        <FileVideo className="w-4 h-4 text-brand-cyan" />
                        <span className="text-sm text-slate-900 dark:text-white font-medium">
                          {mp4FileName}
                        </span>
                        {mp4FilePath && <span className="text-xs text-slate-400">(сервер)</span>}
                      </div>
                      <button
                        onClick={() => {
                          setMp4FileName('');
                          setMp4FilePath('');
                        }}
                        className="text-slate-400 hover:text-red-500"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>

                {/* SRT upload area */}
                <div className="bg-white/60 dark:bg-slate-900/50 backdrop-blur-xl border border-slate-200 dark:border-slate-700 rounded-2xl p-5">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-3">
                      <Subtitles className="w-5 h-5 text-brand-gold" />
                      <h3 className="text-base font-bold text-slate-900 dark:text-white">
                        Субтитры
                      </h3>
                    </div>
                    <button
                      onClick={() => srtInputRef.current?.click()}
                      className="px-3 py-1.5 bg-brand-gold/10 text-brand-gold rounded-xl text-sm font-medium hover:bg-brand-gold/20 transition-colors flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Выбрать
                    </button>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    .srt файл с корейскими субтитрами.
                  </p>
                  <input
                    ref={srtInputRef}
                    type="file"
                    accept=".srt"
                    className="hidden"
                    onChange={handleSrtSelect}
                  />
                  {srtLoading && (
                    <div className="mt-3 flex items-center gap-2 text-sm text-brand-gold">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Загрузка SRT с сервера...
                    </div>
                  )}
                  {srtFileName && !srtLoading && (
                    <div className="mt-3 flex items-center justify-between px-3 py-2 bg-slate-50 dark:bg-slate-800/50 rounded-lg border border-slate-100 dark:border-slate-800">
                      <div className="flex items-center gap-2">
                        <FileText className="w-4 h-4 text-brand-gold" />
                        <span className="text-sm text-slate-900 dark:text-white font-medium">
                          {srtFileName}
                        </span>
                        <span className="text-xs text-slate-500">({srtBlocks.length} блоков)</span>
                      </div>
                      <button
                        onClick={() => {
                          setSrtFileName('');
                          setSrtBlocks([]);
                          setTranslationResult(null);
                        }}
                        className="text-slate-400 hover:text-red-500"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                  {srtBlocks.length > 0 && !srtLoading && (
                    <div className="mt-3 max-h-40 overflow-y-auto space-y-1">
                      {srtBlocks.slice(0, 15).map((block, i) => (
                        <div
                          key={i}
                          className="flex items-start gap-2 px-2 py-1 text-xs bg-slate-50 dark:bg-slate-800/30 rounded"
                        >
                          <span className="text-slate-400 font-mono shrink-0">
                            {formatSeconds(block.start)}
                          </span>
                          <span className="text-slate-700 dark:text-slate-300">{block.text}</span>
                        </div>
                      ))}
                      {srtBlocks.length > 15 && (
                        <p className="text-xs text-slate-400 text-center">
                          ... и ещё {srtBlocks.length - 15} блоков
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* ============================================================ */}
              {/* Screenshot / Thumbnail selector (BEFORE save button)          */}
              {/* ============================================================ */}
              <div className="bg-white/60 dark:bg-slate-900/50 backdrop-blur-xl border border-slate-200 dark:border-slate-700 rounded-2xl p-5">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-3">
                    <Image className="w-5 h-5 text-brand-cyan" />
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Превью (скриншоты)
                    </h3>
                  </div>
                  <button
                    onClick={handleGenerateScreenshots}
                    disabled={generatingShots || (!mp4File && !mp4FilePath && !mp4FileName)}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-brand-cyan/10 text-brand-cyan rounded-xl text-sm font-medium hover:bg-brand-cyan/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {generatingShots ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Генерация...
                      </>
                    ) : screenshots.length > 0 ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5" />
                        Обновить скрины
                      </>
                    ) : (
                      <>
                        <Image className="w-3.5 h-3.5" />
                        Создать скрины
                      </>
                    )}
                  </button>
                </div>

                <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
                  Выберите подходящий кадр — он будет использоваться как обложка видео на карточках
                  и стартовый кадр в плеере.
                  {!mp4File && !mp4FilePath && !mp4FileName && (
                    <span className="text-yellow-500 ml-1">⚠ Сначала выберите видеофайл</span>
                  )}
                  {mp4File && (
                    <span className="text-brand-cyan ml-1">
                      📹 Локальный файл — скриншоты генерируются в браузере
                    </span>
                  )}
                </p>

                {/* Screenshot error */}
                {screenshotError && (
                  <div className="flex items-center gap-2 p-3 mb-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl">
                    <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
                    <p className="text-sm text-red-700 dark:text-red-300">{screenshotError}</p>
                    <button
                      onClick={() => setScreenshotError('')}
                      className="ml-auto text-red-400 hover:text-red-600"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                {/* Selected thumbnail preview — persisted (already saved to server) */}
                {thumbnailUrl && (
                  <div className="mb-3 p-3 bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-xl">
                    <div className="flex items-center gap-2 mb-2">
                      <CheckCircle className="w-4 h-4 text-green-500" />
                      <span className="text-sm font-medium text-green-700 dark:text-green-300">
                        Миниатюра сохранена на сервере
                      </span>
                    </div>
                    <img
                      src={thumbnailUrl}
                      alt="Выбранная миниатюра"
                      className="w-full max-w-xs rounded-lg border border-green-200 dark:border-green-800"
                    />
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono">
                      {thumbnailUrl}
                    </p>
                  </div>
                )}

                {/* Selected thumbnail preview — not yet saved (will upload during save) */}
                {selectedScreenshot && !thumbnailUrl && (
                  <div className="mb-3 p-3 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-xl">
                    <div className="flex items-center gap-2 mb-2">
                      <Image className="w-4 h-4 text-blue-500" />
                      <span className="text-sm font-medium text-blue-700 dark:text-blue-300">
                        Миниатюра выбрана — будет загружена при сохранении
                      </span>
                    </div>
                    <img
                      src={selectedScreenshot}
                      alt="Выбранная миниатюра"
                      className="w-full max-w-xs rounded-lg border border-blue-200 dark:border-blue-800"
                    />
                  </div>
                )}

                {/* Screenshot grid */}
                {screenshots.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {screenshots.map((shot, i) => {
                      const isSelected = selectedScreenshot === shot;
                      return (
                        <button
                          key={i}
                          onClick={() => handleSelectThumbnail(shot)}
                          className={`relative group rounded-xl overflow-hidden border-2 transition-all ${
                            isSelected
                              ? 'border-green-500 ring-2 ring-green-500/30'
                              : 'border-transparent hover:border-brand-cyan'
                          }`}
                        >
                          <img
                            src={shot}
                            alt={`Скриншот ${i + 1}`}
                            className="w-full aspect-video object-cover"
                            loading="lazy"
                          />
                          {/* Overlay */}
                          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
                            {isSelected ? (
                              <CheckCircle className="w-8 h-8 text-green-400 drop-shadow-lg" />
                            ) : (
                              <span className="text-white text-xs font-medium opacity-0 group-hover:opacity-100 transition-opacity">
                                Выбрать
                              </span>
                            )}
                          </div>
                          {/* Index badge */}
                          <span className="absolute top-1.5 left-1.5 text-xs px-1.5 py-0.5 bg-black/60 text-white rounded-md">
                            {i + 1}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Loading state */}
                {generatingShots && screenshots.length === 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {[1, 2, 3, 4, 5, 6].map((i) => (
                      <div
                        key={i}
                        className="aspect-video bg-slate-100 dark:bg-slate-800 rounded-xl animate-pulse flex items-center justify-center"
                      >
                        <Image className="w-6 h-6 text-slate-300 dark:text-slate-600" />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Save raw button (AFTER screenshots) */}
              <div className="flex items-center gap-4">
                <button
                  onClick={handleSaveRaw}
                  disabled={
                    savingRaw ||
                    srtBlocks.length === 0 ||
                    !seriesTitle.trim() ||
                    !episodeNumber.trim()
                  }
                  className="flex items-center gap-2 px-6 py-3 bg-blue-600 text-white font-bold rounded-xl hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {savingRaw ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" />
                      Сохранение...
                    </>
                  ) : (
                    <>
                      <Database className="w-5 h-5" />
                      Сохранить фрагменты в БД
                    </>
                  )}
                </button>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Сохраняет видео + субтитры без перевода. Перевод можно добавить позже.
                  {mp4File && (
                    <span className="text-brand-cyan ml-1">
                      📹 Локальный файл будет загружен на сервер
                    </span>
                  )}
                </span>
              </div>
            </div>
          </div>

          {/* ============================================================ */}
          {/* BLOCK B: Генерация перевода                                   */}
          {/* ============================================================ */}
          <div className="border-2 border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden">
            <div className="bg-slate-50 dark:bg-slate-800/50 px-5 py-3 flex items-center gap-3">
              <Languages className="w-5 h-5 text-brand-gold" />
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">Шаг 2: Перевод</h2>
              {translationResult && (
                <span className="ml-auto text-xs px-2 py-1 bg-green-50 dark:bg-green-900/20 text-green-600 dark:text-green-400 rounded-lg border border-green-200 dark:border-green-800">
                  ✓ Перевод получен
                </span>
              )}
            </div>

            <div className="p-5 space-y-4">
              {/* Context file (collapsed) */}
              <details className="group">
                <summary className="flex items-center gap-2 cursor-pointer text-sm text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300">
                  <FileText className="w-4 h-4" />
                  Контекст для перевода {contextContent ? '(загружен)' : '(необязательно)'}
                </summary>
                <div className="mt-3 p-4 bg-white/60 dark:bg-slate-900/50 backdrop-blur-xl border border-slate-200 dark:border-slate-700 rounded-2xl">
                  <div className="flex items-center justify-between mb-3">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Текстовый файл с контекстом (описание сцены, персонажи) для перевода.
                    </p>
                    <button
                      onClick={() => contextInputRef.current?.click()}
                      className="px-3 py-1.5 bg-brand-gold/10 text-brand-gold rounded-xl text-xs font-medium hover:bg-brand-gold/20 flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Добавить
                    </button>
                  </div>
                  <input
                    ref={contextInputRef}
                    type="file"
                    className="hidden"
                    accept=".txt,.md"
                    onChange={handleContextFile}
                  />
                  {contextContent && (
                    <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-200 dark:border-slate-700">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-medium text-brand-gold">
                          Контекст загружен
                        </span>
                        <button
                          onClick={() => setContextContent('')}
                          className="text-slate-400 hover:text-slate-600"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <pre className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap max-h-32 overflow-y-auto">
                        {contextContent.slice(0, 500)}
                        {contextContent.length > 500 ? '...' : ''}
                      </pre>
                    </div>
                  )}
                </div>
              </details>

              {/* Translate button */}
              <button
                onClick={handleTranslate}
                disabled={
                  translating ||
                  srtBlocks.length === 0 ||
                  !seriesTitle.trim() ||
                  !episodeNumber.trim()
                }
                className="flex items-center gap-2 px-6 py-3 bg-brand-gold text-white font-bold rounded-xl hover:bg-brand-gold/80 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {translating ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    Переводим...
                  </>
                ) : (
                  <>
                    <Languages className="w-5 h-5" />
                    Перевести через ИИ
                  </>
                )}
              </button>

              {/* Translation error */}
              {translationError && (
                <div className="flex items-center gap-3 p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl">
                  <AlertCircle className="w-5 h-5 text-red-500 shrink-0" />
                  <p className="text-sm text-red-700 dark:text-red-300">{translationError}</p>
                  <button
                    onClick={() => setTranslationError('')}
                    className="ml-auto text-red-400 hover:text-red-600"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Usage stats */}
              {translationResult?.usage && (
                <div className="flex gap-4 text-xs text-slate-500 dark:text-slate-400">
                  <span className="text-slate-700 dark:text-slate-300">
                    Промпт:{' '}
                    <strong>
                      {translationResult.usage.prompt_tokens?.toLocaleString() ?? '—'}
                    </strong>
                  </span>
                  <span className="text-slate-700 dark:text-slate-300">
                    Ответ:{' '}
                    <strong>
                      {translationResult.usage.completion_tokens?.toLocaleString() ?? '—'}
                    </strong>
                  </span>
                  {translationResult.usage.completion_tokens_details?.reasoning_tokens && (
                    <span className="text-slate-700 dark:text-slate-300">
                      Обдумывание:{' '}
                      <strong>
                        {translationResult.usage.completion_tokens_details.reasoning_tokens.toLocaleString()}
                      </strong>
                    </span>
                  )}
                  <span className="text-slate-700 dark:text-slate-300">
                    Итого:{' '}
                    <strong>{translationResult.usage.total_tokens?.toLocaleString() ?? '—'}</strong>
                  </span>
                </div>
              )}

              {/* Editable translation result */}
              {translationResult && (
                <div className="space-y-4">
                  {/* Character */}
                  {translationResult.character && (
                    <div>
                      <h4 className="text-sm font-medium text-slate-500 dark:text-slate-400 mb-1">
                        Персонаж
                      </h4>
                      <p className="text-slate-900 dark:text-white">
                        {translationResult.character}
                      </p>
                    </div>
                  )}

                  {/* Original text */}
                  {translationResult.original_text &&
                    translationResult.original_text.length > 0 && (
                      <div>
                        <h4 className="text-sm font-medium text-slate-500 dark:text-slate-400 mb-1">
                          Оригинал
                        </h4>
                        <div className="space-y-1">
                          {translationResult.original_text.map((t, i) => (
                            <p key={i} className="text-slate-900 dark:text-white font-medium">
                              {t}
                            </p>
                          ))}
                        </div>
                      </div>
                    )}

                  {/* Editable literary translation */}
                  <div>
                    <h4 className="text-sm font-medium text-slate-500 dark:text-slate-400 mb-1">
                      ✏️ Художественный перевод{' '}
                      <span className="text-xs">(можно редактировать)</span>
                    </h4>
                    <textarea
                      value={editableTranslation}
                      onChange={(e) => setEditableTranslation(e.target.value)}
                      rows={8}
                      className="w-full px-4 py-3 bg-white/60 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:border-brand-cyan transition-colors resize-y whitespace-pre-wrap"
                    />
                  </div>

                  {/* Editable vocabulary table */}
                  {editableVocabulary.length > 0 && (
                    <div>
                      <h4 className="text-sm font-medium text-slate-500 dark:text-slate-400 mb-2">
                        ✏️ Пословный анализ ({editableVocabulary.length} слов){' '}
                        <span className="text-xs">(можно редактировать)</span>
                      </h4>
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-slate-700">
                              <th className="text-left py-2 px-2 text-slate-500 dark:text-slate-400 font-medium">
                                Слово
                              </th>
                              <th className="text-left py-2 px-2 text-slate-500 dark:text-slate-400 font-medium">
                                Базовая форма
                              </th>
                              <th className="text-left py-2 px-2 text-slate-500 dark:text-slate-400 font-medium">
                                Частицы
                              </th>
                              <th className="text-left py-2 px-2 text-slate-500 dark:text-slate-400 font-medium">
                                Роль
                              </th>
                              <th className="text-left py-2 px-2 text-slate-500 dark:text-slate-400 font-medium">
                                Культ. контекст
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {editableVocabulary.map((w, i) => (
                              <tr
                                key={i}
                                className="border-b border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/30"
                              >
                                <td className="py-1.5 px-2">
                                  <span className="text-slate-900 dark:text-white font-medium">
                                    {w.word_in_text}
                                  </span>
                                </td>
                                <td className="py-1.5 px-2">
                                  <input
                                    type="text"
                                    value={w.base_form}
                                    onChange={(e) =>
                                      updateVocabWord(i, 'base_form', e.target.value)
                                    }
                                    className="w-full px-2 py-1 bg-transparent border-b border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-sm focus:outline-none focus:border-brand-cyan"
                                  />
                                </td>
                                <td className="py-1.5 px-2">
                                  <input
                                    type="text"
                                    value={w.particles_changes || ''}
                                    onChange={(e) =>
                                      updateVocabWord(i, 'particles_changes', e.target.value)
                                    }
                                    className="w-full px-2 py-1 bg-transparent border-b border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs focus:outline-none focus:border-brand-cyan"
                                  />
                                </td>
                                <td className="py-1.5 px-2">
                                  <input
                                    type="text"
                                    value={w.position || ''}
                                    onChange={(e) => updateVocabWord(i, 'position', e.target.value)}
                                    className="w-full px-2 py-1 bg-transparent border-b border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs focus:outline-none focus:border-brand-cyan"
                                  />
                                </td>
                                <td className="py-1.5 px-2">
                                  <input
                                    type="text"
                                    value={w.cultural_context || ''}
                                    onChange={(e) =>
                                      updateVocabWord(i, 'cultural_context', e.target.value)
                                    }
                                    className="w-full px-2 py-1 bg-transparent border-b border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs focus:outline-none focus:border-brand-cyan"
                                    placeholder="—"
                                  />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Raw JSON (collapsible) */}
                  <details className="group">
                    <summary className="text-xs text-slate-400 cursor-pointer hover:text-slate-600 dark:hover:text-slate-300">
                      Сырой JSON ответа
                    </summary>
                    <pre className="mt-2 p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl text-xs text-slate-600 dark:text-slate-300 overflow-x-auto max-h-64 overflow-y-auto">
                      {JSON.stringify(translationResult, null, 2)}
                    </pre>
                  </details>
                </div>
              )}
            </div>
          </div>

          {/* ============================================================ */}
          {/* BLOCK C: Сохранение перевода в БД                             */}
          {/* ============================================================ */}
          {translationResult && (
            <div className="border-2 border-green-200 dark:border-green-800 rounded-2xl overflow-hidden">
              <div className="bg-green-50 dark:bg-green-900/20 px-5 py-3 flex items-center gap-3">
                <Send className="w-5 h-5 text-green-600 dark:text-green-400" />
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Шаг 3: Сохранить перевод в БД
                </h2>
              </div>

              <div className="p-5 space-y-4">
                <div className="flex items-center gap-4">
                  <button
                    onClick={handleSaveTranslation}
                    disabled={savingTranslation}
                    className="flex items-center gap-2 px-6 py-3 bg-green-600 text-white font-bold rounded-xl hover:bg-green-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {savingTranslation ? (
                      <>
                        <Loader2 className="w-5 h-5 animate-spin" />
                        Сохранение...
                      </>
                    ) : (
                      <>
                        <Save className="w-5 h-5" />
                        Сохранить перевод в БД
                      </>
                    )}
                  </button>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {currentVideoId
                      ? `Обновляет перевод для video_id: ${currentVideoId}`
                      : 'Создаёт фрагменты + сохраняет перевод'}
                  </span>
                </div>

                {/* Save result */}
                {saveResult && (
                  <div
                    className={`flex items-center gap-3 p-4 rounded-xl border ${
                      saveResult.success
                        ? 'bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800'
                        : 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800'
                    }`}
                  >
                    {saveResult.success ? (
                      <CheckCircle className="w-5 h-5 text-green-500 shrink-0" />
                    ) : (
                      <AlertCircle className="w-5 h-5 text-red-500 shrink-0" />
                    )}
                    <p
                      className={`text-sm ${saveResult.success ? 'text-green-700 dark:text-green-300' : 'text-red-700 dark:text-red-300'}`}
                    >
                      {saveResult.message}
                    </p>
                    <button
                      onClick={() => setSaveResult(null)}
                      className="ml-auto text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Save result for Block A (shown when no translation block yet) */}
          {saveResult && !translationResult && (
            <div
              className={`flex items-center gap-3 p-4 rounded-xl border ${
                saveResult.success
                  ? 'bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800'
                  : 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800'
              }`}
            >
              {saveResult.success ? (
                <CheckCircle className="w-5 h-5 text-green-500 shrink-0" />
              ) : (
                <AlertCircle className="w-5 h-5 text-red-500 shrink-0" />
              )}
              <p
                className={`text-sm ${saveResult.success ? 'text-green-700 dark:text-green-300' : 'text-red-700 dark:text-red-300'}`}
              >
                {saveResult.message}
              </p>
              <button
                onClick={() => setSaveResult(null)}
                className="ml-auto text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
