"""Query classification: portfolio / general / mixed.

Rule-based on purpose: it is instant on CPU-only hosts, deterministic and testable,
and it means general questions never pay for a retrieval round trip. Portfolio
entity names (project titles, companies, certificates) come from the knowledge
base metadata, not from code.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from enum import Enum
from typing import Iterable


class Route(str, Enum):
    PORTFOLIO = "portfolio_rag"
    GENERAL = "general_knowledge"
    MIXED = "mixed"


@dataclass(frozen=True)
class Classification:
    route: Route
    reason: str
    is_follow_up: bool = False

    @property
    def needs_retrieval(self) -> bool:
        return self.route in (Route.PORTFOLIO, Route.MIXED)


# Polite request wrappers whose "you" means the assistant, not the portfolio owner.
_REQUEST_WRAPPERS = re.compile(r"\b(can|could|would|will|do|did)\s+you\s+(please\s+)?(tell|explain|describe|help|show|give|share|list|define|calculate|summari[sz]e|compare|walk)\b|\bthank(s| you)\b", re.I)
_SECOND_PERSON = re.compile(r"\b(you|your|yours|yourself|you've|you're|you'd|u)\b", re.I)
_PORTFOLIO_TOPICS = re.compile(
    r"\b(portfolio|resume|cv|r[eé]sum[eé]|projects?|work experience|experience|career|job|jobs|employer|company|companies|intern(ship)?|"
    r"skills?|tech stack|stack|certifications?|certificates?|awards?|achievements?|education|degree|college|university|"
    r"contact|hire|hiring|available|availability|email|phone|whatsapp|instagram|linkedin|location|based)\b",
    re.I,
)
_OWNER_PRONOUNS = re.compile(r"\b(he|him|his)\b", re.I)

_MATH = re.compile(r"(\d+(\.\d+)?\s*([+\-*/x×÷^%]|multiplied by|times|plus|minus|divided by|to the power of)\s*\d+)|\b(square root|factorial)\b", re.I)
_DEFINITION = re.compile(r"^\s*(what|who)\s+(is|are|was|were)\s+(a|an|the)?\s*(?!your\b|you\b|adarsh\b|his\b)\w+|^\s*(define|explain what)\b|\bhow does\b.*\bwork\b|\bwhat does\b.*\bmean\b", re.I)
_COMPARISON = re.compile(r"\b(compare|comparison|versus|vs\.?|difference between|differ from|pros and cons|trade-?offs?|better than|instead of|alternatives?)\b", re.I)
_WHY = re.compile(r"\bwhy\b", re.I)
_USAGE = re.compile(r"\b(use|used|using|uses|apply|applied|leverage[ds]?|work with|worked with)\b", re.I)
# Generic technology vocabulary (not personal data) that signals general-knowledge content.
_TECH_CONCEPTS = re.compile(
    r"\b(docker|kubernetes|k8s|microservices?|monolith|serverless|rag|retrieval|llms?|ai|machine learning|ml|embeddings?|vector|"
    r"react|next\.?js|node(\.?js)?|express|python|java(script)?|typescript|graphql|rest(ful)?|apis?|sql|nosql|postgres(ql)?|mysql|mongodb|"
    r"redis|kafka|aws|cloud|ci/?cd|jwt|oauth|websockets?|stripe|git|testing|caching|architecture)\b",
    re.I,
)
_FOLLOW_UP = re.compile(r"^\s*(and|also|what about|how about|tell me more|more|why|how so|elaborate|go on|continue|explain (that|it|this|more)|which one|what else)\b|\b(it|that|this|those|them|these|there|its|the same)\b", re.I)


def _contains_entity(text: str, entities: Iterable[str]) -> bool:
    lowered = text.lower()
    for entity in entities:
        entity = entity.strip().lower()
        if len(entity) >= 3 and re.search(r"(?<!\w)" + re.escape(entity) + r"(?!\w)", lowered):
            return True
    return False


def classify(message: str, *, entities: Iterable[str] = (), owner_name: str = "", previous_route: Route | None = None) -> Classification:
    text = message.strip()
    unwrapped = _REQUEST_WRAPPERS.sub(" ", text)

    portfolio_reasons = []
    if _SECOND_PERSON.search(unwrapped):
        portfolio_reasons.append("second-person reference")
    if owner_name and re.search(r"\b" + re.escape(owner_name) + r"\b", text, re.I):
        portfolio_reasons.append("owner name")
    if _contains_entity(text, entities):
        portfolio_reasons.append("portfolio entity")
    if _PORTFOLIO_TOPICS.search(unwrapped) and (portfolio_reasons or not _DEFINITION.search(text)):
        portfolio_reasons.append("portfolio topic")
    if previous_route in (Route.PORTFOLIO, Route.MIXED) and _OWNER_PRONOUNS.search(text):
        portfolio_reasons.append("owner pronoun")

    general_signal = bool(_MATH.search(text) or _DEFINITION.search(text))
    blends_general = bool(_COMPARISON.search(text) or (_TECH_CONCEPTS.search(text) and (_USAGE.search(text) or _WHY.search(text))))

    words = len(text.split())
    is_follow_up = previous_route is not None and words <= 12 and bool(_FOLLOW_UP.search(text))

    if portfolio_reasons:
        if blends_general or (general_signal and _TECH_CONCEPTS.search(text)):
            return Classification(Route.MIXED, "portfolio reference + general concept", is_follow_up)
        return Classification(Route.PORTFOLIO, ", ".join(portfolio_reasons), is_follow_up)

    if is_follow_up and not general_signal and previous_route in (Route.PORTFOLIO, Route.MIXED):
        return Classification(previous_route, "follow-up to portfolio question", True)

    return Classification(Route.GENERAL, "general knowledge" if general_signal else "no portfolio reference", is_follow_up)
