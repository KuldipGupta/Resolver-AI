import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { io } from 'socket.io-client';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import './styles.css';
import './completion.css';

const baseUrl = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

const api = async (path, options = {}) => {
  const token = localStorage.getItem('resolveai-token');
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    }
  });
  if (response.status === 204) return null;
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    if (text.trim().startsWith('<')) {
      throw new Error(
        `Backend API is unreachable (received HTML instead of JSON, HTTP ${response.status}). Deploy as a Node Web Service running "npm start" or run "npm run dev" locally.`
      );
    }
    throw new Error(text || `Invalid server response (HTTP ${response.status})`);
  }
  if (!response.ok) throw new Error(body?.error || `Request failed (HTTP ${response.status})`);
  return body;
};

const nav = ['Dashboard', 'All Tickets', 'AI Resolution Center', 'Knowledge Base', 'Investigation', 'Approvals', 'Analytics'];
const labels = {
  total: 'Total tickets',
  open: 'Open tickets',
  resolved: 'Resolved',
  highPriority: 'High priority',
  automaticallyProcessed: 'Auto-approved',
  humanReview: 'Human review'
};

function Badge({ children }) {
  return <span className={`badge ${String(children || '').toLowerCase().replaceAll(' ', '-')}`}>{children}</span>;
}

