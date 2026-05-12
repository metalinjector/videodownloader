#!/usr/bin/env python3
"""
Custom VKVideo extractor.
Fetches a ctv.by (or similar) page, finds the vkvideo.ru embed,
then parses the HLS master playlist to enumerate quality variants.
Outputs JSON to stdout.
"""

import sys
import json
import re
import urllib.parse

sys.path.insert(0, "/home/runner/workspace/.pythonlibs/lib/python3.11/site-packages")
import requests

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/120.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "ru-RU,ru;q=0.9,en;q=0.8",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
}


def fetch(url, referer=None):
    headers = dict(HEADERS)
    if referer:
        headers["Referer"] = referer
    session = requests.Session()
    r = session.get(url, headers=headers, timeout=15)
    r.raise_for_status()
    return r.text


def find_vk_embed(html):
    m = re.search(
        r'(?:src|href)=["\']?(https?://(?:vkvideo\.ru|vk\.com)/video_ext\.php\?[^"\'>\s]+)',
        html,
        re.IGNORECASE,
    )
    return m.group(1) if m else None


def parse_m3u8(m3u8_text, cdn_base):
    variants = []
    lines = m3u8_text.splitlines()
    for i, line in enumerate(lines):
        line = line.strip()
        if not line.startswith("#EXT-X-STREAM-INF:"):
            continue
        res_m = re.search(r"RESOLUTION=(\d+x\d+)", line)
        bw_m = re.search(r"BANDWIDTH=(\d+)", line)
        url_line = lines[i + 1].strip() if i + 1 < len(lines) else ""
        if not url_line or url_line.startswith("#"):
            continue
        resolution = res_m.group(1) if res_m else "unknown"
        bandwidth = int(bw_m.group(1)) if bw_m else 0
        stream_url = url_line if url_line.startswith("http") else cdn_base + url_line
        variants.append({"resolution": resolution, "bandwidth": bandwidth, "url": stream_url})
    return sorted(variants, key=lambda x: -x["bandwidth"])


def extract_from_embed(embed_url, referer):
    html = fetch(embed_url, referer)

    title_m = re.search(r'"title":"([^"]+)"', html)
    title = title_m.group(1) if title_m else "Video"

    thumb_m = re.search(r'"thumbnail":"([^"]+)"', html)
    thumbnail = thumb_m.group(1).replace("\\/", "/") if thumb_m else None

    dur_m = re.search(r'"duration":(\d+)', html)
    duration = int(dur_m.group(1)) if dur_m else None

    hls_m = re.search(r'"hls":"(https?:[^"]+)"', html)
    if not hls_m:
        raise RuntimeError("Could not find HLS stream in VKVideo page")

    hls_url = hls_m.group(1).replace("\\/", "/")
    cdn_base = urllib.parse.urlparse(hls_url).scheme + "://" + urllib.parse.urlparse(hls_url).netloc

    m3u8_text = fetch(hls_url, embed_url)
    variants = parse_m3u8(m3u8_text, cdn_base)

    if not variants:
        raise RuntimeError("No quality variants found in HLS playlist")

    formats = []
    for i, v in enumerate(variants):
        encoded = urllib.parse.quote(v["url"], safe="")
        formats.append({
            "formatId": f"hls-{i}-{encoded}",
            "ext": "mp4",
            "resolution": v["resolution"],
            "filesize": None,
            "vcodec": "h264",
            "acodec": "aac",
            "note": f"HLS {v['resolution']}",
        })

    return {
        "title": title,
        "thumbnail": thumbnail,
        "duration": duration,
        "uploader": None,
        "formats": formats,
    }


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "No URL provided"}))
        sys.exit(1)

    url = sys.argv[1]
    is_embed = re.search(r"vkvideo\.ru/video_ext\.php|vk\.com/video_ext\.php", url, re.I)

    try:
        if is_embed:
            result = extract_from_embed(url, "https://ctv.by/")
        else:
            html = fetch(url)
            embed_url = find_vk_embed(html)
            if not embed_url:
                print(json.dumps({"error": "No VKVideo embed found on this page"}))
                sys.exit(1)
            result = extract_from_embed(embed_url, url)

        print(json.dumps(result))
    except Exception as e:
        print(json.dumps({"error": str(e)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
