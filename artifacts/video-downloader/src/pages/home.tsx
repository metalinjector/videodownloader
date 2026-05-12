import { useState } from "react";
import { useGetVideoInfo } from "@workspace/api-client-react";
import type { VideoInfo, VideoFormat, SubtitleTrack } from "@workspace/api-client-react";
import {
  Download, Search, AlertCircle, FileVideo, FileAudio, Clock,
  HardDrive, ArrowLeft, Merge, Captions, Music,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

function formatBytes(bytes?: number | null) {
  if (!bytes) return null;
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${mb.toFixed(1)} MB`;
}

function formatDuration(seconds?: number | null) {
  if (!seconds) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function getHeight(resolution: string): number {
  const m = resolution.match(/\d+x(\d+)/);
  return m ? parseInt(m[1]) : 0;
}

type FormatKind = "combined" | "merged" | "video-only" | "audio-only";

function getFormatKind(format: VideoFormat): FormatKind {
  const hasVideo = !!format.vcodec && format.vcodec !== "none";
  const hasAudio = !!format.acodec && format.acodec !== "none";
  if (format.formatId.startsWith("merged:")) return "merged";
  if (hasVideo && hasAudio) return "combined";
  if (hasVideo && !hasAudio) return "video-only";
  return "audio-only";
}

function FormatCard({
  format,
  onDownload,
}: {
  format: VideoFormat;
  onDownload: (f: VideoFormat) => void;
}) {
  const kind = getFormatKind(format);
  const sizeStr = formatBytes(format.filesize);
  const isAudio = kind === "audio-only";

  return (
    <Card
      key={format.formatId}
      data-testid={`card-format-${format.formatId}`}
      className="border-muted bg-card hover:border-primary/50 transition-colors group"
    >
      <CardContent className="p-4 flex flex-col h-full justify-between gap-4">
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <Badge variant="secondary" className="font-mono text-sm bg-secondary/50">
              {isAudio
                ? (format.note ?? format.acodec ?? "audio")
                : format.resolution}
            </Badge>
            <Badge variant="outline" className="text-muted-foreground uppercase border-muted-foreground/20">
              {format.ext}
            </Badge>
          </div>

          <div className="flex flex-wrap gap-2 text-xs">
            {kind === "combined" && (
              <span className="flex items-center gap-1 text-green-400/90 font-medium">
                <FileAudio className="w-3 h-3" />
                Video + Audio
              </span>
            )}
            {kind === "merged" && (
              <span className="flex items-center gap-1 text-blue-400/90 font-medium">
                <Merge className="w-3 h-3" />
                Video + Audio (merged)
              </span>
            )}
            {kind === "video-only" && (
              <span className="flex items-center gap-1 text-orange-400/70">
                <FileVideo className="w-3 h-3" />
                Video only
              </span>
            )}
            {sizeStr && (
              <span
                className="flex items-center gap-1 font-mono text-muted-foreground"
                title={kind === "merged" ? "Approximate size (video + audio streams)" : undefined}
              >
                <HardDrive className="w-3 h-3" />
                {kind === "merged" ? `~${sizeStr}` : sizeStr}
              </span>
            )}
          </div>
        </div>

        <Button
          data-testid={`button-download-${format.formatId}`}
          onClick={() => onDownload(format)}
          className="w-full mt-auto opacity-90 group-hover:opacity-100 transition-opacity"
          variant={kind === "combined" || kind === "merged" ? "default" : "secondary"}
        >
          <Download className="w-4 h-4 mr-2" />
          Download
        </Button>
      </CardContent>
    </Card>
  );
}

function SubtitleRow({
  sub,
  onDownload,
}: {
  sub: SubtitleTrack;
  onDownload: (s: SubtitleTrack) => void;
}) {
  return (
    <div className="flex items-center gap-3 py-2.5 px-3 rounded-lg hover:bg-muted/40 transition-colors group">
      <div className="flex-1 flex items-center gap-2.5 min-w-0">
        <Badge variant="secondary" className="font-mono shrink-0">
          {sub.lang}
        </Badge>
        <span className="text-sm text-muted-foreground truncate">
          {sub.name ?? sub.lang}
        </span>
        {sub.isAuto && (
          <Badge variant="outline" className="text-muted-foreground/60 text-xs shrink-0 border-muted-foreground/20">
            auto
          </Badge>
        )}
        <Badge variant="outline" className="text-muted-foreground uppercase text-xs shrink-0 border-muted-foreground/20">
          {sub.ext}
        </Badge>
      </div>
      <Button
        size="sm"
        variant="ghost"
        className="opacity-60 group-hover:opacity-100 transition-opacity shrink-0"
        onClick={() => onDownload(sub)}
      >
        <Download className="w-3.5 h-3.5 mr-1.5" />
        Download
      </Button>
    </div>
  );
}

/** Sanitize a string so it's safe to use as a filename */
function sanitizeFilename(name: string): string {
  // Use unicode escapes for < and > to avoid confusing the JSX parser
  return name.replace(/[\\/:*?"\u003c\u003e|]/g, "_").trim();
}

export default function Home() {
  const [url, setUrl] = useState("");
  const [videoInfo, setVideoInfo] = useState<VideoInfo | null>(null);
  const [customFilename, setCustomFilename] = useState("");

  const getInfo = useGetVideoInfo();

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setVideoInfo(null);
    setCustomFilename("");
    getInfo.mutate(
      { data: { url: url.trim() } },
      {
        onSuccess: (data) => {
          setVideoInfo(data);
          setCustomFilename(sanitizeFilename(data.title));
        },
      }
    );
  };

  const handleDownload = (format: VideoFormat) => {
    if (!videoInfo) return;
    const title = customFilename.trim() || videoInfo.title;
    const downloadUrl =
      `/api/video/download` +
      `?url=${encodeURIComponent(url.trim())}` +
      `&formatId=${encodeURIComponent(format.formatId)}` +
      `&title=${encodeURIComponent(title)}` +
      `&ext=${format.ext}`;
    window.location.href = downloadUrl;
  };

  const handleSubtitleDownload = (sub: SubtitleTrack) => {
    if (!videoInfo) return;
    const title = customFilename.trim() || videoInfo.title;
    const formatId = sub.isAuto ? `subtitle-auto:${sub.lang}` : `subtitle:${sub.lang}`;
    const downloadUrl =
      `/api/video/download` +
      `?url=${encodeURIComponent(url.trim())}` +
      `&formatId=${encodeURIComponent(formatId)}` +
      `&title=${encodeURIComponent(title)}` +
      `&ext=${sub.ext}`;
    window.location.href = downloadUrl;
  };

  const videoFormats = videoInfo
    ? [...videoInfo.formats].sort((a, b) => getHeight(b.resolution) - getHeight(a.resolution))
    : [];
  const audioFormats = videoInfo?.audioFormats ?? [];
  const subtitles = videoInfo?.subtitles ?? [];
  const realSubs = subtitles.filter((s) => !s.isAuto);
  const autoSubs = subtitles.filter((s) => s.isAuto);

  const tabCount = (n: number) =>
    n > 0 ? (
      <span className="ml-1.5 text-xs bg-primary/20 text-primary rounded-full px-1.5 py-px font-mono">
        {n}
      </span>
    ) : null;

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col items-center justify-center p-6 sm:p-12 selection:bg-primary selection:text-primary-foreground">
      <div className="w-full max-w-3xl space-y-8">

        {/* Header */}
        <div className="space-y-2 text-center animate-in fade-in slide-in-from-bottom-4 duration-500">
          <div className="inline-flex items-center justify-center p-3 bg-primary/10 rounded-2xl mb-4">
            <Download className="w-8 h-8 text-primary" />
          </div>
          <h1 className="text-4xl font-bold tracking-tight">Downloader</h1>
          <p className="text-muted-foreground font-mono text-sm uppercase tracking-widest">
            Fast. Capable. No-nonsense.
          </p>
          <p className="text-muted-foreground/50 text-xs">
            YouTube · VK · TikTok · Instagram · Twitter/X · Vimeo · Twitch · Dailymotion · Facebook · Rumble · Bilibili · и ещё 1000+ сайтов
          </p>
        </div>

        {/* Input state */}
        {!videoInfo && (
          <form onSubmit={handleSearch} className="relative group animate-in fade-in zoom-in-95 duration-500 delay-150 fill-mode-both">
            <div className="absolute inset-0 bg-primary/20 rounded-xl blur-xl transition-all group-hover:bg-primary/30 group-focus-within:bg-primary/40 -z-10" />
            <Card className="border-muted shadow-2xl bg-card/80 backdrop-blur-sm overflow-hidden">
              <CardContent className="p-2 sm:p-3 flex items-center gap-2">
                <div className="relative flex-1">
                  <div className="absolute inset-y-0 left-3 flex items-center pointer-events-none">
                    <Search className="h-5 w-5 text-muted-foreground" />
                  </div>
                  <Input
                    data-testid="input-url"
                    className="pl-10 py-6 text-lg border-0 bg-transparent ring-0 focus-visible:ring-0 focus-visible:ring-offset-0 placeholder:text-muted-foreground/50"
                    placeholder="Paste video URL..."
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    disabled={getInfo.isPending}
                    autoFocus
                  />
                </div>
                <Button
                  data-testid="button-submit"
                  type="submit"
                  size="lg"
                  className="h-12 px-6 sm:px-8 shrink-0 font-bold transition-transform active:scale-95"
                  disabled={getInfo.isPending || !url.trim()}
                >
                  {getInfo.isPending ? <Spinner className="mr-2" /> : null}
                  {getInfo.isPending ? "Extracting..." : "Get formats"}
                </Button>
              </CardContent>
            </Card>

            {getInfo.isError && (
              <Alert variant="destructive" className="mt-6 border-destructive/50 bg-destructive/10 animate-in fade-in slide-in-from-top-2">
                <AlertCircle className="h-4 w-4" />
                <AlertTitle>Extraction Failed</AlertTitle>
                <AlertDescription>
                  Could not retrieve formats for this URL. Please check the URL and try again.
                </AlertDescription>
              </Alert>
            )}
          </form>
        )}

        {/* Results state */}
        {videoInfo && (
          <div className="space-y-6 animate-in fade-in slide-in-from-bottom-8 duration-500">
            <Button
              data-testid="button-back"
              variant="ghost"
              className="text-muted-foreground hover:text-foreground -ml-4"
              onClick={() => { setVideoInfo(null); setUrl(""); }}
            >
              <ArrowLeft className="mr-2 h-4 w-4" />
              Download another video
            </Button>

            {/* Video info card */}
            <Card className="border-muted bg-card shadow-xl overflow-hidden flex flex-col md:flex-row">
              {videoInfo.thumbnail && (
                <div className="md:w-1/3 aspect-video md:aspect-auto bg-muted relative">
                  <img
                    src={videoInfo.thumbnail}
                    alt={videoInfo.title}
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                  {videoInfo.duration && (
                    <div className="absolute bottom-2 right-2 bg-black/80 backdrop-blur-sm px-2 py-1 rounded text-xs font-mono font-medium text-white flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {formatDuration(videoInfo.duration)}
                    </div>
                  )}
                </div>
              )}
              <div className="p-6 flex-1 flex flex-col justify-center space-y-4">
                <h2 className="text-xl sm:text-2xl font-bold line-clamp-2" title={videoInfo.title}>
                  {videoInfo.title}
                </h2>
                {videoInfo.uploader && (
                  <p className="text-muted-foreground flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-primary/20 flex items-center justify-center text-primary text-xs font-bold uppercase">
                      {videoInfo.uploader.charAt(0)}
                    </span>
                    {videoInfo.uploader}
                  </p>
                )}
              </div>
            </Card>

            {/* Filename input */}
            <div className="flex items-center gap-3 px-1">
              <label className="text-sm text-muted-foreground shrink-0 font-medium">
                Filename
              </label>
              <div className="relative flex-1">
                <Input
                  value={customFilename}
                  onChange={(e) => setCustomFilename(e.target.value)}
                  placeholder={sanitizeFilename(videoInfo.title) || "video"}
                  className="pr-20 font-mono text-sm h-9"
                />
                {customFilename.trim() && (
                  <button
                    type="button"
                    onClick={() => setCustomFilename(sanitizeFilename(videoInfo.title))}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground/60 hover:text-muted-foreground transition-colors"
                  >
                    Reset
                  </button>
                )}
              </div>
              <span className="text-xs text-muted-foreground/50 shrink-0">
                .ext added automatically
              </span>
            </div>

            {/* Tabs */}
            <Tabs defaultValue="video">
              <TabsList className="w-full justify-start bg-muted/50 mb-4">
                <TabsTrigger value="video" className="flex items-center gap-1.5">
                  <FileVideo className="w-4 h-4" />
                  Video
                  {tabCount(videoFormats.length)}
                </TabsTrigger>
                <TabsTrigger value="audio" className="flex items-center gap-1.5">
                  <Music className="w-4 h-4" />
                  Audio
                  {tabCount(audioFormats.length)}
                </TabsTrigger>
                <TabsTrigger value="subtitles" className="flex items-center gap-1.5">
                  <Captions className="w-4 h-4" />
                  Subtitles
                  {tabCount(subtitles.length)}
                </TabsTrigger>
              </TabsList>

              {/* Video tab */}
              <TabsContent value="video">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {videoFormats.map((format) => (
                    <FormatCard key={format.formatId} format={format} onDownload={handleDownload} />
                  ))}
                  {videoFormats.length === 0 && (
                    <EmptyState message="No video formats found for this URL." />
                  )}
                </div>
              </TabsContent>

              {/* Audio tab */}
              <TabsContent value="audio">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {audioFormats.map((format) => (
                    <FormatCard key={format.formatId} format={format} onDownload={handleDownload} />
                  ))}
                  {audioFormats.length === 0 && (
                    <EmptyState message="No audio-only formats available for this URL." />
                  )}
                </div>
              </TabsContent>

              {/* Subtitles tab */}
              <TabsContent value="subtitles">
                {subtitles.length === 0 ? (
                  <EmptyState message="No subtitles found for this video." />
                ) : (
                  <Card className="border-muted bg-card">
                    <CardContent className="p-2 divide-y divide-muted">
                      {realSubs.length > 0 && (
                        <>
                          <p className="text-xs text-muted-foreground uppercase tracking-wider px-3 pt-3 pb-1 font-medium">
                            Subtitles
                          </p>
                          {realSubs.map((sub) => (
                            <SubtitleRow
                              key={`${sub.lang}-${sub.ext}`}
                              sub={sub}
                              onDownload={handleSubtitleDownload}
                            />
                          ))}
                        </>
                      )}
                      {autoSubs.length > 0 && (
                        <>
                          <p className="text-xs text-muted-foreground uppercase tracking-wider px-3 pt-3 pb-1 font-medium">
                            Auto-generated
                          </p>
                          {autoSubs.map((sub) => (
                            <SubtitleRow
                              key={`${sub.lang}-${sub.ext}-auto`}
                              sub={sub}
                              onDownload={handleSubtitleDownload}
                            />
                          ))}
                        </>
                      )}
                    </CardContent>
                  </Card>
                )}
              </TabsContent>
            </Tabs>
          </div>
        )}
      </div>
    </div>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="col-span-full py-12 text-center text-muted-foreground border border-dashed border-muted rounded-xl bg-card/50">
      {message}
    </div>
  );
}
