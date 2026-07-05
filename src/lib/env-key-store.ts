/**
 * ═══════════════════════════════════════════════════════════════
 *  OSIRIS — Server-side AI key store
 *  Persists the custom AI key into .env.local and mirrors it into
 *  process.env so it takes effect without a restart.
 * ═══════════════════════════════════════════════════════════════
 */

import fs from 'fs';
import path from 'path';
import type { AIConfig } from './ai-engine';

const ENV_FILE = path.join(process.cwd(), '.env.local');

export const PROVIDER_DEFAULT_MODELS: Record<string, string> = {
  openrouter: 'google/gemini-2.0-flash-001',
  anthropic: 'claude-sonnet-4-20250514',
  openai: 'gpt-4o',
  gemini: 'gemini-2.0-flash',
};

export const PROVIDER_KEY_VARS: Record<string, string> = {
  openrouter: 'OPENROUTER_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  gemini: 'GEMINI_API_KEY_1',
};

export const PROVIDER_MODEL_VARS: Record<string, string> = {
  openrouter: 'OPENROUTER_MODEL',
  anthropic: 'ANTHROPIC_MODEL',
  openai: 'OPENAI_MODEL',
  gemini: 'GEMINI_MODEL',
};

function readEnvFile(): string {
  try {
    return fs.readFileSync(ENV_FILE, 'utf8');
  } catch {
    return '';
  }
}

/** Set (or remove, when value is null) one VAR=value line in .env.local. */
function upsertEnvVar(content: string, name: string, value: string | null): string {
  const line = value === null ? null : `${name}=${value}`;
  const pattern = new RegExp(`^${name}=.*$`, 'm');
  if (pattern.test(content)) {
    return content.replace(pattern, line ?? '').replace(/\n{3,}/g, '\n\n');
  }
  if (line === null) return content;
  return content.length && !content.endsWith('\n') ? `${content}\n${line}\n` : `${content}${line}\n`;
}

export function saveAiKey(provider: string, apiKey: string, model?: string): void {
  const keyVar = PROVIDER_KEY_VARS[provider];
  const modelVar = PROVIDER_MODEL_VARS[provider];
  if (!keyVar) throw new Error(`Unknown provider: ${provider}`);

  let content = readEnvFile();
  content = upsertEnvVar(content, keyVar, apiKey);
  content = upsertEnvVar(content, modelVar, model?.trim() ? model.trim() : null);
  fs.writeFileSync(ENV_FILE, content, { mode: 0o600 });

  process.env[keyVar] = apiKey;
  if (model?.trim()) process.env[modelVar] = model.trim();
  else delete process.env[modelVar];
}

export function clearAiKey(provider: string): void {
  const keyVar = PROVIDER_KEY_VARS[provider];
  const modelVar = PROVIDER_MODEL_VARS[provider];
  if (!keyVar) throw new Error(`Unknown provider: ${provider}`);

  let content = readEnvFile();
  content = upsertEnvVar(content, keyVar, null);
  content = upsertEnvVar(content, modelVar, null);
  fs.writeFileSync(ENV_FILE, content, { mode: 0o600 });

  delete process.env[keyVar];
  delete process.env[modelVar];
}

/**
 * Resolve an AIConfig from the current environment for a specific provider.
 * Returns null when that provider has no key set. Used by the analyze/briefing
 * routes so the UI can select a provider without the key ever leaving the server.
 */
export function getConfigForProvider(provider: string): AIConfig | null {
  const keyVar = PROVIDER_KEY_VARS[provider];
  if (!keyVar) return null;
  const apiKey = process.env[keyVar];
  if (!apiKey) return null;
  return {
    provider: provider as AIConfig['provider'],
    apiKey,
    model: process.env[PROVIDER_MODEL_VARS[provider]] || PROVIDER_DEFAULT_MODELS[provider],
  };
}

export interface AiKeyStatus {
  provider: string;
  saved: boolean;
  last4: string | null;
  model: string | null;
}

export function getAiKeyStatus(): AiKeyStatus[] {
  return Object.entries(PROVIDER_KEY_VARS).map(([provider, keyVar]) => {
    const key = process.env[keyVar];
    return {
      provider,
      saved: Boolean(key),
      last4: key ? key.slice(-4) : null,
      model: process.env[PROVIDER_MODEL_VARS[provider]] || null,
    };
  });
}
