import { callGroqWithTools, isLLMConfigured } from './agents/llm.js';

const customers = [
  { email: 'aarav@example.com', name: 'Aarav Mehta', id: 'CUS-001', accountStatus: 'Active' },
  { email: 'maya@example.com', name: 'Maya Singh', id: 'CUS-002', accountStatus: 'Active' },
  { email: 'noah@example.com', name: 'Noah Williams', id: 'CUS-003', accountStatus: 'Active' },
  { email: 'isha@example.com', name: 'Isha Patel', id: 'CUS-004', accountStatus: 'Active' },
  { email: 'oliver@example.com', name: 'Oliver Chen', id: 'CUS-005', accountStatus: 'Password Reset Pending' },
  { email: 'zoya@example.com', name: 'Zoya Khan', id: 'CUS-006', accountStatus: 'Active' }
];

const orders = [
  { id: 'ORD-9001', email: 'aarav@example.com', product: 'ResolveBook Pro 14', status: 'Shipped', orderedAt: '2026-11-29', amount: 89999 },
  { id: 'ORD-9003', email: 'noah@example.com', product: 'ResolveBook Air', status: 'Delivered', orderedAt: '2026-12-01', amount: 62999 },
  { id: 'ORD-9004', email: 'isha@example.com', product: 'USB-C Dock', status: 'Delivered', orderedAt: '2026-11-20', amount: 4999 },
  { id: 'ORD-9006', email: 'zoya@example.com', product: 'ResolveView 27', status: 'Delivered', orderedAt: '2026-12-02', amount: 22999 }
];

const payments = [
  { id: 'PAY-1001', email: 'aarav@example.com', orderId: 'ORD-9001', status: 'Captured', amount: 89999 },
  { id: 'PAY-1002', email: 'maya@example.com', orderId: null, status: 'Captured', amount: 74999 },
  { id: 'PAY-1003', email: 'noah@example.com', orderId: 'ORD-9003', status: 'Captured', amount: 62999 },
  { id: 'PAY-1004', email: 'isha@example.com', orderId: 'ORD-9004', status: 'Captured', amount: 4999 },
  { id: 'PAY-1006', email: 'zoya@example.com', orderId: 'ORD-9006', status: 'Captured', amount: 22999 }
];

const shipments = [
  { orderId: 'ORD-9001', status: 'Delayed at carrier hub', eta: '2026-12-12', tracking: 'TRK-8182' },
  { orderId: 'ORD-9003', status: 'Delivered', eta: '2026-12-04', tracking: 'TRK-2120' },
  { orderId: 'ORD-9004', status: 'Delivered', eta: '2026-11-24', tracking: 'TRK-9910' },
  { orderId: 'ORD-9006', status: 'Delivered', eta: '2026-12-06', tracking: 'TRK-6021' }
];

const previousComplaints = [
  { email: 'aarav@example.com', id: 'TCK-0901', subject: 'Tracking link unavailable', status: 'Resolved' },
  { email: 'oliver@example.com', id: 'TCK-0942', subject: 'Account verification email delayed', status: 'Resolved' }
];

const toolSchemas = [
  {
    type: 'function',
    function: {
      name: 'find_customer_by_email',
      description: 'Find customer profile and account status by email address.',
      parameters: { type: 'object', properties: { email: { type: 'string' } }, required: ['email'] }
    }
  },
  {
    type: 'function',
    function: {
      name: 'find_orders_by_customer_email',
      description: 'Find all orders placed by a customer email address.',
      parameters: { type: 'object', properties: { email: { type: 'string' } }, required: ['email'] }
    }
  },
  {
    type: 'function',
    function: {
      name: 'check_payment_status',
      description: 'Check captured or pending payment records for a customer email.',
      parameters: { type: 'object', properties: { email: { type: 'string' } }, required: ['email'] }
    }
  },
  {
    type: 'function',
    function: {
      name: 'check_shipment_status',
      description: 'Check shipment status and ETA for an order ID.',
      parameters: { type: 'object', properties: { orderId: { type: 'string' } }, required: ['orderId'] }
    }
  },
  {
    type: 'function',
    function: {
      name: 'review_previous_complaints',
      description: 'Check prior support tickets submitted by the customer email.',
      parameters: { type: 'object', properties: { email: { type: 'string' } }, required: ['email'] }
    }
  }
];

