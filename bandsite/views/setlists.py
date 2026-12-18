import json
import re
from datetime import date
from io import BytesIO

import mysql.connector
from flask import Blueprint, abort, flash, redirect, render_template, request, send_file, url_for
from flask_login import current_user, login_required

from .. import db, pdf_notes
from ..band_info import STANDARD_CHECKLIST
from .rehearsals import today

bp = Blueprint("setlists", __name__)


@bp.before_request
@login_required
def _require_login():
    pass


def _mood_choices():
    return db.list_values(db.MOOD)


def _pick_mood(raw, moods):
    if raw and raw.isdigit() and int(raw) in {m["id"] for m in moods}:
        return int(raw)
    return None


RETRO_KINDS = [
    # (stored value, heading, placeholder)
    ("good", "Lief super", "z. B. Das Publikum hat mitgesungen"),
    ("better", "Nächstes Mal besser", "z. B. Zwischen den Liedern schneller umstimmen"),
    ("idea", "Ideen", "z. B. Mit einem ruhigen Lied anfangen"),
]


def _to_section(setlist_id, section):
    return redirect(url_for("setlists.detail", setlist_id=setlist_id) + "#" + section)


def _read_label(form):
    """The text of a checklist item or retro point, or None (with a message) if it can't be used."""
    label = " ".join(form.get("label", "").split())
    if not label or len(label) > 300:
        flash("Gib einen Text ein (höchstens 300 Zeichen).", "error")
        return None
    return label


def _pick_member(raw):
    if raw and raw.isdigit() and int(raw) in {m["id"] for m in db.list_members()}:
        return int(raw)
    return None


def _to_set_anchor(setlist_id, set_id=None):
    anchor = f"#set-{set_id}" if set_id else ""
    return redirect(url_for("setlists.detail", setlist_id=setlist_id) + anchor)


def _read_setlist_form(form):
    """Returns (values, errors)."""
    errors = []
    name = form.get("name", "").strip()
    information = form.get("information", "").strip()
    raw_date = form.get("event_date", "").strip()

    if not name:
        errors.append("Gib der Setlist einen Namen.")
    elif len(name) > 120:
        errors.append("Der Name darf höchstens 120 Zeichen haben.")
    if len(information) > 5000:
        errors.append("Die Infos dürfen höchstens 5000 Zeichen haben.")

    event_date = None
    if raw_date:
        try:
            event_date = date.fromisoformat(raw_date)
        except ValueError:
            errors.append("Das Datum ist ungültig.")

    return {"name": name, "event_date": event_date, "information": information}, errors


# ---------------------------------------------------------------- setlists

@bp.get("/setlists")
def index():
    now = today()
    show_past = request.args.get("past") == "1"
    all_setlists = db.list_setlists()  # pinned first, then by date (soonest first), undated last

    def is_past(l):
        # A pinned setlist stays up top, even when its date is over.
        return not l["is_pinned"] and l["event_date"] is not None and l["event_date"] < now

    upcoming = [l for l in all_setlists if not is_past(l)]
    past = [l for l in all_setlists if is_past(l)]
    past.reverse()  # most recent gig first
    return render_template(
        "setlists/index.html",
        setlists=past if show_past else upcoming,
        show_past=show_past,
        past_count=len(past),
        upcoming_count=len(upcoming),
    )


@bp.route("/setlists/new", methods=["GET", "POST"])
def new():
    values = {"name": "", "event_date": None, "information": ""}
    if request.method == "POST":
        values, errors = _read_setlist_form(request.form)
        if errors:
            for error in errors:
                flash(error, "error")
        else:
            setlist_id = db.create_setlist(values["name"], values["event_date"], values["information"], current_user.id)
            flash("Setlist angelegt. Füg unten das erste Set hinzu.", "ok")
            return _to_set_anchor(setlist_id)
    return render_template("setlists/form.html", setlist=None, v=values)


