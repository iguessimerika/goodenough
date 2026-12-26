import os

import mysql.connector
from dotenv import load_dotenv
from flask import Flask, flash, redirect, render_template, request, url_for
from flask_wtf.csrf import CSRFError
from werkzeug.exceptions import RequestEntityTooLarge
from werkzeug.middleware.proxy_fix import ProxyFix

from .band_info import BAND
from .dates import datum
from .extensions import csrf, login_manager


def create_app():
    load_dotenv()
    app = Flask(__name__)
    debug = os.environ.get("FLASK_DEBUG") == "1"

    secret = os.environ.get("SECRET_KEY")
    if not secret:
        if not debug:
            raise RuntimeError("SECRET_KEY is not set.")
        secret = "local-development-only"

    app.config.update(
        SECRET_KEY=secret,
        BAND_CODE=os.environ.get("BAND_CODE", ""),
        MAX_CONTENT_LENGTH=16 * 1024 * 1024,
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=not debug,
        REMEMBER_COOKIE_SECURE=not debug,
        REMEMBER_COOKIE_HTTPONLY=True,
    )
    # Railway sits behind a proxy: take https and host from its headers.
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)

    csrf.init_app(app)
    login_manager.init_app(app)
    login_manager.login_view = "auth.login"
    login_manager.login_message = "Bitte melde dich an."

    from . import db, user  # noqa: F401  (user registers the login loader)
    from .ratings import days_ago
    from .views import auth, keywords, main, rehearsals, settings, setlists, songr, songs

    app.teardown_appcontext(db.close_db)
    app.register_blueprint(main.bp)
    app.register_blueprint(auth.bp)
    app.register_blueprint(songs.bp)
    app.register_blueprint(songr.bp)
    app.register_blueprint(setlists.bp)
    app.register_blueprint(rehearsals.bp)
    app.register_blueprint(settings.bp)
    app.register_blueprint(keywords.bp)

    @app.context_processor
    def inject_band():
        return {"band": BAND}

    # Called from app_base.html, so only pages for signed-in members ask the database.
    app.jinja_env.globals["pinned_setlists"] = db.list_pinned_setlists
    app.add_template_filter(datum, "datum")
    app.add_template_filter(lambda day: days_ago(day, rehearsals.today()), "days_ago")
    # Keyword names are stored in English (the code looks them up by name); show them in German.
    app.add_template_filter(lambda name: {"Mood": "Stimmung"}.get(name, name), "kw_name")

    @app.after_request
    def security_headers(response):
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        # YouTube embeds need a referrer.
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        return response

    @app.errorhandler(RequestEntityTooLarge)
    def too_large(_):
        flash("Die Datei ist zu groß. Erlaubt sind höchstens 16 MB.", "error")
        return redirect(request.referrer or url_for("songs.index"))

    @app.errorhandler(CSRFError)
    def csrf_error(_):
        flash("Deine Sitzung ist abgelaufen. Bitte versuch es noch einmal.", "error")
        return redirect(request.referrer or url_for("main.landing"))

    @app.errorhandler(mysql.connector.Error)
    def database_error(error):
        app.logger.exception("Database error: %s", error)
        return render_template(
            "error.html",
            title="Datenbank nicht erreichbar",
            text="Die Datenbank ist gerade nicht erreichbar. Versuch es gleich noch einmal.",
        ), 503

    @app.errorhandler(404)
    def not_found(_):
        return render_template("error.html", title="Seite nicht gefunden", text="Unter dieser Adresse gibt es nichts."), 404

    @app.errorhandler(403)
    def forbidden(_):
        return render_template("error.html", title="Kein Zugriff", text="Dafür hast du keine Berechtigung."), 403

    return app
