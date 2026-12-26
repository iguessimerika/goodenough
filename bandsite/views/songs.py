import json
import re
from io import BytesIO
from urllib.parse import quote
from urllib.request import Request, urlopen

from flask import Blueprint, abort, current_app, flash, jsonify, redirect, render_template, request, send_file, url_for
from flask_login import current_user, login_required

from .. import db, pdf_notes
from ..dates import datum
from ..ratings import SORTS, add_levels, attach_ratings, rating_values
from ..utils import clean_annotations, split_video_title, youtube_id
from .rehearsals import today, todays_rehearsal
from .songr import suggested_phase_ids

bp = Blueprint("songs", __name__)


@bp.before_request
@login_required
def _require_login():
    pass


def _options():
    return {
        "phases": db.list_values(db.PHASE),
        "moods": db.list_values(db.MOOD),
        "members": db.list_members(),
    }


def _pick_id(raw, allowed):
    if raw and raw.isdigit() and int(raw) in {item["id"] for item in allowed}:
        return int(raw)
    return None


def _with_video(song):
    song["youtube_id"] = youtube_id(song["youtube_url"])
    return song


def _read_form(form, options):
    """Reads and validates the song form. Returns (values, errors)."""
    errors = []
    title = form.get("title", "").strip()
    artist = form.get("artist", "").strip()
    information = form.get("information", "").strip()
    youtube_url = form.get("youtube_url", "").strip()

    if not title:
        errors.append("Gib einen Titel ein.")
    if not artist:
        errors.append("Gib den Interpreten ein.")
    if len(title) > 200 or len(artist) > 200:
        errors.append("Titel und Interpret dürfen höchstens 200 Zeichen haben.")
    if len(information) > 5000:
        errors.append("Die Infos dürfen höchstens 5000 Zeichen haben.")

    try:
        capo = int(form.get("capo") or 0)
    except ValueError:
        capo = 0
        errors.append("Capo muss eine Zahl sein.")
    if not 0 <= capo <= 12:
        errors.append("Capo geht von 0 (kein Capo) bis 12.")

    if youtube_url:
        if len(youtube_url) > 500:
            errors.append("Der YouTube-Link ist zu lang.")
        elif not youtube_id(youtube_url):
            errors.append("Diesen YouTube-Link erkenne ich nicht. Kopier die Adresse aus der Adresszeile oder nimm „Teilen“.")

    allowed_singers = {m["id"] for m in options["members"]}
    singer_ids = [int(x) for x in form.getlist("singers") if x.isdigit() and int(x) in allowed_singers]

    values = {
        "title": title,
        "artist": artist,
        "capo": capo,
        "information": information,
        "youtube_url": youtube_url,
        "phase_id": _pick_id(form.get("phase"), options["phases"]),
        "mood_id": _pick_id(form.get("mood"), options["moods"]),
        "singer_ids": singer_ids,
    }
    return values, errors


@bp.get("/songs")
def index():
    options = _options()
    search = request.args.get("q", "").strip()
    phase_id = request.args.get("phase", type=int)
    mood_id = request.args.get("mood", type=int)
    sort = request.args.get("sort") if request.args.get("sort") in SORTS else None
    values = rating_values()
    songs = attach_ratings([_with_video(s) for s in db.list_songs(search, phase_id, mood_id)], values)
    if sort:
        songs.sort(key=SORTS[sort][1])
    return render_template(
        "songs/index.html",
        songs=songs,
        q=search,
        phase_id=phase_id,
        mood_id=mood_id,
        filtered=bool(search or phase_id or mood_id),
        sort=sort,
        sorts=[(key, label) for key, (label, _) in SORTS.items()],
        rating_values=values,
        rehearsal_today=todays_rehearsal(),
        suggestions=db.count_suggestions(suggested_phase_ids()),
        **options,
    )


def _bulk_back():
    """The song list with the filters that were active when the songs were selected."""
    return url_for(
        "songs.index",
        q=request.form.get("q") or None,
        phase=request.form.get("phase") or None,
        mood=request.form.get("mood") or None,
        sort=request.form.get("sort") or None,
    )


def _bulk_song_ids():
    return db.existing_song_ids(sorted({int(x) for x in request.form.getlist("song_ids") if x.isdigit()}))