@bp.get("/setlists/<int:setlist_id>")
def detail(setlist_id):
    setlist = db.get_setlist_with_sheets(setlist_id) or abort(404)
    all_songs = db.list_song_choices()
    for one_set in setlist["sets"]:
        taken = {s["song_id"] for s in one_set["songs"]}
        one_set["available"] = [s for s in all_songs if s["id"] not in taken]
        one_set["song_ids"] = taken

    event_date = setlist["event_date"]
    is_over = event_date is not None and event_date < today()
    checks = db.list_checklist(setlist_id)
    points = db.list_retro_points(setlist_id, current_user.id)
    return render_template(
        "setlists/detail.html",
        setlist=setlist,
        moods=_mood_choices(),
        next_set_name=f"Set {len(setlist['sets']) + 1}",
        has_songs=bool(all_songs),
        members=db.list_members(),
        checks=checks,
        checks_done=sum(1 for c in checks if c["done_at"]),
        standard_checklist=STANDARD_CHECKLIST,
        # A gig that is over needs no more preparation, so nothing is offered for it.
        open_points=[] if is_over else db.list_open_retro_points(setlist_id),
        retro=[
            {"kind": kind, "title": title, "placeholder": placeholder,
             "points": [p for p in points if p["kind"] == kind]}
            for kind, title, placeholder in RETRO_KINDS
        ],
        retro_count=len(points),
        retro_open=bool(points) or (event_date is not None and event_date <= today()),
        is_over=is_over,
    )


@bp.route("/setlists/<int:setlist_id>/edit", methods=["GET", "POST"])
def edit(setlist_id):
    setlist = db.get_setlist(setlist_id) or abort(404)
    values = {"name": setlist["name"], "event_date": setlist["event_date"], "information": setlist["information"] or ""}
    if request.method == "POST":
        values, errors = _read_setlist_form(request.form)
        if errors:
            for error in errors:
                flash(error, "error")
        else:
            db.update_setlist(setlist_id, values["name"], values["event_date"], values["information"])
            flash("Änderungen gespeichert.", "ok")
            return _to_set_anchor(setlist_id)
    return render_template("setlists/form.html", setlist=setlist, v=values)


@bp.post("/setlists/<int:setlist_id>/delete")
def delete(setlist_id):
    setlist = db.get_setlist(setlist_id) or abort(404)
    db.delete_setlist(setlist_id)
    flash(f"„{setlist['name']}“ gelöscht.", "ok")
    return redirect(url_for("setlists.index"))


@bp.post("/setlists/<int:setlist_id>/pin")
def pin(setlist_id):
    setlist = db.get_setlist(setlist_id) or abort(404)
    if request.form.get("action") == "unpin":
        db.unpin_setlist(setlist_id)
        flash(f"„{setlist['name']}“ ist nicht mehr angepinnt.", "ok")
    else:
        db.pin_setlist(setlist_id, current_user.id)
        flash(f"„{setlist['name']}“ ist für die ganze Band angepinnt.", "ok")
    if request.form.get("back") == "index":
        return redirect(url_for("setlists.index"))
    return _to_set_anchor(setlist_id)


# ---------------------------------------------------------------- sets

@bp.post("/setlists/<int:setlist_id>/sets")
def add_set(setlist_id):
    db.get_setlist(setlist_id) or abort(404)
    name = request.form.get("name", "").strip()
    if not name or len(name) > 80:
        flash("Gib einen Namen für das Set ein (höchstens 80 Zeichen).", "error")
        return _to_set_anchor(setlist_id)
    mood_id = _pick_mood(request.form.get("mood"), _mood_choices())
    set_id = db.create_set(setlist_id, name, mood_id)
    flash(f"„{name}“ hinzugefügt.", "ok")
    return _to_set_anchor(setlist_id, set_id)


