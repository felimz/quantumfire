---
name: gemini-interactions-api
description: "Implement or debug Gemini Interactions API requests, chained turns, background agents, tool results, streaming and migration from generateContent. Use when the Interactions endpoint or its lifecycle is in scope."
---

# Gemini Interactions

Check [the current Interactions guide](https://aistudio.google.com/docs/interactions-overview), installed SDK types and the requested model or agent before coding. Verify the endpoint version, state retention and feature support for that combination. Preserve an existing generateContent workflow unless migration is requested or justified.

## Model the lifecycle

- **Start.** Distinguish a model turn from an agent run. Capture the returned interaction ID and associate it with the initiating user, plan and request. Do not put secrets, personal inputs or raw prompts into logs.
- **Continue.** For stored chains use the documented previous interaction ID, scoped to that conversation. Check what must be supplied again each turn. For stateless use verify which steps and opaque protocol fields the client must replay. Check compatibility with background execution before opting out of storage.
- **Stream.** Dispatch by the installed event types. Accumulate deltas by step and content position. Do not execute partial tool arguments. Reconcile final content with the terminal response so text is never appended twice. A closed connection alone cannot establish completion.
- **Act.** Validate tool calls individually, including parallel calls and correlation IDs. Preserve required opaque signatures. Keep an execution record for operations with effects and resolve an ambiguous prior result before retrying.
- **Resume.** For background work retain the job ID, poll with bounded backoff and a deadline, and honor cancellation. On reconnect retrieve the known job before creating another. Handle required action, failure and cancellation separately. Ignore stale completions after a newer request replaces the old one.

Use the SDK's documented text accessor where supported. Inspect typed steps for files, citations, tools or multiple outputs. Never assume the last element is text. Check migration with a paired fixture covering conversation state, tool calls, errors and usage. Exercise at least one interrupted or duplicate event sequence for streaming work. Distinguish live results from mocked lifecycle checks.
