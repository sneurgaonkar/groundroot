// Which address shows which page, and who gets sent where.
import { Component, Suspense, type ReactNode } from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation, useSearchParams } from "react-router";
import { ApiFailure, loadRest } from "./api.ts";
import { TWO_STEP_ROLES } from "../core/api/entry.ts";
import { safeBack } from "./back.ts";
import { Entry } from "./entry.tsx";
import { later } from "./later.tsx";
import { SignIn } from "./pages/sign-in.tsx";
import { ErrorNote, PageHead, Skeleton } from "./parts.tsx";
import { questionsOf, startQuestions } from "./questions.ts";
import { screens } from "./screens.ts";
import { Said, SessionProvider, useSession } from "./session.tsx";

const pages = {
  "/setup": later(() => import("./pages/setup.tsx")),
  "/restore": later(() => import("./pages/restore.tsx")),
  "/welcome": later(() => import("./pages/welcome.tsx")),
  "/two-step": later(() => import("./pages/two-step.tsx")),
  "/people": later(() => import("./pages/people.tsx")),
  "/settings": later(() => import("./pages/settings.tsx")),
  "/assistant": later(() => import("./pages/assistant.tsx")),
  "/assistant/allow": later(() => import("./pages/assistant-allow.tsx")),
  "/assistant/connect": later(() => import("./pages/assistant-connect.tsx")),
  "/your-data": later(() => import("./pages/your-data.tsx")),
  "/activity": later(() => import("./pages/activity.tsx")),
  "/health": later(() => import("./pages/health.tsx")),
  "/runs": later(() => import("./pages/runs.tsx")),
  "/help": later(() => import("./pages/help.tsx")),
};
const privateLink = later(() => import("./pages/private-link.tsx"));
const sharedPage = later(() => import("./pages/shared.tsx"));
const sharedSummaryPage = later(() => import("./pages/shared-summary.tsx"));
/** The frame is only for people who are signed in, so the sign-in page loads without it. */
const shell = later(() => import("./shell.tsx"));
const modulePage = later(() => import("./pages/module.tsx"));

const WITHOUT_SHELL = ["/setup", "/restore", "/welcome", "/two-step", "/assistant/allow", "/assistant/connect"];

/** What almost everyone's menu starts with. We only know for sure once we know who is signed in. */
const LIKELY_FIRST = "home";
/** Fetches the opened page, and what is on it, while we ask who is signed in, not after. Someone who isn't gets the sign-in page all the same: the server gives them nothing. */
export function startPage(url: Pick<URL, "pathname" | "search">): void {
  startCode(url.pathname);
  // The other pages are only for some roles, and we don't know this one yet.
  if (url.pathname === "/" || url.pathname.startsWith("/m/")) startQuestions(questionsOf(url, LIKELY_FIRST));
}
export function startCode(path: string): void {
  if (path !== "/sign-in") void loadRest().catch(() => undefined); // it is tried again when it is needed
  if (path === "/" || path.startsWith("/m/") || path.startsWith("/help/") || (path in pages && !WITHOUT_SHELL.includes(path))) shell.start();
  if (path === "/invite" || path === "/reset") privateLink.start();
  else if (path === "/shared") sharedPage.start();
  else if (path === "/shared-summary") sharedSummaryPage.start();
  else if (path === "/" || path.startsWith("/m/")) { modulePage.start(); screens.get(path === "/" ? LIKELY_FIRST : path.split("/")[2]!)?.start(); }
  else if (path.startsWith("/help/")) pages["/help"].start();
  else if (path in pages) pages[path as keyof typeof pages].start();
}
const draw = (path: keyof typeof pages) => {
  const { Page } = pages[path];
  return <Route path={path} element={<Page />} />;
};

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
  const { person } = useSession().session;
  if (!person) return <Navigate to={here === "/" ? "/sign-in" : `/sign-in?back=${encodeURIComponent(here)}`} replace />;
  // The server refuses an owner or editor everything else until then. This only leads the way.
  if (TWO_STEP_ROLES.includes(person.role) && !person.twoStep && pathname !== "/two-step") return <Navigate to={here === "/" ? "/two-step" : `/two-step?back=${encodeURIComponent(here)}`} replace />;
  return <Outlet />;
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

const opening = <Entry><Skeleton rows={3} name="Groundroot" /></Entry>;

export function App() {
  return (
    <PageGuard>
      <SessionProvider
        loading={opening}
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
                {draw("/assistant/connect")}
                <Route path="/invite" element={<privateLink.Page key="invite" />} />
                <Route path="/reset" element={<privateLink.Page key="reset" />} />
                <Route element={<OnlySignedIn />}>{draw("/welcome")}{draw("/two-step")}{draw("/assistant/allow")}</Route>
              </Route>
            </Route>
            <Route element={<OnlyReady />}>
              <Route path="/shared-summary" element={<main id="main" tabIndex={-1} className="page"><Wait><sharedSummaryPage.Page /></Wait></main>} />
              <Route path="/shared" element={<main id="main" tabIndex={-1} className="page"><Wait><sharedPage.Page /></Wait></main>} />
              <Route element={<OnlySignedIn />}>
                <Route element={<Suspense fallback={opening}><shell.Page start={startCode}><Wait><Outlet /></Wait></shell.Page></Suspense>}>
                  <Route path="/" element={<modulePage.Page />} />
                  <Route path="/m/:name" element={<modulePage.Page />} />
                  <Route path="/m/:name/:page" element={<modulePage.Page />} />
                  {draw("/people")}
                  {draw("/settings")}
                  {draw("/assistant")}
                  {draw("/your-data")}
                  {draw("/activity")}
                  {draw("/health")}
                  {draw("/runs")}
                  {draw("/help")}
                  <Route path="/help/:name" Component={pages["/help"].Page} />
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
