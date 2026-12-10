import KnowledgeDocument from './models/KnowledgeDocument.js';

const stopWords = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'have', 'has', 'not', 'but', 'your', 'you', 'our']);

function normalizeToken(token) {
  if (token.length > 4 && token.endsWith('ing')) return token.slice(0, -3);
  if (token.length > 4 && token.endsWith('ed')) return token.slice(0, -2);
  if (token.length > 4 && token.endsWith('es')) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith('s')) return token.slice(0, -1);
  return token;
}

const tokenize = (value) =>
  (String(value || '').toLowerCase().match(/[a-z0-9]{3,}/g) || [])
    .filter((word) => !stopWords.has(word))
    .map(normalizeToken);

const uniqueTerms = (value) => [...new Set(tokenize(value))];

const chunkText = (text) => {
  const parts = String(text || '').replace(/\s+/g, ' ').trim().match(/.{1,700}(?:\s|$)/g) || [];
  return parts
    .map((content, index) => ({
      index,
      content: content.trim(),
      terms: uniqueTerms(content)
    }))
    .filter((chunk) => chunk.content);
};

export const defaultPolicyDocuments = [
  {
    _id: 'kb-seed-payment',
    name: 'payment-and-refund-policy.txt',
    mimeType: 'text/plain',
    status: 'processed',
    text: 'Payment Reconciliation & Refund Policy: When a customer payment is captured without a linked order ID, billing must verify the transaction before initiating reconciliation or a refund. All payment adjustments and refunds require manager human approval before execution. Eligible refunds are processed back to the original payment method within 5-7 business days.'
  },
  {
    _id: 'kb-seed-delivery',
    name: 'shipping-and-delivery-policy.txt',
    mimeType: 'text/plain',
    status: 'processed',
    text: 'Shipping & Delivery Delay Policy: Standard laptop delivery takes 3-5 business days. If an order is delayed at a carrier hub beyond 7 days from order date, support must share the carrier tracking ID and updated ETA, escalate with the logistics carrier, and flag refund requests on delayed in-transit orders for manager review.'
  },
  {
    _id: 'kb-seed-tech',
    name: 'technical-troubleshooting-guide.txt',
    mimeType: 'text/plain',
    status: 'processed',
    text: 'Wi-Fi & Connectivity Troubleshooting Guide: For laptops unable to connect to home Wi-Fi, instruct the customer to forget the saved network, restart the wireless adapter, verify router band compatibility (2.4 GHz / 5 GHz), and update network drivers. If hardware failure persists after diagnostics, escalate to Product Support.'
  },
  {
    _id: 'kb-seed-account',
    name: 'account-and-warranty-policy.txt',
    mimeType: 'text/plain',
    status: 'processed',
    text: 'Account Access & Damaged Product Policy: For missing password reset emails, verify the registered email address, advise checking spam filters, and trigger a fresh verification link. For products arriving with physical damage or scratches, collect order confirmation and issue a replacement review under transit warranty.'
  }
];

function createSeededDocs() {
  const now = new Date().toISOString();
  return defaultPolicyDocuments.map(({ text, ...meta }) => ({
    ...meta,
    chunks: chunkText(text),
    createdAt: now,
    updatedAt: now
  }));
}

let documents = createSeededDocs();

function computeVectorMatches(docs, query) {
  const queryTokens = tokenize(query);
  if (!queryTokens.length) return [];

  const allChunks = docs.flatMap((doc) =>
    (doc.chunks || []).map((chunk) => ({
      documentId: String(doc._id),
      documentName: doc.name,
      section: `Chunk ${chunk.index + 1}`,
      content: chunk.content,
      tokens: tokenize(chunk.content),
      terms: chunk.terms || uniqueTerms(chunk.content)
    }))
  );

  const totalDocs = Math.max(1, allChunks.length);
  const docFreq = new Map();
  for (const chunk of allChunks) {
    for (const term of new Set(chunk.tokens)) {
      docFreq.set(term, (docFreq.get(term) || 0) + 1);
    }
  }

  const queryTf = new Map();
  for (const token of queryTokens) {
    queryTf.set(token, (queryTf.get(token) || 0) + 1);
  }

  const idf = (term) => Math.log(1 + totalDocs / (1 + (docFreq.get(term) || 0)));

  const scored = allChunks
    .map((chunk) => {
      const chunkTf = new Map();
      for (const token of chunk.tokens) {
        chunkTf.set(token, (chunkTf.get(token) || 0) + 1);
      }

      let dot = 0;
      let queryNorm = 0;
      let chunkNorm = 0;

      for (const [term, count] of queryTf.entries()) {
        const wq = count * idf(term);
        queryNorm += wq * wq;
        const wc = (chunkTf.get(term) || 0) * idf(term);
        dot += wq * wc;
      }

      for (const [term, count] of chunkTf.entries()) {
        const wc = count * idf(term);
        chunkNorm += wc * wc;
      }

      const cosine = queryNorm > 0 && chunkNorm > 0 ? dot / (Math.sqrt(queryNorm) * Math.sqrt(chunkNorm)) : 0;
      const uniqueQ = [...new Set(queryTokens)];
      const matchedCount = uniqueQ.filter((t) => chunk.terms.includes(t) || chunk.tokens.includes(t)).length;
      const termOverlap = matchedCount / Math.max(1, uniqueQ.length);
      const score = Number((0.65 * cosine + 0.35 * termOverlap).toFixed(4));

      return {
        documentId: chunk.documentId,
        documentName: chunk.documentName,
        section: chunk.section,
        content: chunk.content,
        matchedCount,
        score
      };
    })
    .filter((item) => item.score > 0.08)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);

  return scored;
}

export function makeKnowledgeStore(memory) {
  return {
    async ensureDefaults() {
      if (memory) {
        if (!documents.length) documents = createSeededDocs();
        return;
      }
      const count = await KnowledgeDocument.countDocuments();
      if (count === 0) {
        await KnowledgeDocument.insertMany(
          defaultPolicyDocuments.map(({ name, mimeType, status, text }) => ({
            name,
            mimeType,
            status,
            chunks: chunkText(text)
          }))
        );
      }
    },
    async list() {
      if (memory) {
        return documents.map(({ chunks, ...doc }) => ({ ...doc, chunkCount: chunks.length }));
      }
      const docs = await KnowledgeDocument.find().lean();
      return docs.map(({ chunks, ...doc }) => ({ ...doc, chunkCount: chunks.length }));
    },
    async add({ name, mimeType, text }) {
      const doc = {
        name,
        mimeType,
        status: 'processed',
        chunks: chunkText(text),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      if (!doc.chunks.length) throw new Error('Document contains no extractable text');
      if (memory) {
        doc._id = `kb-${Date.now()}`;
        documents.unshift(doc);
        return doc;
      }
      return KnowledgeDocument.create(doc);
    },
    async remove(id) {
      if (memory) {
        const before = documents.length;
        documents = documents.filter((doc) => doc._id !== id);
        return before !== documents.length;
      }
      return Boolean(await KnowledgeDocument.findByIdAndDelete(id));
    },
    async search(query) {
      const docs = memory ? documents : await KnowledgeDocument.find().lean();
      const evidence = computeVectorMatches(docs, query);
      return {
        sufficient: evidence.length > 0 && (evidence[0].score >= 0.2 || evidence[0].matchedCount >= 2),
        mode: 'tfidf-vector-rag',
        evidence
      };
    }
  };
}
