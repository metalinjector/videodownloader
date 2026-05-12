import { spawn } from "child_process";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PYTHON_PATH = "/home/runner/workspace/.pythonlibs/bin/python3";
const SCRIPT_PATH = path.join(__dirname, "vk_extract.py");

export interface VkVideoInfo {
  title: string;
  thumbnail: string | null;
  duration: number | null;
  uploader: string | null;
  formats: Array<{
    formatId: string;
    ext: string;
    resolution: string;
    filesize: number | null;
    vcodec: string | null;
    acodec: string | null;
    note: string | null;
  }>;
}

/**
 * Run the Python VKVideo extraction script and return parsed JSON result.
 */
export function extractVkVideo(url: string): Promise<VkVideoInfo> {
  return new Promise((resolve, reject) => {
    const proc = spawn(PYTHON_PATH, [SCRIPT_PATH, url], {
      env: { ...process.env },
    });

    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => (stdout += d.toString()));
    proc.stderr.on("data", (d) => (stderr += d.toString()));

    proc.on("close", (code) => {
      try {
        const result = JSON.parse(stdout.trim()) as { error?: string } & VkVideoInfo;
        if (result.error) {
          reject(new Error(result.error));
          return;
        }
        resolve(result as VkVideoInfo);
      } catch {
        reject(new Error(stderr || `VK extractor exited with code ${code}`));
      }
    });

    proc.on("error", reject);
  });
}

/** Decode an HLS format ID back to its stream URL (for downloads) */
export function decodeHlsFormatId(formatId: string): string | null {
  const m = formatId.match(/^hls-\d+-(.+)$/);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return null;
  }
}
