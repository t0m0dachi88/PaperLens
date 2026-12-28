'use client';

import { useEffect, useRef, useState } from 'react';
import { ConnectButton, useAiConnect } from '@tensorpass/aiconnect-react';
import { ArrowLeftRight, Check, ChevronDown, LogOut, Sparkles } from 'lucide-react';
import { OPENROUTER_MODEL_OPTIONS, useModelPreference } from './AiProviderShell.tsx';

export function WalletStatusControl() {
  const { client, state, openPicker } = useAiConnect();
  const { openRouterModel, setOpenRouterModel } = useModelPreference();
  const [open, setOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  if (state.status !== 'connected') {
    return <ConnectButton />;
  }

  const isOpenRouterWeb = state.account === 'openrouter';
  const sourceLabel = state.account ? `Web account (${state.account})` : 'AI Wallet extension';

  async function handleSwitchProvider() {
    setSwitching(true);
    setOpen(false);
    try {
      // Re-open the AI Wallet / provider connection picker so the user can pick another account.
      if (state.status === 'connected' && !state.account) {
        await client.connect();
      } else {
        openPicker();
      }
    } catch {
      // User closed the wallet picker without switching.
    } finally {
      setSwitching(false);
    }
  }

  async function handleDisconnect() {
    setOpen(false);
    try {
      if (state.status === 'connected' && state.account) {
        await client.signOut();
      } else {
        await client.disconnect();
      }
    } catch {
      // Ignore disconnect errors.
    }
  }

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="inline-flex h-9 items-center gap-2 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-900 shadow-2xs transition-colors hover:border-zinc-300 hover:bg-zinc-50 cursor-pointer"
      >
        <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
        <span className="font-semibold">{state.providerName}</span>
        {state.model && (
          <span className="hidden rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-600 sm:inline">
            {state.model}
          </span>
        )}
        <ChevronDown className={`h-3.5 w-3.5 text-zinc-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-40 mt-2 w-72 rounded-xl border border-zinc-200 bg-white p-2 shadow-lg"
        >
          <div className="border-b border-zinc-100 px-2.5 py-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-zinc-900">{state.providerName}</span>
              <span className="text-[11px] text-emerald-700 font-medium">Connected</span>
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              {sourceLabel}
              {state.model ? ` · ${state.model}` : ''}
            </div>
          </div>

          {isOpenRouterWeb ? (
            <div className="border-b border-zinc-100 py-1.5">
              <div className="px-2.5 py-1 text-[11px] font-medium uppercase tracking-wide text-zinc-400">
                Switch OpenRouter model
              </div>
              {OPENROUTER_MODEL_OPTIONS.map((opt) => {
                const selected = openRouterModel === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    onClick={() => {
                      setOpenRouterModel(opt.id);
                      setOpen(false);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                  >
                    <span>{opt.label}</span>
                    {selected && <Check className="h-3.5 w-3.5 text-zinc-900" />}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="border-b border-zinc-100 px-2.5 py-2 text-[11px] leading-relaxed text-zinc-500">
              <div className="flex items-center gap-1.5 font-medium text-zinc-700">
                <Sparkles className="h-3 w-3" />
                Model selection
              </div>
              <p className="mt-1">
                With AI Wallet, your active model is chosen inside the AI Wallet extension and syncs here
                automatically.
              </p>
            </div>
          )}

          <div className="pt-1.5 space-y-0.5">
            {state.otherSource && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  client.answerWith(state.otherSource === 'wallet' ? 'wallet' : 'web');
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-700 hover:bg-zinc-100 cursor-pointer"
              >
                <ArrowLeftRight className="h-3.5 w-3.5 text-zinc-500" />
                Switch to {state.otherSource === 'wallet' ? 'AI Wallet' : 'OpenRouter'}
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              disabled={switching}
              onClick={() => void handleSwitchProvider()}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-700 hover:bg-zinc-100 cursor-pointer"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 text-zinc-500" />
              {switching ? 'Opening wallet…' : 'Switch provider / account'}
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => void handleDisconnect()}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-red-700 hover:bg-red-50 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Disconnect
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
