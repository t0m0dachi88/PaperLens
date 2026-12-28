'use client';

import { createContext, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { AiConnect } from '@tensorpass/aiconnect';
import { AiConnectProvider } from '@tensorpass/aiconnect-react';
import '@tensorpass/aiconnect-react/styles.css';

export const OPENROUTER_MODEL_OPTIONS = [
  { id: 'openai/gpt-4o-mini', label: 'GPT-4o mini' },
  { id: 'anthropic/claude-3.7-sonnet', label: 'Claude 3.7 Sonnet' },
  { id: 'google/gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
  { id: 'x-ai/grok-3-mini-beta', label: 'Grok 3 Mini' },
  { id: 'deepseek/deepseek-chat-v3-0324', label: 'DeepSeek V3' },
] as const;

interface ModelPreferenceContextValue {
  openRouterModel: string;
  setOpenRouterModel: (modelId: string) => void;
}

const ModelPreferenceContext = createContext<ModelPreferenceContextValue>({
  openRouterModel: OPENROUTER_MODEL_OPTIONS[0].id,
  setOpenRouterModel: () => {},
});

export function useModelPreference(): ModelPreferenceContextValue {
  return useContext(ModelPreferenceContext);
}

export function AiProviderShell({ children }: { children: ReactNode }) {
  const [openRouterModel, setOpenRouterModel] = useState<string>(OPENROUTER_MODEL_OPTIONS[0].id);

  // Recreate client only if the user explicitly picks a different OpenRouter model.
  const client = useMemo(
    () =>
      new AiConnect({
        siteKey: process.env.NEXT_PUBLIC_TENSORPASS_SITE_KEY,
        openRouterModel,
      }),
    [openRouterModel],
  );

  const prefValue = useMemo(
    () => ({ openRouterModel, setOpenRouterModel }),
    [openRouterModel],
  );

  return (
    <ModelPreferenceContext.Provider value={prefValue}>
      <AiConnectProvider client={client} locale="en">
        {children}
      </AiConnectProvider>
    </ModelPreferenceContext.Provider>
  );
}
