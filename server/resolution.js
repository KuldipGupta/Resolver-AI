import { callGroqJSON, isLLMConfigured } from './agents/llm.js';

function buildDeterministicResolution(ticket, investigation, policies) {
  const paymentWithoutOrder = investigation.findings.payments?.find((payment) => !payment.orderId && payment.status === 'Captured');
  const delayedShipment = investigation.findings.shipments?.find((shipment) => shipment.status.includes('Delayed'));
  const hasOrder = Boolean(investigation.findings.orders?.length);
  const category = ticket.classification?.category || ticket.category;
  const text = `${ticket.subject} ${ticket.description}`.toLowerCase();
  const wantsRefund = text.includes('refund') || text.includes('money back') || text.includes('return');

  let recommendation;
  let customerResponse;
  let recommendedAction = 'customer_notification';
  let requiresHumanApproval = false;

  if (paymentWithoutOrder) {
    recommendation = 'Escalate for payment reconciliation and offer a refund review after a human verifies the captured payment.';
    customerResponse = `Hi ${ticket.customerName}, we confirmed a captured payment (${paymentWithoutOrder.id}) without a linked order. Our billing team is reviewing it for reconciliation/refund and will update you shortly.`;
    recommendedAction = 'refund_initiation';
    requiresHumanApproval = true;
  } else if (delayedShipment) {
    const orderId = delayedShipment.orderId;
    recommendation = wantsRefund
      ? `Escalate delayed shipment (${delayedShipment.tracking} for ${orderId}) and route the refund request for manager approval.`
      : `Escalate the delayed shipment (${delayedShipment.tracking}) and share the current estimated delivery date (${delayedShipment.eta}).`;
    customerResponse = wantsRefund
      ? `Hi ${ticket.customerName}, your order ${orderId} (tracking ${delayedShipment.tracking}) is delayed at the carrier hub with an estimated delivery of ${delayedShipment.eta}. We have escalated the shipment and submitted your refund request for manager review.`
      : `Hi ${ticket.customerName}, we found your shipment (${delayedShipment.tracking}) is delayed at the carrier hub. Its current estimated delivery date is ${delayedShipment.eta}; we have escalated the tracking issue.`;
    recommendedAction = 'shipment_escalation';
    requiresHumanApproval = wantsRefund;
  } else if (category === 'Product' || text.includes('scratch') || text.includes('damaged')) {
    recommendation = hasOrder
      ? 'Issue a replacement or transit-damage return review for the delivered product after manager approval.'
      : 'Request order confirmation and photos of the damaged product for replacement review.';
    customerResponse = hasOrder
      ? `Hi ${ticket.customerName}, we are sorry your ${investigation.findings.orders[0].product} (${investigation.findings.orders[0].id}) arrived scratched. We have prepared a replacement review under our transit warranty and will confirm next steps shortly.`
      : `Hi ${ticket.customerName}, we are sorry to hear your product arrived damaged. Please share your order ID so we can initiate a replacement review.`;
    recommendedAction = 'replacement_request';
    requiresHumanApproval = true;
  } else if (category === 'Refund' || wantsRefund) {
    recommendation = hasOrder
      ? `Process a return and refund review for ${investigation.findings.orders[0].id} under the 30-day return policy.`
      : 'Request the order identifier to verify return eligibility before initiating a refund.';
    customerResponse = hasOrder
      ? `Hi ${ticket.customerName}, we have located your order ${investigation.findings.orders[0].id} (${investigation.findings.orders[0].product}) and queued your return/refund request for approval.`
      : `Hi ${ticket.customerName}, please share your order ID so our team can verify eligibility and process your refund request.`;
    recommendedAction = 'refund_initiation';
    requiresHumanApproval = true;
  } else if (category === 'Technical Issue' || text.includes('wi-fi') || text.includes('wifi')) {
    recommendation = 'Provide Wi-Fi troubleshooting steps from the technical guide and follow up if hardware diagnostics are needed.';
    customerResponse = `Hi ${ticket.customerName}, please try forgetting the saved Wi-Fi network, restarting your wireless adapter, confirming 2.4 GHz / 5 GHz compatibility, and updating your network driver. Let us know if the issue persists.`;
    recommendedAction = 'customer_notification';
    requiresHumanApproval = false;
  } else if (category === 'Account' || text.includes('password')) {
    recommendation = 'Verify the registered email address, advise checking spam filters, and resend the password reset link.';
    customerResponse = `Hi ${ticket.customerName}, we checked your account profile and recommend checking your spam/junk folder while we trigger a fresh password reset verification link to ${ticket.email}.`;
    recommendedAction = 'customer_notification';
    requiresHumanApproval = false;
  } else {
    recommendation = 'Request the missing order identifier or route the case to a support specialist.';
    customerResponse = `Hi ${ticket.customerName}, we need a little more information to verify the issue. Please share your order identifier so our support team can assist.`;
    recommendedAction = 'customer_notification';
    requiresHumanApproval = true;
  }

  return { recommendation, customerResponse, recommendedAction, requiresHumanApproval };
}

