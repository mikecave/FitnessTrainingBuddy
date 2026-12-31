import { useEffect, useState } from 'react';

interface AllowlistState {
  owner: string;
  /** From the Cloudflare settings (ALLOWED_EMAILS): shown, not editable here. */
  fixed: string[];
  emails: string[];
}

async function call(init?: RequestInit): Promise<AllowlistState> {
  const res = await fetch('/api/admin/allowlist', {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const body = (await res.json().catch(() => ({}))) as Partial<AllowlistState> & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `Failed (HTTP ${res.status}).`);
  return { owner: body.owner ?? '', fixed: body.fixed ?? [], emails: body.emails ?? [] };
}

/** Owner only: who may sign in. A new email gets its own empty FitBuddy the
 *  first time it signs in with Google. Needs a connection. */
export default function People() {
  const [state, setState] = useState<AllowlistState | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    call()
      .then(setState)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not load the list.'));
  }, []);

  async function change(body: { add?: string; remove?: string }) {
    setBusy(true);
    setError(null);
    try {
      setState(await call({ method: 'POST', body: JSON.stringify(body) }));
      if (body.add) setDraft('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work.');
    } finally {
      setBusy(false);
    }
  }

  const fixed = (state?.fixed ?? []).filter((e) => e !== state?.owner && !state?.emails.includes(e));

  return (
    <div className="mb-4 rounded-2xl border border-slate-700 p-4">
      <div className="font-semibold">People</div>
      <p className="mb-3 mt-1 text-sm text-slate-400">
        Who can sign in. Each person gets their own separate FitBuddy the first time they sign in
        with Google.
      </p>

      <form
        className="mb-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim()) void change({ add: draft });
        }}
      >
        <input
          type="email"
          inputMode="email"
          autoCapitalize="none"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="name@gmail.com"
          aria-label="Email to allow"
          className="min-w-0 flex-1 rounded-lg bg-slate-800 px-3 py-2 text-sm placeholder:text-slate-500"
        />
        <button
          type="submit"
          disabled={busy || !draft.trim()}
          className="shrink-0 rounded-lg bg-sky-600 px-4 py-2 text-sm font-bold disabled:opacity-40 active:bg-sky-500"
        >
          Add
        </button>
      </form>

      {error && <p className="mb-2 text-sm text-rose-300">{error}</p>}

      {state && (
        <ul className="divide-y divide-slate-800 text-sm">
          {state.owner && (
            <li className="flex items-center gap-2 py-2">
              <span className="min-w-0 flex-1 truncate">{state.owner}</span>
              <span className="shrink-0 text-xs text-slate-500">owner</span>
            </li>
          )}
          {state.emails
            .filter((e) => e !== state.owner)
            .map((email) => (
              <li key={email} className="flex items-center gap-2 py-2">
                <span className="min-w-0 flex-1 truncate">{email}</span>
                <button
                  onClick={() => {
                    if (window.confirm(`Remove ${email}? They will be signed out. Their data is kept.`)) {
                      void change({ remove: email });
                    }
                  }}
                  disabled={busy}
                  aria-label={`Remove ${email}`}
                  className="shrink-0 px-2 py-1 text-xs text-rose-300 disabled:opacity-40"
                >
                  Remove
                </button>
              </li>
            ))}
          {fixed.map((email) => (
            <li key={email} className="flex items-center gap-2 py-2">
              <span className="min-w-0 flex-1 truncate">{email}</span>
              <span className="shrink-0 text-xs text-slate-500">Cloudflare setting</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
