import json
import math
import sys
from importlib.resources import files
from urllib.parse import quote

from yt_dlp import YoutubeDL
from yt_dlp.postprocessor.common import PostProcessor


protocol = sys.stdout


def send(message):
    protocol.write(json.dumps(message, ensure_ascii=True) + "\n")
    protocol.flush()


class DownloadLogger:
    def debug(self, message):
        if not message.startswith("[debug]"):
            print(message, file=sys.stderr, flush=True)

    def warning(self, message):
        print(message, file=sys.stderr, flush=True)

    def error(self, message):
        print(message, file=sys.stderr, flush=True)


class FinalPath(PostProcessor):
    def __init__(self, paths):
        super().__init__()
        self.paths = paths

    def run(self, info):
        self.paths.append(info["filepath"])
        return [], info


def search_sources(query):
    return [
        "https://music.youtube.com/search?q=" + quote(query, safe="") + "#songs",
        "ytsearch1:" + query,
    ]


def download(request):
    request_id = request["id"]
    query = request["query"]
    paths = []

    def progress(status):
        state = status.get("status")
        if state not in ("downloading", "finished"):
            return
        message = {"type": "progress", "id": request_id, "status": state}
        total = status.get("total_bytes") or status.get("total_bytes_estimate")
        downloaded = status.get("downloaded_bytes")
        if isinstance(total, (int, float)) and total > 0 and isinstance(downloaded, (int, float)):
            percentage = downloaded * 100 / total
            if math.isfinite(percentage):
                message["percentage"] = percentage
        send(message)

    options = {
        "format": "bestaudio/best",
        "paths": {"home": request["home"], "temp": request["temp"]},
        "outtmpl": {"default": "%(title)s [%(id)s].%(ext)s"},
        "playlist_items": "1",
        "overwrites": False,
        "restrictfilenames": True,
        "ffmpeg_location": request["ffmpeg"],
        "js_runtimes": {"deno": {"path": request["deno"]}},
        "postprocessors": [
            {"key": "FFmpegExtractAudio", "preferredcodec": "mp3"},
            {"key": "FFmpegMetadata"},
        ],
        "progress_hooks": [progress],
        "logger": DownloadLogger(),
        "noprogress": True,
    }
    with YoutubeDL(options) as ydl:
        ydl.add_post_processor(FinalPath(paths), when="after_move")
        for source in search_sources(query):
            send({"type": "stage", "id": request_id, "stage": "searching"})
            result = ydl.download([source])
            if result != 0:
                raise RuntimeError(f"yt-dlp failed with exit status {result}")
            if paths:
                break
    if not paths:
        raise RuntimeError(f'No downloadable match was found for "{query}".')
    if len(paths) != 1:
        raise RuntimeError("The downloader did not produce exactly one audio file.")
    return paths[0]


def main():
    sys.stdout = sys.stderr
    solver = files("yt_dlp_ejs.yt.solver")
    if not all(solver.joinpath(name).is_file() for name in ("core.min.js", "lib.min.js")):
        raise RuntimeError("Bundled yt-dlp JavaScript challenge scripts are missing")
    send({"type": "ready", "version": 1})
    for line in sys.stdin:
        request = None
        try:
            request = json.loads(line)
            if request["type"] == "shutdown":
                return
            if request["type"] != "download":
                raise ValueError("Unknown worker request")
            path = download(request)
            send({"type": "complete", "id": request["id"], "path": path})
        except Exception as error:
            request_id = request.get("id") if isinstance(request, dict) else None
            send({"type": "error", "id": request_id, "message": str(error)})


if __name__ == "__main__":
    main()