@bp.post("/sets/<int:set_id>/update")
def update_set(set_id):
    one_set = db.get_set(set_id) or abort(404)
    name = request.form.get("name", "").strip()
    if not name or len(name) > 80:
        flash("Gib einen Namen für das Set ein (höchstens 80 Zeichen).", "error")
    else:
        db.update_set(set_id, name, _pick_mood(request.form.get("mood"), _mood_choices()))
        flash("Set aktualisiert.", "ok")
    return _to_set_anchor(one_set["setlist_id"], set_id)


@bp.post("/sets/<int:set_id>/delete")
def delete_set(set_id):
    one_set = db.get_set(set_id) or abort(404)
    db.delete_set(set_id)
    flash(f"„{one_set['name']}“ gelöscht.", "ok")
    return _to_set_anchor(one_set["setlist_id"])


@bp.post("/sets/<int:set_id>/move")
def move_set(set_id):
    one_set = db.get_set(set_id) or abort(404)
    db.move_set(set_id, request.form.get("direction", ""))
    return _to_set_anchor(one_set["setlist_id"], set_id)


# ---------------------------------------------------------------- songs in a set

@bp.post("/sets/<int:set_id>/songs")
def add_song(set_id):
    one_set = db.get_set(set_id) or abort(404)
    raw = request.form.get("song_id", "")
    if not raw.isdigit() or not db.song_exists(int(raw)):
        flash("Wähl ein Lied aus.", "error")
    else:
        try:
            db.add_song_to_set(set_id, int(raw))
        except mysql.connector.IntegrityError:
            flash("Das Lied ist schon in diesem Set.", "error")
    return _to_set_anchor(one_set["setlist_id"], set_id)


@bp.post("/set-songs/<int:set_song_id>/remove")
def remove_song(set_song_id):
    entry = db.get_set_song(set_song_id) or abort(404)
    db.remove_song_from_set(set_song_id)
    return _to_set_anchor(entry["setlist_id"], entry["set_id"])


@bp.post("/set-songs/<int:set_song_id>/move")
def move_song(set_song_id):
    entry = db.get_set_song(set_song_id) or abort(404)
    db.move_set_song(set_song_id, request.form.get("direction", ""))
    return _to_set_anchor(entry["setlist_id"], entry["set_id"])


@bp.post("/set-songs/<int:set_song_id>/place")
def place_song(set_song_id):
    """Puts a song into any set of its setlist: drag and drop, and the "Anderes Set" menu."""
    entry = db.get_set_song(set_song_id) or abort(404)
    raw_set, raw_before = request.form.get("set_id", ""), request.form.get("before_id", "")
    set_id = int(raw_set) if raw_set.isdigit() else 0
    before_id = int(raw_before) if raw_before.isdigit() else None
    result = db.place_set_song(entry["setlist_id"], set_song_id, set_id, before_id)
    if result == "ok":
        return _to_set_anchor(entry["setlist_id"], set_id)
    if result == "duplicate":
        flash("Das Lied ist schon in diesem Set.", "error")
    else:
        flash("Das Set gibt es nicht mehr.", "error")
    return _to_set_anchor(entry["setlist_id"], entry["set_id"])


# ---------------------------------------------------------------- checklist

@bp.post("/setlists/<int:setlist_id>/checks")
def add_check(setlist_id):
    db.get_setlist(setlist_id) or abort(404)
    label = _read_label(request.form)
    if label:
        db.add_checks(setlist_id, [label], member_id=_pick_member(request.form.get("member_id")))
    return _to_section(setlist_id, "checklist")


@bp.post("/setlists/<int:setlist_id>/checks/standard")
def add_standard_checks(setlist_id):
    db.get_setlist(setlist_id) or abort(404)
    if not db.list_checklist(setlist_id):  # someone else may have pressed the button just before
        db.add_checks(setlist_id, STANDARD_CHECKLIST)
    return _to_section(setlist_id, "checklist")


