---
name: gemini-api-dev
description: "Build or troubleshoot Gemini API integrations, SDK selection, model compatibility, multimodal input, structured output, embeddings, Live API or generateContent. For Interactions-specific state and events use gemini-interactions-api."
---

# Gemini API development

Establish the application's actual endpoint, SDK and version from its imports, lockfile and a working call. Distinguish the Gemini Developer API from Vertex AI, a compatible gateway or an agent host. An editor's display name does not establish the API model ID or access. Keep the existing endpoint and model unless migration is part of the task or compatibility requires a decision.

Use [Google's model catalog](https://aistudio.google.com/docs/models), [documentation index](https://aistudio.google.com/llms.txt) or an available official documentation connector for the exact feature and release. Check client types and account availability where possible. Resolve conflicts by endpoint and version. Never guess a preview alias, context limit, price or deprecation date.

For Google Gen AI SDKs check `google-genai` (Python), `@google/genai` (JS/TS), `google.golang.org/genai` (Go) or `com.google.genai:google-genai` (Java). Use the project's dependency manager. Avoid bundling private credentials into client code. A local planner does not need an API key or uploads merely because this skill is installed.

## Match the response contract

- For existing generateContent calls handle absent candidates, blocked or truncated content, non-text parts and finish reasons before reading text.
- For [Interactions](../gemini-interactions-api/SKILL.md) follow that endpoint's state and typed step contract. For real-time duplex sessions check the Live API's session lifecycle and client authentication requirements.
- For files check modality, MIME type, size, readiness and cleanup. Send only authorized data. For structured output validate the parsed object and domain constraints even when a schema was supplied.
- For tools separate a proposed call from execution. Validate names and arguments, check authority for the effect and correlate each result to its call. Keep retries bounded and avoid duplicating writes.

Use a representative success and a meaningful failure fixture. Check the result at the consuming interface. Report the model identifier, SDK and whether the evidence is from fixtures, local types or a live request.
