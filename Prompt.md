# Project: Build an AI-Powered Portfolio Assistant with RAG and Voice Interaction

Act as a Senior Full-Stack Engineer, AI Engineer, Software Architect, and UI/UX Designer.

I already have an existing personal portfolio website. I want to integrate a production-quality AI chatbot into it.

Your task is to inspect my existing project and implement the complete feature while preserving the current website's design system, styling, responsiveness, and architecture.

Do not unnecessarily redesign my portfolio.

## 1. First: Inspect the Existing Project

Before writing code:

1. Understand the existing frontend framework and version.
2. Inspect the current folder structure and coding conventions.
3. Identify the existing UI design system, fonts, colors, components, and animation libraries.
4. Identify existing backend services, if any.
5. Identify existing environment variable conventions.
6. Understand how the portfolio is deployed.
7. Identify the best integration point for the chatbot.

Do not assume React, Angular, Symfony, or any other framework without inspecting the repository.

Prepare a short implementation plan and architecture before coding.

Do not stop after preparing the plan. Proceed with implementation.

## 2. Floating Chatbot UI

Add a floating chatbot launcher in the bottom-right corner of every portfolio page.

Requirements:

- Fixed positioning.
- Beautiful, modern, premium-looking UI.
- Follow the existing portfolio design language.
- Smooth opening and closing animations.
- Responsive on desktop, tablet, and mobile.
- Proper z-index management.
- Do not obstruct important portfolio content.
- Add an unread/new interaction indicator where appropriate.

When clicked, open a modern chat interface.

Chat window should include:

- AI assistant name and avatar.
- Online/available indicator.
- Welcome message.
- Suggested questions.
- Message history.
- User and assistant message bubbles.
- Typing indicator.
- Message timestamps.
- Text input.
- Send button.
- Voice interaction button.
- Stop-generating button.
- Clear conversation option.
- Close/minimize option.

Suggested welcome message:

"Hey! I'm your AI portfolio assistant. You can ask me about my experience, projects, technical skills, architecture, or anything else. You can also talk to me using your voice!"

Suggested starter questions:

- Tell me about yourself.
- What technologies do you work with?
- Explain your best project.
- What is your experience with AI and RAG?
- How can I contact you?

Use subtle transitions, micro-interactions, smooth scrolling, and professional loading animations.

Avoid excessive animations that affect performance.

## 3. AI Backend Architecture

Build a separate Python FastAPI service for AI functionality unless the existing project already has a suitable backend architecture.

The backend should handle:

- Chat API.
- Query classification.
- RAG retrieval.
- LLM communication.
- Conversation persistence.
- Voice-related API functionality if required.
- Streaming responses.

Keep frontend, business logic, database operations, and LLM integration separated.

Suggested architecture:

Frontend
    |
    v
FastAPI Backend
    |
    +---- Query Classifier
    |
    +---- RAG Service
    |        |
    |        +---- Embedding Model
    |        |
    |        +---- Supabase pgvector
    |
    +---- LLM Service
    |        |
    |        +---- Ollama
    |
    +---- Conversation Service
             |
             +---- Supabase PostgreSQL

Use clean architecture, modular services, proper error handling, and configuration through environment variables.

## 4. LLM Integration with Ollama

Use Ollama as the primary LLM provider.

Requirements:

- Support configurable Ollama models.
- Configure the model name through environment variables.
- Use a suitable instruction-following model.
- Support streaming responses.
- Handle timeouts and unavailable model errors.
- Keep model communication inside the backend.
- Never expose the Ollama endpoint or credentials to frontend code.

Initially evaluate models such as Gemma 3 or other suitable models supported by the available deployment hardware.

Do not hardcode model names throughout the application.

## 5. RAG Implementation

The chatbot must answer questions from my portfolio data using Retrieval-Augmented Generation.

Create a structured knowledge base containing:

- My professional introduction.
- Technical skills.
- Programming languages.
- Frameworks.
- Work experience.
- Education.
- Projects.
- Project descriptions.
- Project architecture.
- Technologies used in each project.
- Achievements.
- Certifications.
- Resume information.
- Contact information.
- Frequently asked questions.

Do not invent personal information.

Create a configurable document ingestion pipeline.

The pipeline should:

