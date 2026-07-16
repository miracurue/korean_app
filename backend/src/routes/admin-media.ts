import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import multer from 'multer';
import { query } from '../db/connection.js';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = Router();

// Root directory for media files
const MEDIA_ROOT = path.resolve(__dirname, '../../public/media');

// ============================================================
// Multer config for video uploads (multipart/form-data)
// Files stored in: public/media/uploads/{seriesSlug}/{timestamp}_{originalName}
// ============================================================
const videoUploadStorage = multer.diskStorage({
  destination: (_req, file, cb) => {
    // We'll create the target dir dynamically in the route handler via req.body
    // Default to uploads/ if no series specified
    const seriesSlug =
      (_req.body.series_title || 'misc')
        .toString()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 50) || 'misc';
    const dir = path.join(MEDIA_ROOT, 'uploads', seriesSlug);
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const timestamp = Date.now();
    const safeName =
      path
        .basename(file.originalname, ext)
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 50) || 'video';
    cb(null, `${timestamp}_${safeName}${ext}`);
  },
});

const upload = multer({
  storage: videoUploadStorage,
  limits: { fileSize: 2 * 1024 * 1024 * 1024 }, // 2GB limit
  fileFilter: (_req, file, cb) => {
    const allowed = ['.mp4', '.mov', '.mkv', '.webm', '.avi'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(null, false);
    }
  },
});

// ============================================================
// Helper: recursively scan directory for .mp4 and .srt files
// ============================================================
interface EpisodeFiles {
  mp4: string | null;
  srt: string | null;
}

interface SeriesFiles {
  [episodeKey: string]: EpisodeFiles;
}

interface MediaTree {
  [seriesFolder: string]: SeriesFiles;
}

function scanMediaDir(): MediaTree {
  const result: MediaTree = {};

  if (!fs.existsSync(MEDIA_ROOT)) {
    return result;
  }

  // Look for k-dramas subfolder
  const kdramasPath = path.join(MEDIA_ROOT, 'k-dramas');
  if (!fs.existsSync(kdramasPath)) {
    return result;
  }

  // Each subfolder = a series
  const seriesFolders = fs
    .readdirSync(kdramasPath, { withFileTypes: true })
    .filter((d) => d.isDirectory());

  for (const seriesDir of seriesFolders) {
    // Skip mini_videos
    if (seriesDir.name === 'mini_videos') continue;

    const seriesPath = path.join(kdramasPath, seriesDir.name);
    const files = fs.readdirSync(seriesPath);

    const episodes: SeriesFiles = {};

    // Group files by episode key (extract from filename)
    for (const file of files) {
      const ext = path.extname(file).toLowerCase();
      if (ext !== '.mp4' && ext !== '.srt') continue;

      // Extract episode key like "ep01" from "ep01.mp4" or "ep01.kor.srt"
      const match = file.match(/^(ep\d+)/i);
      if (!match) continue;

      const epKey = match[1].toLowerCase();
      const relativePath = `k-dramas/${seriesDir.name}/${file}`;

      if (!episodes[epKey]) {
        episodes[epKey] = { mp4: null, srt: null };
      }

      if (ext === '.mp4') {
        episodes[epKey].mp4 = relativePath;
      } else if (ext === '.srt') {
        episodes[epKey].srt = relativePath;
      }
    }

    if (Object.keys(episodes).length > 0) {
      result[seriesDir.name] = episodes;
    }
  }

  return result;
}

// ============================================================
// Series name mapping (folder → Russian title)
// ============================================================
const SERIES_NAMES: Record<string, string> = {
  goblin: 'Токкэби',
  'crash-landing': 'Аварийная посадка любви',
  'itaewon-class': 'Итэвон Класс',
  vincenzo: 'Винченцо',
  glory: 'Слава',
  'alchemy-of-souls': 'Алхимия душ',
};

// ============================================================
// GET /api/admin/media-files — Scan disk for .mp4/.srt files
// ============================================================
router.get('/media-files', (_req: Request, res: Response) => {
  try {
    const tree = scanMediaDir();

    // Add human-readable series names
    const result: Record<
      string,
      {
        title: string;
        folder: string;
        episodes: Record<string, EpisodeFiles & { episodeNumber: string }>;
      }
    > = {};

    for (const [folder, episodes] of Object.entries(tree)) {
      const episodesWithNumbers: Record<string, EpisodeFiles & { episodeNumber: string }> = {};
      for (const [epKey, files] of Object.entries(episodes)) {
        const numMatch = epKey.match(/ep(\d+)/i);
        episodesWithNumbers[epKey] = {
          ...files,
          episodeNumber: numMatch ? numMatch[1] : epKey,
        };
      }

      result[folder] = {
        title: SERIES_NAMES[folder] || folder,
        folder,
        episodes: episodesWithNumbers,
      };
    }

    res.json(result);
  } catch (err) {
    console.error('Error scanning media files:', err);
    res.status(500).json({ error: 'Failed to scan media directory' });
  }
});