function Panel({ title, action, children }) {
  return (
    <section className="panel">
      <div className="panel-header">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function TicketTable({ tickets, choose }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Ticket</th>
            <th>Customer</th>
            <th>Category</th>
            <th>Priority</th>
            <th>Status</th>
            <th>Supervisor</th>
          </tr>
        </thead>
        <tbody>
          {tickets.map((ticket) => (
            <tr key={ticket.id} onClick={() => choose(ticket)}>
              <td>
                <strong>{ticket.subject}</strong>
                <span>{ticket.id}</span>
              </td>
              <td>
                {ticket.customerName}
                <span>{ticket.email}</span>
              </td>
              <td>{ticket.category}</td>
              <td>
                <Badge>{ticket.priority}</Badge>
              </td>
              <td>
                <Badge>{ticket.status}</Badge>
              </td>
              <td>{ticket.supervisor?.decision ? <Badge>{ticket.supervisor.decision}</Badge> : <span className="muted">Pending</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Chart({ data }) {
  return (
    <div className="chart">
      <ResponsiveContainer width="100%" height={230}>
        <BarChart data={data}>
          <XAxis dataKey="name" />
          <YAxis allowDecimals={false} />
          <Tooltip />
          <Bar dataKey="value" fill="#526de7" radius={[5, 5, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function App() {
  const [active, setActive] = useState('Dashboard');
  const [tickets, setTickets] = useState([]);
  const [metrics, setMetrics] = useState({});
  const [selected, setSelected] = useState(null);
  const [docs, setDocs] = useState([]);
  const [approvals, setApprovals] = useState([]);
  const [audits, setAudits] = useState([]);
  const [analytics, setAnalytics] = useState({});
  const [events, setEvents] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [socketConnected, setSocketConnected] = useState(false);
  const [user, setUser] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [ragResults, setRagResults] = useState(null);
  const [newTicket, setNewTicket] = useState({
    subject: '',
    customerName: '',
    email: '',
    description: ''
  });

  const load = async () => {
    try {
      const [t, m, d, a, n] = await Promise.all([
        api('/api/tickets'),
        api('/api/dashboard'),
        api('/api/knowledge-documents'),
        api('/api/approvals'),
        api('/api/analytics')
      ]);
      setTickets(t);
      setMetrics(m);
      setDocs(d);
      setApprovals(a);
      setAnalytics(n);
      if (localStorage.getItem('resolveai-token')) {
        try {
          setAudits(await api('/api/audit-logs'));
        } catch {
          // Non-manager token or expired token
        }
      }
    } catch (e) {
      setError(e.message);
    }
  };

  useEffect(() => {
    load();
    const socket = io(baseUrl || undefined, { reconnectionAttempts: 2 });
    socket.on('connect', () => setSocketConnected(true));
    socket.on('disconnect', () => setSocketConnected(false));
    socket.on('connect_error', () => setSocketConnected(false));
    socket.on('agent:progress', (event) => setEvents((all) => [event, ...all].slice(0, 15)));
    return () => socket.close();
  }, []);

  const processTicket = async (ticket) => {
    setBusy(true);
    setError('');
    try {
      const updated = await api(`/api/tickets/${ticket.id}/process`, { method: 'POST' });
      setSelected(updated);
      setTickets((all) => all.map((item) => (item.id === updated.id ? updated : item)));
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const createTicket = async (event) => {
    event.preventDefault();
    setError('');
    try {
      const created = await api('/api/tickets', {
        method: 'POST',
        body: JSON.stringify(newTicket)
      });
      setNewTicket({ subject: '', customerName: '', email: '', description: '' });
      setNotice(`Created ticket ${created.id}. Select it to run the 5-agent workflow.`);
      await load();
      setSelected(created);
    } catch (e) {
      setError(e.message);
    }
  };

  const fillLaptopExample = () => {
    setNewTicket({
      subject: 'Laptop ordered 10 days ago has not arrived — refund requested',
      customerName: 'Aarav Mehta',
      email: 'aarav@example.com',
      description: 'I ordered a laptop 10 days ago, but it has not arrived. I want my money back.'
    });
  };

  const upload = async (event) => {
    event.preventDefault();
    const file = event.target.document.files[0];
    if (!file) return;
    const data = new FormData();
    data.append('document', file);
    try {
      await api('/api/knowledge-documents', { method: 'POST', body: data });
      event.target.reset();
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  const searchKnowledge = async (event) => {
    event.preventDefault();
    if (!searchQuery.trim()) return;
    try {
      setRagResults(await api('/api/knowledge-search', { method: 'POST', body: JSON.stringify({ query: searchQuery }) }));
    } catch (e) {
      setError(e.message);
    }
  };

  const login = async (event) => {
    event.preventDefault();
    setError('');
    try {
      const form = new FormData(event.target);
      const session = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(form))
      });
      localStorage.setItem('resolveai-token', session.token);
      setUser(session.user);
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  const decide = async (approval, status) => {
    setError('');
    try {
      await api(`/api/approvals/${approval._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, comment: 'Reviewed in ResolveAI manager queue' })
      });
      setNotice(`Approval for ${approval.ticketId} marked ${status}.`);
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  const triggerSimulatedAction = async (approval) => {
    setError('');
    try {
      const action = approval.recommendedAction || 'refund_initiation';
      const result = await api(`/api/approvals/${approval._id}/actions`, {
        method: 'POST',
        body: JSON.stringify({ action, idempotencyKey: `${approval._id}-${action}` })
      });
      setNotice(result.message);
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  const chart = (data = {}) => Object.entries(data).map(([name, value]) => ({ name, value }));

  return (
    <div className="shell">
      <aside>
        <div className="brand">
          ✦ Resolve<span>AI</span>
        </div>
        <p className="workspace">SUPPORT OPERATIONS</p>
        <nav>
          {nav.map((item) => (
            <button key={item} className={active === item ? 'active' : ''} onClick={() => setActive(item)}>
              {item}
            </button>
          ))}
        </nav>
        <div className="sidebar-note">
          <strong>{user ? user.role : 'Demo mode'}</strong>
          <span>{user ? user.email : 'Sign in for approvals'}</span>
        </div>
      </aside>

      <main>
        <header>
          <div>
            <p className="eyebrow">MULTI-AGENT SUPPORT</p>
            <h1>{active}</h1>
          </div>
          <div className="header-actions">
            <span className="live-dot">{socketConnected ? 'Socket.IO connected' : 'Backend disconnected'}</span>
          </div>
        </header>

        {error && <div className="error">{error}</div>}
        {notice && <div className="milestone-note" style={{ marginTop: 0, marginBottom: 18 }}>{notice}</div>}

        {active === 'Dashboard' && (
          <>
            <section className="metrics">
              {Object.entries(labels).map(([key, label]) => (
                <article key={key}>
                  <span>{label}</span>
                  <strong>{metrics[key] ?? 0}</strong>
                  <small>{metrics.store || 'memory'} store</small>
                </article>
              ))}
            </section>
            <Panel title="Recent tickets">
              <TicketTable tickets={tickets.slice(0, 6)} choose={setSelected} />
            </Panel>
          </>
        )}

        {active === 'All Tickets' && (
          <>
            <Panel
              title="Submit new support ticket"
              action={
                <button type="button" className="link" onClick={fillLaptopExample}>
                  Fill laptop refund example
                </button>
              }
            >
              <form className="form" onSubmit={createTicket}>
                <div className="inline-form">
                  <input
                    placeholder="Customer name"
                    value={newTicket.customerName}
                    onChange={(e) => setNewTicket({ ...newTicket, customerName: e.target.value })}
                  />
                  <input
                    placeholder="Customer email (e.g. aarav@example.com)"
                    value={newTicket.email}
                    onChange={(e) => setNewTicket({ ...newTicket, email: e.target.value })}
                  />
                  <input
                    style={{ flex: 1 }}
                    placeholder="Ticket subject"
                    value={newTicket.subject}
                    onChange={(e) => setNewTicket({ ...newTicket, subject: e.target.value })}
                  />
                </div>
                <textarea
                  placeholder="Describe the customer complaint..."
                  value={newTicket.description}
                  onChange={(e) => setNewTicket({ ...newTicket, description: e.target.value })}
                />
                <div>
                  <button className="primary" type="submit">
                    Create ticket
                  </button>
                </div>
              </form>
            </Panel>
            <div style={{ height: 18 }} />
            <Panel title="Ticket queue">
              <TicketTable tickets={tickets} choose={setSelected} />
            </Panel>
          </>
        )}

        {active === 'Investigation' && (
          <Panel title="Investigation evidence">
            <TicketTable tickets={tickets} choose={setSelected} />
          </Panel>
        )}

        {active === 'AI Resolution Center' && (
          <Panel title="Run five-agent LangGraph workflow">
            <p className="muted">
              Pipeline: 1. Classification → 2. Knowledge RAG → 3. Investigation (Tool Calling) → 4. Resolution → 5. Supervisor QA.
            </p>
            <TicketTable tickets={tickets} choose={setSelected} />
            <div className="event-list">
              {events.map((event, index) => (
                <div key={index}>
                  <Badge>{event.agent || 'System'}</Badge> {event.status} <small>{event.ticketId || ''}</small>
                </div>
              ))}
            </div>
          </Panel>
        )}

        {active === 'Knowledge Base' && (
          <>
            <Panel title="Upload company documentation">
              <form className="inline-form" onSubmit={upload}>
                <input name="document" type="file" accept=".txt,.pdf,text/plain,application/pdf" />
                <button className="primary">Upload & process</button>
              </form>
            </Panel>
            <div style={{ height: 18 }} />
            <Panel title="Test RAG vector retrieval">
              <form className="inline-form" onSubmit={searchKnowledge}>
                <input
                  style={{ flex: 1 }}
                  placeholder="Search policies (e.g. laptop delivery delay refund)"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                <button className="primary">Search KB</button>
              </form>
              {ragResults && (
                <div style={{ marginTop: 14 }}>
                  <p className="muted">
                    Mode: <strong>{ragResults.mode}</strong> · Sufficient: <strong>{String(ragResults.sufficient)}</strong>
                  </p>
                  {ragResults.evidence.map((item, idx) => (
                    <div className="list-row" key={idx}>
                      <div>
                        <strong>
                          {item.documentName} ({item.section})
                        </strong>
                        <p className="muted">{item.content}</p>
                      </div>
                      <span>Score {item.score}</span>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
            <div style={{ height: 18 }} />
            <Panel title="Processed documents">
              {docs.map((doc) => (
                <div className="list-row" key={doc._id}>
                  <strong>{doc.name}</strong>
                  <span>
                    {doc.chunkCount} chunks · {doc.status}
                  </span>
                </div>
              ))}
              {!docs.length && <p className="muted">No documents uploaded yet.</p>}
            </Panel>
          </>
        )}

        {active === 'Approvals' && (
          <>
            <Panel title="Manager sign in">
              {user ? (
                <p className="muted">
                  Signed in as {user.email} ({user.role}).
                </p>
              ) : (
                <form className="inline-form" onSubmit={login}>
                  <input name="email" defaultValue="manager@resolveai.demo" />
                  <input name="password" type="password" defaultValue="demo-manager" />
                  <button className="primary">Sign in</button>
                </form>
              )}
            </Panel>
            <div style={{ height: 18 }} />
            <Panel title="Human-in-the-loop approvals">
              {approvals.map((approval) => (
                <div className="approval" key={approval._id}>
                  <div>
                    <strong>{approval.ticketId}</strong>
                    <p>{approval.recommendation}</p>
                    <Badge>{approval.status}</Badge>
                  </div>
                  {approval.status === 'Pending' && user?.role === 'manager' && (
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button className="primary" onClick={() => decide(approval, 'Approved')}>
                        Approve
                      </button>
                      <button className="link" onClick={() => decide(approval, 'Rejected')}>
                        Reject
                      </button>
                    </div>
                  )}
                  {approval.status === 'Approved' && user?.role === 'manager' && (
                    <button className="primary" onClick={() => triggerSimulatedAction(approval)}>
                      Execute {approval.recommendedAction || 'action'}
                    </button>
                  )}
                </div>
              ))}
              {!approvals.length && <p className="muted">No approval cases yet. Run a payment or refund ticket through the workflow.</p>}
            </Panel>
            {user?.role === 'manager' && (
              <>
                <div style={{ height: 18 }} />
                <Panel title="Audit logs">
                  {audits.map((log) => (
                    <div className="list-row" key={log._id}>
                      <strong>
                        {log.action} · {log.ticketId}
                      </strong>
                      <span>
                        {log.actor} · {new Date(log.createdAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                  {!audits.length && <p className="muted">No audit events recorded yet.</p>}
                </Panel>
              </>
            )}
          </>
        )}

        {active === 'Analytics' && (
          <section className="chart-grid">
            <Panel title="Ticket categories">
              <Chart data={chart(analytics.categories)} />
            </Panel>
            <Panel title="Priority distribution">
              <Chart data={chart(analytics.priorities)} />
            </Panel>
            <Panel title="Supervisor decisions">
              <Chart data={chart(analytics.supervisor)} />
            </Panel>
          </section>
        )}

        {selected && (
          <div className="modal-backdrop" onClick={() => setSelected(null)}>
            <section className="drawer" style={{ overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
              <button className="close" onClick={() => setSelected(null)}>
                ×
              </button>
              <p className="eyebrow">{selected.id}</p>
              <h2>{selected.subject}</h2>
              <div className="detail-meta">
                <Badge>{selected.category}</Badge>
                <Badge>{selected.priority}</Badge>
                <Badge>{selected.status}</Badge>
              </div>
              <p className="description">{selected.description}</p>
              <button className="primary" disabled={busy} onClick={() => processTicket(selected)}>
                {busy ? 'Running 5 agents...' : 'Run 5-agent workflow'}
              </button>

              {selected.workflow && (
                <div className="milestone-note">
                  <strong>Supervisor: {selected.supervisor?.decision}</strong> (Quality: {selected.supervisor?.qualityScore}/100)
                  <br />
                  {selected.workflow.history.map((entry) => `${entry.agent}: ${entry.status}`).join(' → ')}
                </div>
              )}

              {selected.classification && (
                <>
                  <h3>1. Classification ({selected.classification.source})</h3>
                  <p className="muted">
                    Routed to: {selected.classification.routedTo || selected.classification.department} · Sentiment:{' '}
                    {selected.classification.sentiment} · Confidence: {selected.classification.confidence}
                  </p>
                </>
              )}

              {selected.knowledge && (
                <>
                  <h3>2. Knowledge RAG ({selected.knowledge.mode})</h3>
                  <p className="muted">{selected.knowledge.policySummary}</p>
                </>
              )}

              {selected.investigation && (
                <>
                  <h3>3. Investigation ({selected.investigation.source})</h3>
                  <p className="muted">
                    Root cause: {selected.investigation.rootCause}
                    <br />
                    Tools: {selected.investigation.executedTools?.join(', ')}
                  </p>
                  {selected.investigation.evidence?.slice(0, 4).map((e, i) => (
                    <p className="muted" key={i}>
                      • {e.reference}: {e.fact}
                    </p>
                  ))}
                </>
              )}

              {selected.resolution && (
                <>
                  <h3>4. Resolution Draft ({selected.resolution.source})</h3>
                  <p className="muted">
                    <strong>Action:</strong> {selected.resolution.recommendation}
                  </p>
                  <p className="muted">
                    <strong>Customer reply:</strong> {selected.resolution.customerResponse}
                  </p>
                </>
              )}

              {selected.supervisor && (
                <>
                  <h3>5. Supervisor QA ({selected.supervisor.source})</h3>
                  <p className="muted">
                    Hallucination detected: {String(selected.supervisor.hallucinationDetected)} ·{' '}
                    {selected.supervisor.hallucinationNotes}
                  </p>
                  <p className="muted">{selected.supervisor.explanation}</p>
                </>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
