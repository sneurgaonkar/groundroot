// /shared#<token>: one approved review, for someone without an account. The
// part after # never reaches a server by itself, and leaves the address bar.
import { useEffect, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { FindingView, ReviewTargets, Summary } from "../../modules/weekly-review/finding.tsx";
import { ApiFailure } from "../api.ts";
import { day, when } from "../format.ts";
import { ErrorNote, Load, Mark, PageHead } from "../parts.tsx";
import { useLoad } from "../use.ts";

export default function Shared() {
  return <WithToken>{(token) => <Opened key={token} token={token} />}</WithToken>;
}

/** Takes the token out of the address. The leadership summary's private page uses it too. */
export function WithToken({ children }: { children: (token: string) => ReactNode }) {
  const { hash, pathname } = useLocation();
  const go = useNavigate();
  const [token, setToken] = useState(() => hash.slice(1));
  useEffect(() => {
    if (!hash) return;
    setToken(hash.slice(1));
    void go(pathname, { replace: true });
  }, [hash, pathname, go]);
  return (
    <>
      <p className="brand"><Mark />Groundroot</p>
      {token.length < 20 || token.length > 100 ? (
        <>
          <PageHead title="This link is incomplete" />
          <ErrorNote failure={new ApiFailure("link_incomplete", "Part of the link is missing.", "Open the whole link again, exactly as you got it. If that doesn't work, ask whoever sent it for a new one.")} />
        </>
      ) : children(token)}
    </>
  );
}

function Opened({ token }: { token: string }) {
  const shared = useLoad("sharedReview", { body: { token } });
  const { data } = shared;
  return (
    <>
      <PageHead title={data ? `${data.workspaceName}: weekly review` : "Weekly review"} lead={data ? `${data.week}. Approved on ${day(data.approvedOn)}.` : undefined} />
      <Load from={shared} name="the review">
        {(review) => (
          <article className="review">
            <h2 className="hidden">What happened that week</h2>
            <Summary notes={review.notes} summary={review.summary} />
            <ReviewTargets of={review.targets} brain={false} />
            {review.findings.length > 0 && <ol className="findings">{review.findings.map((finding, i) => <FindingView key={i} finding={finding} />)}</ol>}
            <p className="muted">
              {review.findings.length > 0 && "\"Usual\" is the middle of the eight weeks before. Something that happened at the same time may be a coincidence. "}
              {review.namesHidden && "Customer names are hidden. "}
              This private link works until {when(review.expiresAt, Intl.DateTimeFormat().resolvedOptions().timeZone)}. Please don't pass it on.
            </p>
          </article>
        )}
      </Load>
    </>
  );
}