function createToolbox(ticket) {
  const executedTools = [];
  const toolTrace = [];
  const evidence = [];
  const findings = {
    customer: null,
    orders: [],
    payments: [],
    shipments: [],
    previousComplaints: []
  };

  const recordEvidence = (item) => {
    if (!evidence.some((existing) => existing.source === item.source && existing.reference === item.reference)) {
      evidence.push(item);
    }
  };

  const handlers = {
    find_customer_by_email: ({ email } = {}) => {
      const target = String(email || ticket.email || '').toLowerCase();
      const customer = customers.find((item) => item.email === target) || null;
      findings.customer = customer;
      if (customer) {
        recordEvidence({
          source: 'customer',
          reference: customer.id,
          fact: `Customer record found for ${customer.name} (Account: ${customer.accountStatus}).`
        });
      }
      return customer;
    },
    find_orders_by_customer_email: ({ email } = {}) => {
      const target = String(email || ticket.email || '').toLowerCase();
      const customerOrders = orders.filter((item) => item.email === target);
      findings.orders = customerOrders;
      for (const order of customerOrders) {
        recordEvidence({
          source: 'order',
          reference: order.id,
          fact: `${order.product}: ${order.status}, ordered ${order.orderedAt}.`
        });
      }
      return customerOrders;
    },
    check_payment_status: ({ email } = {}) => {
      const target = String(email || ticket.email || '').toLowerCase();
      const customerPayments = payments.filter((item) => item.email === target);
      findings.payments = customerPayments;
      for (const payment of customerPayments) {
        recordEvidence({
          source: 'payment',
          reference: payment.id,
          fact: `Payment is ${payment.status}${payment.orderId ? ` for ${payment.orderId}` : ' with no linked order'}.`
        });
      }
      return customerPayments;
    },
    check_shipment_status: ({ orderId } = {}) => {
      const ids = orderId
        ? [String(orderId)]
        : orders.filter((item) => item.email === String(ticket.email || '').toLowerCase()).map((o) => o.id);
      const related = ids.map((id) => shipments.find((s) => s.orderId === id)).filter(Boolean);
      for (const shipment of related) {
        if (!findings.shipments.some((s) => s.tracking === shipment.tracking)) {
          findings.shipments.push(shipment);
        }
        recordEvidence({
          source: 'shipment',
          reference: shipment.tracking,
          fact: `${shipment.status}; estimated delivery ${shipment.eta}.`
        });
      }
      return related;
    },
    review_previous_complaints: ({ email } = {}) => {
      const target = String(email || ticket.email || '').toLowerCase();
      const history = previousComplaints.filter((item) => item.email === target);
      findings.previousComplaints = history;
      for (const item of history) {
        recordEvidence({
          source: 'previous_complaint',
          reference: item.id,
          fact: `${item.subject} (${item.status}).`
        });
      }
      return history;
    }
  };

  async function executeTool(name, args) {
    const fn = handlers[name];
    if (!fn) return { error: `Unknown tool: ${name}` };
    const result = fn(args);
    executedTools.push(name);
    toolTrace.push({
      tool: name,
      args,
      matchedCount: Array.isArray(result) ? result.length : result ? 1 : 0,
      at: new Date().toISOString()
    });
    return result ?? { found: false };
  }

  return { executeTool, executedTools, toolTrace, evidence, findings };
}

