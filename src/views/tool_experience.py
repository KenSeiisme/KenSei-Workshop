"""Shared tool heading and accurate, tool-specific help. No private inputs here."""

from template_renderer import render_template
from html import escape

HELP = {
    "design-studio": (
        "Create a single canvas with up to 100 layers and 10 local images / 100 MB.",
        "Drag layers or use numeric properties. Use arrow keys on the canvas to nudge a selected layer.",
        "Save layout and text to Workspace. Images must be selected again after reopening.",
    ),
    "graph-studio": (
        "Plot up to eight functions with parameters a, b, c and d. Trigonometric functions use radians.",
        "Drag to pan and scroll to zoom. Undefined and non-real samples remain gaps.",
        "Recipes store expressions and view settings only. Charts and sampled data stay local.",
    ),
    "grade-planner": (
        "Calculate course targets and credit-weighted GPA and CGPA.",
        "Use the grading scale from your institution. The built-in 4.0 table is an example.",
        "Signed-in plans sync privately. You can export or import a JSON backup.",
    ),
    "video-studio": (
        "Up to 6 MP4 or WebM sources, 250 MB and 10 minutes each, 500 MB combined.",
        "Keep up to 12 clips and 5 minutes of output. Export support depends on browser codecs.",
        "Video and subtitles stay in this tab until you download or send them.",
    ),
    "document-scanner": (
        "JPG, PNG and WebP · 20 pages · 20 MB per photo · 100 MB total.",
        "Confirm the suggested corners or adjust them before exporting. Arrow keys nudge the selected corner.",
        "Photos and scans stay in this tab until you download or send them.",
    ),
    "image-studio": (
        "Convert nine output formats; HEIC, HEIF and safe SVG are input only. Up to 20 images / 100 MB, 20 MB and 40 megapixels per image.",
        (
            "Batch, Edit, Remove background and Steps have independent results. AI models download only on request. Review edges before exporting."
        ),
        "Images stay on this device. Only settings are saved to Workspace.",
    ),
    "qr-studio": (
        "Generate text, URL, Wi-Fi, contact and email codes, or a batch of up to 50 text/URL codes. Scan a local image or explicitly start the camera.",
        "Use strong contrast and a small logo. Scanned content is plain text; links open only when you choose.",
        "Only appearance presets can sync. QR content, Wi-Fi passwords, logos and camera frames are never saved.",
    ),
    "pdf-toolkit": (
        "Up to 50 MB and 200 pages in total. Encrypted or unsupported PDFs cannot be unlocked.",
        "Fill AcroForms or add movable text, shapes, highlights, arrows and signatures. Fields remain editable unless flattened. XFA and certificate signing are unsupported.",
        "PDFs, preview pages and converted images stay on this device.",
    ),
    "text-toolkit": (
        "Count, transform, undo, copy and download plain text.",
        "Transformations edit the whole document immediately. Undo or redo changes; save a named draft manually to Workspace.",
        "Remember on this device is optional and separate from saving a Workspace draft.",
    ),
    "markdown-studio": (
        "Import Markdown up to 200 KB / 100,000 characters.",
        "Math, footnotes and flow, sequence, class and ER diagrams share the preview, standalone HTML and print output. Raw HTML, remote images and interactive diagram links are disabled.",
        "Drafts save only when you choose Save draft; optional recovery remains local.",
    ),
    "text-compare": (
        "TXT up to 200 KB / 100,000 characters per side.",
        "Compare lines, words or characters, optionally ignoring case and whitespace. Navigate differences and export a .diff file.",
        "Both inputs and optional recovery remain on this device.",
    ),
    "image-to-text": (
        "Up to 20 images / 100 MB, or one PDF / 50 MB / 200 pages with up to 20 selected pages per run.",
        "Review linked text boxes and export a searchable PDF. Existing PDF text is kept unless re-OCR is explicitly selected; other pages keep their order. Only selected language packs download.",
        "Images stay local. Recognized text uploads only when you manually save a signed-in draft.",
    ),
    "focus-timer": (
        "Focus: 1–120 minutes. Breaks: 1–60 minutes.",
        "The timer follows elapsed time in background tabs. Expand Settings to change your rhythm.",
        "Settings and completed sessions use the existing private Workspace saves.",
    ),
    "answer-book": (
        "Original random English and Chinese answers; no AI service.",
        "Think of a question or enter it temporarily, then turn a page. History contains answers and times only.",
        "Questions are never saved. Answers save locally and sync privately when signed in.",
    ),
    "decision-studio": (
        "1–200 unique options, up to 200 characters per option.",
        "Wheel and draw use optional integer weights from 1 to 100; equal weights give equal chances. No-repeat draws use a pool. Groups ignore weights and differ by at most one member.",
        "Schemes autosave locally and sync privately. Guest schemes are not automatically uploaded.",
    ),
    "typing-sprint": (
        "Public: 60 seconds and at least 95% accuracy. Practice: 15, 30, 60 or 120 seconds, with optional custom text. English uses WPM; Chinese uses CPM.",
        (
            "Public is the default and requires sign-in. Choose Practice for a "
            "private test. Only committed IME text counts."
        ),
        (
            "Qualifying scores and your chosen profile are public. Practice stays "
            "local; Ranked input is verified by Supabase."
        ),
    ),
    "device-check": (
        "Screen, keyboard, mouse and multi-touch tests are temporary and started by you.",
        "Reserved browser shortcuts may not reach this page. Leave the test area or use Stop to end detection.",
        "No key or mouse history is saved. Touchscreens may need an external keyboard or mouse.",
    ),
    "network-test": (
        "Full Test schedules up to 488.9 MB; all attempts share a 500 MB payload budget, plus overhead.",
        "Measures the connection to Cloudflare. Stops on cancel, backgrounding, leaving or 120-second timeout.",
        "Last 20 completed tests stay local. Extra result reporting is off; Cloudflare receives your connection IP.",
    ),
    "zip-studio": (
        "Pack: 100 files / 100 MB. Open: 100 MB ZIP / 2,000 entries / 500 MB expanded.",
        (
            "Inspect paths and download checked entries individually. Encrypted, "
            "damaged and oversized archives are rejected."
        ),
        "Files and extracted contents stay on this device.",
    ),
    "color-studio": (
        "Convert HEX/RGB/HSL, lock palette colors, preview gradients and check text contrast.",
        "Contrast labels describe WCAG thresholds. Lock colors before generating the remaining swatches.",
        "Colors and copied CSS are processed locally.",
    ),
    "unit-converter": (
        "Length, weight, temperature, area, volume, speed, time and storage.",
        "Decimal and binary storage units are distinct, as are US and imperial volumes.",
        "No live exchange rates or server requests are used.",
    ),
    "password-generator": (
        "Passwords: 8–64 characters, default 20. Select at least one character category. Passphrases: 6–8 random words, default six.",
        "Generated with cryptographic browser randomness. Copy places the password on your clipboard.",
        "Passwords are never saved, logged, recovered or uploaded.",
    ),
    "time-studio": (
        "World clocks, zone conversion, calendar date differences and local countdowns.",
        "Uses your device clock. Repeated DST times require an explicit offset; skipped local times are rejected.",
        "Settings and countdowns stay local. This tool does not provide background alarms.",
    ),
    "file-renamer": (
        "100 files / 100 MB total. Extensions stay unchanged.",
        "Preview names and resolve portable-name conflicts before downloading the ZIP. Originals are untouched.",
        "File contents and names are not uploaded or added to recovery.",
    ),
    "audio-studio": (
        "Trim, join or mix up to ten inputs / 50 MB / five minutes / 128 MB source-and-render PCM budget.",
        (
            "Record or import, select a waveform range, preview and export MP3/WAV."
            " Other input formats depend on your browser."
        ),
        "Audio stays on this page. Download recordings before leaving; microphone access starts only on request.",
    ),
    "data-studio": (
        "JSON: 5 MB. CSV: 10 MB. Analyze: five tables / 25 MB combined / 50,000 rows and 200 columns per table or result.",
        "Analyze supports visual joins, groups, pivots and read-only local SQL. CSV values remain strings until explicitly cast. Recipes require source and column mapping.",
        "Inputs stay local. Optional recovery has a separate 2 MB snapshot limit.",
    ),
    "flashcards": (
        "Up to 200 cards / 1 MB per deck. Import front,back CSV or JSON backups.",
        "Import CSV columns, flip a card and choose Known or Need practice. Known advances the review interval; Need practice schedules another review in ten minutes. Editing resets that card.",
        "Decks autosave locally and sync privately. Guest decks require Copy to account.",
    ),
    "calculator-studio": (
        "Scalar real expressions, up to 1,000 characters; DEG or RAD.",
        "% means divide by 100. Use the calculation sheet for multiple lines and page-only named variables. Results identify approximations and errors.",
        "The last 50 calculations stay local. Expression recovery is optional.",
    ),
    "file-check": (
        "20 files / 100 MB each / 200 MB total; read one at a time.",
        "SHA-256 / SHA-512 checks integrity. Duplicate hints use matching size and SHA-256, not a malware scan.",
        "Files and checksums are not uploaded.",
    ),
    "subtitle-studio": (
        "SRT/WebVTT: UTF-8/BOM / 5 MB / 5,000 plain cues. Local video up to 500 MB.",
        "Complex WebVTT styling is unsupported. Download edits as SRT or VTT; video codecs depend on your browser.",
        "Subtitles and video stay local. Optional recovery stores subtitle text, never the video.",
    ),
    "study-planner": (
        "Named plans up to 1 MB, weekly classes, assignments and exams.",
        "Plans retain their chosen time zone across devices. JSON keeps the editable plan; ICS exports classes and deadlines to a calendar without connecting your account.",
        "Plans autosave locally and sync privately. Guest plans require Copy to account; conflicts retain copies.",
    ),
    "whiteboard": (
        "Named vector boards up to 2 MB and 10,000 elements; text, shapes, arrows and free drawing.",
        "Choose New or Continue to open the canvas. Boards holds Personal and Shared records. More contains exports, templates and drawing preferences. Keep tool active repeats your drawing tool; Snap to points connects arrows to 12 points on each shape. Background offers five paper styles that follow the scene. Fullscreen requires a supported browser; focus mode remains available.",
        "Personal boards sync privately; Shared supports four signed-in members. Paper and arrow bindings belong to the document. Tool lock, selection and viewport are personal. Images and external embeds are unsupported. Guest boards require Copy to account.",
    ),
    "screen-recorder": (
        "Desktop capture where supported; target 1080p / 30fps; stops at 10 minutes or 250 MB.",
        "Shared audio depends on the chosen source and browser. Download the actual supported WebM or MP4.",
        "Capture starts only on request. Recordings stay on this page and are never automatically saved or uploaded.",
    ),
}


def heading(tool, star):
    slug, _, name, _, description, category = tool
    limits, usage, privacy = HELP[slug]
    return render_template(
        (
            "tools/whiteboard-heading.html"
            if slug == "whiteboard"
            else (
                "tools/typing-heading.html"
                if slug == "typing-sprint"
                else "tools/heading.html"
            )
        ),
        category=escape(category),
        name=escape(name),
        description=escape(description),
        slug=slug,
        star=star,
        limits=escape(limits),
        usage=escape(usage),
        privacy=escape(privacy),
    )