1. Load portfolio documents.
2. Extract their text.
3. Clean and normalize content.
4. Split documents into meaningful chunks.
5. Generate embeddings.
6. Store chunks and embeddings in Supabase PostgreSQL using pgvector.
7. Preserve useful metadata, such as source, category, project name, and section.

Use a suitable embedding model, such as nomic-embed-text, through Ollama or another configurable provider.

Ensure that the embedding model used for ingestion and querying is identical and that vector dimensions match the database schema.

Implement semantic retrieval with configurable top-k and similarity thresholds.

Do not re-ingest all documents on every chatbot request.

Create a separate ingestion command or administrative workflow.

## 6. Intelligent Query Classification

The chatbot must support three categories of questions.

A. Portfolio-related questions:

Examples:
- What are your skills?
- Tell me about your projects.
- How did you implement RAG?
- Explain your backend architecture.

These should use RAG to retrieve relevant portfolio information.

B. General questions:

Examples:
- What is Docker?
- Explain microservices.
- What is Python?
- What is 10 multiplied by 10?

These should use the LLM's general knowledge without requiring portfolio retrieval.

C. Mixed questions:

Examples:
- How did you use Docker in your projects?
- Compare your architecture with a microservices architecture.
- Explain the AI technologies you used and why you selected them.

These should retrieve portfolio context and combine it with general LLM knowledge.

Important rules:

- Do not force every question through RAG.
- Do not invent portfolio facts.
- If relevant portfolio information is unavailable, clearly communicate that.
- Maintain conversational context for follow-up questions.
- Do not confuse general knowledge with personal experience.

## 7. Supabase Database Integration

Use Supabase PostgreSQL for persistence.

There must be no user authentication requirement.

Visitors should be able to use the chatbot without logging in.

Create a chat_messages table with:

- id: UUID primary key.
- conversation_id: UUID for an anonymous conversation.
- question: TEXT.
- answer: TEXT.
- created_at: TIMESTAMPTZ.

Store one completed question-and-answer exchange per record.

Do not collect:
- User names.
- Email addresses.
- Phone numbers.
- IP addresses.
- Authentication details.

Use a random conversation UUID to associate messages within a conversation.

Create a separate portfolio_documents table for RAG if appropriate, with:
- id.
- content.
- embedding vector.
- metadata JSONB.
- created_at.

Implement database migrations and the required pgvector extension.

Security requirements:

- Never expose the Supabase service-role key in frontend code.
- Use server-side database access.
- Implement appropriate database permissions and Row Level Security where applicable.
- Validate all incoming requests.
- Add basic abuse protection and rate limiting.
- Never trust client-provided database fields.

Persist completed exchanges and handle failed or interrupted requests appropriately.

## 8. Voice Interaction

Implement two-way voice interaction.

Voice input:
- User clicks the microphone button.
- Browser requests microphone permission.
- Convert speech into text.
- Display the recognized text in the chat interface.
- Allow the user to send or edit the recognized text.
- Handle permission denial and unsupported browsers.

Voice output:
- Convert the AI-generated answer into speech.
- Display the answer as normal chat text.
- Speak the response using text-to-speech.
- Add play, pause, resume, and stop controls where supported.
- Do not speak the same answer multiple times.

Prefer browser-native Web Speech APIs for the initial implementation to avoid unnecessary infrastructure costs.

Keep voice services modular so that a dedicated STT/TTS provider can be integrated later.

## 9. Animated Mouse Mascot

This is an important visual feature.

Create a cute, professional, animated mouse mascot for the voice interaction experience.

The mascot should have four states:

1. IDLE:
   - Mouse sitting or waving.
   - Gentle breathing animation.
   - Occasional blinking.

2. LISTENING:
   - Mouse places one hand near its ear.
   - Mouse leans slightly forward, as if listening carefully.
   - Animated sound waves appear around it.
   - Microphone/listening indicator is visible.

3. THINKING:
   - Mouse displays a thinking expression.
   - Subtle animated particles or loading indicator.
   - Avoid an excessively distracting animation.

4. SPEAKING:
   - Mouse appears to be talking.
   - Mouth animation while audio is playing.
   - Waveform reacts to speaking activity where feasible.

Synchronize mascot states with the actual voice interaction lifecycle.

