import { Router, type IRouter } from "express";
import { spawn } from "child_process";
import { mkdtemp, unlink, rm, readdir } from "fs/promises";
import { createReadStream } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { GetVideoInfoBody, GetVideoInfoResponse, DownloadVideoQueryParams } from "@workspace/api-zod";
import { extractVkVideo, decodeHlsFormatId } from "../lib/vkVideoExtract";

const router: IRouter = Router();

const YT_DLP_PATH = "/home/runner/workspace/.pythonlibs/bin/yt-dlp";

function runYtDlp(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(YT_DLP_PATH, args, {
      env: { ...process.env, PATH: process.env.PATH },
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => (stdout += d.toString()));
    proc.stderr.on("data", (d) => (stderr += d.toString()));
    proc.on("close", (code) => {
      if (code === 0) {
        resolve(stdout);
      } else {
        reject(new Error(stderr || `yt-dlp exited with code ${code}`));
      }
    });
    proc.on("error", reject);
  });
}

/** Returns true if the error looks like a VK player extraction failure */
function isVkExtractError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.message.includes("[vk]") ||
    err.message.includes("player params") ||
    err.message.includes("vkvideo") ||
    err.message.includes("VKPlay")
  );
}

type RawFormat = {
  format_id: string;
  ext: string;
  url?: string | null;
  resolution?: string | null;
  width?: number | null;
  height?: number | null;
  filesize?: number | null;
  filesize_approx?: number | null;
  vcodec?: string | null;
  acodec?: string | null;
  video_ext?: string | null;
  audio_ext?: string | null;
  protocol?: string | null;
  format_note?: string | null;
  abr?: number | null;
  tbr?: number | null;
};

type RawSubtitleEntry = {
  url?: string;
  ext: string;
  name?: string;
};

type RawInfo = {
  title?: string;
  thumbnail?: string;
  duration?: number;
  uploader?: string;
  formats: RawFormat[];
  subtitles?: Record<string, RawSubtitleEntry[]>;
  automatic_captions?: Record<string, RawSubtitleEntry[]>;
};

/** True if the format carries a video stream */
function fHasVideo(f: RawFormat): boolean {
  if (f.vcodec && f.vcodec !== "none") return true;
  if (f.video_ext && f.video_ext !== "none") return true;
  return false;
}

/** True if the format carries an audio stream.
 *  HLS/DASH muxed streams (vcodec=null, acodec=null/"none") are assumed to include audio. */
function fHasAudio(f: RawFormat): boolean {
  if (f.acodec && f.acodec !== "none") return true;
  if (f.audio_ext && f.audio_ext !== "none") return true;
  // HLS/DASH with video but no explicit audio info → treat as muxed (audio included)
  // Note: audio_ext can be the string "none" (truthy) when no separate audio stream
  const isHls = f.protocol?.startsWith("m3u8") || f.protocol?.startsWith("dash");
  const noExplicitAudio =
    (!f.acodec || f.acodec === "none") &&
    (!f.audio_ext || f.audio_ext === "none");
  if (isHls && fHasVideo(f) && noExplicitAudio) return true;
  return false;
}

/** Try to extract a pixel-height from a URL path segment (e.g. ".../1080/...") */
function guessHeightFromUrl(url: string): number | null {
  const m = url.match(/\/(\d{3,4})p?(?:\/|$|-)/);
  if (m) return parseInt(m[1]);
  return null;
}

