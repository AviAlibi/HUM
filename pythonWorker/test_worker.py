import functools
import http.server
import io
import os
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
import wave

import worker


ROOT = Path(__file__).resolve().parent.parent
FFMPEG = ROOT / "node_modules" / "ffmpeg-static" / ("ffmpeg.exe" if os.name == "nt" else "ffmpeg")


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


class WorkerTests(unittest.TestCase):
    def test_search_sources_preserve_music_search_and_fallback(self):
        self.assertEqual(
            worker.search_sources("artist & title"),
            [
                "https://music.youtube.com/search?q=artist%20%26%20title#songs",
                "ytsearch1:artist & title",
            ],
        )

    def test_falls_back_only_when_first_source_has_no_result(self):
        attempts = []

        class FakeYoutubeDL:
            def __init__(self, options):
                self.options = options

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def add_post_processor(self, processor, when):
                self.processor = processor
                assert when == "after_move"

            def download(self, sources):
                attempts.extend(sources)
                if len(attempts) == 2:
                    self.processor.run({"filepath": "song.mp3"})
                return 0

        request = {
            "id": "test",
            "query": "artist title",
            "home": "home",
            "temp": "temp",
            "ffmpeg": "ffmpeg",
            "deno": "deno",
        }
        with patch.object(worker, "YoutubeDL", FakeYoutubeDL), patch.object(worker, "protocol", io.StringIO()):
            self.assertEqual(worker.download(request), "song.mp3")
        self.assertEqual(attempts, worker.search_sources(request["query"]))

    def test_two_downloads_use_final_mp3_paths_and_progress(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            home = root / "music"
            temp = root / "work"
            home.mkdir()
            temp.mkdir()
            for name in ("first", "second"):
                with wave.open(str(root / f"{name}.wav"), "wb") as audio:
                    audio.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
                    audio.writeframes(b"\x00\x00" * 8000)
            handler = functools.partial(QuietHandler, directory=directory)
            server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                messages = io.StringIO()
                with patch.object(worker, "protocol", messages):
                    original = None
                    for name in ("first", "second", "first"):
                        url = f"http://127.0.0.1:{server.server_port}/{name}.wav"
                        with patch.object(worker, "search_sources", return_value=[url]):
                            result = worker.download({
                                "id": name,
                                "query": name,
                                "home": str(home),
                                "temp": str(temp),
                                "ffmpeg": str(FFMPEG),
                                "deno": "deno",
                            })
                        self.assertEqual(Path(result).suffix, ".mp3")
                        self.assertGreater(Path(result).stat().st_size, 0)
                        if name == "first" and original is None:
                            original = Path(result).read_bytes() + b"keep existing"
                            Path(result).write_bytes(original)
                        elif name == "first":
                            self.assertEqual(Path(result).read_bytes(), original)
                self.assertIn('"status": "finished"', messages.getvalue())
            finally:
                server.shutdown()
                server.server_close()
                thread.join()


if __name__ == "__main__":
    unittest.main()
