import subprocess
import sys
from pathlib import Path


root = Path(__file__).resolve().parent
subprocess.run(
    [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--onedir",
        "--name",
        "hum-music-worker",
        "--distpath",
        str(root / "dist"),
        "--workpath",
        str(root / "build" / "work"),
        "--specpath",
        str(root / "build"),
        "--collect-all",
        "yt_dlp",
        "--collect-all",
        "yt_dlp_ejs",
        "--collect-all",
        "curl_cffi",
        str(root / "worker.py"),
    ],
    check=True,
)