// ============================================================
// GET /api/admin/srt-content — Read .srt file content
// Query: ?path=k-dramas/goblin/ep01.kor.srt
// ============================================================
router.get('/srt-content', (req: Request, res: Response) => {
  const filePath = req.query.path as string;

  if (!filePath) {
    res.status(400).json({ error: 'path query parameter is required' });
    return;
  }

  // Security: prevent path traversal
  const normalizedPath = path.normalize(filePath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(MEDIA_ROOT, normalizedPath);

  // Ensure path is within MEDIA_ROOT
  if (!fullPath.startsWith(MEDIA_ROOT)) {
    res.status(403).json({ error: 'Access denied: path outside media directory' });
    return;
  }

  if (!fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'File not found' });
    return;
  }

  try {
    const content = fs.readFileSync(fullPath, 'utf-8');
    res.json({ content, path: filePath });
  } catch (err) {
    console.error('Error reading SRT file:', err);
    res.status(500).json({ error: 'Failed to read file' });
  }
});

// ============================================================
// Helper: get video duration in seconds using ffprobe
// ============================================================
async function getVideoDuration(videoPath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      videoPath,
    ]);
    return parseFloat(stdout.trim());
  } catch {
    throw new Error('Failed to get video duration with ffprobe');
  }
}

// ============================================================
// Helper: resolve a relative media path to absolute, with security check
// ============================================================
function resolveMediaPath(relPath: string): string {
  const normalized = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(MEDIA_ROOT, normalized);
  if (!fullPath.startsWith(MEDIA_ROOT)) {
    throw new Error('Access denied: path outside media directory');
  }
  return fullPath;
}

// ============================================================
// POST /api/admin/generate-screenshots
// Body: { videoPath: string }
// Generates 6 random screenshots from a video (2 from beginning, 2 from middle, 2 from end)
// Returns: { screenshots: string[] } — array of relative URLs to serve via /media
// ============================================================
router.post('/generate-screenshots', async (req: Request, res: Response) => {
  const { videoPath } = req.body as { videoPath: string };

  if (!videoPath) {
    res.status(400).json({ error: 'videoPath is required' });
    return;
  }

  let fullPath: string;
  try {
    fullPath = resolveMediaPath(videoPath);
  } catch (err) {
    res.status(403).json({ error: String(err) });
    return;
  }

  if (!fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Video file not found' });
    return;
  }

  try {
    // 1. Get video duration
    const duration = await getVideoDuration(fullPath);
    if (!duration || duration <= 0) {
      res.status(400).json({ error: 'Invalid video duration' });
      return;
    }

    // 2. Calculate 6 timestamp positions:
    //    Beginning: 5-15% of duration
    //    Middle:    40-60% of duration
    //    End:       80-95% of duration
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

    // 3. Prepare temp output directory
    //    Path: k-dramas/{series}/thumbnails/_tmp/
    const videoDir = path.dirname(videoPath);
    const tmpDir = path.join(MEDIA_ROOT, videoDir, 'thumbnails', '_tmp');
    fs.mkdirSync(tmpDir, { recursive: true });

    // Clean old screenshots from _tmp
    const oldFiles = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.jpg'));
    for (const f of oldFiles) {
      fs.unlinkSync(path.join(tmpDir, f));
    }

    // 4. Extract frames with ffmpeg
    const screenshotNames: string[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const ts = timestamps[i];
      const outName = `shot_${i + 1}.jpg`;
      const outPath = path.join(tmpDir, outName);

      await execFileAsync('ffmpeg', [
        '-y', // overwrite
        '-ss',
        ts.toFixed(2), // seek to timestamp
        '-i',
        fullPath, // input
        '-frames:v',
        '1', // capture 1 frame
        '-vf',
        'scale=480:-1', // width=480, maintain aspect ratio
        '-q:v',
        '3', // JPEG quality (2-5 is good)
        outPath,
      ]);

      screenshotNames.push(`${videoDir}/thumbnails/_tmp/${outName}`);
    }

    res.json({
      screenshots: screenshotNames,
      duration,
      timestamps: timestamps.map((t) => t.toFixed(1)),
    });
  } catch (err) {
    console.error('Generate screenshots error:', err);
    res.status(500).json({ error: 'Failed to generate screenshots', details: String(err) });
  }
});

