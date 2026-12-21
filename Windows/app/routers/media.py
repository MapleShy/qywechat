"""Media library: uploads for image / file / voice message items."""
from __future__ import annotations

import hashlib
import mimetypes
import os
import re
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse

from .. import config
from ..db import db, utcnow_iso
from ..security import require_user

router = APIRouter(prefix="/api/media", tags=["media"], dependencies=[Depends(require_user)])

KIND_LABELS = {"image": "图片", "file": "文件", "voice": "语音"}
IMAGE_EXT = {".jpg", ".jpeg", ".png"}
IMAGE_MAGIC = ((b"\xff\xd8\xff", "jpg"), (b"\x89PNG\r\n\x1a\n", "png"))


def _clean_name(filename: str) -> str:
    name = os.path.basename((filename or "").replace("\\", "/")).strip() or "file"
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name)
    return name[:160] or "file"


def _public(row) -> dict:
    return {
        "id": row["id"],
        "filename": row["filename"],
        "kind": row["kind"],
        "size": row["size"],
        "sha256": row["sha256"],
        "created_at": row["created_at"],
        "url": f"/api/media/{row['id']}",
    }


@router.post("")
async def upload_media(file: UploadFile = File(...), kind: str = Form(...)) -> dict:
    if kind not in KIND_LABELS:
        raise HTTPException(status_code=400, detail="素材类型只支持 image / file / voice")
    filename = _clean_name(file.filename or "")
    ext = os.path.splitext(filename)[1].lower()
    data = await file.read(config.LIMIT_FILE_BYTES + 1)
    size = len(data)
    max_size = config.LIMIT_IMAGE_BYTES if kind == "image" else config.LIMIT_VOICE_BYTES if kind == "voice" else config.LIMIT_FILE_BYTES
    if size == 0:
        raise HTTPException(status_code=400, detail="文件为空")
    if size > max_size:
        raise HTTPException(status_code=400, detail=f"{KIND_LABELS[kind]}大小不能超过 {max_size // (1024 * 1024)}MB")
    if size < 5:
        raise HTTPException(status_code=400, detail="文件大小必须大于 5 字节")

    stored_ext = ext
    if kind == "image":
        if ext not in IMAGE_EXT:
            raise HTTPException(status_code=400, detail="图片仅支持 JPG / JPEG / PNG 格式")
        if not any(data.startswith(magic) for magic, _ in IMAGE_MAGIC):
            raise HTTPException(status_code=400, detail="图片文件内容不是有效的 JPG 或 PNG")
        stored_ext = ".jpg" if data.startswith(b"\xff\xd8\xff") else ".png"
    elif kind == "voice":
        if ext != ".amr":
            raise HTTPException(status_code=400, detail="语音仅支持 AMR 格式（.amr），且不超过 2MB")
        stored_ext = ".amr"
    else:
        if not re.match(r"^\.[A-Za-z0-9]{1,10}$", stored_ext):
            stored_ext = ".bin"

    media_id = uuid.uuid4().hex[:16]
    stored_name = f"{media_id}{stored_ext}"
    config.ensure_dirs()
    (config.MEDIA_DIR / stored_name).write_bytes(data)
    now = utcnow_iso()
    sha = hashlib.sha256(data).hexdigest()
    with db() as conn:
        conn.execute(
            "INSERT INTO media_files(id, filename, stored_name, kind, size, sha256, created_at) VALUES(?,?,?,?,?,?,?)",
            (media_id, filename, stored_name, kind, size, sha, now),
        )
        row = conn.execute("SELECT * FROM media_files WHERE id = ?", (media_id,)).fetchone()
    return {"media": _public(row)}


@router.get("/{media_id}")
def get_media(media_id: str) -> FileResponse:
    with db() as conn:
        row = conn.execute("SELECT * FROM media_files WHERE id = ?", (media_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="素材不存在")
    path = config.MEDIA_DIR / row["stored_name"]
    if not path.exists():
        raise HTTPException(status_code=404, detail="素材文件已丢失")
    media_type = mimetypes.guess_type(row["filename"])[0] or "application/octet-stream"
    if row["filename"].lower().endswith(".amr"):
        media_type = "audio/amr"
    return FileResponse(path, media_type=media_type, filename=row["filename"], content_disposition_type="inline")


@router.get("/{media_id}/meta")
def get_media_meta(media_id: str) -> dict:
    with db() as conn:
        row = conn.execute("SELECT * FROM media_files WHERE id = ?", (media_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="素材不存在")
    return {"media": _public(row)}
