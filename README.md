# #goodEnough – band site

Flask app with a public landing page and a members-only band area. Data lives in MySQL, accessed with
plain `mysql.connector` functions (`bandsite/db.py`, built on `get_connection()` / `test_connection()`).
Made for Railway.

**Status:** the *Song* area is done (create, edit, delete, search, filter, YouTube, sheet-music PDFs with shared notes).
*Band member* (list) and *Keywords* (manage Phase and Mood) are kept simple.
*Setlist* is done: sheet music of a set opened in running order, drag and drop, preparation checklist, retro after the gig.
*Rehearsal* is done: rehearsal day from Settings planned automatically, yes/no answers, food duty for late cancellations.
*Questionnaire* shows a placeholder.

## Deploy on Railway

1. Put this folder in a GitHub repository (the `.env` file is ignored; never commit passwords).
2. Railway: **New Project → Deploy from GitHub repo**.
3. Make sure the project has a **MySQL** service.
4. In the web service's **Variables**, add references to the MySQL service (replace `MySQL` with your service's name):
   - `MYSQLHOST` = `${{MySQL.MYSQLHOST}}`
   - `MYSQLPORT` = `${{MySQL.MYSQLPORT}}`
   - `MYSQLUSER` = `${{MySQL.MYSQLUSER}}`
   - `MYSQLPASSWORD` = `${{MySQL.MYSQLPASSWORD}}`
   - `MYSQLDATABASE` = `${{MySQL.MYSQLDATABASE}}`
   - `SECRET_KEY` = a long random string (`python -c "import secrets; print(secrets.token_hex(32))"`)
   - `BAND_CODE` = the secret band word everyone needs to register
5. **Settings → Networking → Generate Domain**.

On every start `init_db.py` creates missing tables and seeds Phase and Mood values (see `Procfile`).
The first person to register becomes admin.

## Run locally

