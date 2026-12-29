// Which address shows which page, and who gets sent where.
import { Component, Suspense, type ReactNode } from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation, useSearchParams } from "react-router";
import { ApiFailure } from "./api.ts";
import { Entry } from "./entry.tsx";
import { later } from "./later.tsx";
import { SignIn } from "./pages/sign-in.tsx";
import { ErrorNote, PageHead, Skeleton } from "./parts.tsx";
import { Said, SessionProvider, useSession } from "./session.tsx";
import { Shell } from "./shell.tsx";

const pages = {
  "/setup": later(() => import("./pages/setup.tsx")),
  "/restore": later(() => import("./pages/restore.tsx")),
  "/welcome": later(() => import("./pages/welcome.tsx")),
  "/people": later(() => import("./pages/people.tsx")),
  "/settings": later(() => import("./pages/settings.tsx")),
  "/activity": later(() => import("./pages/activity.tsx")),
  "/health": later(() => import("./pages/health.tsx")),
};
const privateLink = later(() => import("./pages/private-link.tsx"));
const modulePage = later(() => import("./pages/module.tsx"));

/** Fetches the opened page's code while we ask who is signed in, not after. */
export function startPage(path: string): void {
  if (path === "/invite" || path === "/reset") privateLink.start();
  else if (path === "/" || path.startsWith("/m/")) modulePage.start();
  else if (path in pages) pages[path as keyof typeof pages].start();
}
const draw = (path: keyof typeof pages) => {
  const { Page } = pages[path];
  return <Route path={path} element={<Page />} />;
};

/** Only an address inside this app, so a crafted link can't send people elsewhere. */
export function safeBack(back: string | null): string {
  if (!back || !URL.canParse(back, location.origin)) return "/";
  const url = new URL(back, location.origin);
  return url.origin === location.origin && !back.startsWith("/sign-in") ? url.pathname + url.search + url.hash : "/";
}

function OnlyNew() {
  const { pathname } = useLocation();
  const { setupNeeded, person } = useSession().session;
  // Only setup signs someone in here. After a restore, people sign in to a workspace they already know.
  return setupNeeded ? <Outlet /> : <Navigate to={person && pathname === "/setup" ? "/welcome" : "/"} replace />;
}
function OnlyReady() {
  return useSession().session.setupNeeded ? <Navigate to="/setup" replace /> : <Outlet />;
}
function OnlySignedOut() {
  const [query] = useSearchParams();
  return useSession().session.person ? <Navigate to={safeBack(query.get("back"))} replace /> : <Outlet />;
}
function OnlySignedIn() {
  const { pathname, search, hash } = useLocation();
  const here = pathname + search + hash;
  return useSession().session.person ? <Outlet /> : <Navigate to={here === "/" ? "/sign-in" : `/sign-in?back=${encodeURIComponent(here)}`} replace />;
}

function NotFound() {
  return (
    <>
      <PageHead title="Page not found" />
      <ErrorNote failure={new ApiFailure("not_found", "There is no page at this address.", "Check the address, or go to the first page.")} retry={() => undefined} />
    </>
  );
}

/** Catches a page that breaks or can't be fetched, which happens when the app was updated while open. */
class PageGuard extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  override render() {
    if (!this.state.broken) return this.props.children;
    return (
      <main className="page">
        <PageHead title="This page didn't open" />
        <ErrorNote failure={new ApiFailure("page_broken", "This page couldn't be shown.", "Reload it. Groundroot may have just been updated.")} retry={() => location.reload()} />
      </main>
    );
  }
}
const Wait = ({ children }: { children: ReactNode }) => <Suspense fallback={<Skeleton />}>{children}</Suspense>;

export function App() {
  return (
    <PageGuard>
      <SessionProvider
        loading={<Entry><Skeleton rows={3} name="Groundroot" /></Entry>}
        failed={(failure, retry) => <Entry><PageHead title="Groundroot didn't open" /><ErrorNote failure={failure} retry={retry} /></Entry>}
      >
        <BrowserRouter>
          <Routes>
            <Route element={<Entry><Said /><Wait><Outlet /></Wait></Entry>}>
              <Route element={<OnlyNew />}>
                {draw("/setup")}
                {draw("/restore")}
              </Route>
              <Route element={<OnlyReady />}>
                <Route element={<OnlySignedOut />}><Route path="/sign-in" element={<SignIn />} /></Route>
                <Route path="/invite" element={<privateLink.Page key="invite" />} />
                <Route path="/reset" element={<privateLink.Page key="reset" />} />
                <Route element={<OnlySignedIn />}>{draw("/welcome")}</Route>
              </Route>
            </Route>
            <Route element={<OnlyReady />}>
              <Route element={<OnlySignedIn />}>
                <Route element={<Shell><Wait><Outlet /></Wait></Shell>}>
                  <Route path="/" element={<modulePage.Page />} />
                  <Route path="/m/:name" element={<modulePage.Page />} />
                  {draw("/people")}
                  {draw("/settings")}
                  {draw("/activity")}
                  {draw("/health")}
                  <Route path="*" element={<NotFound />} />
                </Route>
              </Route>
            </Route>
          </Routes>
        </BrowserRouter>
      </SessionProvider>
    </PageGuard>
  );
}