export async function recommendResolution(ticket, knowledge) {
  const startedAt = new Date().toISOString();
  const investigation = ticket.investigation;
  if (!investigation) {
    return {
      status: 'needs_investigation',
      source: 'deterministic-fallback',
      recommendation: 'Investigate the ticket before recommending a resolution.',
      customerResponse: '',
      recommendedAction: 'customer_notification',
      evidence: [],
      confidence: 0.1,
      requiresHumanApproval: true,
      reason: 'No investigation report is available.',
      completedAt: new Date().toISOString()
    };
  }

  const policies = ticket.knowledge?.evidence
    ? ticket.knowledge
    : await knowledge.search(`${ticket.subject} ${ticket.description}`);

  const deterministic = buildDeterministicResolution(ticket, investigation, policies);
  const configured = isLLMConfigured();
  let source = configured ? 'groq' : 'deterministic-fallback';
  let status = 'recommended';
  let providerError;
  let finalPlan = deterministic;

  if (configured) {
    try {
      const feedbackNote = ticket.supervisor?.decision === 'REJECTED'
        ? `\nPrevious Supervisor Feedback (fix this): ${ticket.supervisor.explanation}`
        : '';

      const llmPlan = await callGroqJSON({
        systemPrompt:
          'You are the Resolution Agent. Draft a personalized, polite customer response and action recommendation strictly grounded in the investigation evidence and company policies. Never invent order IDs, tracking numbers, or policy rules. Return JSON: { "recommendation": "...", "customerResponse": "...", "recommendedAction": "refund_initiation|replacement_request|shipment_escalation|customer_notification", "requiresHumanApproval": boolean }.',
        userPrompt: `Customer: ${ticket.customerName} (${ticket.email})
Subject: ${ticket.subject}
Issue: ${ticket.description}
Root Cause: ${investigation.rootCause}
Investigation Evidence:
${investigation.evidence.map((e) => `- [${e.source}:${e.reference}] ${e.fact}`).join('\n') || '- None'}
Policy Evidence:
${(policies.evidence || []).map((p) => `- [${p.documentName} ${p.section}] ${p.content}`).join('\n') || '- None'}${feedbackNote}`
      });

      if (
        typeof llmPlan?.recommendation === 'string' &&
        llmPlan.recommendation.trim() &&
        typeof llmPlan?.customerResponse === 'string' &&
        llmPlan.customerResponse.trim()
      ) {
        const validActions = ['refund_initiation', 'replacement_request', 'shipment_escalation', 'customer_notification'];
        finalPlan = {
          recommendation: llmPlan.recommendation.trim(),
          customerResponse: llmPlan.customerResponse.trim(),
          recommendedAction: validActions.includes(llmPlan.recommendedAction)
            ? llmPlan.recommendedAction
            : deterministic.recommendedAction,
          requiresHumanApproval: Boolean(llmPlan.requiresHumanApproval) || deterministic.requiresHumanApproval
        };
      }
    } catch (error) {
      source = 'deterministic-fallback';
      providerError = error.message;
    }
  }

  // Deterministic safety guardrail: financial/replacement or insufficient evidence always requires human approval
  const isFinancialOrReplacement =
    ['refund_initiation', 'replacement_request'].includes(finalPlan.recommendedAction) ||
    /refund|payment|replacement/i.test(finalPlan.recommendation);
  const requiresHumanApproval = finalPlan.requiresHumanApproval || isFinancialOrReplacement || !policies.sufficient;

  const combinedEvidence = [
    ...investigation.evidence,
    ...(policies.evidence || []).map((item) => ({
      source: 'knowledge_base',
      reference: item.documentName,
      fact: item.content,
      section: item.section
    }))
  ];

  return {
    status,
    source,
    ...(providerError ? { providerError } : {}),
    recommendation: finalPlan.recommendation,
    customerResponse: finalPlan.customerResponse,
    recommendedAction: finalPlan.recommendedAction,
    evidence: combinedEvidence,
    policyEvidenceSufficient: Boolean(policies.sufficient),
    confidence: Math.min(0.95, Number((investigation.confidence * (policies.sufficient ? 1 : 0.7)).toFixed(2))),
    requiresHumanApproval,
    reason: requiresHumanApproval
      ? 'Sensitive or insufficiently supported case; human approval is required before any action.'
      : 'Recommendation is supported by investigation and policy evidence.',
    startedAt,
    completedAt: new Date().toISOString()
  };
}
