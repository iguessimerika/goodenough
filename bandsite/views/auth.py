import hmac

import mysql.connector
from flask import Blueprint, current_app, flash, redirect, render_template, request, url_for
from flask_login import current_user, login_required, login_user, logout_user

from .. import db
from ..user import Member, hash_password
from ..utils import is_safe_redirect

bp = Blueprint("auth", __name__)


@bp.route("/login", methods=["GET", "POST"])
def login():
    if current_user.is_authenticated:
        return redirect(url_for("songs.index"))
    if request.method == "POST":
        email = request.form.get("email", "").strip().lower()
        password = request.form.get("password", "")
        row = db.get_member_by_email(email)
        member = Member(row) if row else None
        if member and member.check_password(password):
            login_user(member, remember=bool(request.form.get("remember")))
            target = request.args.get("next")
            return redirect(target if is_safe_redirect(target) else url_for("songs.index"))
        flash("E-Mail oder Passwort ist falsch.", "error")
    return render_template("login.html")


@bp.route("/register", methods=["GET", "POST"])
def register():
    if current_user.is_authenticated:
        return redirect(url_for("songs.index"))
    band_code = current_app.config["BAND_CODE"]
    if not band_code:
        flash("Die Registrierung ist noch nicht freigeschaltet. Setz die Variable BAND_CODE.", "error")
        return redirect(url_for("auth.login"))

    instruments = db.list_values(db.INSTRUMENT)
    values = {"name": "", "email": "", "instrument_ids": []}
    if request.method == "POST":
        allowed = {i["id"] for i in instruments}
        chosen = [int(x) for x in request.form.getlist("instruments") if x.isdigit() and int(x) in allowed]
        values = {
            "name": request.form.get("name", "").strip(),
            "email": request.form.get("email", "").strip().lower(),
            "instrument_ids": list(dict.fromkeys(chosen)),  # no duplicates, keeps the order
        }
        password = request.form.get("password", "")
        code = request.form.get("band_code", "").strip()
        errors = []
        if not hmac.compare_digest(code.encode(), band_code.encode()):
            errors.append("Das Bandwort ist falsch.")
        if not values["name"] or len(values["name"]) > 80:
            errors.append("Gib einen Namen ein (höchstens 80 Zeichen).")
        if "@" not in values["email"] or len(values["email"]) > 255:
            errors.append("Gib eine gültige E-Mail-Adresse ein.")
        if len(password) < 8:
            errors.append("Das Passwort braucht mindestens 8 Zeichen.")
        if password != request.form.get("password2", ""):
            errors.append("Die beiden Passwörter stimmen nicht überein.")
        if not errors and db.get_member_by_email(values["email"]):
            errors.append("Mit dieser E-Mail-Adresse gibt es schon ein Konto.")

        if not errors:
            try:
                member_id = db.create_member(
                    values["name"],
                    values["email"],
                    hash_password(password),
                    is_admin=db.count_members() == 0,  # the first member becomes admin
                    instrument_ids=values["instrument_ids"],
                )
            except mysql.connector.IntegrityError:
                errors.append("Mit dieser E-Mail-Adresse gibt es schon ein Konto.")
            else:
                member = Member(db.get_member(member_id))
                login_user(member)
                flash(f"Willkommen in der Band, {member.name}!", "ok")
                return redirect(url_for("songs.index"))
        for error in errors:
            flash(error, "error")
    return render_template("register.html", v=values, instruments=instruments)


@bp.post("/logout")
@login_required
def logout():
    logout_user()
    flash("Du bist abgemeldet.", "ok")
    return redirect(url_for("main.landing"))
