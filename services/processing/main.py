import os
import re
from collections import Counter
from pathlib import Path
from secrets import compare_digest
from subprocess import DEVNULL, PIPE, TimeoutExpired, run
from threading import BoundedSemaphore

from fastapi import Depends, FastAPI, Header, HTTPException
from imageio_ffmpeg import get_ffmpeg_exe
from pydantic import BaseModel, ConfigDict, Field

app = FastAPI(title="StreamSphere processing")
slot = BoundedSemaphore(1)
media_root = Path(os.getenv("MEDIA_ROOT", ".data/media")).resolve()
source_pattern = re.compile(r"inputs/[a-f0-9-]{36}\.(mp4|webm)")
output_pattern = re.compile(r"outputs/[a-f0-9-]{36}")
duration_pattern = re.compile(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)")

def access(x_service_key: str = Header(default="")):
    key = os.getenv("SERVICE_KEY", "")
    if not key or not compare_digest(key.encode(), x_service_key.encode()):
        raise HTTPException(401, "Service key required")

class Work(BaseModel):
    source: str = Field(max_length=64)
    output: str = Field(max_length=64)

class Title(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str
    genre: str
    year: int

class View(BaseModel):
    genre: str
    seconds: float = Field(ge=0, le=7200)

class Profile(BaseModel):
    items: list[Title] = Field(max_length=100)
    history: list[View] = Field(max_length=50)

@app.get("/health")
def health():
    return {"status": "ok"}

@app.post("/recommend", dependencies=[Depends(access)])
def recommend(data: Profile):
    scores = Counter()
    for record in data.history:
        scores[record.genre] += min(record.seconds, 300)
    items = sorted(data.items, key=lambda title: (-scores[title.genre], -title.year, title.id))[:8]
    return {"items": items, "watched": len(data.history), "seconds_by_genre": dict(scores)}

@app.post("/transcode", dependencies=[Depends(access)])
def transcode(work: Work):
    if not source_pattern.fullmatch(work.source) or not output_pattern.fullmatch(work.output):
        raise HTTPException(422,"Invalid media keys")
    source = media_root / work.source
    output = media_root / (work.output + ".mp4")
    thumbnail = media_root / (work.output + ".jpg")
    if not source.is_file() or not 16 <= source.stat().st_size <= 18*1024*1024:
        raise HTTPException(422,"Source missing or out of bounds")
    if not slot.acquire(blocking=False):
        raise HTTPException(429,"Worker busy")
    try:
        output.parent.mkdir(exist_ok=True)
        ffmpeg = get_ffmpeg_exe()
        command = [ffmpeg, "-nostdin", "-hide_banner", "-y", "-protocol_whitelist", "file",
                   "-threads", "2", "-i", str(source), "-t", "120", "-map", "0:v:0",
                   "-map", "0:a:0?", "-vf", "scale=960:540:force_original_aspect_ratio=decrease,pad=960:540:(ow-iw)/2:(oh-ih)/2,setsar=1",
                   "-r", "24", "-c:v", "libx264", "-threads", "2", "-preset", "veryfast",
                   "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", str(output)]
        result = run(command, stdout=DEVNULL, stderr=PIPE, timeout=60)
        duration = duration_pattern.search(result.stderr.decode(errors="replace"))
        if result.returncode or not duration:
            raise HTTPException(422,"Could not decode the test asset")
        hours, minutes, seconds = map(float,duration.groups())
        actual = min(120, hours*3600 + minutes*60 + seconds)
        if actual <= 0:
            raise HTTPException(422,"The video has no playable duration")
        snap = run([ffmpeg,"-nostdin","-hide_banner","-loglevel","error","-y","-protocol_whitelist","file",
                    "-i",str(output),"-frames:v","1","-threads","1",str(thumbnail)],stdout=DEVNULL,stderr=PIPE,timeout=10)
        if snap.returncode:
            raise HTTPException(422,"Could not generate a thumbnail")
        return {"media_key": work.output+".mp4","thumbnail_key": work.output+".jpg","seconds":actual,"width":960,"height":540}
    except TimeoutExpired:
        output.unlink(missing_ok=True)
        thumbnail.unlink(missing_ok=True)
        raise HTTPException(504,"Media processing timed out") from None
    except Exception:
        output.unlink(missing_ok=True)
        thumbnail.unlink(missing_ok=True)
        raise
    finally:
        slot.release()
