"""Turn portfolio sources into LlamaIndex Documents with useful metadata.

Sources are configured in knowledge/sources.json. The site's own data files
(src/data/*.json) are the single source of truth, so the assistant and the website
never disagree.
"""
from __future__ import annotations

import glob
import json
import logging
import re
import unicodedata
from pathlib import Path
from typing import Any, Callable

from llama_index.core import Document

log = logging.getLogger(__name__)

# Metadata that is useful in the database but would only add noise to embeddings.
EXCLUDED_FROM_EMBED = ["source", "source_type", "entity", "company", "year", "chunk_hash", "embedding_model", "node_id", "ref_doc_id"]


def clean_text(text: str) -> str:
    text = unicodedata.normalize("NFKC", text)
    text = text.replace(" ", " ").replace("\r\n", "\n")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _doc(doc_id: str, text: str, **metadata: Any) -> Document:
    metadata = {k: v for k, v in metadata.items() if v not in (None, "", [])}
    return Document(id_=doc_id, text=clean_text(text), metadata=metadata, excluded_embed_metadata_keys=EXCLUDED_FROM_EMBED, excluded_llm_metadata_keys=EXCLUDED_FROM_EMBED)


def _slug(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")


def load_projects(path: Path, source: str, **_: Any) -> list[Document]:
    docs = []
    for p in json.loads(path.read_text()):
        stack = ", ".join(p.get("stack", []))
        text = (
            f"Project: {p['title']}\n"
            f"Type: {p.get('category', '')} project ({p.get('year', 'year not stated')})\n"
            f"Adarsh's role: {p.get('role', 'not stated')}\n"
            f"Technologies used: {stack}\n"
            f"Featured on the portfolio: {'yes' if p.get('featured') else 'no'}\n\n"
            f"Description: {p.get('description', '')}"
        )
        docs.append(_doc(f"project:{_slug(p['title'])}", text, source=source, source_type="project", category="Project", title=p["title"], section=p.get("category"), entity=p["title"], year=p.get("year"), technologies=p.get("stack", [])))
    return docs


def load_certificates(path: Path, source: str, **_: Any) -> list[Document]:
    certs = json.loads(path.read_text())
    lines = [f"- {c['title']} ({c.get('period') or c.get('year', 'year not stated')})" for c in certs]
    docs = [_doc("certifications:all", "Certifications and certificates listed on Adarsh's portfolio:\n" + "\n".join(lines), source=source, source_type="certificates", category="Certifications", title="Certifications")]
    for c in certs:
        docs.append(_doc(f"certificate:{_slug(c['title'])}", f"Certificate: {c['title']}, " + (f"completed {c['period']}." if c.get("period") else f"earned in {c.get('year', 'an unstated year')}."), source=source, source_type="certificates", category="Certifications", title=c["title"], entity=c["title"], year=c.get("year")))
    return docs


def _month(value: str | None) -> str:
    """"2024-05" -> "May 2024"; empty/None -> "present"."""
    if not value:
        return "present"
    year, month = value.split("-")
    return f"{['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][int(month) - 1]} {year}"


def load_profile(path: Path, source: str, **_: Any) -> list[Document]:
    p = json.loads(path.read_text())
    name = p["name"]
    docs = [
        _doc("profile:introduction", f"{p['summary']}\n\nName: {name}\nRole: {p['role']} ({p.get('focus', '')})\nLocation: {p['location']}\nExperience: {p['yearsOfExperience']} years\n"
             f"Availability: {p.get('availability', '')}\nTagline: {p.get('tagline', '')}\nProjects shipped: {p.get('stats', {}).get('projectsShipped', '')}\nAwards won: {p.get('stats', {}).get('awardsWon', '')}",
             source=source, source_type="profile", category="About", title="Professional introduction"),
        _doc("profile:skills", f"{name}'s technical skills (tech toolkit): " + "; ".join(p.get("skills", [])) + ".\nEveryday tools: " + ", ".join(t[1] for t in p.get("tools", [])) + ".",
             source=source, source_type="profile", category="Skills", title="Technical skills and tools"),
        _doc("profile:education", f"{name}'s education:\n" + "\n".join(f"- {e['title']} ({e['period']}): {e['detail']}" for e in p.get("education", [])),
             source=source, source_type="profile", category="Education", title="Education"),
    ]
    companies = p.get("career", [])
    overview = [f"{name}'s work experience, in order (one company at a time, roles from first to latest):"]
    for i, company in enumerate(companies, 1):
        roles = company.get("roles", [])
        first, last = roles[0], roles[-1]
        overview.append(f"{i}. {company['company']} ({_month(first['start'])} to {_month(last.get('end'))}"
                        + (", current employer" if not last.get("end") else "") + ")")
        overview += [f"   - {r['title']} ({r.get('type', '')}): {_month(r['start'])} to {_month(r.get('end'))}" for r in roles]
    docs.append(_doc("experience:overview", "\n".join(overview) + f"\nTotal professional experience: {p.get('yearsOfExperience', '')} years.",
                     source=source, source_type="profile", category="Experience", title="Experience overview"))
    for company in companies:
        for r in company.get("roles", []):
            docs.append(_doc(f"experience:{_slug(r['title'] + '-' + company['company'])}",
                             f"Role: {r['title']}\nCompany: {company['company']}\nType: {r.get('type', '')}\nDates: {_month(r['start'])} to {_month(r.get('end'))}"
                             + ("\nThis is his current role." if not r.get("end") else "") + f"\n\n{r.get('text', '')}",
                             source=source, source_type="profile", category="Experience", title=f"{r['title']} at {company['company']}", company=company["company"]))
    docs.append(_doc("awards:all", f"Awards and recognition won by {name}:\n" + "\n".join(f"- {a['year']}: {a['title']} ({a['event']})" for a in p.get("awards", [])),
                     source=source, source_type="profile", category="Achievements", title="Awards and recognition"))
    c = p.get("contact", {})
    lines = [f"How to contact {name}:", f"- Email: {c.get('email')}", f"- Phone / WhatsApp: {c.get('phone')}", f"- WhatsApp chat link: {c.get('whatsapp')}"]
    for label, key in (("LinkedIn", "linkedin"), ("Naukri", "naukri")):
        if c.get(key):
            lines.append(f"- {label}: {c[key]}")
    lines += [f"- Based in: {c.get('basedIn')}", f"- Resume: downloadable from the Experience section ({c.get('resume')})", f"- {c.get('contactForm', '')}"]
    contact = "\n".join(lines)
    docs.append(_doc("profile:contact", contact, source=source, source_type="profile", category="Contact", title="Contact information"))
    return docs


def load_markdown(path: Path, source: str, category: str = "FAQ", **_: Any) -> list[Document]:
    text = path.read_text()
    title_match = re.search(r"^#\s+(.+)$", text, re.M)
    title = title_match.group(1).strip() if title_match else path.stem
    return [_doc(f"markdown:{_slug(path.stem)}", text, source=source, source_type="markdown", category=category, title=title)]


def load_pdf(path: Path, source: str, category: str = "Resume", skip_if_contains: str | None = None, **_: Any) -> list[Document]:
    from pypdf import PdfReader

    text = "\n".join(page.extract_text() or "" for page in PdfReader(str(path)).pages)
    if skip_if_contains and skip_if_contains.lower() in text.lower():
        log.warning("Skipping %s: it is still the placeholder (contains %r)", path.name, skip_if_contains)
        return []
    if len(text.strip()) < 40:
        log.warning("Skipping %s: no extractable text", path.name)
        return []
    return [_doc(f"pdf:{_slug(source)}", text, source=source, source_type="pdf", category=category, title=f"{category}: {path.stem}")]


def load_text(path: Path, source: str, category: str = "Document", **_: Any) -> list[Document]:
    return [_doc(f"text:{_slug(path.stem)}", path.read_text(errors="ignore"), source=source, source_type="text", category=category, title=path.stem.replace("_", " ").replace("-", " "))]


def load_upload(path: Path, source: str, category: str = "Document", **options: Any) -> list[Document]:
    """Any file dropped into knowledge/uploads/: picked by extension."""
    suffix = path.suffix.lower()
    if suffix == ".pdf":
        docs = load_pdf(path, source=source, category=category, **options)
        for d in docs:
            d.metadata["title"] = path.stem.replace("_", " ").replace("-", " ")
        return docs
    if suffix in (".md", ".markdown"):
        return load_markdown(path, source=source, category=category)
    if suffix == ".txt":
        return load_text(path, source=source, category=category)
    if suffix == ".example":
        return []
    log.warning("Skipping %s: unsupported file type (use .pdf, .md or .txt)", path.name)
    return []


LOADERS: dict[str, Callable[..., list[Document]]] = {
    "projects_json": load_projects,
    "certificates_json": load_certificates,
    "profile_json": load_profile,
    "markdown": load_markdown,
    "pdf": load_pdf,
    "text": load_text,
    "uploads": load_upload,
}


def load_sources(config_path: Path) -> list[Document]:
    config = json.loads(config_path.read_text())
    base = config_path.parent
    documents: list[Document] = []
    for entry in config["sources"]:
        loader = LOADERS[entry["type"]]
        options = {k: v for k, v in entry.items() if k not in ("type", "path")}
        paths = sorted(p for p in glob.glob(str((base / entry["path"]).resolve()), recursive=True) if Path(p).is_file() and not Path(p).name.startswith("."))
        if not paths:
            log.warning("No files match %s", entry["path"])
        for file in paths:
            rel = Path(file).resolve().relative_to(base.parent.parent.resolve()).as_posix()
            loaded = loader(Path(file), source=rel, **options)
            log.info("Loaded %d document(s) from %s", len(loaded), rel)
            documents.extend(loaded)
    return documents
