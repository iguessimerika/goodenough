"""songr: goes through the suggested songs one by one. Left = Abgelehnt, right = Üben, optionally with a note."""
from flask import Blueprint, abort, jsonify, render_template, request, url_for
from flask_login import current_user, login_required

from .. import db
from ..utils import youtube_id

bp = Blueprint("songr", __name__)

# Phases are keyword values the band can rename. These names are recognised (upper/lower case doesn't matter).
SUGGESTED = ("vorschlag", "vorschläge", "songvorschlag", "songvorschläge", "idee", "ideen", "idea")
# First name found wins. If none exists, the first decision creates the phase with the name on the left.
DECISIONS = {
    "yes": ("Üben", ("üben", "learning")),
    "no": ("Abgelehnt", ("abgelehnt", "rejected")),
}
QUICK_NOTES = ["Klingt live gut", "Andere Tonart", "Zu schwer", "Wer singt?"]
NOTE_LENGTH = 500


@bp.before_request
@login_required
def _require_login():
    pass


def suggested_phase_ids():
    return [p["id"] for p in db.list_values(db.PHASE) if p["label"].strip().lower() in SUGGESTED]


def _target_phase(decision):
    """The phase {id, label} a decision sets."""
    name, known = DECISIONS[decision]
    phases = {p["label"].strip().lower(): p for p in db.list_values(db.PHASE)}
    for label in known:
        if label in phases:
            return phases[label]
    keyword = next(k for k in db.list_keywords() if k["name"] == db.PHASE)
    db.add_keyword_value(keyword["id"], name)
    return next(p for p in db.list_values(db.PHASE) if p["label"] == name)


@bp.get("/songr")
def index():
    songs = [
        {
            "id": s["id"], "title": s["title"], "artist": s["artist"], "mood": s["mood"],
            "by": s["suggested_by"], "information": s["information"], "video": youtube_id(s["youtube_url"]),
            "notes": [{"by": n["member"], "text": n["note"]} for n in s["notes"]],
            "decide": url_for("songr.decide", song_id=s["id"]),
            "undo": url_for("songr.undo", song_id=s["id"]),
            "url": url_for("songs.detail", song_id=s["id"]),
        }
        for s in db.list_suggestions(suggested_phase_ids())
    ]
    return render_template("songs/songr.html", songs=songs, quick_notes=QUICK_NOTES, note_length=NOTE_LENGTH)


@bp.post("/songr/<int:song_id>")
def decide(song_id):
    song = db.get_song(song_id) or abort(404)
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or data.get("decision") not in DECISIONS:
        return jsonify(error="Ungültige Daten."), 400
    note = data.get("note")
    note = note.strip()[:NOTE_LENGTH] if isinstance(note, str) else ""

    phase = _target_phase(data["decision"])
    # Only while the song is still a suggestion: somebody else may have decided on another device.
    note_id = db.decide_suggestion(song_id, suggested_phase_ids(), phase["id"], current_user.id, note)
    if note_id is None:
        return jsonify(error="decided", phase=song["phase"]), 409
    return jsonify(phase=phase["label"], previous=song["phase_id"], note_id=note_id or None)


@bp.post("/songr/<int:song_id>/undo")
def undo(song_id):
    db.get_song(song_id) or abort(404)
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or data.get("decision") not in DECISIONS or data.get("previous") not in suggested_phase_ids():
        return jsonify(error="Ungültige Daten."), 400
    note_id = data.get("note_id")
    done = db.undo_suggestion(
        song_id, _target_phase(data["decision"])["id"], data["previous"], current_user.id,
        note_id if isinstance(note_id, int) else None,
    )
    return jsonify(ok=True) if done else (jsonify(error="changed"), 409)
