"""Data-driven, bilingual Studio user manual; no private app state is published."""

from html import escape
import json
from pathlib import Path
import re

import localization as i18n

ROOT = Path(__file__).resolve().parents[2]
MANUAL = json.loads(
    (ROOT / "data/kensei-studio/manual.json").read_text(encoding="utf-8")
)


def text(pair):
    if not (
        isinstance(pair, list)
        and len(pair) == 2
        and all(isinstance(value, str) and value.strip() for value in pair)
    ):
        raise ValueError("Manual text requires English and Traditional Chinese.")
    key = i18n.key_for(pair[0])
    # Shared short labels reuse the site's established translation.
    i18n.CATALOG.setdefault(key, {"en": pair[0], "zh-Hant": pair[1]})
    i18n.ENGLISH[key] = pair[0]
    return escape(pair[0])


def block_html(block):
    kind = block["type"]
    if kind in {"paragraph", "note"}:
        value = text(block["text"])
        return (
            f'<p class="manual-note">{value}</p>'
            if kind == "note"
            else f"<p>{value}</p>"
        )
    if kind == "steps":
        return (
            '<ol class="manual-steps">'
            + "".join("<li>" + text(item) + "</li>" for item in block["items"])
            + "</ol>"
        )
    if kind == "table":
        headers = block["headers"]
        rows = block["rows"]
        if not headers or any(len(row) != len(headers) for row in rows):
            raise ValueError("Manual table has inconsistent columns.")
        head = "".join('<th scope="col">' + text(item) + "</th>" for item in headers)
        body = "".join(
            "<tr>" + "".join("<td>" + text(cell) + "</td>" for cell in row) + "</tr>"
            for row in rows
        )
        return (
            '<div class="manual-table" tabindex="0"><table><thead><tr>'
            + head
            + "</tr></thead><tbody>"
            + body
            + "</tbody></table></div>"
        )
    raise ValueError("Unknown manual block: " + str(kind))


text(["Studio user manual", "Studio 使用手冊"])


def view():
    sections, links, seen = [], [], set()
    for section in MANUAL["sections"]:
        key = section["id"]
        if not re.fullmatch(r"[a-z][a-z0-9-]*", key) or key in seen:
            raise ValueError("Manual section ID must be unique and URL-safe.")
        seen.add(key)
        title = text(section["title"])
        links.append(f'<li><a href="#{key}">{title}</a></li>')
        sections.append(
            f'<section id="{key}" aria-labelledby="{key}-title"><h2 id="{key}-title">{title}</h2>'
            + "".join(block_html(block) for block in section["blocks"])
            + "</section>"
        )
    title = text(MANUAL["title"])
    intro = text(MANUAL["intro"])
    contents = text(["In this manual", "手冊目錄"])
    back = text(["Studio download page", "Studio 下載頁"])
    account = text(["My KenSei Studio", "我的 KenSei Studio"])
    reviewed = text(["Reviewed for version", "適用版本"])
    updated = text(["Last reviewed", "最後檢查"])
    eyebrow = text(["KENSEI STUDIO / USER GUIDE", "KENSEI STUDIO／使用指南"])
    return f"""<article class="container page-section studio-manual">
<header class="manual-header"><div class="eyebrow">{eyebrow}</div>
<h1>{title}</h1><p class="manual-intro">{intro}</p>
<p class="manual-meta"><span>{reviewed}</span> <strong>{escape(MANUAL['version'])}</strong> · <span>{updated}</span> <time datetime="{escape(MANUAL['reviewed'])}">{escape(MANUAL['reviewed'])}</time></p>
<div class="manual-actions"><a class="button primary" href="/projects/kensei-studio/">{back}</a><a class="button secondary" href="/projects/kensei-studio/account/">{account}</a></div></header>
<div class="manual-layout"><details class="manual-toc" open><summary>{contents}</summary><nav aria-label="{contents}"><ol>{''.join(links)}</ol></nav></details>
<div class="manual-content">{''.join(sections)}</div></div>
</article>"""
