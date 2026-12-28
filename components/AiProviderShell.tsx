'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import { AiConnect } from '@tensorpass/aiconnect';
import { AiConnectProvider } from '@tensorpass/aiconnect-react';
import '@tensorpass/aiconnect-react/styles.css';

function createClient() {
  return new AiConnect({ siteKey: process.env.NEXT_PUBLIC_TENSORPASS_SITE_KEY });
}

export function AiProviderShell({ children }: { children: ReactNode }) {
  const [client] = useState(createClient);
  return (
    <AiConnectProvider client={client} locale="en">
      {children}
    </AiConnectProvider>
  );
}