function deriveRootCause(ticket, findings) {
  const noOrderPayment = findings.payments.find((payment) => !payment.orderId && payment.status === 'Captured');
  const delayed = findings.shipments.find((shipment) => shipment.status.includes('Delayed'));
  const text = `${ticket.subject} ${ticket.description}`.toLowerCase();
  const category = ticket.classification?.category || ticket.category;

  if (noOrderPayment) return 'Captured payment has no linked order.';
  if (delayed) return 'Carrier delay is recorded for the customer order.';
  if (category === 'Product' || text.includes('scratch') || text.includes('damaged')) {
    return findings.orders.length
      ? 'Order was delivered; customer reports physical product damage on arrival.'
      : 'Customer reports damaged product, but no matching order record was found.';
  }
  if (category === 'Technical Issue' || text.includes('wi-fi') || text.includes('wifi')) {
    return findings.orders.length
      ? 'Delivered device has a post-delivery wireless connectivity issue.'
      : 'Technical connectivity issue reported without a linked order.';
  }
  if (category === 'Account' || text.includes('password')) {
    return findings.customer
      ? `Customer account status is "${findings.customer.accountStatus}" with prior email delivery delay history.`
      : 'Account password reset issue reported without a matching customer profile.';
  }
  if (findings.orders.length) return 'Order data exists, and customer inquiry requires policy-guided resolution.';
  return 'No customer order or payment record could be found using the ticket email.';
}

async function runDeterministicTools(ticket, toolbox) {
  await toolbox.executeTool('find_customer_by_email', { email: ticket.email });
  const customerOrders = await toolbox.executeTool('find_orders_by_customer_email', { email: ticket.email });
  await toolbox.executeTool('check_payment_status', { email: ticket.email });
  if (customerOrders?.length) {
    for (const order of customerOrders) {
      await toolbox.executeTool('check_shipment_status', { orderId: order.id });
    }
  } else {
    await toolbox.executeTool('check_shipment_status', {});
  }
  await toolbox.executeTool('review_previous_complaints', { email: ticket.email });
}

export async function investigate(ticket) {
  const startedAt = new Date().toISOString();
  const toolbox = createToolbox(ticket);
  const configured = isLLMConfigured();
  let source = configured ? 'groq' : 'deterministic-fallback';
  let status = 'completed';
  let providerError;
  let llmSummary;

  if (configured) {
    try {
      const llmResult = await callGroqWithTools({
        systemPrompt:
          'You are the Investigation Agent. Use the provided database tools to inspect customer, order, payment, shipment, and complaint records. Only state facts returned by tools. When finished, respond with JSON only: { "rootCause": "...", "confidence": 0.0-1.0 }.',
        userPrompt: `Investigate this ticket:\nID: ${ticket.id}\nCustomer: ${ticket.customerName} (${ticket.email})\nCategory: ${ticket.classification?.category || ticket.category}\nSubject: ${ticket.subject}\nDescription: ${ticket.description}`,
        tools: toolSchemas,
        executeTool: toolbox.executeTool
      });
      if (typeof llmResult?.rootCause === 'string' && llmResult.rootCause.trim()) {
        llmSummary = llmResult;
      }
      if (!toolbox.executedTools.length) {
        await runDeterministicTools(ticket, toolbox);
      }
    } catch (error) {
      source = 'deterministic-fallback';
      status = 'completed_with_fallback';
      providerError = error.message;
      await runDeterministicTools(ticket, toolbox);
    }
  } else {
    await runDeterministicTools(ticket, toolbox);
  }

  const hasRecords = Boolean(
    toolbox.findings.customer || toolbox.findings.orders.length || toolbox.findings.payments.length
  );

  const rootCause = llmSummary?.rootCause || deriveRootCause(ticket, toolbox.findings);
  const confidence = Number.isFinite(Number(llmSummary?.confidence))
    ? Math.min(1, Math.max(0, Number(llmSummary.confidence)))
    : hasRecords
      ? 0.86
      : 0.3;

  return {
    status,
    source,
    ...(providerError ? { providerError } : {}),
    executedTools: [...new Set(toolbox.executedTools)],
    toolTrace: toolbox.toolTrace,
    findings: toolbox.findings,
    rootCause,
    evidence: toolbox.evidence,
    confidence,
    startedAt,
    completedAt: new Date().toISOString()
  };
}