@bp.post("/songs/singers")
def bulk_singers():
    """Adds (or removes) one or more singers for several selected songs at once."""
    back = _bulk_back()
    song_ids = _bulk_song_ids()
    allowed = {m["id"]: m["name"] for m in db.list_members()}
    member_ids = sorted({int(x) for x in request.form.getlist("singers") if x.isdigit() and int(x) in allowed})

    if not song_ids:
        flash("Wähl mindestens ein Lied aus.", "error")
        return redirect(back)
    if not member_ids:
        flash("Wähl mindestens eine Person für den Gesang aus.", "error")
        return redirect(back)

    names = ", ".join(allowed[i] for i in member_ids)
    songs_text = "1 Lied" if len(song_ids) == 1 else f"{len(song_ids)} Lieder"
    if request.form.get("action") == "remove":
        db.remove_singers_from_songs(song_ids, member_ids)
        flash(f"{names} bei {songs_text} aus dem Gesang entfernt.", "ok")
    else:
        db.add_singers_to_songs(song_ids, member_ids)
        flash(f"{names} bei {songs_text} als Gesang eingetragen.", "ok")
    return redirect(back)


def _bulk_choice(raw, allowed):
    """Reads a phase/mood choice of the bulk form: "" keeps the value, "none" clears it,
    an id sets it. Returns (value, label) where value is ... for "keep"."""
    if raw == "none":
        return None, None
    if raw and raw.isdigit():
        for item in allowed:
            if item["id"] == int(raw):
                return item["id"], item["label"]
    return ..., None


@bp.post("/songs/tags")
def bulk_tags():
    """Sets phase and/or mood for several selected songs at once."""
    back = _bulk_back()
    song_ids = _bulk_song_ids()
    phase_id, phase_label = _bulk_choice(request.form.get("new_phase"), db.list_values(db.PHASE))
    mood_id, mood_label = _bulk_choice(request.form.get("new_mood"), db.list_values(db.MOOD))

    if not song_ids:
        flash("Wähl mindestens ein Lied aus.", "error")
        return redirect(back)
    if phase_id is ... and mood_id is ...:
        flash("Wähl eine Phase oder Stimmung aus, die gesetzt werden soll.", "error")
        return redirect(back)

    db.set_phase_mood_for_songs(song_ids, phase_id=phase_id, mood_id=mood_id)
    parts = []
    if phase_id is not ...:
        parts.append("Phase entfernt" if phase_id is None else f"Phase „{phase_label}“")
    if mood_id is not ...:
        parts.append("Stimmung entfernt" if mood_id is None else f"Stimmung „{mood_label}“")
    songs_text = "1 Lied" if len(song_ids) == 1 else f"{len(song_ids)} Lieder"
    flash(f"{songs_text}: {', '.join(parts)}.", "ok")
    return redirect(back)


@bp.route("/songs/new", methods=["GET", "POST"])
def new():
    options = _options()
    values = {
        "title": "", "artist": "", "capo": 0, "information": "", "youtube_url": "",
        "phase_id": None, "mood_id": None, "singer_ids": [],
    }
    if request.method == "POST":
        values, errors = _read_form(request.form, options)
        if errors:
            for error in errors:
                flash(error, "error")
        else:
            song_id = db.create_song(values, current_user.id)
            flash(f"„{values['title']}“ ist gespeichert. Jetzt kannst du Noten hochladen.", "ok")
            return redirect(url_for("songs.detail", song_id=song_id))
    return render_template("songs/form.html", song=None, v=values, **options)


@bp.get("/songs/youtube-info")
def youtube_info():
    """Looks up title and artist for a YouTube link (used by the 'New song' pop-up)."""
    url = request.args.get("url", "").strip()
    video = youtube_id(url) if len(url) <= 500 else None
    if not video:
        return jsonify(valid=False, found=False)

    oembed = "https://www.youtube.com/oembed?format=json&url=" + quote(f"https://www.youtube.com/watch?v={video}", safe="")
    try:
        with urlopen(Request(oembed, headers={"User-Agent": "goodEnough-bandsite"}), timeout=5) as response:
            data = json.loads(response.read(200_000).decode("utf-8"))
    except (OSError, ValueError):  # network errors, HTTP 401/404 (private/removed video), bad JSON
        return jsonify(valid=True, found=False)

    title, artist = split_video_title(data.get("title"), data.get("author_name"))
    if not title:
        return jsonify(valid=True, found=False)
    return jsonify(valid=True, found=True, title=title, artist=artist)