The mascot must not show LISTENING when the microphone is inactive or SPEAKING when audio has stopped.

Use an appropriate existing animation library if available. Otherwise, use lightweight CSS, SVG, or Lottie/Rive assets.

Do not introduce a large animation dependency unnecessarily.

## 10. Voice Interaction State Machine

Implement a clean state machine:

IDLE
  |
  v
LISTENING
  |
  v
PROCESSING
  |
  v
SPEAKING
  |
  v
IDLE

Also handle:

- Permission denied.
- Microphone unavailable.
- Speech recognition errors.
- Empty voice input.
- LLM errors.
- Speech synthesis errors.
- User interrupts speaking.
- User stops listening.
- User closes the chat window.

Ensure there are no conflicting audio sessions.

If a user clicks stop while the assistant is speaking, immediately stop the audio and return the UI to the correct state.

## 11. Chat Experience

The chatbot should support:

- Multi-turn conversations.
- Context-aware follow-up questions.
- Streaming responses.
- Markdown formatting.
- Code blocks with syntax highlighting where appropriate.
- Proper formatting of technical answers.
- Copy answer functionality.
- Regenerate response functionality where feasible.
- Clear chat functionality.

Do not send the entire conversation history indefinitely.

Use a configurable conversation context window or summarize older turns.

## 12. API Design

Create clean API endpoints such as:

POST /api/chat
POST /api/chat/stream
GET /api/health

Use appropriate request and response schemas.

Example request:

{
  "conversation_id": "random-uuid",
  "message": "Explain your RAG project"
}

Example response:

{
  "conversation_id": "random-uuid",
  "question": "Explain your RAG project",
  "answer": "Here is an explanation...",
  "source": "portfolio_rag"
}

Adapt the API design to support streaming and the selected frontend architecture.

## 13. Performance and Security

Requirements:

- Lazy-load the chatbot interface.
- Avoid blocking the main portfolio page.
- Optimize animation performance.
- Avoid unnecessary database calls.
- Reuse conversation context efficiently.
- Add API timeouts.
- Add rate limiting.
- Validate user inputs.
- Protect API secrets.
- Handle Ollama outages gracefully.
- Handle database failures gracefully.
- Avoid exposing internal stack traces to visitors.

Do not promise that the application is production-ready until the deployment, security, and performance requirements have actually been validated.

## 14. Testing

Write tests for:

- General questions.
- Portfolio-specific questions.
- Mixed questions.
- Unknown portfolio information.
- Follow-up questions.
- Empty user input.
- Database persistence.
- RAG retrieval.
- Ollama unavailable scenarios.
- Voice permission errors.
- Stop-speaking functionality.
- Mobile responsiveness.

Include instructions for running tests.

## 15. Deployment and Documentation

Provide:

- Complete folder structure.
- Backend setup instructions.
- Frontend integration instructions.
- Ollama installation and model setup.
- Supabase database setup.
- SQL migration scripts.
- Environment variable examples.
- Document ingestion instructions.
- Local development instructions.
- Production deployment instructions.
- API documentation.

Keep secrets out of committed files.

## 16. Development Approach

Implement this in logical phases:

Phase 1: Inspect the existing repository and prepare architecture.

Phase 2: Build the chatbot frontend and floating launcher.

Phase 3: Build FastAPI backend and Ollama integration.

Phase 4: Implement Supabase persistence and pgvector.

Phase 5: Implement RAG ingestion and retrieval.

Phase 6: Implement general, portfolio, and mixed query routing.

Phase 7: Implement voice input and output.

Phase 8: Implement animated mouse mascot and state synchronization.

Phase 9: Add tests, error handling, security, and documentation.

Important instructions:

- Work within my existing repository.
- Preserve my current portfolio design.
- Follow existing naming conventions.
- Do not duplicate existing functionality.
- Do not leave placeholder or fake API implementations.
- Do not hardcode personal portfolio data.
- Do not expose secrets.
- Do not create unnecessary microservices.
- Prefer simple, modular, maintainable architecture.
- Actually implement the code rather than just explaining how it could be built.

At the end, provide a summary of implemented features, files created or modified, database migrations, required environment variables, and exact commands to run the application.

Start by inspecting the existing project, then proceed with implementation.