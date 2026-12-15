"""What the pages need to show ratings: values with their colour level, and sorting by practice."""
from datetime import date

from . import db

LEVELS = 5


def rating_values():
    """The values of the keyword "Bewertung", each with a level from 1 (best) to 5 (worst) for its colour."""
    values = db.list_values(db.RATING)
    last = max(len(values) - 1, 1)
    for position, value in enumerate(values):
        value["level"] = 1 + round(position * (LEVELS - 1) / last)
    return values


def add_levels(ratings, values):
    """Adds 'level' to ratings; None if the value was deleted from the keywords."""
    levels = {v["id"]: v["level"] for v in values}
    for r in ratings:
        r["level"] = levels.get(r["value_id"])
    return ratings


def attach_ratings(songs, values):
    """Adds 'ratings' (newest first) and 'last_rating' to every song."""
    by_song = db.list_ratings()
    for s in songs:
        s["ratings"] = add_levels(by_song.get(s["id"], []), values)
        s["last_rating"] = s["ratings"][0] if s["ratings"] else None
    return songs


def _longest_ago(song):
    last = song["last_rating"]
    return last["practiced_on"] if last else date.min  # never rehearsed comes first


def _needs_work(song):
    last = song["last_rating"]
    return -(last["level"] or 0) if last else 1  # worst first, never rated at the end


SORTS = {
    # key in the address: (label, sort key); songs with the same key stay in title order
    "lange": ("Lange nicht geprobt", _longest_ago),
    "uebung": ("Braucht noch Übung", _needs_work),
}


def days_ago(day, today):
    """"heute", "gestern", "vor 5 Tagen", "vor 3 Wochen", "vor 4 Monaten"."""
    days = (today - day).days
    if days <= 0:
        return "heute"
    if days == 1:
        return "gestern"
    if days < 14:
        return f"vor {days} Tagen"
    if days < 61:
        return f"vor {days // 7} Wochen"
    return f"vor {days // 30} Monaten"
