"""Download page and immutable release metadata, generated from the App release catalog."""

from pathlib import Path
from html import escape
import json
import shutil
import hashlib
import re
from urllib.parse import urlsplit
import localization as i18n
from icons import icon
from template_renderer import motion_control

ROOT = Path(__file__).resolve().parents[2]

# Every new release is translated from the same exported catalog at build time.
for release in json.loads(
    (ROOT / "data/kensei-studio/releases.json").read_text(encoding="utf-8")
):
    for category in ("added", "improved", "fixed"):
        for english, chinese in zip(
            release["changes"]["en"][category], release["changes"]["zh-TW"][category]
        ):
            key = (
                "m_"
                + hashlib.sha256(" ".join(english.split()).encode()).hexdigest()[:12]
            )
            i18n.CATALOG[key] = {"en": english, "zh-Hant": chinese}
            i18n.ENGLISH[key] = english


def view():
    data = ROOT / "data/kensei-studio"
    info = json.loads((data / "download.json").read_text(encoding="utf-8"))
    notes = json.loads((data / "releases.json").read_text(encoding="utf-8"))
    address = urlsplit(info["downloadUrl"])
    if not (
        address.scheme == "https"
        and address.netloc.endswith(".public.blob.vercel-storage.com")
        and info["bytes"] > 0
        and re.fullmatch(r"[0-9a-f]{64}", info["sha256"])
        and notes[0]["version"] == info["version"]
    ):
        raise ValueError(
            "Publish a verified installer and matching release catalog before building the download page."
        )
    history = []
    for note in notes:
        sections = []
        for key in ("added", "improved", "fixed"):
            values = note["changes"]["en"][key]
            if values:
                sections.append(
                    "<h3>"
                    + key.title()
                    + "</h3><ul>"
                    + "".join("<li>" + escape(text) + "</li>" for text in values)
                    + "</ul>"
                )
        history.append(
            '<details class="studio-release"'
            + (" open" if note == notes[0] else "")
            + "><summary>KenSei Studio "
            + escape(note["version"])
            + " <time>"
            + escape(note["date"])
            + "</time></summary>"
            + "".join(sections)
            + "</details>"
        )
    modern = tuple(int(n) for n in info["version"].split(".")) >= (0, 11, 0)
    effect_summary = (
        "23 distinct lighting effects with shared white/gray defaults."
        if modern
        else "17 distinct lighting effects with shared white/gray defaults."
    )
    workspace_features = (
        "<li>Choose a recent project, recovery snapshot or version backup at every launch.</li>"
        "<li>Drop clips before or after occupied clips without overwriting your arrangement.</li>"
        "<li>Upgrade existing wireless players before sending programs with new effects.</li>"
        if modern
        else ""
    )
    url = "/downloads/kensei-studio/windows/x64/KenSei-Studio-Setup.exe"
    version = escape(info["version"])
    size = round(info["bytes"] / 1048576, 1)
    digest = escape(info["sha256"])
    return f"""<article class="container page-section studio-page">
<div class="workshop-project-toolbar"><a href="/projects/" class="back-link">{icon("back")} <span>All projects</span></a>{motion_control(icon_only=True)}</div>
<div class="detail-heading glass-surface"><div><div class="eyebrow">WINDOWS / DESKTOP APP</div><h1>KenSei Studio</h1><p>Turn sound into light.</p></div><a class="button primary" href="{url}" download><span>Download for Windows x64</span> {icon("download")}</a></div>
<p class="studio-meta">Version <strong>{version}</strong> · <time>{info['date']}</time> · {size} MB · Windows 10 / 11</p>
<div class="studio-preview"><img src="/assets/kensei-studio/preview.png?v={version}" alt="KenSei Studio show editor and LED preview" width="1560" height="1000"></div>
<div class="detail-columns"><section><h2>Music, light, and your next show.</h2><p>Arrange lightsaber effects to music, preview every LED, and build offline ESP32-C3 lighting programs with ESPHome.</p><ul><li>Local audio, beat analysis and independent prop timelines.</li><li>Immediate preview with parameter effects and pixel keyframes.</li><li>Multi-select, copy and paste complete effects across tracks and songs.</li><li>Short two-beat inserts at the exact playhead, with independent hover previews.</li><li>Drag the playhead, ruler or waveform while music and lights keep playing.</li><li>Smart paste finds complete space and preserves multi-track timing.</li><li>Import PNG/JPEG images and generate editable LED scans, with original images saved in the project.</li><li>Simulate image sweeps and sword rotations; physical POV imaging remains experimental.</li><li>Right-click management for props and songs.</li><li>Per-song mute and volume, plus an App master volume.</li><li>{effect_summary}</li>{workspace_features}<li>English, Simplified Chinese and Traditional Chinese.</li><li>Compile, export and flash over USB.</li><li>Controller library, prop groups and eight-prop preview pages.</li><li>Wireless performance preview with preflight checks and blackout acknowledgements.</li><li>Wireless updates preview: one USB controller forwards programs or paired firmware to selected props.</li><li>Initial USB migration is required for the new program and OTA partitions; the PC stays connected during transfers.</li><li>Wireless update speed, range and physical power-loss recovery remain unverified.</li><li>64 props / indoor 30 m and timing targets await physical validation.</li></ul></section><aside class="panel"><h2>Install and keep creating</h2><p>Install this version once to enable future updates inside the app.</p><p>Your .saberproj files, recovery data and build environment are preserved.</p><p><a class="button secondary" href="/projects/kensei-studio/account/">My KenSei Studio</a></p><p><a class="button secondary" href="/projects/kensei-studio/manual/">Studio user manual</a></p><p>Google sign-in and manual authorization are required for editing and device output from version 0.12.0. Each successful verification permits 48 hours offline. Viewing, preview and safe saves remain available.</p><h3>SHA-256</h3><code class="studio-checksum">{digest}</code></aside></div>
<section class="studio-history"><h2>Release notes</h2>{''.join(history)}</section>
</article>"""


def copy_update_feed(output):
    source = ROOT / "data/kensei-studio"
    target = output / "updates/kensei-studio/windows/x64"
    target.mkdir(parents=True, exist_ok=True)
    for name in ("latest.yml", "releases.json", "download.json"):
        if (source / name).exists():
            shutil.copyfile(source / name, target / name)
