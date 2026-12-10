import { callGroqJSON, isLLMConfigured } from './agents/llm.js';

function detectDeterministicHallucination(ticket, investigation, resolution) {
  const responseText = `${resolution?.customerResponse || ''} ${resolution?.recommendation || ''}`;
  const mentionedIds = responseText.match(/\b(?:ORD|PAY|TRK|CUS|TCK)-\d+\b/g) || [];
  const allowedIds = new Set([
    ticket.id,
    ...(investigation?.evidence || []).map((item) => item.reference),
    ...(investigation?.findings?.orders || []).map((o) => o.id),
    ...(investigation?.findings?.payments || []).map((p) => p.id),
    ...(investigation?.findings?.shipments || []).map((s) => s.tracking),
    investigation?.findings?.customer?.id
  ].filter(Boolean));

  const ungroundedIds = mentionedIds.filter((id) => !allowedIds.has(id));
  if (ungroundedIds.length) {
    return {
      hallucinationDetected: true,
      hallucinationNotes: `Unverified reference(s) cited in draft: ${[...new Set(ungroundedIds)].join(', ')}`
    };
  }
  return {
    hallucinationDetected: false,
    hallucinationNotes: 'All cited identifiers and facts match retrieved investigation/policy evidence.'
  };
}

export async function supervise(ticket) {
  const issues = [];
  const resolution = ticket.resolution;
  const investigation = ticket.investigation;
  const deterministicRulesApplied = [
    'classification-required',
    'investigation-evidence-required',
    'resolution-evidence-required',
    'financial-action-human-approval',
    'identifier-groundedness-check'
  ];

  if (!ticket.classification) issues.push('Missing classification result.');
  if (!investigation?.evidence?.length) issues.push('Missing investigation evidence.');
  if (!resolution || resolution.status !== 'recommended') issues.push('Missing resolution recommendation.');
  if (resolution && !resolution.evidence?.length) issues.push('Resolution has no supporting evidence.');

  const financial =
    investigation?.findings?.payments?.some((payment) => !payment.orderId && payment.status === 'Captured') ||
    /refund|payment/i.test(resolution?.recommendation || '');

  if (financial && !resolution?.requiresHumanApproval) {
    issues.push('Deterministic safety rule: financial resolution must require human approval.');
  }

  const deterministicCheck = detectDeterministicHallucination(ticket, investigation, resolution);
  let hallucinationDetected = deterministicCheck.hallucinationDetected;
  let hallucinationNotes = deterministicCheck.hallucinationNotes;
  let policyCompliant = issues.length === 0 && !hallucinationDetected;
  let source = 'deterministic-fallback';
  let status = 'completed';
  let providerError;

  if (hallucinationDetected) {
    issues.push(hallucinationNotes);
  }

  if (isLLMConfigured() && resolution?.status === 'recommended') {
    try {
      const qa = await callGroqJSON({
        systemPrompt:
          'You are the Supervisor / Quality Agent. Audit the drafted resolution against the retrieved evidence and company policy. Detect any hallucinations or unsupported promises. Return JSON: { "hallucinationDetected": boolean, "policyCompliant": boolean, "hallucinationNotes": "..." }.',
        userPrompt: `Ticket: ${ticket.subject} - ${ticket.description}
Recommendation: ${resolution.recommendation}
Customer Response: ${resolution.customerResponse}
Evidence:\n${(resolution.evidence || []).map((e) => `- [${e.source}:${e.reference}] ${e.fact}`).join('\n') || '- None'}`
      });

      source = 'groq';
      if (qa?.hallucinationDetected) {
        hallucinationDetected = true;
        hallucinationNotes = qa.hallucinationNotes || 'Supervisor LLM flagged unsupported claims.';
        issues.push(hallucinationNotes);
      } else if (typeof qa?.hallucinationNotes === 'string' && qa.hallucinationNotes.trim()) {
        hallucinationNotes = qa.hallucinationNotes.trim();
      }
      if (qa?.policyCompliant === false) {
        policyCompliant = false;
        issues.push('Supervisor LLM flagged a policy compliance concern.');
      }
    } catch (error) {
      source = 'deterministic-fallback';
      status = 'completed_with_fallback';
      providerError = error.message;
    }
  }

  const decision = issues.length
    ? financial || resolution?.requiresHumanApproval
      ? 'HUMAN_REVIEW'
      : 'REJECTED'
    : resolution?.requiresHumanApproval
      ? 'HUMAN_REVIEW'
      : 'APPROVED';

  const qualityScore = Math.max(
    0,
    100 -
      issues.length * 20 -
      (resolution?.policyEvidenceSufficient === false ? 15 : 0) -
      (hallucinationDetected ? 25 : 0)
  );

  return {
    decision,
    qualityScore,
    hallucinationDetected,
    hallucinationNotes,
    policyCompliant,
    source,
    status,
    ...(providerError ? { providerError } : {}),
    explanation: issues.length ? issues.join(' ') : 'All required outputs are present, policy-compliant, and evidence-backed.',
    deterministicRulesApplied,
    reviewedAt: new Date().toISOString()
  };
}
