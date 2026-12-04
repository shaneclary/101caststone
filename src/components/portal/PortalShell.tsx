"use client";

import { createContext, useContext, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import { backend } from "@/lib/backend";
import { portalClient, type PortalClient } from "@/lib/supabase-browser";
import { UploadProvider } from "./UploadProvider";

const PortalContext = createContext<{ supabase: PortalClient; email: string } | null>(null);

/** The signed-in staff member's database connection. Only available inside the portal's pages. */
export function usePortal() {
  const context = useContext(PortalContext);
  if (!context) throw new Error("usePortal must be used inside the portal");
  return context;
}

type Access = "checking" | "staff" | "not-staff" | "unreachable";

const CONTROL =
  "mt-2 block w-full rounded border-sienna bg-ivory-50 px-4 py-3 text-[16px] text-basalt focus:border-sienna-700 focus:ring-2 focus:ring-sienna-700 focus:ring-offset-2 focus:ring-offset-ivory-50";

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-md py-16">
      <p className="eyebrow mb-3">101 Cast Stone · Portal</p>
      <h1 className="text-[2rem] leading-[1.15]">{title}</h1>
      <div className="mt-5 space-y-4 text-body text-clay">{children}</div>
    </div>
  );
}

function SignIn({ supabase }: { supabase: PortalClient }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const { error: failure } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (failure) {
      // No status means the request never got an answer (offline, or the backend is paused).
      setError(failure.status ? "That email and password don’t match." : "We couldn’t reach the server. Check your connection and try again.");
    }
  }

  return (
    <Notice title="Sign in">
      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label htmlFor="portal-email" className="block text-small font-medium text-basalt">
            Email
          </label>
          <input
            id="portal-email"
            type="email"
            autoComplete="username"
            spellCheck={false}
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className={CONTROL}
          />
        </div>
        <div>
          <label htmlFor="portal-password" className="block text-small font-medium text-basalt">
            Password
          </label>
          <input
            id="portal-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className={CONTROL}
          />
        </div>
        {error && (
          <p role="alert" className="text-small text-[#9b2c2c]">
            {error}
          </p>
        )}
        <button type="submit" aria-disabled={busy || undefined} className="btn btn-primary w-full aria-disabled:cursor-wait">
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
      <p className="text-small">For staff of 101 Cast Stone. Accounts are set up by the site administrator.</p>
    </Notice>
  );
}

const NAV = [
  { href: "/portal/inquiries", label: "Inquiries" },
  { href: "/portal/pieces", label: "Pieces" },
];
const SCAN_HREF = "/portal/pieces/new";

function Chrome({ email, onSignOut, children }: { email: string; onSignOut: () => void; children: React.ReactNode }) {
  const pathname = usePathname();
  const current = (href: string) => (pathname === href || pathname.startsWith(`${href}/`) ? "page" : undefined);
  // "Scan" is a page under /portal/pieces, so Pieces is not the current tab while scanning.
  const currentNav = (href: string) => (pathname === SCAN_HREF ? undefined : current(href));
  const link = "text-small text-clay no-underline hover:text-basalt aria-[current=page]:font-medium aria-[current=page]:text-basalt";
  const tab = "flex min-w-[72px] flex-col items-center gap-1 text-[11px] text-clay no-underline aria-[current=page]:font-medium aria-[current=page]:text-basalt";

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-40 border-b border-ecru bg-ivory-50/95 backdrop-blur">
        <div className="wrap flex h-14 items-center justify-between gap-4">
          <Link href="/portal" className="flex items-baseline gap-3 no-underline">
            <span className="font-display text-[1.25rem] leading-none text-basalt">101 Cast Stone</span>
            <span className="eyebrow">Portal</span>
          </Link>
          <nav aria-label="Portal" className="hidden items-center gap-7 md:flex">
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} aria-current={currentNav(item.href)} className={link}>
                {item.label}
              </Link>
            ))}
            <Link href={SCAN_HREF} className="btn btn-primary btn-sm">
              Scan a piece
            </Link>
          </nav>
          <div className="flex min-w-0 items-center gap-4">
            <span className="hidden truncate text-caption text-clay lg:inline">{email}</span>
            <button type="button" onClick={onSignOut} className="text-small text-clay underline decoration-nickel underline-offset-4 hover:text-basalt">
              Sign out
            </button>
          </div>
        </div>
      </header>

      {/* The bottom padding clears the fixed tab bar on phones (h-16 plus the home indicator). */}
      <div className="wrap flex-1 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-8 md:pb-16 md:pt-10">{children}</div>

      <nav
        aria-label="Portal"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-ecru bg-ivory-50/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        <div className="flex h-16 items-center justify-around px-4">
          <Link href="/portal/inquiries" aria-current={currentNav("/portal/inquiries")} className={tab}>
            <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
            </svg>
            Inquiries
          </Link>
          <Link href={SCAN_HREF} aria-current={current(SCAN_HREF)} className="btn btn-primary btn-sm aria-[current=page]:bg-basalt">
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 10l4.55-2.28A1 1 0 0121 8.62v6.76a1 1 0 01-1.45.9L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
            </svg>
            Scan
          </Link>
          <Link href="/portal/pieces" aria-current={currentNav("/portal/pieces")} className={tab}>
            <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zm10 0a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zm10 0a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
            </svg>
            Pieces
          </Link>
        </div>
      </nav>
    </div>
  );
}

