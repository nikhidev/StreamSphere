from pathlib import Path
from subprocess import run
from imageio_ffmpeg import get_ffmpeg_exe

base = Path(__file__).resolve().parents[1]
target = base / "media-seed"
target.mkdir(exist_ok=True)
for name in ["above", "blue", "city", "forest"]:
    source = base / "public" / "posters" / (name + ".jpg")
    output = target / (name + ".mp4")
    run([get_ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-y", "-loop", "1", "-i", str(source),
         "-vf", "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,zoompan=z='min(1.0014+zoom,1.16)':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=192:s=960x540:fps=24,fade=t=in:d=0.4,fade=t=out:st=7.3:d=0.7",
         "-t", "8", "-an", "-c:v", "libx264", "-threads", "2", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(output)], check=True)
    print(output.name, output.stat().st_size)
