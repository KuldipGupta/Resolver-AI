import { classifyTicket } from './agents/classificationAgent.js';
import { retrieveKnowledge } from './agents/knowledgeAgent.js';
import { investigate } from './investigation.js';
import { recommendResolution } from './resolution.js';
import { supervise } from './supervisor.js';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';

const WorkflowState = Annotation.Root({
  ticket: Annotation,
  classification: Annotation,
  knowledge: Annotation,
  investigation: Annotation,
  resolution: Annotation,
  supervisor: Annotation,
  attempts: Annotation({ reducer: (_left, right) => right, default: () => 0 }),
  history: Annotation({ reducer: (left, right) => [...(left || []), ...(right || [])], default: () => [] })
});

export async function runWorkflow(ticket, knowledgeStore, progress = () => {}) {
  const graph = new StateGraph(WorkflowState)
    .addNode('classifyAgent', async (state) => {
      progress('Classification', 'running');
      const classification = await classifyTicket(state.ticket);
      progress('Classification', 'completed');
      return {
        classification,
        history: [
          {
            agent: 'Classification',
            status: classification.status,
            source: classification.source,
            routedTo: classification.routedTo,
            completedAt: classification.completedAt
          }
        ]
      };
    })
    .addNode('knowledgeAgent', async (state) => {
      progress('Knowledge', 'running');
      const knowledge = await retrieveKnowledge(
        { ...state.ticket, classification: state.classification },
        knowledgeStore
      );
      progress('Knowledge', 'completed');
      return {
        knowledge,
        history: [
          {
            agent: 'Knowledge',
            status: knowledge.status,
            source: knowledge.source,
            sufficient: knowledge.sufficient,
            completedAt: knowledge.completedAt
          }
        ]
      };
    })
    .addNode('investigateAgent', async (state) => {
      progress('Investigation', 'running');
      const investigation = await investigate({
        ...state.ticket,
        classification: state.classification,
        knowledge: state.knowledge
      });
      progress('Investigation', 'completed');
      return {
        investigation,
        history: [
          {
            agent: 'Investigation',
            status: investigation.status,
            source: investigation.source,
            toolsCount: investigation.executedTools.length,
            completedAt: investigation.completedAt
          }
        ]
      };
    })
    .addNode('resolveAgent', async (state) => {
      progress('Resolution', 'running');
      const resolution = await recommendResolution(
        {
          ...state.ticket,
          classification: state.classification,
          knowledge: state.knowledge,
          investigation: state.investigation,
          supervisor: state.supervisor
        },
        knowledgeStore
      );
      progress('Resolution', 'completed');
      return {
        resolution,
        attempts: (state.attempts || 0) + 1,
        history: [
          {
            agent: 'Resolution',
            status: resolution.status,
            source: resolution.source,
            requiresHumanApproval: resolution.requiresHumanApproval,
            completedAt: resolution.completedAt
          }
        ]
      };
    })
    .addNode('superviseAgent', async (state) => {
      progress('Supervisor', 'running');
      const supervisor = await supervise({
        ...state.ticket,
        classification: state.classification,
        knowledge: state.knowledge,
        investigation: state.investigation,
        resolution: state.resolution
      });
      progress('Supervisor', 'completed');
      return {
        supervisor,
        history: [
          {
            agent: 'Supervisor',
            status: supervisor.decision,
            source: supervisor.source,
            qualityScore: supervisor.qualityScore,
            completedAt: supervisor.reviewedAt
          }
        ]
      };
    })
    .addEdge(START, 'classifyAgent')
    .addConditionalEdges('classifyAgent', (state) => {
      if (!state.ticket?.description?.trim()) return 'resolveAgent';
      return 'knowledgeAgent';
    })
    .addEdge('knowledgeAgent', 'investigateAgent')
    .addEdge('investigateAgent', 'resolveAgent')
    .addEdge('resolveAgent', 'superviseAgent')
    .addConditionalEdges('superviseAgent', (state) => {
      if (state.supervisor?.decision === 'REJECTED' && (state.attempts || 0) < 2) {
        return 'resolveAgent';
      }
      return END;
    })
    .compile();

  const result = await graph.invoke({ ticket });

  return {
    category: result.classification.category,
    priority: result.classification.priority,
    classification: result.classification,
    knowledge: result.knowledge,
    investigation: result.investigation,
    resolution: result.resolution,
    supervisor: result.supervisor,
    workflow: {
      engine: 'langgraph',
      status: result.supervisor.decision,
      routedDepartment: result.classification.department,
      history: result.history,
      completedAt: new Date().toISOString()
    }
  };
}
