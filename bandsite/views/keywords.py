from flask import Blueprint, abort, flash, redirect, render_template, request, url_for
from flask_login import login_required

from .. import db
from ..ratings import rating_values

bp = Blueprint("keywords", __name__, url_prefix="/keywords")


@bp.before_request
@login_required
def _require_login():
    pass


@bp.get("/")
def index():
    return render_template(
        "keywords.html",
        keywords=db.list_keywords(),
        # The order of the ratings decides their colour, so the page shows it.
        rating_levels={v["id"]: v["level"] for v in rating_values()},
    )


@bp.post("/new")
def new():
    name = request.form.get("name", "").strip()
    if not name or len(name) > 60:
        flash("Gib einen Namen ein (höchstens 60 Zeichen).", "error")
    elif db.keyword_name_exists(name):
        flash(f"„{name}“ gibt es schon.", "error")
    else:
        db.create_keyword(name)
        flash(f"Schlüsselwort „{name}“ angelegt.", "ok")
    return redirect(url_for("keywords.index"))


@bp.post("/<int:keyword_id>/delete")
def delete(keyword_id):
    keyword = db.get_keyword(keyword_id) or abort(404)
    if keyword["is_fixed"]:
        flash(f"„{keyword['name']}“ wird auf der Seite gebraucht und bleibt.", "error")
    else:
        db.delete_keyword(keyword_id)
        flash(f"„{keyword['name']}“ gelöscht.", "ok")
    return redirect(url_for("keywords.index"))


@bp.post("/<int:keyword_id>/values")
def add_value(keyword_id):
    keyword = db.get_keyword(keyword_id) or abort(404)
    label = request.form.get("label", "").strip()
    if not label or len(label) > 60:
        flash("Gib einen Wert ein (höchstens 60 Zeichen).", "error")
    elif db.value_exists(keyword_id, label):
        flash(f"„{label}“ gibt es unter {keyword['name']} schon.", "error")
    else:
        db.add_keyword_value(keyword_id, label)
        flash(f"„{label}“ zu {keyword['name']} hinzugefügt.", "ok")
    return redirect(url_for("keywords.index") + f"#kw-{keyword_id}")


@bp.post("/values/<int:value_id>/place")
def place_value(value_id):
    value = db.get_keyword_value(value_id) or abort(404)
    raw = request.form.get("before_id", "")
    if not db.place_keyword_value(value["keyword_id"], value_id, int(raw) if raw.isdigit() else None):
        flash("Den Wert gibt es nicht mehr.", "error")
    return redirect(url_for("keywords.index") + f"#kw-{value['keyword_id']}")


@bp.post("/values/<int:value_id>/delete")
def delete_value(value_id):
    value = db.get_keyword_value(value_id) or abort(404)
    db.delete_keyword_value(value_id)
    flash(f"„{value['label']}“ gelöscht. Lieder, Sets, Bewertungen und Mitglieder, die den Wert hatten, haben ihn jetzt nicht mehr.", "ok")
    return redirect(url_for("keywords.index") + f"#kw-{value['keyword_id']}")
