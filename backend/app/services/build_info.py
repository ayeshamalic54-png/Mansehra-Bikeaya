import hashlib
import re
from typing import Optional

from app.config import FRONTEND_DIST_DIR

_CACHED_MTIME_NS: Optional[int] = None
_CACHED_SIG: dict = {"build_id": "dev", "asset_script": None}


def get_frontend_build_signature() -> dict:
    """Return the active built SPA HTML hash and entry JS bundle path so clients auto-refresh on deploys."""
    global _CACHED_MTIME_NS, _CACHED_SIG
    index_path = FRONTEND_DIST_DIR / "index.html"
    try:
        st = index_path.stat()
    except OSError:
        return {"build_id": "dev", "asset_script": None}

    if _CACHED_MTIME_NS == st.st_mtime_ns:
        return dict(_CACHED_SIG)

    raw = index_path.read_text(encoding="utf-8", errors="ignore")
    m = re.search(r'<script[^>]+src="([^"]*assets/index-[^"]+\.js)"', raw)
    asset_script = m.group(1) if m else None
    if asset_script and not asset_script.startswith("/"):
        asset_script = f"/{asset_script}"
    sig = {
        "build_id": hashlib.sha1(raw.encode("utf-8")).hexdigest()[:12],
        "asset_script": asset_script,
    }
    _CACHED_MTIME_NS = st.st_mtime_ns
    _CACHED_SIG = sig
    return dict(sig)
