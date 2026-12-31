import { requestAccessHref } from '../data/auth';

/** Shown instead of the app when Google sign-in is on and nobody (or nobody
 *  approved) is signed in. Renders no workout data. */
export default function SignIn({
  mode,
  contact,
  email,
  message,
}: {
  mode: 'sign-in' | 'not-approved';
  contact: string;
  email?: string;
  message?: string;
}) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center px-6 text-center">
      <h1 className="mb-2 text-3xl font-bold">FitBuddy</h1>
      {mode === 'sign-in' ? (
        <p className="mb-8 text-sm text-slate-400">Sign in to see your workouts.</p>
      ) : (
        <div className="mb-8">
          <p className="text-lg font-semibold">Not yet approved</p>
          <p className="mt-2 text-sm text-slate-400">
            {email ? <span className="break-all">{email}</span> : 'This account'} isn't on the list yet.
          </p>
        </div>
      )}
      {message && <p className="mb-4 text-sm text-rose-300">{message}</p>}

      <div className="flex w-full max-w-xs flex-col gap-3">
        {mode === 'sign-in' ? (
          <a
            href="/api/auth/login"
            className="rounded-xl bg-sky-600 py-3 text-base font-bold active:bg-sky-500"
          >
            Sign in with Google
          </a>
        ) : (
          <a
            href="/api/auth/login?switch=1"
            className="rounded-xl bg-sky-600 py-3 text-base font-bold active:bg-sky-500"
          >
            Sign in with a different account
          </a>
        )}
        {contact && (
          <a
            href={requestAccessHref(contact, email)}
            className="rounded-xl bg-slate-800 py-3 text-sm font-medium active:bg-slate-700"
          >
            Request access
          </a>
        )}
      </div>
    </div>
  );
}
