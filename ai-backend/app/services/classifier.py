"""Query classification: assistant (small talk / about the bot) / portfolio / general / mixed.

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
    ASSISTANT = "assistant"  # greetings, small talk and questions about this chat assistant itself


@dataclass(frozen=True)
class Classification:
    route: Route
    reason: str
    is_follow_up: bool = False

    @property
    def needs_retrieval(self) -> bool:
        # General questions are looked up too: the assistant only answers what the portfolio covers.
        return self.route != Route.ASSISTANT


# Greetings and small talk: the whole message is just this (no retrieval needed).
_SMALL_TALK = re.compile(
    r"^\s*((hi|hello|hey|hiya|heya|yo|howdy|greetings|namaste|hola|good (morning|afternoon|evening|day|night))( there| again| everyone| all)?|"
    r"how are (you|u)( doing| today)?|how('s| is) it going|how do you do|what'?s up|sup|wass?up|"
    r"(thanks?|thank (you|u)|thx|ty)( so much| a lot| very much)?|bye|goodbye|see (you|ya)|ok(ay)?|cool|nice|great|awesome|perfect|got it|"
    r"who are (you|u)|what are (you|u)|what('s| is) your name|what can (you|u) do( for me)?|how can (you|u) help( me)?|are (you|u) (a |an )?(bot|robot|ai|human|real( person)?)"
    r")(\s*[,!.?]+\s*(hi|hello|hey|thanks?|how are (you|u)( doing| today)?|who are (you|u))?)*[\s!.?,:)]*$",
    re.I,
)
# Questions about how this chat assistant works ("you" = the bot, not the portfolio owner).
_ABOUT_ASSISTANT = re.compile(
    r"\bhow (do|did|does|can) (you|u) (work|function|answer|respond|reply|know|learn|find|get|remember|understand|hear|speak|talk)\b|"
    r"\bhow (are|were|was) (you|u) (built|made|created|designed|developed|trained|programmed|coded|implemented|set up|working|hosted|deployed)\b|"
    r"\b(who|what) (built|made|created|designed|developed|trained|programmed|powers|runs) (you|u)\b|"
    r"\b(what|which) (ai |llm |language |large language )?models? (are|do|is) (you|u|powering you)\b|\bare (you|u) (using|powered by|based on|running on|built (on|with)|chatgpt|gpt|gemini|claude)\b|"
    r"\b(this|the) (chat ?bot|assistant|bot|ai assistant|chat assistant)\b|\bwhat is (your|ur) (architecture|model|llm)\b|"
    r"\b(your|ur) (own )?(architecture|internals?|pipeline|llm|ai model|language model)\b.*\b(you|u|bot|assistant|chat|work|built|build)\b|"
    r"\bhow (does|is) (your|ur) (architecture|pipeline)\b",
    re.I,
)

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
    if _SMALL_TALK.match(text):
        return Classification(Route.ASSISTANT, "small talk")
    if _ABOUT_ASSISTANT.search(text) and not (owner_name and re.search(r"\b" + re.escape(owner_name) + r"\b", text, re.I)) and not _contains_entity(text, entities):
        return Classification(Route.ASSISTANT, "about the assistant")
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
