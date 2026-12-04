import pytest

from app.services.classifier import Route, classify

ENTITIES = ["ShipFast Commerce", "PulseBoard Analytics", "Heaptrace Technology", "Austere Systems LTD"]


def route(text, previous=None):
    return classify(text, entities=ENTITIES, owner_name="Adarsh", previous_route=previous).route


@pytest.mark.parametrize("question", [
    "What are your skills?",
    "Tell me about your projects.",
    "How did you implement RAG?",
    "Explain your backend architecture.",
    "Tell me about yourself.",
    "What technologies do you work with?",
    "Explain your best project.",
    "What is your experience with AI and RAG?",
    "How can I contact you?",
    "Where did Adarsh study?",
    "What was built in ShipFast Commerce?",
    "What did he do at Heaptrace Technology?",
])
def test_portfolio_questions(question):
    assert route(question) == Route.PORTFOLIO


@pytest.mark.parametrize("question", [
    "What is Docker?",
    "Explain microservices.",
    "What is Python?",
    "What is 10 multiplied by 10?",
    "Can you explain what Kubernetes is?",
    "What's 12 * 7",
])
def test_general_questions(question):
    assert route(question) == Route.GENERAL


@pytest.mark.parametrize("question", [
    "How did you use Docker in your projects?",
    "Compare your architecture with a microservices architecture.",
    "Explain the AI technologies you used and why you selected them.",
    "What is the difference between REST and GraphQL, and which did Adarsh use?",
])
def test_mixed_questions(question):
    assert route(question) == Route.MIXED


@pytest.mark.parametrize("question", [
    "hello!", "Hi", "hi, how are you?", "Thanks a lot!", "who are you?", "What can you do?",
    "How do you work?", "How were you built?", "how does your architecture build", "Which model are you using?",
    "How does this chatbot work?", "Who made you?",
])
def test_small_talk_and_questions_about_the_assistant(question):
    assert route(question) == Route.ASSISTANT


def test_assistant_wording_with_owner_name_stays_portfolio():
    assert route("How did Adarsh build this chatbot?") == Route.PORTFOLIO


def test_polite_you_is_not_a_portfolio_reference():
    assert route("Could you explain what a vector database is?") == Route.GENERAL


def test_follow_up_inherits_portfolio_route():
    decision = classify("Tell me more about it", entities=ENTITIES, owner_name="Adarsh", previous_route=Route.PORTFOLIO)
    assert decision.route == Route.PORTFOLIO
    assert decision.is_follow_up


def test_follow_up_after_general_stays_general():
    assert route("why is that?", previous=Route.GENERAL) == Route.GENERAL


def test_math_follow_up_is_not_forced_through_rag():
    assert route("and what is 5 plus 5?", previous=Route.PORTFOLIO) == Route.GENERAL


def test_owner_pronoun_after_portfolio_question():
    assert route("Which company is he at now?", previous=Route.PORTFOLIO) == Route.PORTFOLIO
