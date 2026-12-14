"""German names for weekdays and months, independent of the server's locale (Railway runs in English)."""

WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"]
WEEKDAYS_SHORT = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]
MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August",
          "September", "Oktober", "November", "Dezember"]
MONTHS_SHORT = ["Jan", "Feb", "März", "Apr", "Mai", "Juni", "Juli", "Aug", "Sep", "Okt", "Nov", "Dez"]


def datum(value, fmt="%d.%m.%Y"):
    """Like strftime, but %A, %a, %B and %b give German names. Usable as a Jinja filter: d|datum('%a, %d. %b')."""
    if value is None:
        return ""
    fmt = (fmt.replace("%A", WEEKDAYS[value.weekday()])
              .replace("%a", WEEKDAYS_SHORT[value.weekday()])
              .replace("%B", MONTHS[value.month - 1])
              .replace("%b", MONTHS_SHORT[value.month - 1]))
    return value.strftime(fmt)