@bp.get("/songs/<int:song_id>")
def detail(song_id):
    song = db.get_song(song_id) or abort(404)
    attach_ratings([song], rating_values())
    return render_template("songs/detail.html", song=_with_video(song), tab="info", notes=db.list_song_notes(song_id))


@bp.post("/songs/<int:song_id>/notes/<int:note_id>/delete")
def delete_note(song_id, note_id):
    db.delete_song_note(note_id, song_id)
    return redirect(url_for("songs.detail", song_id=song_id) + "#notes-h")


# ---------------------------------------------------------------- rating after rehearsing a song

@bp.get("/songs/<int:song_id>/rate")
def rate(song_id):
    """The "Bewerten" tab. Today's rehearsal is chosen automatically; ?rehearsal=<id> or =none overrides it."""
    song = db.get_song(song_id) or abort(404)
    current = todays_rehearsal()
    rehearsals = db.list_rateable_rehearsals(today())
    wanted = request.args.get("rehearsal", "")
    chosen = current
    if wanted == "none":
        chosen = None
    elif wanted.isdigit():
        chosen = next((r for r in rehearsals if r["id"] == int(wanted)), current)

    values = rating_values()
    history = add_levels(db.list_ratings_for_song(song_id), values)
    day = chosen["rehearsal_date"] if chosen else today()
    return render_template(
        "songs/detail.html",
        song=song,
        tab="rate",
        rating_values=values,
        rehearsals=rehearsals,
        chosen=chosen,
        rehearsal_today=current,
        existing=next((r for r in history if r["practiced_on"] == day), None),
        history=history,
    )


@bp.post("/songs/<int:song_id>/rate")
def save_rating(song_id):
    """Saves a rating from the song's tab, the song list (back=index) or a rehearsal (back=rehearsal)."""
    song = db.get_song(song_id) or abort(404)
    back = request.form.get("back")
    raw = request.form.get("rehearsal_id", "")
    if raw == "today":
        rehearsal = todays_rehearsal()
    elif raw.isdigit():
        rehearsal = next((r for r in db.list_rateable_rehearsals(today(), limit=1000) if r["id"] == int(raw)), None)
    else:
        rehearsal = None

    value = next((v for v in rating_values() if str(v["id"]) == request.form.get("value_id")), None)
    if value is None:
        flash("Wähl eine Bewertung aus.", "error")
    elif raw.isdigit() and rehearsal is None:
        flash("Für diese Probe kann man nichts bewerten. Sie ist abgesagt, gelöscht oder kommt erst noch.", "error")
    else:
        day = rehearsal["rehearsal_date"] if rehearsal else today()
        note = " ".join(request.form["note"].split())[:300] if "note" in request.form else ...
        db.save_rating(song_id, value["id"], current_user.id, day, rehearsal["id"] if rehearsal else None, note)
        if back != "rehearsal":
            where = f"Probe am {datum(day, '%a, %d. %b')}" if rehearsal else "heute, ohne Probe"
            flash(f"„{song['title']}“: {value['label']} ({where}).", "ok")

    if back == "index":
        return redirect(_bulk_back() + f"#practice-{song_id}")
    if back == "rehearsal" and raw.isdigit():
        return redirect(url_for("rehearsals.detail", rehearsal_id=int(raw)) + "#rate-songs")
    return redirect(url_for("songs.rate", song_id=song_id, rehearsal=rehearsal["id"] if rehearsal else "none"))


@bp.post("/ratings/<int:rating_id>/delete")
def delete_rating(rating_id):
    rating = db.get_rating(rating_id) or abort(404)
    db.delete_rating(rating_id)
    return redirect(url_for("songs.rate", song_id=rating["song_id"]))