function buildFormatsFromYtDlp(rawFormats: RawFormat[]) {
  const hasVideoTrack = fHasVideo;
  const hasAudioTrack = fHasAudio;
  const hasSeparateAudio = rawFormats.some(
    (f) => hasAudioTrack(f) && !hasVideoTrack(f)
  );

  // Combined (video+audio in one stream)
  const combined = rawFormats
    .filter((f) => hasVideoTrack(f) && hasAudioTrack(f))
    .map((f) => {
      const guessedH = f.url ? guessHeightFromUrl(f.url) : null;
      const h = f.height ?? guessedH;
      const resolution =
        f.resolution ??
        (h ? `${f.width ?? "?"}x${h}` : null) ??
        (guessedH ? `?x${guessedH}` : "unknown");
      return {
        formatId: f.format_id,
        ext: f.ext,
        resolution,
        filesize: f.filesize ?? f.filesize_approx ?? null,
        vcodec: f.vcodec ?? null,
        acodec: f.acodec ?? null,
        note: f.format_note ?? null,
      };
    })
    .filter(
      (f, i, arr) =>
        arr.findIndex((x) => x.resolution === f.resolution && x.ext === f.ext) === i
    );

  // Merged (video-only + separate audio joined via ffmpeg)
  const mergedFormats: typeof combined = [];
  if (hasSeparateAudio) {
    const audioOnlyFormats = rawFormats.filter(
      (f) => hasAudioTrack(f) && !hasVideoTrack(f)
    );
    const bestAudioSize = audioOnlyFormats.reduce<number | null>((best, f) => {
      const sz = f.filesize ?? f.filesize_approx ?? null;
      if (sz == null) return best;
      return best == null || sz > best ? sz : best;
    }, null);

    const seenHeights = new Set<number>();
    for (const f of rawFormats) {
      if (hasVideoTrack(f) && !hasAudioTrack(f) && f.height) {
        seenHeights.add(f.height);
      }
    }
    const heights = [...seenHeights].sort((a, b) => b - a);

    for (const h of heights) {
      const videoFormatsAtH = rawFormats.filter(
        (f) => f.height === h && hasVideoTrack(f) && !hasAudioTrack(f)
      );
      const rep = videoFormatsAtH[0];
      const resolution = rep ? `${rep.width ?? "?"}x${h}` : `?x${h}`;

      const alreadyCovered = combined.some((c) => {
        const m = c.resolution.match(/\d+x(\d+)/);
        return m && parseInt(m[1]) === h;
      });
      if (alreadyCovered) continue;

      const bestVideoSize = videoFormatsAtH.reduce<number | null>((best, f) => {
        const sz = f.filesize ?? f.filesize_approx ?? null;
        if (sz == null) return best;
        return best == null || sz > best ? sz : best;
      }, null);
      const estimatedSize =
        bestVideoSize != null && bestAudioSize != null
          ? bestVideoSize + bestAudioSize
          : bestVideoSize ?? null;

      mergedFormats.push({
        formatId: `merged:${h}`,
        ext: "mp4",
        resolution,
        filesize: estimatedSize,
        vcodec: "h264",
        acodec: "aac",
        note: "Merged",
      });
    }
  }

  return [...combined, ...mergedFormats].sort((a, b) => {
    const parseH = (r: string) => {
      const m = r.match(/\d+x(\d+)/);
      return m ? parseInt(m[1]) : 0;
    };
    return parseH(b.resolution) - parseH(a.resolution);
  });
}

function buildAudioFormatsFromYtDlp(rawFormats: RawFormat[]) {
  return rawFormats
    .filter((f) => fHasAudio(f) && !fHasVideo(f))
    .map((f) => {
      const bitrate = f.abr ?? f.tbr ?? null;
      const note = f.format_note ?? (bitrate ? `${Math.round(bitrate)}k` : null);
      return {
        formatId: f.format_id,
        ext: f.ext,
        resolution: "audio only",
        filesize: f.filesize ?? f.filesize_approx ?? null,
        vcodec: null,
        acodec: f.acodec ?? null,
        note,
      };
    })
    .filter(
      (f, i, arr) =>
        arr.findIndex((x) => x.ext === f.ext && x.note === f.note) === i
    )
    .sort((a, b) => {
      const parseKbps = (n: string | null) => {
        if (!n) return 0;
        const m = n.match(/(\d+)k/);
        return m ? parseInt(m[1]) : 0;
      };
      return parseKbps(b.note) - parseKbps(a.note);
    });
}