// ============================================================
// POST /api/admin/select-thumbnail
// Body: { videoId: string, screenshotPath: string, videoPath?: string }
// Copies the selected screenshot to a permanent location, updates videos.thumbnail_url in DB
// Returns: { success: boolean, thumbnailUrl: string }
// ============================================================
router.post('/select-thumbnail', async (req: Request, res: Response) => {
  const { videoId, screenshotPath, videoPath } = req.body as {
    videoId: string;
    screenshotPath: string;
    videoPath?: string;
  };

  if (!videoId) {
    res.status(400).json({ error: 'videoId is required' });
    return;
  }
  if (!screenshotPath) {
    res.status(400).json({ error: 'screenshotPath is required' });
    return;
  }

  let srcFullPath: string;
  try {
    srcFullPath = resolveMediaPath(screenshotPath);
  } catch (err) {
    res.status(403).json({ error: String(err) });
    return;
  }

  if (!fs.existsSync(srcFullPath)) {
    res.status(404).json({ error: 'Screenshot file not found' });
    return;
  }

  // Determine target directory based on videoPath (preferred) or screenshotPath
  const refPath = videoPath || screenshotPath;
  const refDir = path.dirname(refPath);
  // refDir could be "k-dramas/goblin" or "k-dramas/goblin/thumbnails/_tmp"
  // Normalize to "k-dramas/{series}"
  const seriesDir = refDir.includes('thumbnails')
    ? refDir.replace(/\/thumbnails\/_tmp$/, '')
    : refDir;

  // Create permanent thumbnails directory
  const thumbDir = path.join(MEDIA_ROOT, seriesDir, 'thumbnails');
  fs.mkdirSync(thumbDir, { recursive: true });

  // Copy the selected screenshot to permanent location
  const thumbFileName = `${videoId}_thumb.jpg`;
  const destRelative = `${seriesDir}/thumbnails/${thumbFileName}`;
  const destFullPath = path.join(thumbDir, thumbFileName);

  fs.copyFileSync(srcFullPath, destFullPath);

  // Update videos.thumbnail_url in DB (if video exists)
  try {
    const result = await query(
      'UPDATE videos SET thumbnail_url = $1 WHERE id = $2 RETURNING id, thumbnail_url',
      [destRelative, videoId],
    );

    if (result.rows.length === 0) {
      // Video not in DB yet (maybe not saved yet) — just return the path,
      // frontend will pass it when saving
      res.json({ success: true, thumbnailUrl: destRelative, saved: false });
    } else {
      res.json({ success: true, thumbnailUrl: destRelative, saved: true });
    }
  } catch (err) {
    console.error('Select thumbnail DB error:', err);
    res.status(500).json({ error: 'Failed to update thumbnail in database', details: String(err) });
  }
});

// ============================================================
// POST /api/admin/upload-thumbnail — Upload a thumbnail image (multipart/form-data)
// Form fields: thumbnail (file), videoId (text, optional), series_title (text, optional)
// Returns: { success: boolean, thumbnailUrl: string }
// Used when screenshots are generated client-side (data: URLs) and user selects one
// ============================================================
const thumbUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
});

router.post(
  '/upload-thumbnail',
  thumbUpload.single('thumbnail'),
  async (req: Request, res: Response) => {
    if (!req.file) {
      res.status(400).json({ error: 'No thumbnail file provided' });
      return;
    }

    const videoId = (req.body.videoId as string) || '';
    const seriesTitle = (req.body.series_title || 'misc') as string;
    const seriesSlug =
      seriesTitle
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 50) || 'misc';

    const thumbDir = path.join(MEDIA_ROOT, 'uploads', seriesSlug, 'thumbnails');
    fs.mkdirSync(thumbDir, { recursive: true });

    const thumbName = `${videoId || Date.now()}_thumb.jpg`;
    const relativePath = `uploads/${seriesSlug}/thumbnails/${thumbName}`;
    const fullPath = path.join(thumbDir, thumbName);

    fs.writeFileSync(fullPath, req.file.buffer);

    if (videoId) {
      try {
        await query('UPDATE videos SET thumbnail_url = $1 WHERE id = $2', [relativePath, videoId]);
      } catch (err) {
        console.error('Update thumbnail in DB error:', err);
      }
    }

    res.json({ success: true, thumbnailUrl: relativePath });
  },
);

// ============================================================
// POST /api/admin/upload/video — Upload video file (multipart/form-data)
// Form fields: video (file), series_title (text, optional)
// Returns: { success: boolean, videoPath: string, originalName: string, size: number }
// File is saved to: public/media/uploads/{seriesSlug}/{timestamp}_{name}.mp4
// ============================================================
router.post('/upload/video', upload.single('video'), (req: Request, res: Response) => {
  if (!req.file) {
    res.status(400).json({ error: 'No video file uploaded. Expected multipart field "video".' });
    return;
  }

  // Compute the relative path (relative to MEDIA_ROOT) for serving via /media
  const fullPath = req.file.path;
  const relativePath = path.relative(MEDIA_ROOT, fullPath).split(path.sep).join('/');

  res.json({
    success: true,
    videoPath: relativePath,
    originalName: req.file.originalname,
    size: req.file.size,
  });
});

export default router;