/** Everything under /portal: decides who gets in, then supplies the navigation and the database connection. */
export default function PortalShell({ children }: { children: React.ReactNode }) {
  // Created in the browser only (it keeps the session in this browser's storage), so null while the server renders.
  const [supabase, setSupabase] = useState<PortalClient | null>(null);
  useEffect(() => setSupabase(portalClient()), []);
  // undefined until the browser's saved session has been read.
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [access, setAccess] = useState<Access>("checking");
  const [attempt, setAttempt] = useState(0);
  const userId = session?.user.id;

  useEffect(() => {
    if (!supabase) return;
    // Fires once with the saved session, then on every sign-in, sign-out and token refresh.
    // (No other Supabase call may be awaited inside this callback; the staff check below runs separately.)
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      // Whoever signs in next is checked afresh rather than inheriting the last answer.
      if (!next) setAccess("checking");
    });
    return () => data.subscription.unsubscribe();
  }, [supabase]);

  useEffect(() => {
    if (!supabase || !userId) return;
    let cancelled = false;
    setAccess("checking");
    supabase.rpc("is_staff").then(({ data, error }) => {
      if (cancelled) return;
      setAccess(error ? "unreachable" : data ? "staff" : "not-staff");
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, userId, attempt]);

  if (!backend) {
    return (
      <div className="wrap">
        <Notice title="The portal isn’t connected yet">
          <p>The website has not been given its database. Once that is set up (docs/BACKEND.md in the repository), this page becomes the sign-in.</p>
        </Notice>
      </div>
    );
  }

  if (!supabase || session === undefined || (session && access === "checking")) {
    return (
      <div className="wrap py-24 text-center text-small text-clay" role="status">
        Loading…
      </div>
    );
  }
  if (!session) {
    return (
      <div className="wrap">
        <SignIn supabase={supabase} />
      </div>
    );
  }
  const email = session.user.email ?? "";
  const signOut = () => {
    // "local": this browser only, so signing out on the office computer leaves the phone signed in.
    void supabase.auth.signOut({ scope: "local" });
  };
  if (access === "unreachable") {
    return (
      <div className="wrap">
        <Notice title="We couldn’t reach the server">
          <p>Check your connection, then try again.</p>
          <button type="button" onClick={() => setAttempt((count) => count + 1)} className="btn btn-primary">
            Try again
          </button>
        </Notice>
      </div>
    );
  }
  if (access === "not-staff") {
    return (
      <div className="wrap">
        <Notice title="This account doesn’t have access">
          <p>
            You are signed in as <span className="text-basalt">{email}</span>, which is not on the staff list. Ask the site administrator to add it.
          </p>
          <button type="button" onClick={signOut} className="btn btn-secondary">
            Sign out
          </button>
        </Notice>
      </div>
    );
  }

  return (
    <PortalContext.Provider value={{ supabase, email }}>
      <UploadProvider>
        <Chrome email={email} onSignOut={signOut}>
          {children}
        </Chrome>
      </UploadProvider>
    </PortalContext.Provider>
  );
}