const PREFERRED_SUB_EXTS = ["srt", "vtt", "ttml", "json3", "srv3"];

function buildSubtitlesFromYtDlp(info: RawInfo) {
  const result: { lang: string; name: string | null; ext: string; isAuto: boolean }[] = [];

  const processLangMap = (
    map: Record<string, RawSubtitleEntry[]> | undefined,
    isAuto: boolean
  ) => {
    if (!map) return;
    for (const [lang, entries] of Object.entries(map)) {
      if (!entries || entries.length === 0) continue;
      // Pick preferred ext
      let picked = entries[0];
      for (const preferred of PREFERRED_SUB_EXTS) {
        const found = entries.find((e) => e.ext === preferred);
        if (found) { picked = found; break; }
      }
      result.push({
        lang,
        name: picked.name ?? null,
        ext: picked.ext,
        isAuto,
      });
    }
  };

  processLangMap(info.subtitles, false);
  processLangMap(info.automatic_captions, true);

  // Sort: real subs first, then auto; alphabetically by lang within each group
  return result.sort((a, b) => {
    if (a.isAuto !== b.isAuto) return a.isAuto ? 1 : -1;
    return a.lang.localeCompare(b.lang);
  });
}

router.post("/video/info", async (req, res): Promise<void> => {
  const parsed = GetVideoInfoBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { url } = parsed.data;

  // --- Try yt-dlp first ---
  try {
    const raw = await runYtDlp(["--dump-json", "--no-playlist", url]);
    const info = JSON.parse(raw) as RawInfo;

    res.json(
      GetVideoInfoResponse.parse({
        title: info.title ?? "Unknown",
        thumbnail: info.thumbnail ?? null,
        duration: info.duration ?? null,
        uploader: info.uploader ?? null,
        formats: buildFormatsFromYtDlp(info.formats),
        audioFormats: buildAudioFormatsFromYtDlp(info.formats),
        subtitles: buildSubtitlesFromYtDlp(info),
      })
    );
    return;
  } catch (ytdlpErr) {
    const isVkError = isVkExtractError(ytdlpErr);
    req.log.warn(
      { isVkError, err: ytdlpErr },
      "yt-dlp failed, trying VKVideo fallback if applicable"
    );

    if (!isVkError) {
      const msg =
        ytdlpErr instanceof Error ? ytdlpErr.message : "Failed to extract video info";
      res.status(400).json({ error: msg });
      return;
    }
  }

  // --- VKVideo custom extraction fallback ---
  try {
    const info = await extractVkVideo(url);
    res.json(GetVideoInfoResponse.parse(info));
  } catch (vkErr) {
    req.log.error({ err: vkErr }, "VKVideo custom extraction failed");
    const msg = vkErr instanceof Error ? vkErr.message : "Failed to extract video info";
    res.status(400).json({ error: msg });
  }
});

