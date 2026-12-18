
import os
import re
from datetime import date, datetime
from decimal import Decimal
from functools import wraps
from flask import current_app, flash, jsonify, redirect, request, session, url_for

ALLOWED_EXTENSIONS = {"pdf", "png", "jpg", "jpeg"}

def allowed_file(filename: str) -> bool:
    return "." in filename and filename.rsplit(".", 1)[1].lower() in ALLOWED_EXTENSIONS

def safe_filename(filename: str) -> str:
    filename = os.path.basename(filename or "").strip()
    filename = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", filename)
    filename = filename.strip(" .")
    return filename or "invoice"


def frontend_response():
    """Redirect browser page requests to the independently hosted Vue app."""
    frontend_url = current_app.config.get("FRONTEND_URL", "http://127.0.0.1:5173").rstrip("/")
    frontend_path = request.full_path.rstrip("?")
    return redirect(f"{frontend_url}{frontend_path}")


def _json_value(value):
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d %H:%M:%S")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, dict):
        return {key: _json_value(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_value(item) for item in value]
    return value


def json_response(payload, status=200):
    """Serialize database values consistently for the Vue frontend."""
    return jsonify(_json_value(payload)), status


def is_api_request():
    return "/api/" in request.path or request.path.endswith("/api")

def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if not session.get("user_id"):
            if is_api_request():
                return json_response({"ok": False, "message": "请先登录。"}, 401)
            flash("请先登录。")
            return redirect(url_for("auth.login"))
        return view(*args, **kwargs)
    return wrapped

def admin_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if session.get("role") != "admin":
            if is_api_request():
                return json_response({"ok": False, "message": "您没有权限访问该页面。"}, 403)
            flash("您没有权限访问该页面。")
            return redirect(url_for("main.home"))
        return view(*args, **kwargs)
    return wrapped