@bp.post("/setlists/<int:setlist_id>/checks/from-retro/<int:point_id>")
def take_retro_point(setlist_id, point_id):
    db.get_setlist(setlist_id) or abort(404)
    point = db.get_retro_point(point_id) or abort(404)
    try:
        db.add_checks(setlist_id, [point["label"]], retro_point_id=point_id)
    except mysql.connector.IntegrityError:
        flash("Der Punkt steht schon auf einer Checkliste.", "error")
    return _to_section(setlist_id, "checklist")


@bp.post("/checks/<int:check_id>/done")
def tick_check(check_id):
    check = db.get_check(check_id) or abort(404)
    db.set_check_done(check_id, request.form.get("done") == "1", current_user.id)
    return _to_section(check["setlist_id"], "checklist")


@bp.post("/checks/<int:check_id>/update")
def update_check(check_id):
    check = db.get_check(check_id) or abort(404)
    label = _read_label(request.form)
    if label:
        db.update_check(check_id, label, _pick_member(request.form.get("member_id")))
    return _to_section(check["setlist_id"], "checklist")


@bp.post("/checks/<int:check_id>/delete")
def delete_check(check_id):
    check = db.get_check(check_id) or abort(404)
    db.delete_check(check_id)
    return _to_section(check["setlist_id"], "checklist")


# ---------------------------------------------------------------- retro

@bp.post("/setlists/<int:setlist_id>/retro")
def add_retro_point(setlist_id):
    db.get_setlist(setlist_id) or abort(404)
    kind = request.form.get("kind")
    if kind not in {k for k, _, _ in RETRO_KINDS}:
        abort(404)
    label = _read_label(request.form)
    if label:
        db.add_retro_point(setlist_id, kind, label, current_user.id)
    return _to_section(setlist_id, "retro")


@bp.post("/retro/<int:point_id>/vote")
def vote_retro_point(point_id):
    point = db.get_retro_point(point_id) or abort(404)
    db.set_retro_vote(point_id, current_user.id, request.form.get("vote") == "1")
    return _to_section(point["setlist_id"], "retro")


@bp.post("/retro/<int:point_id>/delete")
def delete_retro_point(point_id):
    point = db.get_retro_point(point_id) or abort(404)
    db.delete_retro_point(point_id)
    return _to_section(point["setlist_id"], "retro")


# ---------------------------------------------------------------- sheet music in running order

def _sets_to_show(setlist, set_id):
    """One set if set_id is given, otherwise all sets of the setlist."""
    if set_id is None:
        return setlist["sets"]
    chosen = [one_set for one_set in setlist["sets"] if one_set["id"] == set_id]
    return chosen or abort(404)


def _parse_annotations(raw):
    try:
        data = json.loads(raw) if raw else None
    except ValueError:
        data = None
    if not isinstance(data, dict) or not isinstance(data.get("pages"), dict):
        return {"pages": {}}
    return data


@bp.get("/setlists/<int:setlist_id>/sheets")
@bp.get("/setlists/<int:setlist_id>/sets/<int:set_id>/sheets")
def sheets(setlist_id, set_id=None):
    """All sheet-music PDFs of a set (or the whole setlist) one after another, with the band's notes."""
    setlist = db.get_setlist_with_sheets(setlist_id) or abort(404)
    sets = _sets_to_show(setlist, set_id)

    document_ids = [d["id"] for one_set in sets for entry in one_set["songs"] for d in entry["documents"]]
    annotations = db.get_annotations_for(document_ids)

    # Songs without a PDF stay in the plan, so the order on screen always matches the setlist.
    plan = []
    for one_set in sets:
        songs = []
        for number, entry in enumerate(one_set["songs"], start=1):
            songs.append({
                "number": number,
                "title": entry["title"],
                "artist": entry["artist"],
                "capo": entry["capo"],
                "singers": entry["singers"],
                "url": url_for("songs.detail", song_id=entry["song_id"]),
                "documents": [
                    {
                        "id": d["id"],
                        "filename": d["filename"],
                        "file": url_for("songs.document_file", document_id=d["id"]),
                        "editor": url_for("songs.document_editor", document_id=d["id"]),
                    }
                    for d in entry["documents"]
                ],
            })
        plan.append({"id": one_set["id"], "name": one_set["name"], "mood": one_set["mood"], "songs": songs})

    return render_template(
        "setlists/sheets.html",
        setlist=setlist,
        current_set=sets[0] if set_id is not None else None,
        plan=plan,
        document_count=len(document_ids),
        annotations_by_doc={str(i): _parse_annotations(annotations.get(i)) for i in document_ids},
    )