router.get("/video/download", async (req, res): Promise<void> => {
  const parsed = DownloadVideoQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { url, formatId, title, ext } = parsed.data;
  const safeTitle = (title ?? "video").replace(/[^a-zA-Z0-9\s\-_.]/g, "_");

  // --- HLS format from VK custom extractor ---
  const hlsUrl = decodeHlsFormatId(formatId);
  if (hlsUrl) {
    const filename = `${safeTitle}.${ext ?? "mp4"}`;
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Type", "application/octet-stream");
    const proc = spawn(YT_DLP_PATH, ["--no-playlist", "-o", "-", hlsUrl], {
      env: { ...process.env, PATH: process.env.PATH },
    });
    proc.stdout.pipe(res);
    proc.stderr.on("data", (d) =>
      req.log.debug({ msg: d.toString() }, "yt-dlp hls stderr")
    );
    proc.on("error", (err) => {
      req.log.error({ err }, "yt-dlp HLS process error");
      if (!res.headersSent) res.status(500).json({ error: "Download failed" });
    });
    proc.on("close", (code) => {
      if (code !== 0) req.log.warn({ code }, "yt-dlp HLS non-zero exit");
    });
    return;
  }

  // --- Subtitle download ---
  const subtitleMatch = formatId.match(/^subtitle(-auto)?:(.+)$/);
  if (subtitleMatch) {
    const isAuto = !!subtitleMatch[1];
    const lang = subtitleMatch[2];
    const subExt = ext ?? "vtt";
    let tmpDir: string | null = null;
    try {
      tmpDir = await mkdtemp(join(tmpdir(), "videodl-sub-"));
      const tmpBase = join(tmpDir, "sub");
      await runYtDlp([
        "--no-playlist",
        "--skip-download",
        "--sub-langs", lang,
        "--sub-format", `${subExt}/best`,
        ...(isAuto ? ["--write-auto-sub"] : ["--write-subs"]),
        "-o", tmpBase,
        url,
      ]);
      const files = await readdir(tmpDir);
      const subFile = files.find((f) => f !== "sub");
      if (!subFile) {
        res.status(404).json({ error: "Subtitle file not found" });
        return;
      }
      const subPath = join(tmpDir, subFile);
      const actualExt = subFile.split(".").pop() ?? subExt;
      const filename = `${safeTitle}.${lang}.${actualExt}`;
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      await new Promise<void>((resolve, reject) => {
        const stream = createReadStream(subPath);
        stream.pipe(res);
        stream.on("end", resolve);
        stream.on("error", reject);
      });
    } catch (err) {
      req.log.error({ err }, "Subtitle download failed");
      if (!res.headersSent)
        res.status(500).json({ error: "Subtitle download failed" });
    } finally {
      if (tmpDir) rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
    return;
  }

  // --- Merged format (video+audio via ffmpeg, requires temp file) ---
  const mergedMatch = formatId.match(/^merged:(\d+)$/);
  if (mergedMatch) {
    const height = mergedMatch[1];
    const formatSelector = `bestvideo[height<=${height}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=${height}]+bestaudio/best[height<=${height}]`;
    const filename = `${safeTitle}.mp4`;
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Type", "application/octet-stream");
    let tmpDir: string | null = null;
    let tmpFile: string | null = null;
    try {
      tmpDir = await mkdtemp(join(tmpdir(), "videodl-"));
      tmpFile = join(tmpDir, `video.mp4`);
      await runYtDlp([
        "-f", formatSelector,
        "--merge-output-format", "mp4",
        "--no-playlist",
        "-o", tmpFile,
        url,
      ]);
      await new Promise<void>((resolve, reject) => {
        const stream = createReadStream(tmpFile!);
        stream.pipe(res);
        stream.on("end", resolve);
        stream.on("error", reject);
      });
    } catch (err) {
      req.log.error({ err }, "Merged download failed");
      if (!res.headersSent)
        res.status(500).json({ error: "Merged download failed" });
    } finally {
      if (tmpFile) unlink(tmpFile).catch(() => {});
      if (tmpDir) rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
    return;
  }

  // --- Regular yt-dlp format ---
  const filename = `${safeTitle}.${ext ?? "mp4"}`;
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Content-Type", "application/octet-stream");
  const proc = spawn(
    YT_DLP_PATH,
    ["-f", formatId, "--no-playlist", "-o", "-", url],
    { env: { ...process.env, PATH: process.env.PATH } }
  );
  proc.stdout.pipe(res);
  proc.stderr.on("data", (d) =>
    req.log.debug({ msg: d.toString() }, "yt-dlp stderr")
  );
  proc.on("error", (err) => {
    req.log.error({ err }, "yt-dlp process error");
    if (!res.headersSent) res.status(500).json({ error: "Download failed" });
  });
  proc.on("close", (code) => {
    if (code !== 0) req.log.warn({ code }, "yt-dlp non-zero exit");
  });
});

export default router;
