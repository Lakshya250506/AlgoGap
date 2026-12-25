'use strict';

/**
 * Lists the chat models your GROQ_API_KEY can use, so you can pick a valid GROQ_MODEL.
 *   npm run models
 * Makes one GET request to https://api.groq.com/openai/v1/models. The key is read from .env or the
 * environment and is never printed.
 */

require('dotenv').config();

const NON_CHAT = /whisper|orpheus|tts|guard|safeguard|embed|transcri/i;

async function main() {
  const key = process.env.GROQ_API_KEY;
  if (!key) {
    console.error('GROQ_API_KEY is not set. Add it to .env first.');
    process.exit(1);
  }
  let res;
  try {
    res = await fetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: `Bearer ${key}` } });
  } catch (_) {
    console.error('Could not reach api.groq.com. Check your internet connection.');
    process.exit(1);
  }
  if (!res.ok) {
    console.error(`Groq answered HTTP ${res.status}.${res.status === 401 ? ' The API key was rejected: check GROQ_API_KEY in .env.' : ''}`);
    process.exit(1);
  }
  const data = await res.json();
  const current = (process.env.GROQ_MODEL || '').trim().replace(/^["']|["']$/g, '').trim();
  const ids = (data.data || []).filter((m) => m.active !== false).map((m) => m.id).sort();
  const chat = ids.filter((id) => !NON_CHAT.test(id));
  console.log('Chat models available to your key (set one as GROQ_MODEL in .env, then restart the server):');
  for (const id of chat) console.log(`  ${id}${id === current ? '   <- your current GROQ_MODEL' : ''}`);
  if (current && !ids.includes(current)) {
    console.log(`\nYour current GROQ_MODEL "${current}" is NOT in this list, which is why Groq returns 404.`);
  }
  console.log('\nAlgoGap needs JSON mode. Reasoning models such as openai/gpt-oss-120b and openai/gpt-oss-20b work with it.');
}

main();
