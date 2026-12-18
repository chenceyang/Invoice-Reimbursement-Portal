from flask import Blueprint, request, redirect, url_for, flash, session, get_flashed_messages
from werkzeug.security import check_password_hash
from ..db import get_db
from ..utils import frontend_response, json_response

auth_bp = Blueprint("auth", __name__, url_prefix="/auth")

@auth_bp.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        employee_no = request.form.get("employee_no", "").strip()
        password = request.form.get("password", "").strip()
        db = get_db()
        with db.cursor() as cur:
            cur.execute("SELECT * FROM users WHERE employee_no = %s", (employee_no,))
            user = cur.fetchone()
        if not user or not check_password_hash(user["password"], password):
            flash("工号或密码错误。")
            return frontend_response()
        session.clear()
        session["user_id"] = user["id"]
        session["employee_no"] = user["employee_no"]
        session["user_name"] = user["name"]
        session["role"] = user["role"]
        flash(f"欢迎，{user['name']}！")
        return redirect(url_for("main.home"))
    return frontend_response()


@auth_bp.route("/api/session")
def session_info():
    user = None
    if session.get("user_id"):
        user = {
            "id": session.get("user_id"),
            "employee_no": session.get("employee_no"),
            "name": session.get("user_name"),
            "role": session.get("role"),
        }
    return json_response({
        "ok": True,
        "authenticated": bool(user),
        "user": user,
        "messages": get_flashed_messages(),
    })

@auth_bp.route("/logout")
def logout():
    session.clear()
    flash("您已退出登录。")
    return redirect(url_for("auth.login"))
