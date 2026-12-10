import { callGroqJSON, isLLMConfigured } from './llm.js';

function buildFallbackQuery(ticket) {
  return [ticket.subject, ticket.description, ticket.classification?.category].filter(Boolean).join(' ');
}

function buildFallbackSummary(evidence) {
  if (!evidence.length) {
    return 'No matching policy or troubleshooting documentation was found in the knowledge base.';
  }
  const top = evidence[0];
  return `Matched ${evidence.length} policy section(s), led by ${top.documentName} (${top.section}): ${top.content.slice(0, 220)}`;
}

export async function retrieveKnowledge(ticket, knowledgeStore) {
  const startedAt = new Date().toISOString();
  const configured = isLLMConfigured();
  let source = configured ? 'groq' : 'deterministic-fallback';
  let status = 'completed';
  let providerError;

  let query = buildFallbackQuery(ticket);

  if (configured) {
    try {
      const planned = await callGroqJSON({
        systemPrompt: 'You are the Knowledge Retrieval Agent. Generate a concise search query for company support policies and troubleshooting guides. Return JSON: { "searchQuery": "..." }.',
        userPrompt: `Category: ${ticket.classification?.category || 'Unknown'}\nSubject: ${ticket.subject}\nDescription: ${ticket.description}`
      });
      if (typeof planned?.searchQuery === 'string' && planned.searchQuery.trim()) {
        query = `${planned.searchQuery.trim()} ${ticket.subject}`;
      }
    } catch (error) {
      source = 'deterministic-fallback';
      status = 'completed_with_fallback';
      providerError = error.message;
    }
  }

  const searchResult = await knowledgeStore.search(query);
  let policySummary = buildFallbackSummary(searchResult.evidence);

  if (configured && searchResult.evidence.length && status === 'completed') {
    try {
      const synthesized = await callGroqJSON({
        systemPrompt: 'You are the Knowledge Retrieval Agent. Summarize only the facts present in the retrieved policy snippets without inventing rules. Return JSON: { "policySummary": "..." }.',
        userPrompt: `Ticket: ${ticket.subject} - ${ticket.description}\nRetrieved Evidence:\n${searchResult.evidence
          .map((item) => `[${item.documentName} ${item.section}] ${item.content}`)
          .join('\n')}`
      });
      if (typeof synthesized?.policySummary === 'string' && synthesized.policySummary.trim()) {
        policySummary = synthesized.policySummary.trim().slice(0, 500);
      }
    } catch (error) {
      source = 'deterministic-fallback';
      status = 'completed_with_fallback';
      providerError = error.message;
    }
  }

  return {
    status,
    source,
    ...(providerError ? { providerError } : {}),
    query,
    mode: searchResult.mode,
    sufficient: searchResult.sufficient,
    evidence: searchResult.evidence,
    policySummary,
    startedAt,
    completedAt: new Date().toISOString()
  };
}