```
pip install -r requirements.txt
cp .env.example .env      # fill in the values
python init_db.py
flask --app wsgi run
```
`mysql.railway.internal` only works inside Railway. Locally, use the MySQL service's public connection
(enable it under the service's Networking settings) and put its host, port, user, password and database in `.env`.
Check the connection any time with `python -m bandsite.db`.

## Where do I change what?

- Landing page texts: `bandsite/band_info.py`
- Standard gig checklist: `STANDARD_CHECKLIST` in `bandsite/band_info.py`
- Look: `bandsite/static/css/style.css` (colours at the top); logo hashtag: `bandsite/templates/_logo.html`, `static/favicon.*`
- All SQL: `bandsite/db.py`
- Default Phase/Mood/Bewertung values: `DEFAULT_KEYWORDS` in `bandsite/db.py` (or the Keywords tab)

## Setlists

- **Order:** drag a song by its dotted handle (mouse, finger or pen), within a set or into another one. The arrows
  and the *Anderes Set* menu do the same without dragging. A set can contain each song only once.
- **Vorbereitung:** a checklist per setlist, optionally with a person per item. An empty one can start from the standard list.
- **Retro:** after the gig, collect what went well, what to improve and ideas; everyone can agree with a point.
  Improvements and ideas show up in the *Vorbereitung* of the other setlists until someone takes them over to a checklist;
  the retro then shows where a point went and whether it is done. Removing the checklist item opens the point again.
- These forms save in the background (`static/js/live.js`) and still work as normal forms without JavaScript.
  Dragging uses SortableJS (MIT), stored in `static/js/vendor/`.

## Sheet music for a gig

On a setlist, **Open sheet music** (per set) or **Open all sheet music** shows every PDF of the songs
one after another, in the running order, with the band's notes on top. Songs without a PDF still
appear, so the order on screen always matches the setlist.

- Next / previous page: `→` / `←`, `Page Down` / `Page Up`, `Space`, or tap the right / left third of a page.
  Bluetooth page-turn pedals usually send exactly these keys.
- Next / previous song: the ◀ ▶ buttons, the song list in the bar, or `N` / `P`.
- **Whole page** fits one page on the screen; the choice is remembered on that device.
- **Full screen** hides the browser bars. The screen stays on while the view is open (where the browser supports it).
- **Download as one PDF** merges all PDFs of a set into one file with a bookmark per song, for apps
  like forScore or for when there's no internet at the venue. The band's notes (pen, marker and text) are
  drawn into the pages, so every PDF app shows and prints them. Add `?original=1` to the link for the file without notes.

## Rehearsals

- The rehearsal day and start time are set under *Settings* (default: Monday, 17:30). Rehearsals on that
  day for the next three months are created automatically when someone opens *Rehearsal*.
  Changing the day removes upcoming rehearsals on the old day unless they already have answers or a plan.
  A single Monday can be cancelled (e.g. a public holiday); extra days can be added.
- Every member answers **I'm in** or **Can't make it**. Cancelling is free until the end of the
  second day before the rehearsal (German time), whatever the rehearsal day; for Monday that's Saturday. Cancelling later means bringing food to the next rehearsal; this
  shows up under *Band member* and on the rehearsal page until someone presses **Brought it**.
  Saying "I'm in" again before the rehearsal drops the food duty; a cancelled rehearsal never costs food.
- Will it happen? **Yes** when guitar (Gitarre), vocals (Gesang) and drums (Schlagzeug) are in,
  **Maybe** with at least one singer and one other instrument, otherwise **No**. The rule lives in
  `outlook()` in `bandsite/views/rehearsals.py` and uses the members' instruments.
- Past rehearsals are hidden; **Clean up past rehearsals** deletes them (food duties are kept).
- Each rehearsal can have a setlist, single songs and notes.

## Ratings

- A song is rated once per rehearsal by the whole band (rating again replaces it). The values are the keyword *Bewertung*,
  sorted from good to bad; the order decides the colour.
- Where: the *Bewerten* tab of a song (with a note and the history), directly in the song list, or on the page of a
  rehearsal that is today or over (all songs of its setlist and single songs, one tap each).
- Today's rehearsal is filled in automatically and the song is listed in it. Without a rehearsal, today's date counts.
- The song list shows when a song was last rated and can be sorted by *Lange nicht geprobt* and *Braucht noch Übung*.
- Ratings keep their date, so they survive **Clean up past rehearsals**.
- Ratings from the previous system (table `song_ratings`, 1–5) are copied once on start, without a rehearsal:
  5 = Mega, 4 = Nice, 3 = Ok, 2 = Naja, 1 = Oida.

## songr (song suggestions)

- The **songr** button on the song list shows all songs with the phase *Vorschlag* (or *Idee* / *Idea*) one after another, oldest first.
- Swipe the card, press a half of the screen or use `←` / `→`: left sets the phase *Abgelehnt*, right sets *Üben*
  (or *Learning* if there is no *Üben*). A missing phase is created on the first decision. The names are in `bandsite/views/songr.py`.
- A decision counts for the whole band right away. If someone else was faster, their decision stays.
- Notes go into the table `song_notes` and are shown with the author's name on the card and on the song's page.
- Swiping doesn't work on the video itself: YouTube's player keeps every touch.

## Good to know

- Sheet-music PDFs are stored in the database (up to 16 MB), not on disk. Railway wipes files on every deploy; the database stays.
- Notes in the editor are shared by the whole band. Saving checks whether someone saved in between.
- **Download** on a song gives the PDF with the notes drawn in (`bandsite/pdf_notes.py`); **Original** gives it as uploaded.
  Text notes use the built-in Helvetica font, so emoji and characters outside Western European ones show up as `?`.
- `CREATE TABLE IF NOT EXISTS` adds new tables but never changes existing ones. Changing columns later needs a migration (an `ALTER TABLE`).
- Table names are English (`members`, `songs`, …). If you already ran the German version against this database, use a fresh database or drop the old tables.
- There is no limit on failed sign-in attempts.