def _download_name(text):
    name = re.sub(r"[^\w\- ]+", "", text).strip().replace(" ", "-")
    return (name or "setlist")[:80] + ".pdf"


@bp.get("/setlists/<int:setlist_id>/sheets.pdf")
@bp.get("/setlists/<int:setlist_id>/sets/<int:set_id>/sheets.pdf")
def sheets_pdf(setlist_id, set_id=None):
    """All PDFs of a set (or the whole setlist) merged into one file, with a bookmark per song.

    For apps like forScore or a venue without internet. The band's notes are drawn into the pages;
    ?original=1 leaves them out.
    """
    from pypdf import PdfReader, PdfWriter

    setlist = db.get_setlist_with_sheets(setlist_id) or abort(404)
    sets = _sets_to_show(setlist, set_id)

    with_notes = request.args.get("original") != "1"
    document_ids = [d["id"] for one_set in sets for entry in one_set["songs"] for d in entry["documents"]]
    annotations = db.get_annotations_for(document_ids) if with_notes else {}

    writer = PdfWriter()
    skipped = []
    without_notes = []
    bookmarks = []  # (set name, [(song label, first page), …]); added once all pages exist
    for one_set in sets:
        song_marks = []
        for number, entry in enumerate(one_set["songs"], start=1):
            first_page = len(writer.pages)
            for d in entry["documents"]:
                file = db.get_document_file(d["id"])
                if file is None:
                    continue
                try:
                    reader = PdfReader(BytesIO(file["data"]))
                    if reader.is_encrypted:
                        reader.decrypt("")
                    start = len(writer.pages)
                    for page in reader.pages:
                        writer.add_page(page)
                except Exception:  # one broken or locked PDF must not break the whole download
                    skipped.append(d["filename"])
                    continue
                if pdf_notes.has_notes(annotations.get(d["id"])):
                    try:
                        pdf_notes.add_notes_to_pages(writer.pages[start:], annotations.get(d["id"]))
                    except Exception:  # the sheet is still useful without its notes
                        without_notes.append(d["filename"])
            if len(writer.pages) > first_page:
                song_marks.append((f"{number}. {entry['title']}", first_page))
        if song_marks:
            bookmarks.append((one_set["name"], song_marks))

    if len(writer.pages) == 0:
        flash("In diesem Set gibt es noch keine Noten.", "error")
        return _to_set_anchor(setlist_id, set_id)

    for set_name, song_marks in bookmarks:
        parent = writer.add_outline_item(set_name, song_marks[0][1]) if len(sets) > 1 else None
        for label, page in song_marks:
            writer.add_outline_item(label, page, parent=parent)
    if skipped:
        flash("Diese PDFs konnten nicht gelesen werden und fehlen im Download: " + ", ".join(skipped), "error")
    if without_notes:
        flash("Die Notizen konnten nicht eingefügt werden bei: " + ", ".join(without_notes), "error")

    output = BytesIO()
    writer.write(output)
    output.seek(0)
    name = setlist["name"] + (f" {sets[0]['name']}" if set_id is not None else "")
    response = send_file(output, mimetype="application/pdf", download_name=_download_name(name),
                         as_attachment=True, max_age=0)
    response.headers["Cache-Control"] = "private, no-cache"
    return response
