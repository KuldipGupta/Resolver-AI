export function isLLMConfigured() {
  return process.env.LLM_PROVIDER === 'groq' && Boolean(process.env.GROQ_API_KEY?.trim());
}

function getModel() {
  return process.env.GROQ_MODEL || 'openai/gpt-oss-20b';
}

export async function callGroqJSON({ systemPrompt, userPrompt, temperature = 0 }) {
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: getModel(),
      temperature,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ]
    })
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Groq request failed (${response.status}): ${detail.slice(0, 180)}`);
  }
  const payload = await response.json();
  const content = payload.choices?.[0]?.message?.content || '';
  return JSON.parse(content);
}

export async function callGroqWithTools({ systemPrompt, userPrompt, tools, executeTool, maxSteps = 6 }) {
  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt }
  ];

  for (let step = 0; step < maxSteps; step += 1) {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: getModel(),
        temperature: 0,
        tools,
        tool_choice: 'auto',
        messages
      })
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`Groq tool-calling request failed (${response.status}): ${detail.slice(0, 180)}`);
    }

    const payload = await response.json();
    const message = payload.choices?.[0]?.message;
    if (!message) {
      throw new Error('Groq returned an empty message');
    }

    messages.push(message);

    if (!message.tool_calls?.length) {
      const raw = (message.content || '').trim();
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      return JSON.parse(jsonMatch ? jsonMatch[0] : raw);
    }

    for (const toolCall of message.tool_calls) {
      const name = toolCall.function?.name;
      const args = JSON.parse(toolCall.function?.arguments || '{}');
      const result = await executeTool(name, args);
      messages.push({
        role: 'tool',
        tool_call_id: toolCall.id,
        content: JSON.stringify(result)
      });
    }
  }

  throw new Error('Tool-calling loop exceeded maximum steps');
}