@bp.route("/songs/<int:song_id>/edit", methods=["GET", "POST"])
def edit(song_id):
    song = db.get_song(song_id) or abort(404)
    options = _options()
    values = {
        "title": song["title"], "artist": song["artist"], "capo": song["capo"],
        "information": song["information"] or "", "youtube_url": song["youtube_url"] or "",
        "phase_id": song["phase_id"], "mood_id": song["mood_id"],
        "singer_ids": [s["id"] for s in song["singers"]],
    }
    if request.method == "POST":
        values, errors = _read_form(request.form, options)
        if errors:
            for error in errors:
                flash(error, "error")
        else:
            db.update_song(song_id, values)
            flash("Änderungen gespeichert.", "ok")
            return redirect(url_for("songs.detail", song_id=song_id))
    return render_template("songs/form.html", song=song, v=values, **options)


@bp.post("/songs/<int:song_id>/delete")
def delete(song_id):
    song = db.get_song(song_id) or abort(404)
    db.delete_song(song_id)
    flash(f"„{song['title']}“ gelöscht.", "ok")
    return redirect(url_for("songs.index"))


# ---------------------------------------------------------------- sheet music (PDF)

def _clean_filename(raw):
    name = (raw or "").replace("\\", "/").split("/")[-1]
    name = re.sub(r"[\x00-\x1f\x7f]", "", name).strip()
    return name[:200]


@bp.post("/songs/<int:song_id>/documents")
def upload_document(song_id):
    song = db.get_song(song_id) or abort(404)
    upload = request.files.get("file")
    if not upload or not upload.filename:
        flash("Wähl zuerst eine PDF-Datei aus.", "error")
        return redirect(url_for("songs.detail", song_id=song_id))

    filename = _clean_filename(upload.filename)
    data = upload.read()
    if not filename.lower().endswith(".pdf") or not data.startswith(b"%PDF-"):
        flash("Das ist keine PDF-Datei. Zum Üben und Bearbeiten geht vorerst nur PDF.", "error")
    elif len(data) == 0:
        flash("Die Datei ist leer.", "error")
    else:
        db.create_document(song["id"], filename, data, current_user.id)
        flash(f"„{filename}“ hochgeladen.", "ok")
    return redirect(url_for("songs.detail", song_id=song_id))


@bp.get("/documents/<int:document_id>/file")
def document_file(document_id):
    document = db.get_document_file(document_id) or abort(404)
    data = document["data"]
    # A download carries the band's notes; the editor and viewers load the clean original
    # and draw the notes on top themselves. ?original=1 downloads the PDF without notes.
    if request.args.get("download") == "1" and request.args.get("original") != "1":
        stored = db.get_annotations(document_id) or {}
        try:
            data = pdf_notes.with_notes(data, stored.get("annotations"))
        except Exception:  # broken or locked PDF: better the original than no file at all
            current_app.logger.exception("Could not add notes to document %s", document_id)
            flash("Die Notizen konnten nicht in dieses PDF eingefügt werden, deshalb bekommst du das Original.", "error")
    response = send_file(
        BytesIO(data),
        mimetype="application/pdf",
        download_name=document["filename"],
        as_attachment=request.args.get("download") == "1",
        max_age=0,
    )
    response.headers["Cache-Control"] = "private, no-cache"
    return response


@bp.get("/documents/<int:document_id>/editor")
def document_editor(document_id):
    document = db.get_document(document_id) or abort(404)
    stored = db.get_annotations(document_id) or abort(404)
    try:
        annotations = json.loads(stored["annotations"]) if stored["annotations"] else {"pages": {}}
    except ValueError:
        annotations = {"pages": {}}
    return render_template(
        "songs/editor.html",
        document=document,
        annotations=annotations,
        version=stored["annotation_version"],
    )


@bp.post("/documents/<int:document_id>/annotations")
def document_annotations(document_id):
    db.get_document(document_id) or abort(404)
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify(error="Ungültige Daten."), 400
    try:
        version = int(payload.get("version"))
    except (TypeError, ValueError):
        return jsonify(error="Ungültige Version."), 400
    cleaned = clean_annotations(payload.get("annotations"))
    if cleaned is None:
        return jsonify(error="Die Notizen sind ungültig oder zu groß."), 400
    if not db.save_annotations(document_id, cleaned, version):
        return jsonify(error="conflict"), 409
    return jsonify(version=version + 1)


@bp.post("/documents/<int:document_id>/delete")
def delete_document(document_id):
    document = db.get_document(document_id) or abort(404)
    db.delete_document(document_id)
    flash(f"„{document['filename']}“ gelöscht.", "ok")
    return redirect(url_for("songs.detail", song_id=document["song_id"]))
